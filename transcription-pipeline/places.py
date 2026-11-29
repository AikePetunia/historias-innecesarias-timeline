"""Qué se le pregunta al geocodificador por cada historia y qué precisión tiene cada respuesta.

La usan geocode.py (para buscar) y build_site_data.py (para etiquetar), así no se desacomodan.
"""
import math
import unicodedata

REGION_FIX = {"CABA": "Ciudad Autónoma de Buenos Aires"}
SKIP = {"", "Internacional", "Aguas internacionales"}
# Nombres que se refieren a la ciudad entera: no son un lugar preciso dentro de ella
CITY_WIDE = {"buenos aires", "caba", "capital federal", "ciudad de buenos aires", "ciudad autonoma de buenos aires"}


def fold(text: str) -> str:
    return "".join(c for c in unicodedata.normalize("NFD", text.lower()) if not unicodedata.combining(c)).strip()


def _join(*parts: str) -> str:
    """Une las partes sin repetir: «Estados Unidos, Estados Unidos» devolvía un punto en Honduras."""
    seen, out = set(), []
    for part in parts:
        if part and fold(part) not in seen:
            seen.add(fold(part))
            out.append(part)
    return ", ".join(out)


def is_specific(place: str, region: str, country: str) -> bool:
    """El texto del lugar dice algo más que la provincia o el país."""
    p = fold(place)
    if not p or p in {fold(region), fold(country), fold("Provincia de " + country)}:
        return False
    if p == fold("Provincia de " + region) or "provincia de " + p == fold(region):
        return False
    return not (region == REGION_FIX["CABA"] and p in CITY_WIDE)


def geo_queries(story: dict) -> list[tuple[str, str]]:
    """Consultas de la más precisa a la menos precisa, cada una con el nivel que representa."""
    place = (story.get("place") or "").strip()
    raw_region = (story.get("region") or "").strip()
    region = REGION_FIX.get(raw_region, raw_region)
    country = (story.get("country") or "").strip()
    if country in SKIP:
        return []
    coarse = "provincia" if region and fold(region) != fold(country) else "pais"
    queries = []
    if is_specific(place, region, country):
        queries += [(_join(place, region, country), "lugar"), (_join(place, country), "lugar")]
    if coarse == "provincia":
        queries.append((_join(region, country), "provincia"))
    queries.append((country, "pais"))
    return [(q, level) for i, (q, level) in enumerate(queries) if q and q not in [x for x, _ in queries[:i]]]


# Territorios que OpenStreetMap devuelve con un código de país distinto al que figura en la historia
SAME_COUNTRY = {("ar", "fk"), ("us", "pr"), ("dk", "gl"), ("dk", "fo"), ("fr", "re"), ("gb", "im"), ("cn", "hk"), ("cn", "mo")}
AREAS = {"country", "state", "province", "region", "state_district", "continent", "ocean", "sea", "archipelago"}
LOCALITIES = {"city", "town", "village", "hamlet", "suburb", "neighbourhood", "quarter", "city_district", "borough", "municipality", "locality", "district"}


def size_km(bbox: list[float]) -> float:
    """Diagonal del rectángulo que ocupa lo que se encontró (sur, norte, oeste, este)."""
    south, north, west, east = bbox
    lat = math.radians((south + north) / 2)
    return math.hypot((north - south) * 111.2, ((east - west) % 360) * 111.2 * math.cos(lat))


# Cuando se pide un barrio o un pueblo, el buscador a veces devuelve una calle o una estación que se llama igual
# y queda en otro lado. Solo valen si el lugar pedido habla de una calle, una ruta o una estación.
STREETLIKE = {"residential", "road", "highway", "railway", "tertiary", "secondary", "primary"}
STREET_WORDS = ("calle", "avenida", "av.", "ruta", "autopista", "camino", "pasaje", "estacion", "subte", "tren", "bulevar", "diagonal", "esquina")
GENERIC = {"estadio", "museo", "parque", "plaza", "barrio", "ciudad", "centro", "hotel", "club", "colegio", "escuela", "hospital", "aeropuerto",
           "teatro", "cine", "carcel", "prision", "iglesia", "san", "santa", "villa", "campo", "campos", "puerto", "isla", "rio", "lago", "casa"}


def _words(text: str) -> set[str]:
    return {w for w in "".join(c if c.isalnum() else " " for c in fold(text)).split() if len(w) > 2}


def right_name(place: str, found_name: str) -> bool:
    """Lo encontrado comparte alguna palabra distintiva con lo que se pidió (o todas, si solo hay palabras comunes)."""
    asked = _words(place.split("(")[0].split(",")[0])
    got = _words(found_name)
    distinct = asked - GENERIC
    return bool(distinct & got) if distinct else asked <= got


def classify(detail: dict | None, country_code: str, place: str = "") -> str:
    """Qué tan preciso es lo verificado: «lugar» (el sitio), «zona» (ciudad o barrio), «amplio» (provincia o más),
    «otro_pais» o «dudoso» (coincidencia equivocada) o «sin» (no se encontró)."""
    if not detail:
        return "sin"
    cc, found = (country_code or "").lower(), (detail.get("cc") or "").lower()
    if cc and found and cc != found and (cc, found) not in SAME_COUNTRY:
        return "otro_pais"
    kind, size = detail.get("type") or "", size_km(detail["bbox"])
    if kind in LOCALITIES:
        return "zona"  # una ciudad sigue siendo una ciudad aunque su municipio sea enorme
    if kind in AREAS:
        return "zona" if size <= 80 else "amplio"  # Ciudad de México figura como estado
    if kind == "county":
        return "zona" if size <= 60 else "amplio"
    if kind in STREETLIKE and not any(w in fold(place) for w in STREET_WORDS):
        return "dudoso"
    if place and not right_name(place, detail.get("name", "").split(",")[0] + ", " + detail.get("name", "")):
        return "dudoso"
    return "lugar" if size <= 5 else "zona" if size <= 60 else "amplio"
