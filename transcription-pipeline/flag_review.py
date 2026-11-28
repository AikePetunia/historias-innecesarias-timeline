#!/usr/bin/env python3
"""Marca datos dudosos como "A revisar" (no corrige nada).

Genera transcriptions/review_queue.json y REVISAR.md. Determinista y re-ejecutable.
Solo stdlib; lee transcriptions/extracted, transcriptions/connections_generated.json, transcriptions/videos.tsv,
transcriptions/people_aliases.json y las transcripciones (pipeline.transcript).
"""
from __future__ import annotations

import json
import re
import sys
import unicodedata
from collections import Counter, defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
from pipeline.transcript import transcript  # noqa: E402

DATA = ROOT / "transcriptions"
MIN_TOKEN_RATIO = 0.70
STOP = set("de la el los las y en un una que del al por con para se su sus es lo a o e como mas ya fue era".split())


def norm(s: str) -> str:
    s = unicodedata.normalize("NFD", s.lower())
    s = "".join(c for c in s if unicodedata.category(c) != "Mn")
    return re.sub(r"[^a-z0-9 ]+", " ", s)


def toks(s: str) -> list[str]:
    return norm(s).split()


def t2s(t: str) -> int | None:
    try:
        p = [int(x) for x in str(t).split(":")]
    except ValueError:
        return None
    s = 0
    for x in p:
        s = s * 60 + x
    return s


def url(vid: str, secs) -> str:
    base = f"https://www.youtube.com/watch?v={vid}"
    return f"{base}&t={int(secs)}s" if secs is not None else base


