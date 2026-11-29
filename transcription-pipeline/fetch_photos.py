"""Busca en Wikipedia (es) el artículo, resumen y foto de cada persona de la sección Personas.

No se descarga ni se aloja ninguna imagen: solo se guarda la URL de Wikimedia Commons, el autor y la
licencia. Solo imágenes libres (pilicense=free). Las que no corresponden a la persona se anotan a mano
en transcriptions/photos_rejected.json.

Uso: python3 transcription-pipeline/fetch_photos.py
"""
import html, json, re, sys, time, unicodedata, urllib.error, urllib.parse, urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "transcriptions" / "person_photos.json"
UA = "historias-timeline/1.0"
PARTICIPANTS = ROOT / "transcriptions" / "participant_photos.json"


def api_all(host, **params):
    """Como api(), pero devuelve también lo que falta pedir cuando la respuesta no entra en una sola."""
    url = f"https://{host}/w/api.php?" + urllib.parse.urlencode({**params, "action": "query", "format": "json", "formatversion": 2})
    for attempt in range(1, 7):
        time.sleep(2)
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": UA}), timeout=30) as r:
                data = json.load(r)
                return data["query"], data.get("continue", {})
        except urllib.error.HTTPError as err:
            if err.code not in (429, 503) or attempt == 6:
                raise
            # se espera lo que pida el servidor (o cada vez más)
            wait = int(err.headers.get("Retry-After") or 0) or 30 * attempt
            print(f"  Wikipedia pide esperar: {wait} s", flush=True)
            time.sleep(min(wait, 300))


def api(host, **params):
    return api_all(host, **params)[0]


def chunks(items, n):
    return (items[i:i + n] for i in range(0, len(items), n))


def fold(text):
    return "".join(c for c in unicodedata.normalize("NFD", text.lower()) if not unicodedata.combining(c))


def credits(files):
    """Autor y licencia de cada archivo (la atribución es obligatoria en casi todas las licencias libres)."""
    meta = {}
    for group in chunks(sorted(files), 40):
        q = api("commons.wikimedia.org", titles="|".join("File:" + f for f in group), prop="imageinfo",
                iiprop="extmetadata|url", iiextmetadatafilter="Artist|LicenseShortName")
        for page in q["pages"]:
            if "imageinfo" in page:
                info = page["imageinfo"][0]
                ext = info.get("extmetadata", {})
                text = lambda k: " ".join(html.unescape(re.sub(r"<[^>]+>", " ", ext.get(k, {}).get("value", ""))).split())
                meta[page["title"].split(":", 1)[1].replace(" ", "_")] = {"author": text("Artist")[:90], "license": text("LicenseShortName"), "info": info["descriptionurl"]}
    return meta


