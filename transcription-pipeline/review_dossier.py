#!/usr/bin/env python3
"""Genera dossieres legibles para revisar transcriptions/review_queue.json contra la transcripción.

No corrige nada: escribe /tmp/opencode/review/<reason>.txt con el contexto de cada marca.
"""
from __future__ import annotations

import json
import re
import sys
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
from pipeline.flag_review import Tr, t2s, toks  # noqa: E402

DATA = ROOT / "transcriptions"
OUT = Path("/tmp/opencode/review")
OUT.mkdir(parents=True, exist_ok=True)

UNITS = ["cero", "uno", "dos", "tres", "cuatro", "cinco", "seis", "siete", "ocho", "nueve",
         "diez", "once", "doce", "trece", "catorce", "quince", "dieciséis", "diecisiete",
         "dieciocho", "diecinueve", "veinte", "veintiuno", "veintidós", "veintitrés",
         "veinticuatro", "veinticinco", "veintiséis", "veintisiete", "veintiocho", "veintinueve"]
TENS = {30: "treinta", 40: "cuarenta", 50: "cincuenta", 60: "sesenta", 70: "setenta",
        80: "ochenta", 90: "noventa"}
HUND = {100: "cien", 200: "doscientos", 300: "trescientos", 400: "cuatrocientos",
        500: "quinientos", 600: "seiscientos", 700: "setecientos", 800: "ochocientos",
        900: "novecientos"}


def num_words(n: int) -> str:
    if n < 30:
        return UNITS[n]
    if n < 100:
        t, u = divmod(n, 10)
        return TENS[t * 10] + (" y " + UNITS[u] if u else "")
    if n < 1000:
        h, r = divmod(n, 100)
        base = HUND[h * 100]
        if h == 1 and r:
            base = "ciento"
        return base + (" " + num_words(r) if r else "")
    return str(n)


def year_words(y: int) -> list[str]:
    out = []
    if 1900 <= y <= 1999:
        r = y - 1900
        out.append("mil novecientos" + (" " + num_words(r) if r else ""))
        if r:
            out.append(num_words(r))
    elif 2000 <= y <= 2099:
        r = y - 2000
        out.append("dos mil" + (" " + num_words(r) if r else ""))
        if 0 < r < 30:
            out.append(num_words(r))
    return out


def load():
    q = json.loads((DATA / "review_queue.json").read_text(encoding="utf-8"))
    stories = json.loads((ROOT / "site/src/data/stories.json").read_text(encoding="utf-8"))
    byid = {s["id"]: s for s in stories["stories"]}
    ext = {}
    for p in (DATA / "extracted").glob("*.json"):
        d = json.loads(p.read_text(encoding="utf-8"))
        ext[d["meta"]["video_id"]] = d
    return q, byid, ext


def window(tr: Tr, secs: int | None, before=25, after=45) -> str:
    if secs is None:
        return "(sin marca de tiempo)"
    lines = []
    cur = 0
    for line in (tr.raw or "").splitlines():
        m = re.match(r"\[((?:\d+:)?\d+:\d{2})\]\s*(.*)", line)
        if m:
            cur = t2s(m.group(1)) or 0
            line = m.group(2)
        if secs - before <= cur <= secs + after:
            lines.append(line.strip())
    return " ".join(x for x in lines if x)[:1400]


def year_context(tr: Tr, year: str) -> list[str]:
    hits = []
    for m in re.finditer(rf"\b{year}\b", tr.raw or ""):
        s = max(0, m.start() - 220)
        hits.append((tr.raw or "")[s:m.end() + 220].replace("\n", " "))
    return hits[:4]