class Tr:
    """Transcripción tokenizada, con el segundo de cada token."""

    def __init__(self, vid: str):
        raw = transcript(vid) or ""
        self.raw = raw
        self.ok = bool(raw)
        self.tokens: list[str] = []
        self.secs: list[int] = []
        cur = 0
        for line in raw.splitlines():
            m = re.match(r"\[((?:\d+:)?\d+:\d{2})\]\s*(.*)", line)
            if m:
                cur = t2s(m.group(1)) or 0
                line = m.group(2)
            for w in toks(line):
                self.tokens.append(w)
                self.secs.append(cur)
        self.text = " ".join(self.tokens)
        self.years = set(re.findall(r"\b(\d{4})\b", " ".join(self.tokens)))

    def locate(self, quote: str):
        """(encontrado, segundo). Coincidencia parcial >=70% de tokens en una ventana."""
        q = toks(quote)
        if not q:
            return True, None
        qs = " ".join(q)
        i = self.text.find(qs)
        if i >= 0:
            return True, self.secs[self.text[:i].count(" ")]
        if not self.tokens:
            return False, None
        qset = set(q)
        need = MIN_TOKEN_RATIO * len(qset)
        W = int(len(q) * 1.5) + 3
        step = max(1, len(q) // 4)
        best, bi = 0, 0
        n = len(self.tokens)
        for s in range(0, max(1, n - 1), step):
            c = len(qset & set(self.tokens[s:s + W]))
            if c > best:
                best, bi = c, s
        return (best >= need), (self.secs[bi] if best >= need else None)


def load_videos():
    v = {}
    p = DATA / "videos.tsv"
    if p.exists():
        for line in p.read_text(encoding="utf-8").splitlines():
            a = line.split("\t")
            if len(a) >= 2:
                v[a[0]] = a[1]
    return v


def main():
    titles = load_videos()
    aliases = {}
    ap = DATA / "people_aliases.json"
    if ap.exists():
        aliases = json.loads(ap.read_text(encoding="utf-8"))
    items: list[dict] = []
    models: dict[str, str] = {}
    trs: dict[str, Tr] = {}

    def tr(vid):
        if vid not in trs:
            trs[vid] = Tr(vid)
        return trs[vid]

    def add(vid, field, value, reason, detail, quote="", secs=None, model=None):
        items.append({
            "video_id": vid,
            "video_title": titles.get(vid) or "",
            "field": field,
            "value": value,
            "reason": reason,
            "detail": detail,
            "quote": quote,
            "youtube_url": url(vid, secs),
            "model": model if model is not None else models.get(vid, ""),
        })

    people_by_name = defaultdict(list)  # nombre norm -> [(vid, name, role, t, quote)]

    for f in sorted((DATA / "extracted").glob("*.json")):
        vid = f.stem
        d = json.loads(f.read_text(encoding="utf-8"))
        meta, x = d.get("meta", {}), d.get("data", {})
        models[vid] = meta.get("model", "")
        titles.setdefault(vid, meta.get("video_title", ""))
        T = tr(vid)

        # --- años
        for fld in ("start", "end"):
            o = x.get(fld) or {}
            val = o.get("value") or ""
            m = re.match(r"-?(\d{4})", val)
            if not m:
                continue
            yr = m.group(1)
            ev = o.get("evidence") or {}
            q = ev.get("quote") or ""
            secs = t2s(ev.get("t", ""))
            if yr not in re.findall(r"\d{4}", q):
                add(vid, f"{fld}.value", val, "date_year_not_in_quote",
                    f"El año {yr} no aparece en la cita de evidencia.", q, secs)
            if T.ok and yr not in T.years:
                add(vid, f"{fld}.value", val, "date_year_not_in_transcript",
                    f"El año {yr} no aparece en toda la transcripción.", q, secs)

        # --- citas
        quotes = []
        for fld in ("start", "end"):
            ev = (x.get(fld) or {}).get("evidence") or {}
            quotes.append((f"{fld}.evidence", (x.get(fld) or {}).get("value", ""), ev))
        for i, p in enumerate(x.get("people") or []):
            quotes.append((f"people[{i}].evidence", p.get("name", ""), p.get("evidence") or {}))
        for i, r in enumerate(x.get("references") or []):
            quotes.append((f"references[{i}].evidence", r.get("subject", ""), r.get("evidence") or {}))
        for fld, val, ev in quotes:
            q = (ev or {}).get("quote") or "" if isinstance(ev, dict) else ""
            if not q.strip():
                continue
            if not T.ok:
                continue
            found, secs = T.locate(q)
            if not found:
                add(vid, fld, val, "quote_not_in_transcript",
                    "La cita no se encuentra (ni parcialmente, >=70% de tokens) en la transcripción.",
                    q, t2s(ev.get("t", "")))

        # --- status
        st, note = x.get("status", ""), (x.get("status_note") or "").strip()
        if st in ("impune", "sin_resolver", "en_curso"):
            if not note:
                add(vid, "status", st, "status_doubtful", "Status sin status_note que lo respalde.")
            elif st == "impune" and re.search(r"\b(condenad[oa]s?|condena|condenaron|preso|presa|presos|prision perpetua)\b", norm(note)):
                add(vid, "status", st, "status_doubtful",
                    "status 'impune' pero la nota habla de condena/prisión.", note)

        for p in x.get("people") or []:
            nm = " ".join(toks(p.get("name", "")))
            nm = norm(aliases.get(nm, nm)).strip() if nm in aliases else nm
            if len(nm.split()) >= 2:
                ev = p.get("evidence") or {}
                people_by_name[nm].append((vid, p.get("name", ""), p.get("role", ""), ev.get("t", ""), ev.get("quote", "")))

    # --- homónimos: mismo nombre, roles sin ninguna palabra significativa en común
    def rtoks(r):
        return {w for w in toks(r) if w not in STOP and len(w) > 3}

    for nm, lst in sorted(people_by_name.items()):
        vids = {v for v, *_ in lst}
        if len(vids) < 2:
            continue
        for vid, name, role, t, q in lst:
            mine = rtoks(role)
            others = [(v2, r2) for v2, _, r2, _, _ in lst if v2 != vid]
            if not mine or not others:
                continue
            if all(not (mine & rtoks(r2)) and rtoks(r2) for _, r2 in others):
                ej = "; ".join(f"{v2}: {r2}" for v2, r2 in others[:3])
                add(vid, "people.name", name, "people_homonym",
                    f"Aparece en {len(vids)} videos con roles sin relación. Aquí: '{role}'. Otros: {ej}",
                    q, t2s(t))

    # --- conexiones generadas
    cg = DATA / "connections_generated.json"
    conns = json.loads(cg.read_text(encoding="utf-8")) if cg.exists() else []
    SELF = re.compile(r"tengo un video|tengo (?:otro )?video|en el canal|ya les (?:cont|dije|hable|mencion)|hice un video|en otro video|video (?:sobre|de eso)|les dejo|ya (?:vimos|hablamos)|como (?:ya )?vimos", re.I)
    TRIV = re.compile(r"\ben (?:ambas|ambos)\b|aparece en ambas|aparece en los dos|mencionad[oa] en ambas|en las dos", re.I)
    ROLE = re.compile(r"abogad|juez|jueza|fiscal|perito|comisari|medic|defens|querell|investig|detuvo|condenó|condenad|testig|acus|denunci|dirig|testific|declar|autor|cómplice|complice|socio|hermano|madre|padre|esposo|esposa|víctima|victima|causa|expediente", re.I)
    PLACE = re.compile(r"mismo (?:lugar|barrio|edificio|pueblo|escenario)|misma (?:ciudad|provincia|zona|calle|localidad)|ocurri\w+ en (?:la misma|el mismo)|comparten? (?:el )?(?:lugar|escenario|ubicaci)|ambas (?:historias )?(?:ocurren|transcurren|suceden) en|mismo país|misma región", re.I)
    CAUSE = re.compile(r"consecuencia|a raíz|a raiz|provocó|provoco|causó|causo|gracias a|por culpa|mismo juez|mismo fiscal|mismo día|mismo dia|el mismo año", re.I)
    for c in conns:
        a, b = c.get("a", ""), c.get("b", "")
        why, ttl = c.get("why", ""), c.get("title", "")
        evs = c.get("evidence") or []
        quotes = [e.get("quote", "") for e in evs]
        first_in = next((e.get("in") for e in evs if e.get("in") == a), a)
        first_q = next((e.get("quote", "") for e in evs if e.get("in") == a), quotes[0] if quotes else "")
        secs = None
        if first_q and tr(a).ok:
            fnd, secs = tr(a).locate(first_q)
        mod = f"{models.get(a, '')} | {models.get(b, '')}"
        fld = f"connection {a} <-> {b}"
        base = f"[{c.get('kind')}] {ttl} — {why}"
        if TRIV.search(ttl) or TRIV.search(why):
            if not ROLE.search(why):
                add(a, fld, ttl, "connection_trivial",
                    f"Persona/figura en ambas sin rol concreto que la una. {base}", first_q, secs, mod)
        if quotes and all(SELF.search(q) for q in quotes) or re.search(r"tiene un video|tengo un video|menciona que (?:hay|tiene) un video", why, re.I):
            add(a, fld, ttl, "connection_self_reference",
                f"Evidencia sólo de autorreferencia del canal. {base}", first_q, secs, mod)
        if (PLACE.search(why) or PLACE.search(ttl)) and not CAUSE.search(why):
            add(a, fld, ttl, "connection_place_only",
                f"Parece basada sólo en lugar compartido. {base}", first_q, secs, mod)

    # dedup determinista
    seen, out = set(), []
    for it in items:
        k = (it["video_id"], it["field"], it["reason"], it["value"], it["quote"][:80])
        if k not in seen:
            seen.add(k)
            out.append(it)
    out.sort(key=lambda i: (i["video_id"], i["reason"], i["field"], str(i["value"])))
    (DATA / "review_queue.json").write_text(json.dumps(out, ensure_ascii=False, indent=1), encoding="utf-8")
    write_md(out, models)
    print(f"{len(out)} items")


DESC = {
    "date_year_not_in_quote": ("Año de start/end.value que no aparece en la cita de evidencia.",
        "Leé la transcripción cerca de la marca t. Si el año es correcto pero la cita es mala, corregí la cita (quote/t). Si el año está mal, corregí value (y precision). Si no hay forma de saberlo, dejá value vacío y precision 'ninguna'."),
    "date_year_not_in_transcript": ("Ese año no aparece en ningún lugar de la transcripción (más grave: probable alucinación; ojo, puede estar dicho en palabras, 'dos mil seis').",
        "Buscá la fecha real en la transcripción. Corregí o vaciá. Si el año fue inferido (no dicho), vaciá y anotalo en doubts."),
    "quote_not_in_transcript": ("La cita (evidence.quote) no se encuentra en la transcripción (comparación sin acentos/puntuación, ventana con >=70% de tokens).",
        "Buscá el pasaje real. Si el dato es cierto, reemplazá quote y t con la cita literal. Si el dato no se sostiene, corregilo o quitalo. Las transcripciones son subtítulos automáticos: nombres mal escritos no son error del dato."),
    "status_doubtful": ("status impune/sin_resolver/en_curso sin status_note, o status_note que contradice (condena, preso).",
        "Leé el final del video. Fijá status correcto (resuelto/sin_resolver/impune/en_curso/no_aplica) y escribí un status_note que cite lo que dice el video."),
    "people_homonym": ("Mismo nombre en varios videos con roles sin relación: posible homónimo unido por error.",
        "Mirá el contexto en cada video. Si son personas distintas, desambiguá el nombre (ej. agregando apodo o profesión) o agregalo a transcriptions/people_aliases.json según corresponda; si es la misma persona, no hagas nada."),
    "connection_trivial": ("Conexión generada del tipo 'X en ambas' con persona famosa o sin rol concreto.",
        "Aplicá el criterio de conexiones (abajo). Si es trivial, marcá la conexión para eliminar."),
    "connection_self_reference": ("Conexión apoyada solo en frases del narrador tipo 'tengo un video', 'en el canal', 'ya les conté'.",
        "'Tengo un video de eso' NUNCA es conexión. Eliminá salvo que haya un hecho concreto aparte."),
    "connection_place_only": ("Conexión basada solo en un lugar compartido.",
        "Compartir lugar NO es conexión. Eliminá salvo que haya hecho concreto (mismo juez, causa-efecto, mismo momento)."),
}


def write_md(out, models):
    by_r = Counter(i["reason"] for i in out)
    by_m = Counter(m for i in out for m in ([i["model"]] if " | " not in i["model"] else i["model"].split(" | ")))
    by_v = Counter(i["video_id"] for i in out)
    L = ["# REVISAR: datos marcados como 'A revisar'", "",
         "Generado por `transcription-pipeline/flag_review.py` (re-ejecutable) a partir de `transcriptions/extracted`, `transcriptions/connections_generated.json` y las transcripciones.",
         "La cola está en `transcriptions/review_queue.json`. Este script solo MARCA; la corrección la hacés vos.", "",
         "## Cómo trabajar", "",
         "1. Cargá `transcriptions/review_queue.json` y agrupá por `video_id`.",
         "2. Por video: abrí la transcripción (`from pipeline.transcript import transcript; transcript(video_id)`, texto con `[mm:ss]`) y mirá cada item. `youtube_url` ya apunta (`&t=Ns`) al segundo de la evidencia.",
         "3. Decidí contra la transcripción, no contra tu memoria. Corregí `transcriptions/extracted/<video_id>.json` (campo `data`) solo si la transcripción lo demuestra. Si dudás, dejá el dato vacío antes que inventar.",
         "4. Toda corrección de un dato debe tener evidence {t, quote} literal de la transcripción.",
         "5. Para items `connection_*`: editá/eliminá en la lista generada; NO toques `transcriptions/connections.json` (curadas).",
         "6. No llames a yt-dlp. Anotá lo que no puedas resolver.", "",
         "Campos de cada item: `video_id, video_title, field, value, reason, detail, quote, youtube_url, model`. En conexiones `video_id` es `a` y `model` es 'modelo_a | modelo_b'.", "",
         "## Motivos (reason)", ""]
    for k, (d, a) in DESC.items():
        L += [f"### `{k}`", f"- Qué es: {d}", f"- Qué hacer: {a}", ""]
    L += ["## Criterio de conexiones", "",
          "Una conexión es un hecho concreto que une dos historias, con su porqué. Sí vale: mismo juez/fiscal/abogado con rol concreto en ambas causas, causa-efecto (una historia provoca la otra), mismo momento histórico relevante.",
          "- Compartir lugar NO es conexión.",
          "- 'Tengo un video de eso' / 'en el canal' / 'ya les conté' NUNCA es conexión.",
          "- Mismo personaje famoso mencionado de pasada en ambas ('Menem en ambas', 'Bush en ambas') es trivial: no es conexión.", "",
          "## Resumen de conteos", "", f"Total de items: **{len(out)}** en **{len(by_v)}** videos.", "",
          "### Por motivo", "", "| motivo | items |", "|---|---|"]
    L += [f"| `{k}` | {v} |" for k, v in sorted(by_r.items(), key=lambda kv: -kv[1])]
    L += ["", "### Por modelo (conexiones cuentan para ambos modelos)", "", "| modelo | items |", "|---|---|"]
    L += [f"| {k or '?'} | {v} |" for k, v in sorted(by_m.items(), key=lambda kv: -kv[1])]
    L += ["", "### Videos con más items (top 30)", "", "| video | items | título |", "|---|---|---|"]
    tt = {i["video_id"]: i["video_title"] for i in out}
    L += [f"| `{v}` | {n} | {tt.get(v, '')} |" for v, n in sorted(by_v.items(), key=lambda kv: (-kv[1], kv[0]))[:30]]
    (ROOT / "REVISAR.md").write_text("\n".join(L) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
