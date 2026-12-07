"""Junta las extracciones, los datos manuales y las conexiones curadas en un solo JSON para el sitio.

Entrada:
  transcriptions/videos.tsv          lista del canal (id, título, duración), más nuevo primero
  transcriptions/extracted/*.json    salida de extract.py
  transcriptions/manual.json         historias cargadas a mano (videos sin transcripción)
  transcriptions/connections.json    conexiones revisadas, con su porqué
  transcriptions/members_only.txt    videos exclusivos para miembros (no se incluyen)
  transcriptions/age_restricted.txt  videos con restricción de edad en YouTube (se publican con aviso)
  transcriptions/excluded.txt        videos que se sacan a mano (un ID por línea)
  transcriptions/published.txt       si existe, solo se publican estos videos (los revisados)
Salida:
  site/src/data/stories.json
"""
from __future__ import annotations

import csv
import functools
import json
import re
import time
import unicodedata
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "transcriptions"
OUT = ROOT / "site" / "src" / "data" / "stories.json"

MONTHS = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"]

AGE_RESTRICTED = (
    set((DATA / "age_restricted.txt").read_text(encoding="utf-8").split())
    if (DATA / "age_restricted.txt").exists()
    else set()
)


def slugify(text: str) -> str:
    text = unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode()
    text = re.sub(r"[^a-zA-Z0-9]+", "-", text).strip("-").lower()
    return text[:70].rstrip("-") or "historia"


COUNTRIES = {
    "argentina": "AR", "estados unidos": "US", "ee. uu.": "US", "eeuu": "US", "usa": "US", "españa": "ES", "méxico": "MX",
    "mexico": "MX", "chile": "CL", "uruguay": "UY", "paraguay": "PY", "brasil": "BR", "bolivia": "BO", "perú": "PE", "peru": "PE",
    "colombia": "CO", "venezuela": "VE", "ecuador": "EC", "cuba": "CU", "reino unido": "GB", "inglaterra": "GB", "irlanda": "IE",
    "francia": "FR", "alemania": "DE", "italia": "IT", "portugal": "PT", "países bajos": "NL", "bélgica": "BE", "suiza": "CH",
    "austria": "AT", "suecia": "SE", "noruega": "NO", "finlandia": "FI", "dinamarca": "DK", "polonia": "PL", "rusia": "RU",
    "ucrania": "UA", "bosnia y herzegovina": "BA", "serbia": "RS", "grecia": "GR", "turquía": "TR", "israel": "IL", "líbano": "LB",
    "libano": "LB", "irán": "IR", "irak": "IQ", "siria": "SY", "afganistán": "AF", "india": "IN", "china": "CN", "japón": "JP",
    "japon": "JP", "corea del sur": "KR", "corea del norte": "KP", "filipinas": "PH", "indonesia": "ID", "tailandia": "TH",
    "australia": "AU", "nueva zelanda": "NZ", "canadá": "CA", "canada": "CA", "sudáfrica": "ZA", "egipto": "EG", "nigeria": "NG",
    "rwanda": "RW", "ruanda": "RW", "kenia": "KE", "unión soviética": "RU", "urss": "RU", "antártida": "AQ",
}


def flag(code: str | None) -> str:
    return "".join(chr(0x1F1E6 + ord(c) - 65) for c in code) if code and len(code) == 2 else ""


# Links de la descripción que son del propio canal (donaciones, sus redes, sus shows): nunca son fuentes.
OWN = ("cafecito.app", "paypal.", "patreon.com", "mercadopago", "damiankuc", "dkuc", "damikuc", "raco.crea", "racocrea",
       "quierostandup", "youtube.com/channel/ucogbpbxyq28ce4g2tab6lrq", "historias.innecesarias", "historiasinnecesarias")
# Publicidad que aparece en descripciones puntuales (referidos, auspiciantes, tiendas, formularios). Revisados a mano.
ADS = ("brave.com/ped457", "paxful.com", "bit.ly/venex", "centroficinasrl.com", "poppularshop.com", "elgatoylacaja.com/tienda",
       "abrecultura.com", "docs.google.com/forms", "peu.net/cuchillos", "//cine.ar")