def participants():
    """Caras de quienes participan en una sola historia.

    Acá el nombre solo no alcanza: un homónimo pondría la cara de un desconocido al lado de un crimen. Una foto
    se acepta únicamente si el artículo nombra a otra persona de esa misma historia. Si no, quedan las iniciales.
    """
    data = json.loads((ROOT / "site/src/data/stories.json").read_text(encoding="utf-8"))
    done = json.loads(PARTICIPANTS.read_text(encoding="utf-8")) if PARTICIPANTS.exists() else {"found": {}, "checked": []}
    shared = {p["key"] for p in data["people"]}
    cast = {}  # clave -> (nombre, nombres de quienes comparten historia con esa persona)
    for s in data["stories"]:
        for p in s["people"]:
            key = p.get("key")
            if not key or key in shared or len(p["name"].split()) < 2 or key in done["checked"]:
                continue
            others = {o["name"] for o in s["people"] if o.get("key") != key and len(o["name"].split()) >= 2}
            cast.setdefault(key, (p["name"], set()))[1].update(others)
    print(len(cast), "participantes por revisar", flush=True)
    def keep():
        PARTICIPANTS.write_text(json.dumps(done, ensure_ascii=False, indent=1), encoding="utf-8")

    searched = set(done.setdefault("searched", []))
    queue = done.setdefault("candidates", {})  # clave -> artículo con foto, todavía sin comprobar
    pending = [item for item in cast.items() if item[0] not in searched]
    for n, group in enumerate(chunks(pending, 40), 1):
        q = api("es.wikipedia.org", titles="|".join(name for _, (name, _o) in group), redirects=1, prop="pageimages|description|pageprops",
                piprop="thumbnail|name", pithumbsize=330, pilicense="free", pilimit=50, ppprop="disambiguation")
        alias = {x["from"]: x["to"] for k in ("normalized", "redirects") for x in q.get(k, [])}
        pages = {p["title"]: p for p in q["pages"]}
        for key, (name, others) in group:
            title = name
            for _ in range(3):
                title = alias.get(title, title)
            page = pages.get(title)
            if page and not page.get("missing") and "disambiguation" not in page.get("pageprops", {}) and "thumbnail" in page and others:
                queue[key] = {"title": title, "desc": page.get("description", ""), "src": page["thumbnail"]["source"], "file": page.get("pageimage", "")}
        searched.update(key for key, _ in group)
        done["searched"] = sorted(searched)
        if n % 5 == 0:
            keep()
        if n % 20 == 0:
            print(f"  {n * 40} nombres mirados · {len(queue)} con artículo y foto", flush=True)
    keep()
    candidates = [(key, cast[key][0], cast[key][1], c["title"], c) for key, c in queue.items() if key in cast]
    print(len(candidates), "candidatos; se comprueba el artículo de cada uno", flush=True)
    accepted = done.setdefault("unlicensed", {})  # confirmadas, a la espera de autor y licencia
    for n, group in enumerate(chunks(candidates, 20), 1):
        # el texto de 20 artículos en una sola consulta, para no abusar de Wikipedia
        texts, more = {}, {}
        while True:
            q, more = api_all("es.wikipedia.org", titles="|".join(sorted({c[3] for c in group})), prop="revisions",
                              rvprop="content", rvslots="main", **more)
            for page_data in q["pages"]:
                if page_data.get("revisions"):
                    texts[page_data["title"]] = fold(page_data["revisions"][0]["slots"]["main"]["content"])
            if not more:
                break
        for key, name, others, title, page in group:
            if title not in texts:
                continue
            # el artículo tiene que ser sobre esa persona (no sobre el caso ni sobre otra cosa con enlace)
            if fold(name.split()[-1]) in fold(title):
                proof = sorted(o for o in others if fold(o) in texts[title] and fold(o) not in fold(title) and fold(name) not in fold(o))
                if proof:
                    accepted[key] = {"name": name, "page": title, "desc": page.get("desc", ""),
                                     "src": page["src"], "file": page["file"], "proof": proof[:3]}
            queue.pop(key, None)
            done["checked"] = sorted(set(done["checked"]) | {key})
        keep()
        print(f"  {min(n * 20, len(candidates))}/{len(candidates)} · {len(accepted)} confirmadas", flush=True)
    meta = credits({v["file"] for v in accepted.values()})
    for key, v in accepted.items():
        if v["file"] in meta:  # sin datos de licencia no se muestra
            done["found"][key] = {**v, **meta[v["file"]]}
    done["checked"] = sorted(set(done["checked"]) | set(cast))
    for temp in ("searched", "candidates", "unlicensed"):
        done.pop(temp, None)
    PARTICIPANTS.write_text(json.dumps(done, ensure_ascii=False, indent=1), encoding="utf-8")
    review = ROOT / "transcriptions" / "participant_photos_reviewed.json"
    seen = json.loads(review.read_text(encoding="utf-8")) if review.exists() else {}
    pending = sorted(set(done["found"]) - set(seen.get("approved", [])) - set(seen.get("rejected", {})))
    print(len(done["found"]), "caras confirmadas en total", flush=True)
    if pending:
        print(f"{len(pending)} sin revisar (no se publican): miralas y sumalas a approved o rejected en {review.name}")
        for key in pending:
            print(f"  {key}: {done['found'][key]['src']}")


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
    if "--participantes" in sys.argv:
        participants()
    else:
        main()
        participants()
