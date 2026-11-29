"""Pasa los lugares de cada historia a coordenadas con Nominatim (OpenStreetMap).

Respeta la política de uso de Nominatim: un pedido por segundo, User-Agent propio y caché
permanente en transcriptions/geo.json (cada consulta se hace una sola vez). Prueba del más preciso al
menos preciso: lugar + provincia + país, lugar + país, provincia + país, país.

Uso: python3 transcription-pipeline/geocode.py
"""
import json, time, urllib.parse, urllib.request
from pathlib import Path

from places import geo_queries

ROOT = Path(__file__).resolve().parents[1]
CACHE = ROOT / "transcriptions" / "geo.json"
STORIES = ROOT / "site" / "src" / "data" / "stories.json"
UA = "hi-en-el-tiempo-fan-timeline/1.0 (+https://hi-en-el-tiempo.vercel.app)"

cache = json.loads(CACHE.read_text(encoding="utf-8")) if CACHE.exists() else {}
last = 0.0

def search(q: str):
    global last
    if q in cache:
        return cache[q]
    wait = 1.1 - (time.time() - last)
    if wait > 0:
        time.sleep(wait)
    url = "https://nominatim.openstreetmap.org/search?" + urllib.parse.urlencode({"q": q, "format": "json", "limit": 1, "accept-language": "es"})
    try:
        with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": UA}), timeout=20) as r:
            res = json.load(r)
    except Exception as e:  # error de red: no se guarda, se reintenta en la próxima corrida
        print("error", q, e)
        last = time.time()
        return None
    last = time.time()
    cache[q] = [float(res[0]["lat"]), float(res[0]["lon"])] if res else None
    CACHE.write_text(json.dumps(cache, ensure_ascii=False, indent=0), encoding="utf-8")
    return cache[q]

def main():
    stories = json.loads(STORIES.read_text(encoding="utf-8"))["stories"]
    seen = set()
    for s in stories:
        queries = tuple(q for q, _ in geo_queries(s))
        if not queries or queries in seen:
            continue
        seen.add(queries)
        for q in queries:
            if search(q):
                break
    print(len(cache), "consultas en caché,", sum(1 for v in cache.values() if v), "con resultado")

if __name__ == "__main__":
    main()
