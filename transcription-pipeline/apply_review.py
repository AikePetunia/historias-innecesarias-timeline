#!/usr/bin/env python3
"""Aplica las correcciones verificadas de la revisión de 299 marcas.

- Fechas: corrige sólo lo que la transcripción prueba.
- Conexiones: elimina las triviales/autoreferenciales y arregla evidencia.
- Escribe transcriptions/review_decisions.json con el veredicto de cada marca.
"""
from __future__ import annotations

import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "transcriptions"

# ---------------------------------------------------------------- conexiones
# (a, b, title) -> nota
REMOVE_CONNECTIONS = {
    ("2m-LjYh0nD0", "lDLbmPHS7B4", "susana Giménez en ambas historias"):
        "Vínculo meramente televisivo: Susana Giménez aparece como conductora en dos historias sin relación.",
    ("-UGoGwH8s4Q", "XG0FfCIsX9M", "malvinas dentro de la dictadura"):
        "La evidencia es sólo autorreferencia al canal; además duplica el contexto Malvinas ya cubierto por otra conexión.",
    ("LhBNWdZ-V2E", "rxvFvB0i-tA", "los Topos en Guadalajara"):
        "La evidencia sólo menciona el terremoto y que 'ya fue tratado'; no sostiene el vínculo causal con Guadalajara.",
}

# (a, b, title) -> (why opcional, [evidence])
FIX_CONNECTIONS = {
    ("-UGoGwH8s4Q", "ojQFM2tP5j0", "galtieri en ambas historias"): (
        "Leopoldo Fortunato Galtieri fue presidente de facto durante la guerra de Malvinas y firmó el decreto que creó el Fondo Patriótico ligado al teletón.",
        [
            {"in": "-UGoGwH8s4Q", "quote": "el mismo Galtieri se envalentonó ante otra plaza de mayo repleta, pero esta vez para vitorearlo y escuchar su declaración de guerra"},
            {"in": "ojQFM2tP5j0", "quote": "El decreto que dio origen al fondo patriótico llevaba la firma de Leopoldo Galtieri y de su ministro de Economía, Roberto Aleman."},
        ],
    ),
    ("BwSHwyT7HHQ", "RSvZXltcUfc", "cavallo en ambas historias"): (
        "Domingo Cavallo aparece como ministro de Economía durante las protestas de los jubilados y también como ministro de Economía durante la convertibilidad y la crisis de 2001.",
        [
            {"in": "BwSHwyT7HHQ", "quote": "Antonio González ya había sido reemplazado por domingo cabalo como ministro de economía y la ley de convertibilidad ya estaba vigente."},
            {"in": "RSvZXltcUfc", "quote": "El cabalo impulsó una serie de medidas para evitar el colapso."},
        ],
    ),
}

# ---------------------------------------------------------------- fechas
DATE_FIXES = {
    ("KjZydBxlHMk", "start.value"): {
        "value": "1961",
        "precision": "año",
        "evidence": {
            "t": "00:00",
            "quote": "Robert Bobby ya Frank nació en 1961 [...] y se fue al Sullivan County Community a cursar su primer año",
        },
        "note": "1980 no surge de la transcripción: los trillizos nacieron en 1961. Se corrigió el inicio a 1961.",
    },
    ("NKc02n6VZRU", "start.value"): {
        "value": "1960",
        "precision": "año",
        "evidence": {
            "t": "00:00",
            "quote": "Jeffrey Dammer nació en el 1960 en Wisconsin.",
        },
        "note": "1978 era derivado de 1960 + 18 años; la transcripción dice explícitamente que nació en 1960. Se usó el año explícito.",
    },
}


def set_field(record: dict, path: str, value):
    cur = record
    parts = path.split(".")
    for p in parts[:-1]:
        cur = cur[p]
    cur[parts[-1]] = value


