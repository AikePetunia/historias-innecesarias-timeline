"""Genera conexiones entre historias: candidatos por persona compartida y por referencias del video.

Dos pasos, como en el PLAN:
  1. Candidatos: la misma persona con un papel en dos historias, o una referencia del video
     ("en otro video conté…", "meses antes había pasado…") que coincide con otra historia.
  2. Juez: un modelo lee las dos historias y la pista, y decide si hay un vínculo concreto.

Salida: transcriptions/connections_generated.json (no pisa las conexiones curadas de transcriptions/connections.json).

Uso:
  python3 transcription-pipeline/build_connections.py --dry-run          # solo cuenta candidatos
  python3 transcription-pipeline/build_connections.py --jobs 5           # genera todo
  python3 transcription-pipeline/build_connections.py --limit 20 --jobs 3
"""
from __future__ import annotations

import argparse
import json
import math
import os
import re
import sys
import time
import unicodedata
import urllib.error
import urllib.request
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "transcriptions"
STORIES = ROOT / "site" / "src" / "data" / "stories.json"
OUT = DATA / "connections_generated.json"
CURATED = DATA / "connections.json"

DEFAULT_BASE_URL = "http://192.168.1.71:8317/v1"
DEFAULT_MODEL = "gpt-6-luna"

STOP = set(
    """el la los las un una unos unas de del al en y o que por para con sin sobre entre desde hasta como mas menos
    su sus se lo le les es son fue fueron era eran ser esta este esto estos estas ese esa eso esos esas a ante bajo
    cabe contra e ni pero si no ya muy todo toda todos todas otro otra otros otras mismo misma video videos historia
    historias caso casos causa causas""".split()
)
YEARS = re.compile(r"\b(1[5-9]\d{2}|20\d{2})\b")


def norm(text: str) -> str:
    text = unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode().lower()
    return re.sub(r"[^a-z0-9 ]", " ", text)


def tokens(text: str) -> list[str]:
    return [w for w in norm(text).split() if len(w) > 2 and w not in STOP and not YEARS.fullmatch(w)]


def person_key(name: str) -> str:
    return " ".join(norm(name).split())


def load_stories() -> tuple[dict[str, dict], dict[str, dict]]:
    data = json.loads(STORIES.read_text(encoding="utf-8"))
    stories = {s["id"]: s for s in data["stories"]}
    extracted: dict[str, dict] = {}
    for p in (DATA / "extracted").glob("*.json"):
        rec = json.loads(p.read_text(encoding="utf-8"))
        if rec["meta"]["video_id"] in stories:
            extracted[rec["meta"]["video_id"]] = rec["data"]
    return stories, extracted


def candidate_pairs(stories: dict, extracted: dict) -> dict[frozenset, dict]:
    """Devuelve {par: pista}. La pista dice por qué se propone la conexión."""
    pairs: dict[frozenset, dict] = {}

    # 1) La misma persona con un papel en las dos historias.
    by_person: dict[str, list[tuple[str, dict]]] = defaultdict(list)
    for vid, d in extracted.items():
        for p in d.get("people", []):
            by_person[person_key(p["name"])].append((vid, p))
    for key, items in by_person.items():
        if len(items) < 2:
            continue
        for i in range(len(items)):
            for j in range(i + 1, len(items)):
                (a, pa), (b, pb) = items[i], items[j]
                if a == b:
                    continue
                pair = frozenset((a, b))
                if pair in pairs:
                    continue
                pairs[pair] = {
                    "type": "persona",
                    "name": pa["name"],
                    "role_a": pa["role"],
                    "role_b": pb["role"],
                    "evidence": [
                        {"in": a, "quote": pa["evidence"]["quote"]},
                        {"in": b, "quote": pb["evidence"]["quote"]},
                    ],
                    "hint": (
                        f"Persona compartida: {pa['name']}. "
                        f"En A es «{pa['role']}»; en B es «{pb['role']}»."
                    ),
                }

    # 2) Referencias del video que coinciden con otra historia del canal.
    docs = {
        sid: (set(tokens(s["title"] + " " + (s.get("subtitle") or ""))), s["title"])
        for sid, s in stories.items()
    }
    df = Counter()
    for toks, _ in docs.values():
        for t in toks:
            df[t] += 1
    total = len(docs)

    def idf(t: str) -> float:
        return math.log((total + 1) / (df.get(t, 0) + 1)) + 1

    def best_match(subject: str, exclude: str):
        S = set(tokens(subject))
        if not S:
            return None
        best = None
        for sid, (T, title) in docs.items():
            if sid == exclude:
                continue
            inter = S & T
            if len(inter) < 2:
                continue
            num = sum(idf(t) for t in inter)
            den = sum(idf(t) for t in S)
            extra = sum(idf(t) for t in (T - S))
            score = num / (den + 0.35 * extra)
            if best is None or score > best[0]:
                best = (score, sid, title)
        return best

    for vid, d in extracted.items():
        for r in d.get("references", []):
            m = best_match(r["subject"], vid)
            if not m or m[0] < 0.55:
                continue
            score, other, _ = m
            pair = frozenset((vid, other))
            # La referencia gana sobre la persona: es lo que dice el video.
            pairs[pair] = {
                "type": "referencia",
                "subject": r["subject"],
                "self_reference": r.get("self_reference", False),
                "relation": r["relation"],
                "match_score": round(score, 2),
                "evidence": [{"in": vid, "quote": r["evidence"]["quote"]}],
                "hint": (
                    f"El video A menciona «{r['subject']}»"
                    + (" y dice que tiene un video sobre eso." if r.get("self_reference") else ".")
                    + f" Relación que plantea: {r['relation']}"
                ),
            }
    return pairs


