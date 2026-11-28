"""Convierte los subtítulos automáticos de YouTube (VTT) en texto con marcas de tiempo.

Los subtítulos automáticos repiten cada línea en varios cues ("rolling captions").
Nos quedamos con cada línea la primera vez que aparece y agrupamos en párrafos de ~30 s,
cada uno con su marca [mm:ss] para poder citar de dónde sale cada dato.
"""
from __future__ import annotations

import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SUBS = ROOT / "transcriptions" / "subs"

CUE_TIME = re.compile(r"^(\d{2}):(\d{2}):(\d{2})\.\d{3}\s+-->")
TAG = re.compile(r"<[^>]+>")
NOISE = re.compile(r"\[(música|music|aplausos|risas)\]", re.I)


def find_vtt(video_id: str) -> Path | None:
    for name in (f"{video_id}.es-orig.vtt", f"{video_id}.es.vtt"):
        p = SUBS / name
        if p.exists():
            return p
    matches = sorted(SUBS.glob(f"{video_id}.*.vtt"))
    return matches[0] if matches else None


def fmt(sec: int) -> str:
    h, rem = divmod(sec, 3600)
    m, s = divmod(rem, 60)
    return f"{h}:{m:02d}:{s:02d}" if h else f"{m:02d}:{s:02d}"


def vtt_to_text(path: Path, paragraph_seconds: int = 30) -> str:
    lines_out: list[tuple[int, str]] = []
    last = None
    t = 0
    for raw in path.read_text(encoding="utf-8", errors="replace").splitlines():
        m = CUE_TIME.match(raw)
        if m:
            t = int(m[1]) * 3600 + int(m[2]) * 60 + int(m[3])
            continue
        if not raw.strip() or raw.startswith(("WEBVTT", "Kind:", "Language:", "NOTE")) or "-->" in raw:
            continue
        text = NOISE.sub("", TAG.sub("", raw)).replace("&nbsp;", " ").strip()
        text = re.sub(r"\s+", " ", text)
        if not text or text == last:
            continue
        last = text
        lines_out.append((t, text))

    paragraphs: list[str] = []
    start, buf = None, []
    for t, text in lines_out:
        if start is None:
            start = t
        if t - start >= paragraph_seconds and buf:
            paragraphs.append(f"[{fmt(start)}] " + " ".join(buf))
            start, buf = t, []
        buf.append(text)
    if buf:
        paragraphs.append(f"[{fmt(start or 0)}] " + " ".join(buf))
    return "\n".join(paragraphs)


def transcript(video_id: str) -> str | None:
    p = find_vtt(video_id)
    return vtt_to_text(p) if p else None


if __name__ == "__main__":
    out = transcript(sys.argv[1])
    print(out if out else f"Sin subtítulos para {sys.argv[1]}")
