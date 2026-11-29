"""Baja la descripción pública de cada video: de ahí salen las fuentes que lista el canal.

Guarda transcriptions/descriptions/<id>.txt, los títulos que YouTube muestra para los links a otros videos
(transcriptions/description_titles.json) y los videos que no se pudieron leer, con el motivo
(transcriptions/description_failed.json). Solo pide los que faltan, así que se puede volver a correr.
"""
from __future__ import annotations

import json
import re
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "transcriptions"
OUT = DATA / "descriptions"
TITLES = DATA / "description_titles.json"
FAILED = DATA / "description_failed.json"
STORIES = ROOT / "site" / "src" / "data" / "stories.json"
HEADERS = {"User-Agent": "Mozilla/5.0 (compatible; historias-timeline/1.0)", "Accept-Language": "es-AR,es;q=0.9", "Cookie": "SOCS=CAI"}


def load(path: Path) -> dict:
    return json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}


def save(path: Path, data: dict) -> None:
    path.write_text(json.dumps(data, ensure_ascii=False, indent=1, sort_keys=True) + "\n", encoding="utf-8")


def page_object(html: str, name: str) -> dict:
    m = re.search(name + r"\s*=\s*\{", html)
    return json.JSONDecoder().raw_decode(html[m.end() - 1:])[0] if m else {}


def find(obj, key):
    if isinstance(obj, dict):
        if key in obj:
            yield obj[key]
        for value in obj.values():
            yield from find(value, key)
    elif isinstance(obj, list):
        for value in obj:
            yield from find(value, key)


def link_titles(data: dict) -> dict[str, str]:
    """{id de video: título que muestra YouTube} para los links a otros videos que hay en la descripción."""
    described = next(find(data, "attributedDescription"), None)
    if not described:
        return {}
    # las posiciones vienen contadas en UTF-16
    raw = described.get("content", "").encode("utf-16-le")
    out = {}
    for run in described.get("commandRuns", []):
        start, length = run.get("startIndex", 0), run.get("length", 0)
        text = raw[start * 2:(start + length) * 2].decode("utf-16-le", "replace")
        text = re.sub(r"\s+", " ", text.replace("•", " ")).strip(" /")
        url = next(find(run, "url"), "")
        m = re.match(r"/(?:watch\?v=|shorts/)([\w-]{11})", str(url))
        if m and text and text.lower() != "video" and not text.startswith(("http", "@")):
            out[m[1]] = text
    return out


def fetch(video_id: str) -> tuple[str, dict[str, str]]:
    req = urllib.request.Request(f"https://www.youtube.com/watch?v={video_id}&hl=es", headers=HEADERS)
    html = urllib.request.urlopen(req, timeout=30).read().decode("utf-8", "replace")
    player = page_object(html, "ytInitialPlayerResponse")
    description = player.get("videoDetails", {}).get("shortDescription")
    if description is None:
        status = player.get("playabilityStatus", {})
        raise LookupError(status.get("reason") or status.get("status") or "la página no trajo la descripción")
    return description, link_titles(page_object(html, "ytInitialData"))


def main() -> int:
    OUT.mkdir(exist_ok=True)
    ids = [s["id"] for s in json.loads(STORIES.read_text(encoding="utf-8"))["stories"]]
    titles, failed = load(TITLES), load(FAILED)
    todo = [i for i in ids if not (OUT / f"{i}.txt").exists() or i not in titles]
    print(f"{len(todo)} descripciones por bajar ({len(ids) - len(todo)} ya guardadas)", flush=True)
    streak = 0
    for n, video_id in enumerate(todo, 1):
        try:
            description, found = fetch(video_id)
            (OUT / f"{video_id}.txt").write_text(description + "\n", encoding="utf-8")
            titles[video_id] = found
            failed.pop(video_id, None)
            streak = 0
        except LookupError as err:  # el video existe pero no deja leer su descripción
            failed[video_id] = str(err)
            streak += 1
        except (urllib.error.URLError, TimeoutError, ValueError) as err:
            failed[video_id] = f"{type(err).__name__}: {err}"
            streak += 1
            if getattr(err, "code", None) == 429:
                streak = 99
        if n % 20 == 0 or n == len(todo):
            save(TITLES, titles)
            save(FAILED, failed)
            print(f"{n}/{len(todo)} · sin leer: {len(failed)}", flush=True)
        if streak >= 8:
            print("Muchos errores seguidos: corto acá. Volvé a correr más tarde.", flush=True)
            break
        time.sleep(1.2)
    save(TITLES, titles)
    save(FAILED, failed)
    print(f"listo: {sum((OUT / f'{i}.txt').exists() for i in ids)} de {len(ids)} con descripción")
    return 0


if __name__ == "__main__":
    sys.exit(main())