OWN += ADS
# Sin un apartado de fuentes no se sabe para qué está cada link: además se descartan los de redes.
NOT_SOURCES = OWN + ("instagram.com", "twitter.com", "x.com/", "tiktok.com", "facebook.com", "spotify.com", "discord.",
                     "linktr.ee", "youtube.com/@", "youtube.com/c/", "youtube.com/channel", "twitch.tv")
URL = re.compile(r"https?://[^\s)\]>\"']+")
# «Fuentes:» solo en su renglón (no «Fuente logo: ...», que es el crédito de una tipografía)
SOURCES_HEAD = re.compile(r"^[^\w\n]*(?:fuentes?(?: principales| consultadas| adicionales)?|bibliograf[ií]a|referencias)[^\w\n]*$", re.I | re.M)
YOUTUBE_ID = re.compile(r"(?:youtu\.be/|youtube\.com/(?:watch\?(?:[^ ]*&)?v=|shorts/|embed/|live/))([\w-]{11})")


def description_path(video_id: str):
    return DATA / "descriptions" / f"{video_id}.txt"


@functools.cache
def description_titles() -> dict:
    """Nombres con los que YouTube muestra los links a otros videos (transcription-pipeline/fetch_descriptions.py)."""
    p = DATA / "description_titles.json"
    return json.loads(p.read_text(encoding="utf-8")) if p.exists() else {}


@functools.cache
def channel_videos() -> frozenset:
    """Videos del canal de los que hay descripción."""
    return frozenset(p.stem for p in (DATA / "descriptions").glob("*.txt"))


def sources_of(video_id: str) -> list[dict]:
    p = description_path(video_id)
    if not p.exists():
        return []
    text = p.read_text(encoding="utf-8", errors="replace")
    head = SOURCES_HEAD.search(text)
    skip = OWN if head else NOT_SOURCES
    titles = description_titles().get(video_id, {})
    out, seen = [], set()
    for url in URL.findall(text[head.end():] if head else text):
        url = re.sub(r"[?&]ab_channel=[^&]*", "", url.rstrip(".,;:"))
        video = YOUTUBE_ID.search(url)
        key = video[1] if video else url.rstrip("/")
        # fuera de un apartado de fuentes, un video del propio canal es un «mirá también»
        promo = video and (video[1] == video_id or (not head and video[1] in channel_videos()))
        if any(x in url.lower() for x in skip) or key in seen or len(url.split("/")) < 3 or promo:
            continue
        seen.add(key)
        entry = {"url": url, "site": re.sub(r"^www\.", "", url.split("/")[2])}
        if video and titles.get(video[1]):
            entry["title"] = titles[video[1]]
        out.append(entry)
    return out


from places import classify, geo_queries

ACRONYMS = {"GTA", "DANA", "WD-40", "ONU", "FBI", "CIA", "KGB", "EEUU", "USA", "AFA", "YPF", "GEOF", "SIDE", "AMIA", "ESMA", "OVNI", "OVNIS", "DC-10", "NASA", "ISIS", "IRA", "ETA", "II", "III", "XX", "XIX", "TV", "DJ", "MH370"}


def literal_title(video_title: str) -> str:
    """Título del video tal cual, sin el nombre del canal, sin la bajada y sin mayúsculas de énfasis."""
    t = re.sub(r"^\s*historias innecesarias\s*[:\-–|]\s*", "", video_title, flags=re.I)
    t = re.sub(r"\s*\([^()]*\)\s*$", "", t)  # solo un paréntesis final, no uno en el medio
    t = re.split(r"\s+[–—-]\s+", t)[0].strip()
    words = []
    for w in t.split():
        core = re.sub(r"[^\wÁÉÍÓÚÑÜ-]", "", w)
        if core.isupper() and len(core) > 1 and core not in ACRONYMS:
            w = w.lower()
        words.append(w)
    t = " ".join(words)
    return t[:1].upper() + t[1:] if t else video_title


