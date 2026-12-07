"""Baja la fecha de publicación de cada video (Google la exige en los datos estructurados del video).

Guarda transcriptions/upload_dates.json {id: fecha ISO 8601}. Solo pide las que faltan, así que se puede volver a correr.
"""
from __future__ import annotations

import json
import sys
import time
import urllib.error
import urllib.request

from fetch_descriptions import DATA, HEADERS, STORIES, load, page_object, save

OUT = DATA / "upload_dates.json"


def fetch(video_id: str) -> str:
    req = urllib.request.Request(f"https://www.youtube.com/watch?v={video_id}&hl=es", headers=HEADERS)
    html = urllib.request.urlopen(req, timeout=30).read().decode("utf-8", "replace")
    player = page_object(html, "ytInitialPlayerResponse")
    micro = player.get("microformat", {}).get("playerMicroformatRenderer", {})
    date = micro.get("uploadDate") or micro.get("publishDate")
    if not date:
        status = player.get("playabilityStatus", {})
        raise LookupError(status.get("reason") or status.get("status") or "la página no trajo la fecha")
    return date


def main() -> int:
    ids = [s["id"] for s in json.loads(STORIES.read_text(encoding="utf-8"))["stories"]]
    dates = load(OUT)
    todo = [i for i in ids if i not in dates]
    print(f"{len(todo)} fechas por bajar ({len(ids) - len(todo)} ya guardadas)", flush=True)
    streak = failed = 0
    for n, video_id in enumerate(todo, 1):
        try:
            dates[video_id] = fetch(video_id)
            streak = 0
        except (LookupError, urllib.error.URLError, TimeoutError, ValueError) as err:
            print(f"sin fecha {video_id}: {err}", flush=True)
            failed += 1
            streak = 99 if getattr(err, "code", None) == 429 else streak + 1
        if n % 20 == 0 or n == len(todo):
            save(OUT, dates)
            print(f"{n}/{len(todo)} · sin leer: {failed}", flush=True)
        if streak >= 8:
            print("Muchos errores seguidos: corto acá. Volvé a correr más tarde.", flush=True)
            break
        time.sleep(1.2)
    save(OUT, dates)
    print(f"listo: {sum(i in dates for i in ids)} de {len(ids)} con fecha")
    return 0


if __name__ == "__main__":
    sys.exit(main())