SYSTEM = """Sos un editor que decide si dos historias de un canal de YouTube están conectadas por un hecho concreto.
Reglas:
- Una conexión válida exige un vínculo concreto: la misma persona con un papel relevante en las dos historias, una consecuencia directa de una sobre la otra, o el mismo acontecimiento visto desde dos lados.
- NO alcanza con compartir el lugar, la época, la categoría, ni que una figura pública aparezca mencionada como contexto (por ejemplo, "el presidente de turno").
- Si el nombre coincide pero son personas distintas, no vale.
- Solo vale si se puede sostener con lo que dicen los resúmenes y las citas.
- Escribí el "why" como una afirmación sobre las historias: no menciones "la pista", "el resumen" ni el hecho de que te dieron datos.
Devolvé SOLO un objeto JSON, sin markdown:
{"connected": true o false, "kind": "persona" o "consecuencia" o "contexto", "title": "frase corta de 3 a 6 palabras", "why": "una o dos frases concretas", "confidence": 0.0 a 1.0}"""


def compact(story: dict, extracted: dict) -> str:
    d = extracted.get(story["id"], {})
    people = "; ".join(f"{p['name']} ({p['role']})" for p in d.get("people", [])[:8])
    return (
        f"Título: {story['title']}\n"
        f"Fecha: {story['dateText'] or 'sin fecha'}\n"
        f"Categoría: {story['cat']}\n"
        f"Lugar: {story.get('place') or ''}\n"
        f"Resumen: {story['summary']}\n"
        f"Personas: {people}"
    )


def api_key() -> str:
    key = os.environ.get("EXTRACT_API_KEY")
    if key:
        return key
    cfg = Path.home() / ".config" / "opencode" / "opencode.jsonc"
    m = re.search(r'"apiKey"\s*:\s*"(sk-opencode-[^"]+)"', cfg.read_text(encoding="utf-8"))
    if not m:
        raise SystemExit("Falta la API key: definí EXTRACT_API_KEY o --api-key.")
    return m.group(1)