# YouTube no publica por qué restringe un video por edad: estimamos el motivo por el tema del resumen.
AGE_REASONS = [
    ("violencia explícita", ("asesin", "mató", "matar", "balazo", "disparo", "golpiza", "tortur", "mutil", "tijera", "apuñal", "descuartiz", "masacre")),
    ("contenido sexual o abuso", ("abuso sexual", "sexo", "sexual", "violaci", "pedofil", "prostitu")),
    ("suicidio o muerte asistida", ("suicid", "eutanasia", "muerte digna")),
    ("drogas", ("droga", "cocaína", "opio", "fentanilo", "heroína", "narco")),
    ("muertes o cadáveres", ("cadáver", "cuerpos", "muertos", "restos", "murió", "mueren")),
    ("accidentes con víctimas", ("choque", "accidente", "impactó", "descarril")),
    ("guerra, ejecuciones o nazismo", ("nazi", "genocid", "holocausto", "ejecut", "ahorc", "fusil")),
]


def age_reasons(s: dict) -> list[str]:
    text = f"{s.get('title', '')} {s.get('subtitle', '')} {s.get('summary', '')}".lower()
    found = [label for label, words in AGE_REASONS if any(w in text for w in words)]
    return found[:3] or ["temas sensibles"]


def person_key(name: str) -> str:
    """Clave para unificar a la misma persona entre videos: sin tildes, apodos ni signos."""
    n = unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode().lower()
    n = re.sub(r"[\"«»“”].*?[\"«»“”]", " ", n)
    n = re.sub(r"[^a-z ]", " ", n)
    return " ".join(n.split())


COMMON_SURNAMES = {"martinez", "gomez", "garcia", "rodriguez", "lopez", "gonzalez", "fernandez", "perez", "sanchez", "romero",
                   "diaz", "alvarez", "torres", "ruiz", "ramirez", "flores", "acosta", "benitez", "medina", "herrera", "suarez",
                   "aguirre", "gimenez", "gutierrez", "pereyra", "molina", "silva", "castro", "rojas", "ortiz", "nunez", "luna",
                   "juarez", "cabrera", "rios", "morales", "godoy", "moreno", "ferreyra", "dominguez", "carrizo", "peralta",
                   "castillo", "ledesma", "quiroga", "vega", "vera", "munoz", "ojeda", "ponce", "villalba", "cardozo", "navarro",
                   "coronel", "vazquez", "ramos", "sosa", "smith", "johnson", "williams", "brown", "jones", "miller", "davis"}


NO_MERGE = set(json.loads((DATA / "tags.json").read_text(encoding="utf-8")).get("no_unificar", [])) if (DATA / "tags.json").exists() else set()


def linkable(key: str, is_mention: bool) -> bool:
    """¿Se puede asumir que un nombre igual en otro video es la misma persona?

    Las figuras públicas (mencionadas de pasada) sí. Un nombre de pila solo, o "nombre + apellido muy común"
    de una persona privada, probablemente sea otra persona (ej. dos "Carlos Martínez").
    """
    parts = key.split()
    if key in NO_MERGE:
        return False
    if is_mention:
        return True
    if len(parts) < 2:
        return False
    return not (len(parts) == 2 and parts[-1] in COMMON_SURNAMES)


def date_text(value: str, precision: str) -> str:
    if not value or precision == "ninguna":
        return ""
    parts = [int(x) for x in value.split("-")]
    y = parts[0]
    if precision == "decada":
        return f"década de {y // 10 * 10}"
    if precision == "aproximada":
        return f"hacia {y}"
    if len(parts) >= 3 and precision == "dia":
        return f"{parts[2]} {MONTHS[parts[1] - 1]} {y}"
    if len(parts) >= 2 and precision in ("dia", "mes"):
        return f"{MONTHS[parts[1] - 1]} {y}"
    return str(y)


def country_of(place: dict) -> tuple[str, str]:
    name = (place.get("country") or "").strip()
    return name, COUNTRIES.get(name.lower(), "")


def region_of(place: dict) -> str:
    country = (place.get("country") or "").strip().lower()
    region = (place.get("region") or "").strip()
    if country not in ("argentina", "ar"):
        return ""
    if region.lower() in ("caba", "ciudad de buenos aires", "ciudad autónoma de buenos aires", "capital federal"):
        return "CABA"
    if region.lower() in ("buenos aires", "provincia de buenos aires"):
        return "Provincia de Buenos Aires"
    return region


# Curiosidades cortas que explican un tema sin contar una historia (ej. "Cómo tragar una espada").
# Los videos por debajo de esta duración se descartan enteros: no alcanzan para una historia.
SHORT_TOPIC_SECONDS = 240


