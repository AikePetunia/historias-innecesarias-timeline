#!/usr/bin/env python3
"""Clasifica las marcas de fecha y propone una cita que incluya el año.

Salida: /tmp/opencode/review/dates_classified.json y un resumen por consola.
No modifica datos.
"""
from __future__ import annotations

import json
import re
import sys
import unicodedata
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
from pipeline.transcript import transcript  # noqa: E402

DATA = ROOT / "transcriptions"
OUT = Path("/tmp/opencode/review")
OUT.mkdir(parents=True, exist_ok=True)

MESES = {
    "01": ["enero"], "02": ["febrero"], "03": ["marzo"], "04": ["abril"], "05": ["mayo"],
    "06": ["junio"], "07": ["julio"], "08": ["agosto"], "09": ["septiembre", "setiembre"],
    "10": ["octubre"], "11": ["noviembre"], "12": ["diciembre"],
}
STOP = set("de la el los las y en un una que del al por con para se su sus es lo a o e como mas ya fue era".split())


def norm(s: str) -> str:
    s = unicodedata.normalize("NFD", s.lower())
    s = "".join(c for c in s if unicodedata.category(c) != "Mn")
    return re.sub(r"[^a-z0-9 ]+", " ", s)


def toks(s: str) -> list[str]:
    return [w for w in norm(s).split() if w not in STOP and len(w) > 2]


def t2s(t: str) -> int:
    s = 0
    for x in str(t).split(":"):
        s = s * 60 + int(x)
    return s


def segments(raw: str):
    out = []
    cur = 0
    for line in raw.splitlines():
        m = re.match(r"\[((?:\d+:)?\d+:\d{2})\]\s*(.*)", line)
        if m:
            cur = t2s(m.group(1))
            line = m.group(2)
        if line.strip():
            out.append((cur, line.strip()))
    return out


def year_words(y: int) -> list[str]:
    UNITS = ["cero", "uno", "dos", "tres", "cuatro", "cinco", "seis", "siete", "ocho", "nueve",
             "diez", "once", "doce", "trece", "catorce", "quince", "dieciseis", "diecisiete",
             "dieciocho", "diecinueve", "veinte", "veintiuno", "veintidos", "veintitres",
             "veinticuatro", "veinticinco", "veintiseis", "veintisiete", "veintiocho", "veintinueve"]
    TENS = {30: "treinta", 40: "cuarenta", 50: "cincuenta", 60: "sesenta", 70: "setenta", 80: "ochenta", 90: "noventa"}
    HUND = {1: "ciento", 2: "doscientos", 3: "trescientos", 4: "cuatrocientos", 5: "quinientos",
            6: "seiscientos", 7: "setecientos", 8: "ochocientos", 9: "novecientos"}

    def nw(n):
        if n < 30:
            return UNITS[n]
        if n < 100:
            t, u = divmod(n, 10)
            return TENS[t * 10] + (" y " + UNITS[u] if u else "")
        h, r = divmod(n, 100)
        return HUND[h] + (" " + nw(r) if r else "")

    if 1900 <= y <= 1999:
        r = y - 1900
        return ["mil novecientos" + (" " + nw(r) if r else "")] + ([nw(r)] if r else [])
    if 2000 <= y <= 2099:
        r = y - 2000
        return ["dos mil" + (" " + nw(r) if r else "")] + ([nw(r)] if 0 < r < 30 else [])
    return []


def classify(it, raw):
    val = str(it["value"])
    m = re.match(r"-?(\d{4})", val)
    year = m.group(1)
    quote = it.get("quote") or ""
    qsecs = None
    mm = re.search(r"&t=(\d+)s", it.get("youtube_url") or "")
    if mm:
        qsecs = int(mm.group(1))
    segs = segments(raw)
    full = norm(raw)
    digits = year in re.findall(r"\b(\d{4})\b", full)
    short = year[-2:]
    short_hit = bool(re.search(rf"\b{short}\b", full))
    words = year_words(int(year))
    word_hit = [w for w in words if w in full]
    month = MESES.get(val[5:7], []) if len(val) >= 7 else []
    month_hit = any(mo in full for mo in month)
    qt = set(toks(quote))
    best = None
    if digits:
        for secs, text in segs:
            nt = norm(text)
            if not re.search(rf"\b{year}\b", nt):
                continue
            tt = set(toks(text))
            overlap = len(qt & tt) / max(1, len(qt))
            mon = 0.15 if any(mo in nt for mo in month) else 0
            prox = 0.15 * max(0, 1 - abs(secs - (qsecs or 0)) / 600)
            score = overlap + mon + prox
            if best is None or score > best[0]:
                best = (score, secs, text)
    if digits:
        kind = "year_in_transcript"
    elif short_hit:
        kind = "two_digit_year"
    elif word_hit:
        kind = "year_in_words"
    else:
        kind = "year_absent"
    return {
        "kind": kind,
        "year": year,
        "short_hit": short_hit,
        "word_hit": word_hit,
        "month_hit": month_hit,
        "candidate": {"t": f"{best[1]//60}:{best[1]%60:02d}", "quote": best[2], "score": round(best[0], 2)} if best else None,
    }


def main():
    q = json.loads((DATA / "review_queue.json").read_text(encoding="utf-8"))
    dates = [i for i in q if i["reason"].startswith("date_year")]
    raws = {}
    out = []
    counts = {}
    for it in dates:
        vid = it["video_id"]
        if vid not in raws:
            raws[vid] = transcript(vid) or ""
        c = classify(it, raws[vid])
        counts[c["kind"]] = counts.get(c["kind"], 0) + 1
        out.append({"item": it, "class": c})
    (OUT / "dates_classified.json").write_text(json.dumps(out, ensure_ascii=False, indent=1), encoding="utf-8")
    print("clases:", counts)
    for c in out:
        it, cl = c["item"], c["class"]
        print(f"[{cl['kind']:<17}] {it['video_id']} {it['field']:<11} {it['value']:<12} cand={cl['candidate']['t'] if cl['candidate'] else '-':>6} {it['quote'][:70]}")


if __name__ == "__main__":
    main()