def call_judge(a: str, b: str, hint: str, args) -> dict:
    user = f"Historia A:\n{compact(args.stories[a], args.extracted)}\n\nHistoria B:\n{compact(args.stories[b], args.extracted)}\n\nPista: {hint}"
    body = json.dumps(
        {
            "model": args.model,
            "messages": [
                {"role": "system", "content": SYSTEM},
                {"role": "user", "content": user},
            ],
            "temperature": 0,
        }
    ).encode("utf-8")
    req = urllib.request.Request(
        args.base_url.rstrip("/") + "/chat/completions",
        data=body,
        headers={"Authorization": f"Bearer {args.api_key}", "Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=args.timeout) as resp:
        payload = json.loads(resp.read().decode("utf-8"))
    text = payload["choices"][0]["message"]["content"] or ""
    start, end = text.find("{"), text.rfind("}")
    if start < 0 or end <= start:
        raise ValueError("la respuesta no contiene JSON")
    return json.loads(text[start : end + 1])


def judge_pair(pair: frozenset, hint: dict, args) -> dict | None:
    a, b = sorted(pair)
    last = "error"
    for attempt in range(args.retries + 1):
        try:
            res = call_judge(a, b, hint["hint"], args)
            break
        except (urllib.error.URLError, urllib.error.HTTPError, TimeoutError, ValueError, KeyError) as e:
            last = f"{type(e).__name__}: {e}"
            if attempt < args.retries:
                time.sleep(2 * (attempt + 1))
                continue
            raise RuntimeError(last) from e
    if not res.get("connected") or float(res.get("confidence", 0)) < args.min_confidence:
        return None
    kind = res.get("kind") if res.get("kind") in ("persona", "consecuencia", "contexto") else "contexto"
    title = (res.get("title") or "").strip()
    if title:
        title = title[0].lower() + title[1:]
    return {
        "a": a,
        "b": b,
        "kind": kind,
        "title": title or "una conexión",
        "origin": "dicha" if hint["type"] == "referencia" else "deducida",
        "why": (res.get("why") or "").strip(),
        "evidence": hint["evidence"],
        "confidence": round(float(res.get("confidence", 0)), 2),
    }


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--model", default=DEFAULT_MODEL)
    ap.add_argument("--base-url", default=os.environ.get("EXTRACT_BASE_URL", DEFAULT_BASE_URL))
    ap.add_argument("--api-key", default=None)
    ap.add_argument("--jobs", type=int, default=5)
    ap.add_argument("--limit", type=int)
    ap.add_argument("--min-confidence", type=float, default=0.6)
    ap.add_argument("--timeout", type=int, default=180)
    ap.add_argument("--retries", type=int, default=3)
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--show", type=int, default=0, help="muestra N candidatos y sale")
    args = ap.parse_args()

    args.stories, args.extracted = load_stories()
    candidates = candidate_pairs(args.stories, args.extracted)

    curated = json.loads(CURATED.read_text(encoding="utf-8")) if CURATED.exists() else []
    curated_pairs = {frozenset((c["a"], c["b"])) for c in curated}
    todo = {p: h for p, h in candidates.items() if p not in curated_pairs}
    print(
        f"historias: {len(args.stories)} · candidatos: {len(candidates)} · ya curados: {len(curated_pairs)} "
        f"· a juzgar: {len(todo)} · modelo: {args.model}",
        flush=True,
    )
    if args.show:
        for i, (pair, hint) in enumerate(list(todo.items())[: args.show]):
            a, b = sorted(pair)
            print(f"  {hint['type']:<10} {args.stories[a]['title'][:34]:<34} <-> {args.stories[b]['title'][:34]}")
        return
    if args.dry_run:
        by_type = Counter(h["type"] for h in todo.values())
        print("por tipo:", dict(by_type))
        return

    if args.limit:
        todo = dict(list(todo.items())[: args.limit])

    args.api_key = args.api_key or api_key()
    results: list[dict] = []
    errors = 0
    pool = ThreadPoolExecutor(max_workers=args.jobs)
    futures = {pool.submit(judge_pair, pair, hint, args): pair for pair, hint in todo.items()}
    try:
        for i, fut in enumerate(as_completed(futures), 1):
            pair = futures[fut]
            try:
                r = fut.result()
                if r:
                    results.append(r)
                    a, b = sorted(pair)
                    print(
                        f"  ok {i:>3}/{len(futures)}  [{r['kind']:<11}] {r['title'][:44]:<44} "
                        f"| {args.stories[a]['title'][:26]} <-> {args.stories[b]['title'][:26]}",
                        flush=True,
                    )
            except Exception as e:  # noqa: BLE001
                errors += 1
                print(f"  ERR {i}/{len(futures)} {e}", flush=True)
            if i % 25 == 0:
                OUT.write_text(json.dumps(results, ensure_ascii=False, indent=1), encoding="utf-8")
                print(f"  … {len(results)} conexiones guardadas", flush=True)
    finally:
        pool.shutdown(wait=True)

    OUT.write_text(json.dumps(results, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"Listo: {len(results)} conexiones, {errors} errores → {OUT.relative_to(ROOT)}", flush=True)


if __name__ == "__main__":
    main()