def from_extracted(rec: dict, duration: int) -> dict | None:
    d, m = rec["data"], rec["meta"]
    if duration and duration < SHORT_TOPIC_SECONDS:
        return None
    main = next((p for p in d["places"] if p["main"]), d["places"][0] if d["places"] else None)
    start, end = d["start"], d["end"]
    has_start = bool(start["value"]) and start["precision"] != "ninguna"
    has_end = bool(end["value"]) and end["precision"] != "ninguna" and has_start
    film = next((f["value"] for f in d["facts"] if f["type"] == "pelicula"), None)
    country, code = country_of(main) if main else ("", "")
    return {
        "id": m["video_id"],
        "title": literal_title(m["video_title"]),
        "subtitle": d["title"],
        "videoTitle": m["video_title"],
        "country": country,
        "countryCode": code,
        "flag": flag(code),
        "status": d.get("status", "no_aplica"),
        "statusNote": d.get("status_note", ""),
        "mentioned": [{"name": p["name"], "role": p["context"]} for p in d.get("mentioned_people", [])],
        "sources": sources_of(m["video_id"]), "sourcesRead": description_path(m["video_id"]).exists(),
        "cat": d["category"],
        "kind": d["kind"],
        "start": start["value"] if has_start else None,
        "precision": start["precision"],
        "dateText": date_text(start["value"], start["precision"]) if has_start else "",
        "end": end["value"] if has_end else None,
        "endText": (f"{d.get('end_label') or 'cierre'}, {date_text(end['value'], end['precision'])}" if has_end else ""),
        "place": main["name"] if main else None,
        "region": region_of(main) if main else "",
        "people": [{"name": p["name"], "role": p["role"]} for p in d["people"]],
        "summary": d["summary"],
        "quote": start["evidence"]["quote"] if has_start else None,
        "quoteT": start["evidence"]["t"] if has_start else None,
        "film": film,
        "facts": [{"type": f["type"], "value": f["value"]} for f in d["facts"]],
        "doubts": d["doubts"],
        "reviewed": False,
        "ageRestricted": m["video_id"] in AGE_RESTRICTED,
    }


