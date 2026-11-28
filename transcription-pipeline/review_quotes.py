#!/usr/bin/env python3
"""Valida citas partidas por [...] contra la transcripción, fragmento por fragmento."""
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


class T:
    def __init__(self, vid):
        self.raw = transcript(vid) or ""
        self.segs = []
        cur = 0
        for line in self.raw.splitlines():
            m = re.match(r"\[((?:\d+:)?\d+:\d{2})\]\s*(.*)", line)
            if m:
                cur = t2s(m.group(1))
                line = m.group(2)
            if line.strip():
                self.segs.append((cur, line.strip()))
        self.flat = norm(" ".join(x for _, x in self.segs))
        self.secs = []
        self.tokens = []
        for sec, text in self.segs:
            for w in norm(text).split():
                self.tokens.append(w)
                self.secs.append(sec)

    def locate_fragment(self, q):
        qt = toks(q)
        if not qt:
            return True, None, 1.0
        qset = set(qt)
        # búsqueda exacta
        qs = " ".join(norm(q).split())
        i = self.flat.find(qs)
        if i >= 0:
            return True, None, 1.0
        need = 0.6 * len(qset)
        W = int(len(qt) * 1.8) + 4
        step = max(1, len(qt) // 3)
        best, bi = 0, 0
        for s in range(0, max(1, len(self.tokens) - 1), step):
            c = len(qset & set(self.tokens[s:s + W]))
            if c > best:
                best, bi = c, s
        ratio = best / max(1, len(qset))
        return best >= need, (self.secs[bi] if self.tokens else None), round(ratio, 2)


def main():
    q = json.loads((DATA / "review_queue.json").read_text(encoding="utf-8"))
    items = [i for i in q if i["reason"] == "quote_not_in_transcript"]
    trs = {}
    for it in items:
        vid = it["video_id"]
        if vid not in trs:
            trs[vid] = T(vid)
        T_ = trs[vid]
        quote = it["quote"]
        frags = [f.strip() for f in re.split(r"\[\.\.\.\]|\[…\]|…|\.\.\.", quote) if f.strip()]
        print("=" * 90)
        print(f"{vid} | {it['field']} | {it['value']!r}")
        for f in frags:
            ok, secs, ratio = T_.locate_fragment(f)
            mark = "OK " if ok else "NO "
            print(f"  {mark} {ratio:>4} {secs if secs is not None else '':>6} | {f[:150]}")
        if not frags:
            print("  (sin fragmentos)")


if __name__ == "__main__":
    main()
