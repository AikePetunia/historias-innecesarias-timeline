"""Comprueba qué es cada punto que figura como lugar específico.

La caché vieja (geo.json) solo guarda coordenadas: con eso no se sabe si el punto es un edificio, una ciudad,
un estado entero o algo de otro país. Acá se vuelve a preguntar a Nominatim (OpenStreetMap) y se guarda el
tipo, el tamaño y el país de la respuesta en transcriptions/geo_detail.json.

Respeta la política de uso: un pedido por segundo y cada consulta se hace una sola vez. Solo se envía el nombre del lugar.

Uso: python3 transcription-pipeline/verify_places.py   (después: build_site_data.py)
"""
import json, time, urllib.parse, urllib.request
from pathlib import Path

from places import geo_queries

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "transcriptions"
OUT = DATA / "geo_detail.json"
STORIES = ROOT / "site" / "src" / "data" / "stories.json"
UA = "historias-timeline-geocoder/1.0"


def lookup(q: str):
    url = "https://nominatim.openstreetmap.org/search?" + urllib.parse.urlencode(
        {"q": q, "format": "jsonv2", "limit": 1, "addressdetails": 1, "accept-language": "es"})
    with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": UA}), timeout=25) as r:
        res = json.load(r)
    if not res:
        return None
    x = res[0]
    return {"lat": float(x["lat"]), "lon": float(x["lon"]), "type": x.get("addresstype") or x.get("type"),
            "bbox": [float(v) for v in x["boundingbox"]],  # sur, norte, oeste, este
            "cc": (x.get("address") or {}).get("country_code", ""), "name": x.get("display_name", "")}


def main():
    stories = json.loads(STORIES.read_text(encoding="utf-8"))["stories"]
    geo = json.loads((DATA / "geo.json").read_text(encoding="utf-8"))
    detail = json.loads(OUT.read_text(encoding="utf-8")) if OUT.exists() else {}
    # de cada historia, la consulta por lugar que había dado resultado
    wanted = []
    for s in stories:
        q = next((q for q, level in geo_queries(s) if level == "lugar" and geo.get(q)), None)
        if q and q not in detail and q not in wanted:
            wanted.append(q)
    print(f"{len(wanted)} consultas por hacer ({len(detail)} ya guardadas)", flush=True)
    errors = 0
    for i, q in enumerate(wanted, 1):
        try:
            detail[q] = lookup(q)
            errors = 0
        except Exception as e:  # no se guarda: se reintenta en la próxima corrida
            print("error", q, e, flush=True)
            errors += 1
            if errors >= 4:  # el servicio no responde o nos está limitando: se corta, no se insiste
                raise SystemExit("demasiados errores seguidos; se corta")
        OUT.write_text(json.dumps(detail, ensure_ascii=False, indent=0), encoding="utf-8")
        if i % 25 == 0:
            print(f"  {i}/{len(wanted)}", flush=True)
        time.sleep(1.2)
    print("listo:", len(detail), "guardadas", flush=True)


if __name__ == "__main__":
    main()