def main():
    q, byid, ext = load()
    # cargar transcripciones una vez
    trs: dict[str, Tr] = {}

    def tr(vid):
        if vid not in trs:
            trs[vid] = Tr(vid)
        return trs[vid]

    grouped = defaultdict(list)
    for it in q:
        grouped[it["reason"]].append(it)

    for reason, items in grouped.items():
        lines = [f"# {reason} ({len(items)} items)", ""]
        for n, it in enumerate(items, 1):
            vid = it["video_id"]
            T = tr(vid)
            lines.append(f"## {n}. {it['video_title'][:80]}")
            lines.append(f"video: {vid} | campo: {it['field']} | valor: {it['value']!r} | modelo: {it['model']}")
            lines.append(f"detalle: {it['detail']}")
            lines.append(f"quote: {it['quote']}")
            if reason.startswith("date_year"):
                year = (re.match(r"-?(\d{4})", str(it["value"])) or [None, ""])[1]
                if year:
                    lines.append(f"año {year} en transcripción (dígitos): {'SÍ' if year in T.years else 'NO'}")
                    words = year_words(int(year))
                    found_words = [w for w in words if w in T.text]
                    lines.append(f"año en palabras {words}: {found_words or 'NO'}")
                    for h in year_context(T, year):
                        lines.append(f"  ctx: …{h}…")
                secs = t2s(re.search(r"&t=(\d+)s", it["youtube_url"]).group(1)) if "&t=" in it["youtube_url"] else None
                lines.append("ventana de la cita:")
                lines.append("  " + window(T, secs))
            elif reason == "quote_not_in_transcript":
                found, secs = T.locate(it["quote"])
                lines.append(f"locate: found={found} secs={secs}")
                lines.append("ventana de la cita:")
                lines.append("  " + window(T, secs or 0))
                lines.append("ventana del t declarado:")
                tsec = t2s(re.search(r"&t=(\d+)s", it["youtube_url"]).group(1)) if "&t=" in it["youtube_url"] else None
                lines.append("  " + window(T, tsec))
            elif reason == "status_doubtful":
                d = ext.get(vid, {}).get("data", {})
                lines.append(f"status: {d.get('status')!r} | note: {d.get('status_note')!r}")
                lines.append("final de la transcripción:")
                lines.append("  " + window(T, 10**6, before=90, after=10))
            elif reason == "people_homonym":
                name = it["value"]
                lines.append("roles de este nombre en todos los videos:")
                for p in sorted((DATA / "extracted").glob("*.json")):
                    dd = json.loads(p.read_text(encoding="utf-8"))
                    for person in dd["data"].get("people", []):
                        if " ".join(toks(person.get("name", ""))) == " ".join(toks(name)):
                            lines.append(f"  - {dd['meta']['video_id']} | {dd['meta']['video_title'][:50]} | {person['role']}")
                lines.append("ventana de la evidencia:")
                tsec = t2s(re.search(r"&t=(\d+)s", it["youtube_url"]).group(1)) if "&t=" in it["youtube_url"] else None
                lines.append("  " + window(T, tsec))
            elif reason.startswith("connection_"):
                a, b = vid, it["field"].split("<->")[1].strip()
                cg = {frozenset((c["a"], c["b"])): c for c in json.loads((DATA / "connections_generated.json").read_text(encoding="utf-8"))}
                c = cg.get(frozenset((a, b)), {})
                lines.append(f"conexión: {a} <-> {b}")
                lines.append(f"registro: {json.dumps(c, ensure_ascii=False)}")
                for sid in (a, b):
                    s = byid.get(sid, {})
                    lines.append(f"  {sid} | {s.get('title')} | {s.get('dateText')} | {s.get('summary','')[:300]}")
                lines.append("evidencia en transcripción:")
                for e in c.get("evidence", []):
                    TT = tr(e.get("in", ""))
                    found, secs = TT.locate(e.get("quote", ""))
                    lines.append(f"  in={e.get('in')} found={found} secs={secs} quote={e.get('quote','')[:160]}")
            lines.append("")
        (OUT / f"{reason}.txt").write_text("\n".join(lines), encoding="utf-8")
        print(f"{reason}: {len(items)} -> {OUT / (reason + '.txt')}")


if __name__ == "__main__":
    main()