def main() -> None:
    with (DATA / "videos.tsv").open(encoding="utf-8") as f:
        videos = [r for r in csv.reader(f, delimiter="\t") if r]
    order = {r[0]: i for i, r in enumerate(videos)}
    members = set((DATA / "members_only.txt").read_text().split()) if (DATA / "members_only.txt").exists() else set()

    stories: dict[str, dict] = {}
    duration = {r[0]: int(r[2] or 0) for r in videos}
    excluded = set((DATA / "excluded.txt").read_text().split()) if (DATA / "excluded.txt").exists() else set()
    published = set((DATA / "published.txt").read_text().split()) if (DATA / "published.txt").exists() else None
    for p in sorted((DATA / "extracted").glob("*.json")):
        if p.stem in excluded or (published is not None and p.stem not in published):
            continue
        s = from_extracted(json.loads(p.read_text(encoding="utf-8")), duration.get(p.stem, 0))
        if s:
            stories[s["id"]] = s

    manual = json.loads((DATA / "manual.json").read_text(encoding="utf-8")) if (DATA / "manual.json").exists() else {}
    for vid, s in manual.items():
        title = next((r[1] for r in videos if r[0] == vid), s["title"])
        stories[vid] = {
            "id": vid, "title": literal_title(title), "subtitle": s["title"], "videoTitle": title, "cat": s["cat"], "kind": "hecho",
            "country": "Argentina", "countryCode": "AR", "flag": flag("AR"), "status": s.get("status", "no_aplica"),
            "statusNote": s.get("statusNote", ""), "mentioned": [], "sources": sources_of(vid), "sourcesRead": description_path(vid).exists(),
            "start": s.get("start"), "precision": s.get("precision", "dia"),
            "dateText": date_text(s.get("start", ""), s.get("precision", "dia")),
            "end": None, "endText": "", "place": s.get("place"), "region": s.get("region", ""),
            "people": s.get("people", []), "summary": s["summary"], "quote": None, "quoteT": None,
            "film": None, "facts": [], "doubts": "", "reviewed": True,
            "verify": s.get("verify", False), "verifyNote": s.get("verifyNote", ""),
            "ageRestricted": vid in AGE_RESTRICTED,
        }

    # Coordenadas (de geocode.py) y qué tan precisas son. Un punto solo cuenta como «lugar» o «zona» si
    # verify_places.py comprobó su tipo, tamaño y país; sin esa comprobación no va al mapa.
    geo = json.loads((DATA / "geo.json").read_text(encoding="utf-8")) if (DATA / "geo.json").exists() else {}
    detail = json.loads((DATA / "geo_detail.json").read_text(encoding="utf-8")) if (DATA / "geo_detail.json").exists() else {}
    # coincidencias revisadas a mano que ninguna regla detecta: {consulta: motivo}
    rejected = json.loads((DATA / "geo_rejected.json").read_text(encoding="utf-8")) if (DATA / "geo_rejected.json").exists() else {}
    for s in stories.values():
        s["geo"] = None
        for q, level in geo_queries(s):
            if level == "lugar":
                found = None if q in rejected else detail.get(q)
                checked = classify(found, s.get("countryCode", ""), s.get("place") or "")
                if checked in ("lugar", "zona"):
                    s["geo"] = [round(found["lat"], 4), round(found["lon"], 4), checked]
                    break
            elif geo.get(q):
                s["geo"] = [round(geo[q][0], 4), round(geo[q][1], 4), level]
                break
    uploaded_path = DATA / "upload_dates.json"  # de fetch_dates.py
    uploaded = json.loads(uploaded_path.read_text(encoding="utf-8")) if uploaded_path.exists() else {}
    for s in stories.values():  # duración y fecha de publicación del video, para los datos estructurados (SEO)
        s["duration"] = duration.get(s["id"], 0)
        s["uploaded"] = uploaded.get(s["id"], "")
    for s in stories.values():  # la bajada solo si agrega algo al título literal
        if person_key(s.get("subtitle", "")) == person_key(s["title"]):
            s["subtitle"] = ""

    for s in stories.values():
        s["ageReasons"] = age_reasons(s) if s.get("ageRestricted") else []

    used: set[str] = set()
    for s in sorted(stories.values(), key=lambda s: order.get(s["id"], 0), reverse=True):
        slug = slugify(s["title"])
        if slug in used:
            slug = f"{slug}-{slugify(s['id'])}"
        used.add(slug)
        s["slug"] = slug

    # Índice de personas: unifica nombres (con transcriptions/people_aliases.json) y cuenta en cuántos videos aparece cada una
    aliases_path = DATA / "people_aliases.json"
    aliases = json.loads(aliases_path.read_text(encoding="utf-8")) if aliases_path.exists() else {}
    people: dict[str, dict] = {}
    # figuras públicas: alguien mencionado de pasada en algún video se puede cruzar en todos (Madonna, Sandro)
    public = {person_key(aliases.get(person_key(m["name"]), m["name"])) for s in stories.values() for m in s.get("mentioned", [])}
    for s in stories.values():
        role_keys = set()
        for p in s["people"]:
            role_keys.add(person_key(aliases.get(person_key(p["name"]), p["name"])))
        # las menciones de pasada cuentan para cruzar videos, pero se muestran aparte
        s["mentioned"] = [m for m in s.get("mentioned", []) if person_key(aliases.get(person_key(m["name"]), m["name"])) not in role_keys]
        for p in s["people"] + s["mentioned"]:
            name = aliases.get(person_key(p["name"]), p["name"])
            k = slugify(person_key(name))
            if not linkable(person_key(name), person_key(name) in public) and person_key(name) not in {person_key(v) for v in aliases.values()}:
                k = f"{k}--{slugify(s['id'])}"  # clave propia: no se cruza con homónimos de otros videos
            p["name"], p["key"] = name, k
            entry = people.setdefault(k, {"key": k, "name": name, "stories": []})
            if s["id"] not in entry["stories"]:
                entry["stories"].append(s["id"])
    for s in stories.values():
        for p in s["people"] + s["mentioned"]:
            p["count"] = len(people[p["key"]]["stories"])
    shared_people = sorted((p for p in people.values() if len(p["stories"]) > 1), key=lambda p: (-len(p["stories"]), p["name"]))

    connections = json.loads((DATA / "connections.json").read_text(encoding="utf-8"))
    generated_path = DATA / "connections_generated.json"
    if generated_path.exists():
        # las conexiones curadas tienen prioridad sobre las generadas para el mismo par
        seen = {frozenset((c["a"], c["b"])) for c in connections}
        for c in json.loads(generated_path.read_text(encoding="utf-8")):
            pair = frozenset((c["a"], c["b"]))
            if pair not in seen:
                seen.add(pair)
                connections.append(c)
    # Revisión de conexiones (IA, 2026-11-27): rechazadas, agregadas y textos corregidos, versionados en data/.
    def load(name, default):
        p = DATA / name
        return json.loads(p.read_text(encoding="utf-8")) if p.exists() else default
    key = lambda c: frozenset((c["a"], c["b"]))
    rejected = {key(c) for c in load("connections_rejected.json", [])}
    edits = {key(c): c for c in load("connections_why.json", [])}
    connections += [c for c in load("connections_added.json", []) if key(c) not in {key(x) for x in connections}]
    connections = [c for c in connections if c["a"] in stories and c["b"] in stories and key(c) not in rejected]
    for c in connections:
        c.update({k: v for k, v in edits.get(key(c), {}).items() if k not in ("a", "b")})

    # Etiquetas curadas: "biografía" es aparte de la categoría; también corrige categorías mal puestas.
    tags = load("tags.json", {})
    for vid, s in stories.items():
        s["bio"] = vid in tags.get("biografia", {}) and not s["ageRestricted"]  # no revelar datos de las tapadas
        s["cat"] = tags.get("categorias", {}).get(vid, s["cat"])
        if vid in tags.get("sin_estado_judicial", {}):
            s["status"], s["statusNote"] = "no_aplica", ""

    # Videos descartados enteros: demasiado cortos para ser una historia (ver excluded.txt para los fuera de tema).
    short_ids = {vid for vid, dur in duration.items() if dur and dur < SHORT_TOPIC_SECONDS} - members

    out = {
        "generated": time.strftime("%Y-%m-%d"),
        "counts": {
            "channel": len(videos),
            "membersOnly": len(members),
            "included": len(stories),
            "pending": len(videos) - len(set(stories) | members | excluded | short_ids),
            "short": len(short_ids - set(stories)),
            "excluded": len(excluded),
            "ageRestricted": sum(1 for s in stories.values() if s["ageRestricted"]),
        },
        "stories": sorted(stories.values(), key=lambda s: (s["start"] is None, s["start"] or "")),
        "connections": connections,
        "people": shared_people,
    }
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(out, ensure_ascii=False, indent=1), encoding="utf-8")
    # Fotos y "quién es" de cada persona (transcription-pipeline/fetch_photos.py). Las imágenes se enlazan desde Wikimedia, no se alojan.
    # "todo": el artículo es de otra persona (se descarta entero); si no, solo se descarta la foto.
    wiki, bad = load("person_photos.json", {}), load("photos_rejected.json", {})
    # Quienes participan en una sola historia: además de la confirmación automática, la foto tiene que haber sido
    # mirada y aprobada. La regla automática llegó a confirmar un dingo como la cara de una víctima.
    approved = set(load("participant_photos_reviewed.json", {}).get("approved", []))
    wiki = {**{k: v for k, v in load("participant_photos.json", {}).get("found", {}).items() if k in approved}, **wiki}
    info = {}
    for k, v in wiki.items():
        if bad.get(k, {}).get("todo"):
            continue
        info[k] = {x: v[x] for x in ("page", "desc", "src", "author", "license", "info", "extract") if x in v}
        if v["page"].startswith(("Asesinato", "Caso ")):
            info[k]["desc"] = ""  # el artículo es sobre el caso: "quién es" sale de la historia
        if k in bad:
            info[k]["src"] = ""
    info.get("saddam-hussein", {}).update(desc="presidente de Irak de 1979 a 2003")
    (OUT.parent / "people_info.json").write_text(json.dumps(info, ensure_ascii=False), encoding="utf-8")

    print("personas en más de un video:", ", ".join(f"{p['name']} ({len(p['stories'])})" for p in shared_people))
    print(f"{len(stories)} historias, {len(connections)} conexiones → {OUT.relative_to(ROOT)}")
    print(out["counts"])


if __name__ == "__main__":
    main()