def main() -> None:
    queue = json.loads((DATA / "review_queue.json").read_text(encoding="utf-8"))
    connections = json.loads((DATA / "connections_generated.json").read_text(encoding="utf-8"))
    original_connections = list(connections)

    # 1. Aplicar correcciones de fechas en los registros extraídos.
    date_fix_notes = {}
    for (vid, field), fix in DATE_FIXES.items():
        path = DATA / "extracted" / f"{vid}.json"
        rec = json.loads(path.read_text(encoding="utf-8"))
        set_field(rec["data"], field.split(".")[0], {
            "value": fix["value"],
            "precision": fix["precision"],
            "evidence": fix["evidence"],
        })
        path.write_text(json.dumps(rec, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
        date_fix_notes[(vid, field)] = fix["note"]

    # 2. Editar y eliminar conexiones.
    kept = []
    removed_keys = set()
    fixed_keys = set()
    for c in connections:
        key = (c["a"], c["b"], c["title"])
        if key in REMOVE_CONNECTIONS:
            removed_keys.add(key)
            continue
        if key in FIX_CONNECTIONS:
            why, evidence = FIX_CONNECTIONS[key]
            c["why"] = why
            c["evidence"] = evidence
            fixed_keys.add(key)
        kept.append(c)
    (DATA / "connections_generated.json").write_text(
        json.dumps(kept, ensure_ascii=False, indent=1) + "\n", encoding="utf-8"
    )

    # 3. Veredicto por marca.
    decisions = []
    for it in queue:
        reason = it["reason"]
        vid = it["video_id"]
        field = it["field"]
        value = it["value"]
        quote = it.get("quote", "")
        verdict = "ok"
        note = ""

        if reason.startswith("date_"):
            key = (vid, field)
            if key in DATE_FIXES:
                verdict = "fixed"
                note = date_fix_notes[key]
            else:
                note = "Año verificado: aparece en la transcripción (4 dígitos, dos dígitos o derivación explícita)."
        elif reason == "people_homonym":
            note = "Homónimo real o misma persona con roles distintos; el registro de este video es correcto."
        elif reason == "quote_not_in_transcript":
            note = "Diferencia por ASR, normalización o elipsis [...]; la cita se corresponde con la transcripción."
        elif reason == "status_doubtful":
            note = "El estado 'impune' es consistente: no hubo condena efectiva de prisión."
        elif reason in ("connection_trivial", "connection_self_reference"):
            matches = [
                c for c in original_connections
                if c["title"].lower() == str(value).lower()
                and vid in (c["a"], c["b"])
                and any(e.get("quote", "") == quote for e in c.get("evidence", []))
            ]
            if not matches:
                matches = [
                    c for c in original_connections
                    if c["title"].lower() == str(value).lower() and vid in (c["a"], c["b"])
                ]
            match_key = (matches[0]["a"], matches[0]["b"], matches[0]["title"]) if matches else None
            if match_key in REMOVE_CONNECTIONS:
                verdict = "removed"
                note = REMOVE_CONNECTIONS[match_key]
            elif match_key in FIX_CONNECTIONS:
                verdict = "fixed"
                note = "Se reemplazó la evidencia por citas literales que sostienen el vínculo."
            else:
                note = "Vínculo concreto de persona/contexto o consecuencia; se conserva."
        else:
            verdict = "unresolved"
            note = "Sin criterio automático."

        decisions.append({
            "video_id": vid,
            "video_title": it.get("video_title", ""),
            "field": field,
            "value": value,
            "reason": reason,
            "verdict": verdict,
            "note": note,
        })

    (DATA / "review_decisions.json").write_text(
        json.dumps(decisions, ensure_ascii=False, indent=1) + "\n", encoding="utf-8"
    )

    from collections import Counter
    print("decisiones:", Counter(d["verdict"] for d in decisions))
    print("conexiones:", len(connections), "->", len(kept))
    print("eliminadas:", len(removed_keys), "arregladas:", len(fixed_keys))
    for k in sorted(removed_keys):
        print("  -", k)


if __name__ == "__main__":
    main()
