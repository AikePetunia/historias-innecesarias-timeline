"""Busca en Wikipedia (es) el artículo, resumen y foto de cada persona de la sección Personas.

No se descarga ni se aloja ninguna imagen: solo se guarda la URL de Wikimedia Commons, el autor y la
licencia. Solo imágenes libres (pilicense=free). Las que no corresponden a la persona se anotan a mano
en transcriptions/photos_rejected.json.

Uso: python3 transcription-pipeline/fetch_photos.py
"""
import html, json, re, time, urllib.parse, urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "transcriptions" / "person_photos.json"
UA = "hi-en-el-tiempo-fan-timeline/1.0 (+https://hi-en-el-tiempo.vercel.app)"


def api(host, **params):
    url = f"https://{host}/w/api.php?" + urllib.parse.urlencode({**params, "action": "query", "format": "json", "formatversion": 2})
    time.sleep(1)
    with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": UA}), timeout=30) as r:
        return json.load(r)["query"]


def chunks(items, n):
    return (items[i:i + n] for i in range(0, len(items), n))


def main():
    people = json.loads((ROOT / "site/src/data/stories.json").read_text(encoding="utf-8"))["people"]
    found = {}
    for group in chunks(people, 40):
        q = api("es.wikipedia.org", titles="|".join(p["name"] for p in group), redirects=1, prop="pageimages|description|pageprops",
                piprop="thumbnail|name", pithumbsize=330, pilicense="free", pilimit=50, ppprop="disambiguation")
        alias = {x["from"]: x["to"] for k in ("normalized", "redirects") for x in q.get(k, [])}
        pages = {p["title"]: p for p in q["pages"]}
        for p in group:
            title = p["name"]
            for _ in range(3):
                title = alias.get(title, title)
            page = pages.get(title)
            if not page or page.get("missing") or "disambiguation" in page.get("pageprops", {}):
                continue
            found[p["key"]] = {"name": p["name"], "page": title, "desc": page.get("description", ""),
                               "src": page.get("thumbnail", {}).get("source", ""), "file": page.get("pageimage", "") if "thumbnail" in page else ""}
    # autor y licencia de cada archivo (la atribución es obligatoria en casi todas las licencias libres)
    meta = {}
    files = sorted({v["file"] for v in found.values() if v["file"]})
    for group in chunks(files, 40):
        q = api("commons.wikimedia.org", titles="|".join("File:" + f for f in group), prop="imageinfo",
                iiprop="extmetadata|url", iiextmetadatafilter="Artist|LicenseShortName")
        for page in q["pages"]:
            if "imageinfo" in page:
                info = page["imageinfo"][0]
                ext = info.get("extmetadata", {})
                text = lambda k: " ".join(html.unescape(re.sub(r"<[^>]+>", " ", ext.get(k, {}).get("value", ""))).split())
                meta[page["title"].split(":", 1)[1].replace(" ", "_")] = {"author": text("Artist")[:90], "license": text("LicenseShortName"), "info": info["descriptionurl"]}
    # sin datos de licencia no se muestra la foto, pero el artículo se conserva
    out = {k: {**v, **meta.get(v["file"], {"author": "", "license": "", "info": "", "src": ""})} for k, v in found.items()}
    # resumen: las primeras oraciones de la introducción (texto CC BY-SA, se muestra con link al artículo)
    for group in chunks(sorted({v["page"] for v in out.values()}), 20):
        q = api("es.wikipedia.org", titles="|".join(group), prop="extracts", exintro=1, explaintext=1, exsentences=3, exlimit=20)
        texts = {p["title"]: " ".join(p.get("extract", "").split()) for p in q["pages"]}
        for v in out.values():
            if v["page"] in texts:
                v["extract"] = texts[v["page"]]
    OUT.write_text(json.dumps(out, ensure_ascii=False, indent=1), encoding="utf-8")
    print(len(out), "con artículo y", sum(1 for v in out.values() if v["src"]), "con foto, de", len(people), "personas")


if __name__ == "__main__":
    main()
