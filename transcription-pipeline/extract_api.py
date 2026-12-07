"""Extrae fechas, lugares, personas y referencias usando un endpoint compatible con OpenAI.

Alternativa a extract.py (que usa el CLI de Claude). Pensado para el router de OpenCode
(`router-google`), así no consume el plan de Claude. Guarda el mismo formato que
extract.py en transcriptions/extracted/*.json, así que build_site_data.py lo lee sin cambios.

Incremental: igual que extract.py, cada resultado guarda el hash de la transcripción
y la versión del prompt+esquema. Si nada cambió, el video se saltea.

Uso:
  export EXTRACT_API_KEY=...            # o --api-key
  python3 transcription-pipeline/extract_api.py --limit 3 --model gemini-3.8-flash --jobs 1
  python3 transcription-pipeline/extract_api.py --all --jobs 3
  python3 transcription-pipeline/extract_api.py --ids ID1 ID2 --out-dir /tmp/opencode/prueba
  python3 transcription-pipeline/extract_api.py --all --list
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import sys
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from transcript import ROOT, transcript  # noqa: E402

PIPE = Path(__file__).resolve().parent
OUT = ROOT / "transcriptions" / "extracted"
VIDEOS = ROOT / "transcriptions" / "videos.tsv"
MEMBERS_ONLY = ROOT / "transcriptions" / "members_only.txt"

SCHEMA_TEXT = (PIPE / "schema.json").read_text(encoding="utf-8")
PROMPT_TEXT = (PIPE / "prompt.md").read_text(encoding="utf-8")
SCHEMA = json.loads(SCHEMA_TEXT)
PROMPT_VERSION = hashlib.sha256((SCHEMA_TEXT + PROMPT_TEXT).encode()).hexdigest()[:12]

SYSTEM = (
    PROMPT_TEXT.strip()
    + "\n\nEl objeto JSON debe cumplir exactamente este esquema. No agregues claves que no estén en el esquema:\n\n"
    + SCHEMA_TEXT
)

DEFAULT_BASE_URL = "http://192.168.1.71:8317/v1"
DEFAULT_MODEL = "gemini-3.8-flash"


def load_videos() -> list[dict]:
    import csv

    with VIDEOS.open(encoding="utf-8") as f:
        return [{"id": r[0], "title": r[1], "duration": int(r[2] or 0)} for r in csv.reader(f, delimiter="\t") if r]


def is_done(video_id: str, sha: str, out_dir: Path) -> bool:
    p = out_dir / f"{video_id}.json"
    if not p.exists():
        return False
    meta = json.loads(p.read_text(encoding="utf-8")).get("meta", {})
    return meta.get("transcript_sha") == sha and meta.get("prompt_version") == PROMPT_VERSION


def _type_ok(value, t: str) -> bool:
    return {
        "object": isinstance(value, dict),
        "array": isinstance(value, list),
        "string": isinstance(value, str),
        "boolean": isinstance(value, bool),
        "integer": isinstance(value, int) and not isinstance(value, bool),
        "number": isinstance(value, (int, float)) and not isinstance(value, bool),
    }.get(t, True)


def validate(value, schema: dict, root: dict, path: str = "$") -> list[str]:
    """Valida el subconjunto de JSON Schema que usa transcription-pipeline/schema.json."""
    if "$ref" in schema:
        ref = schema["$ref"]
        if not ref.startswith("#/"):
            return [f"{path}: $ref no soportado {ref}"]
        target = root
        for part in ref[2:].split("/"):
            target = target[part]
        return validate(value, target, root, path)

    errors: list[str] = []
    t = schema.get("type")
    if t and not _type_ok(value, t):
        return [f"{path}: se esperaba {t}, llegó {type(value).__name__}"]

    if "enum" in schema and value not in schema["enum"]:
        errors.append(f"{path}: valor {value!r} no está en {schema['enum']}")

    if isinstance(value, dict):
        for key in schema.get("required", []):
            if key not in value:
                errors.append(f"{path}: falta la clave '{key}'")
        props = schema.get("properties", {})
        if schema.get("additionalProperties") is False:
            for key in value:
                if key not in props:
                    errors.append(f"{path}: clave no permitida '{key}'")
        for key, sub in props.items():
            if key in value:
                errors += validate(value[key], sub, root, f"{path}.{key}")

    if isinstance(value, list) and "items" in schema:
        for i, item in enumerate(value):
            errors += validate(item, schema["items"], root, f"{path}[{i}]")

    return errors


def parse_json(text: str) -> dict:
    text = text.strip()
    fence = re.search(r"```(?:json)?\s*(.*?)```", text, re.S | re.I)
    if fence:
        text = fence.group(1).strip()
    start, end = text.find("{"), text.rfind("}")
    if start < 0 or end <= start:
        raise ValueError("la respuesta no contiene un objeto JSON")
    return json.loads(text[start : end + 1])


def default_api_key() -> str:
    key = os.environ.get("EXTRACT_API_KEY")
    if key:
        return key
    cfg = Path.home() / ".config" / "opencode" / "opencode.jsonc"
    if cfg.exists():
        m = re.search(r'"apiKey"\s*:\s*"(sk-opencode-[^"]+)"', cfg.read_text(encoding="utf-8"))
        if m:
            return m.group(1)
    raise SystemExit("Falta la API key: definí EXTRACT_API_KEY o pasá --api-key.")


def call_api(messages: list[dict], args) -> dict:
    body = json.dumps(
        {"model": args.model, "messages": messages, "temperature": args.temperature}
    ).encode("utf-8")
    req = urllib.request.Request(
        args.base_url.rstrip("/") + "/chat/completions",
        data=body,
        headers={"Authorization": f"Bearer {args.api_key}", "Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=args.timeout) as resp:
        return json.loads(resp.read().decode("utf-8"))


def request_with_retries(messages: list[dict], args) -> dict:
    delay = 5
    last = "error desconocido"
    for attempt in range(args.retries + 1):
        try:
            return call_api(messages, args)
        except urllib.error.HTTPError as e:
            body = e.read().decode("utf-8", "replace")
            last = f"HTTP {e.code}: {body[:600]}"
            if (e.code == 429 or 500 <= e.code < 600) and attempt < args.retries:
                time.sleep(delay)
                delay *= 2
                continue
            raise RuntimeError(last) from e
        except (urllib.error.URLError, TimeoutError, json.JSONDecodeError) as e:
            last = f"{type(e).__name__}: {e}"
            if attempt < args.retries:
                time.sleep(delay)
                delay *= 2
                continue
            raise RuntimeError(last) from e
    raise RuntimeError(last)


def extract_one(video: dict, text: str, sha: str, args) -> dict:
    messages = [
        {"role": "system", "content": SYSTEM},
        {"role": "user", "content": f"Título del video: {video['title']}\n\nTranscripción:\n{text}"},
    ]
    t0 = time.time()
    usage: dict = {}
    model = args.model
    data: dict | None = None
    last_error = ""

    for attempt in range(args.json_retries + 1):
        res = request_with_retries(messages, args)
        model = res.get("model", args.model)
        usage = res.get("usage", {}) or {}
        content = ((res.get("choices") or [{}])[0].get("message") or {}).get("content") or ""
        try:
            data = parse_json(content)
            errors = validate(data, SCHEMA, SCHEMA)
            if not errors:
                break
            last_error = "; ".join(errors[:15])
        except (json.JSONDecodeError, ValueError) as e:
            data = None
            last_error = str(e)
        if attempt >= args.json_retries:
            raise RuntimeError(f"JSON inválido tras {args.json_retries + 1} intentos: {last_error}")
        messages += [
            {"role": "assistant", "content": content},
            {
                "role": "user",
                "content": (
                    f"Tu respuesta anterior no cumple el esquema: {last_error}. "
                    "Corregila y devolvé SOLO el objeto JSON, sin markdown ni explicaciones."
                ),
            },
        ]

    assert data is not None
    record = {
        "meta": {
            "video_id": video["id"],
            "video_title": video["title"],
            "model": model,
            "backend": "openai-compatible",
            "prompt_version": PROMPT_VERSION,
            "transcript_sha": sha,
            "transcript_words": len(text.split()),
            "seconds": round(time.time() - t0, 1),
            "cost_usd_list": None,
            "input_tokens": usage.get("prompt_tokens", 0),
            "output_tokens": usage.get("completion_tokens", 0),
            "extracted_at": time.strftime("%Y-%m-%dT%H:%M:%S"),
        },
        "data": data,
    }
    args.out_dir.mkdir(parents=True, exist_ok=True)
    (args.out_dir / f"{video['id']}.json").write_text(
        json.dumps(record, ensure_ascii=False, indent=1), encoding="utf-8"
    )
    return record


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--ids", nargs="*")
    ap.add_argument("--ids-file", help="un ID por línea (los IDs de YouTube pueden empezar con '-')")
    ap.add_argument("--limit", type=int)
    ap.add_argument("--all", action="store_true")
    ap.add_argument("--jobs", type=int, default=3)
    ap.add_argument("--model", default=DEFAULT_MODEL)
    ap.add_argument("--base-url", default=os.environ.get("EXTRACT_BASE_URL", DEFAULT_BASE_URL))
    ap.add_argument("--api-key", default=None)
    ap.add_argument("--out-dir", type=Path, default=OUT)
    ap.add_argument("--temperature", type=float, default=0.0)
    ap.add_argument("--timeout", type=int, default=300)
    ap.add_argument("--retries", type=int, default=3, help="reintentos por errores HTTP/red")
    ap.add_argument("--json-retries", type=int, default=2, help="reintentos si el JSON no cumple el esquema")
    ap.add_argument("--list", action="store_true", help="solo listar los pendientes")
    args = ap.parse_args()
    args.out_dir = args.out_dir.resolve()

    videos = load_videos()
    if args.ids_file:
        args.ids = (args.ids or []) + Path(args.ids_file).read_text().split()
    if args.ids:
        wanted = set(args.ids)
        videos = [v for v in videos if v["id"] in wanted]

    members = set(MEMBERS_ONLY.read_text().split()) if MEMBERS_ONLY.exists() else set()
    todo, missing = [], []
    for v in videos:
        if v["id"] in members:
            continue
        text = transcript(v["id"])
        if not text:
            missing.append(v["id"])
            continue
        sha = hashlib.sha256(text.encode()).hexdigest()[:16]
        if not is_done(v["id"], sha, args.out_dir):
            todo.append((v, text, sha))
    if args.limit and not args.all:
        todo = todo[: args.limit]

    print(
        f"Pendientes: {len(todo)} · sin transcripción: {len(missing)} · prompt {PROMPT_VERSION} "
        f"· modelo {args.model} · out {args.out_dir}",
        flush=True,
    )
    if args.list:
        for v, _, _ in todo:
            print(f"  {v['id']}  {v['title'][:90]}")
        return

    args.api_key = args.api_key or default_api_key()
    ok = fail = 0
    in_tokens = out_tokens = 0
    pool = ThreadPoolExecutor(max_workers=args.jobs)
    futs = {pool.submit(extract_one, v, t, s, args): v for v, t, s in todo}
    try:
        for f in as_completed(futs):
            v = futs[f]
            if f.cancelled():
                continue
            try:
                r = f.result()
                ok += 1
                m = r["meta"]
                in_tokens += m["input_tokens"]
                out_tokens += m["output_tokens"]
                d = r["data"]
                print(
                    f"  ok  {v['id']}  {d['start']['value'] or '—':<10} "
                    f"{d['title'][:60]}  ({m['seconds']}s)",
                    flush=True,
                )
            except Exception as e:  # noqa: BLE001
                fail += 1
                print(f"  ERR {v['id']}  {e}", flush=True)
    finally:
        pool.shutdown(wait=True)
    print(
        f"Listo: {ok} ok, {fail} con error · tokens in/out: {in_tokens}/{out_tokens}",
        flush=True,
    )


if __name__ == "__main__":
    main()
