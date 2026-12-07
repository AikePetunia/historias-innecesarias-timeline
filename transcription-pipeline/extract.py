"""Extrae fechas, lugares, personas y referencias de cada transcripción con Claude.

Usa el CLI de Claude Code (`claude -p --json-schema`), así que corre con el plan de
Claude Code del usuario y no necesita API key.

Incremental: cada resultado guarda el hash de la transcripción y la versión del
prompt+esquema. Si nada cambió, el video se saltea.

Uso:
  python3 transcription-pipeline/extract.py --limit 20            # los primeros 20 pendientes
  python3 transcription-pipeline/extract.py --ids ID1 ID2         # videos puntuales
  python3 transcription-pipeline/extract.py --ids-file lista.txt  # IDs que empiezan con '-'
  python3 transcription-pipeline/extract.py --all --jobs 4        # todo lo pendiente
"""
from __future__ import annotations

import argparse
import csv
import hashlib
import json
import subprocess
import sys
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from transcript import ROOT, transcript  # noqa: E402

PIPE = Path(__file__).resolve().parent
OUT = ROOT / "transcriptions" / "extracted"
VIDEOS = ROOT / "transcriptions" / "videos.tsv"
MEMBERS_ONLY = ROOT / "transcriptions" / "members_only.txt"

SCHEMA = (PIPE / "schema.json").read_text(encoding="utf-8")
PROMPT = (PIPE / "prompt.md").read_text(encoding="utf-8")
PROMPT_VERSION = hashlib.sha256((SCHEMA + PROMPT).encode()).hexdigest()[:12]


def load_videos() -> list[dict]:
    with VIDEOS.open(encoding="utf-8") as f:
        return [{"id": r[0], "title": r[1], "duration": int(r[2] or 0)} for r in csv.reader(f, delimiter="\t") if r]


def is_done(video_id: str, sha: str) -> bool:
    p = OUT / f"{video_id}.json"
    if not p.exists():
        return False
    meta = json.loads(p.read_text(encoding="utf-8")).get("meta", {})
    return meta.get("transcript_sha") == sha and meta.get("prompt_version") == PROMPT_VERSION


def run_one(video: dict, text: str, sha: str, model: str) -> dict:
    user = f"Título del video: {video['title']}\n\nTranscripción:\n{text}"
    cmd = [
        "claude", "-p", "--model", model, "--output-format", "json",
        "--json-schema", SCHEMA, "--append-system-prompt", PROMPT,
        "--tools", "", "--no-session-persistence",
    ]
    t0 = time.time()
    proc = subprocess.run(cmd, input=user, capture_output=True, text=True, timeout=900, cwd="/tmp")
    elapsed = round(time.time() - t0, 1)
    try:
        res = json.loads(proc.stdout)
    except json.JSONDecodeError:
        raise RuntimeError(f"salida no JSON (código {proc.returncode}): {proc.stderr[-400:] or proc.stdout[-400:]}")
    if res.get("is_error") or not res.get("structured_output"):
        raise RuntimeError(f"error del modelo: {str(res.get('result'))[:400]}")
    usage = res.get("usage", {})
    record = {
        "meta": {
            "video_id": video["id"],
            "video_title": video["title"],
            "model": next(iter(res.get("modelUsage", {})), model),
            "prompt_version": PROMPT_VERSION,
            "transcript_sha": sha,
            "transcript_words": len(text.split()),
            "seconds": elapsed,
            "cost_usd_list": res.get("total_cost_usd"),
            "input_tokens": usage.get("input_tokens", 0) + usage.get("cache_creation_input_tokens", 0) + usage.get("cache_read_input_tokens", 0),
            "output_tokens": usage.get("output_tokens", 0),
            "extracted_at": time.strftime("%Y-%m-%dT%H:%M:%S"),
        },
        "data": res["structured_output"],
    }
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / f"{video['id']}.json").write_text(json.dumps(record, ensure_ascii=False, indent=1), encoding="utf-8")
    return record


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--ids", nargs="*")
    ap.add_argument("--ids-file", help="un ID por línea (los IDs de YouTube pueden empezar con '-')")
    ap.add_argument("--limit", type=int)
    ap.add_argument("--all", action="store_true")
    ap.add_argument("--jobs", type=int, default=3)
    ap.add_argument("--model", default="opus")
    args = ap.parse_args()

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
        if not is_done(v["id"], sha):
            todo.append((v, text, sha))
    if args.limit and not args.all:
        todo = todo[: args.limit]

    print(f"Pendientes: {len(todo)} · sin transcripción: {len(missing)} · prompt {PROMPT_VERSION} · modelo {args.model}", flush=True)
    ok = fail = 0
    cost = 0.0
    limited = False
    pool = ThreadPoolExecutor(max_workers=args.jobs)
    futs = {pool.submit(run_one, v, t, s, args.model): v for v, t, s in todo}
    try:
        for f in as_completed(futs):
            v = futs[f]
            if f.cancelled():
                continue
            try:
                r = f.result()
                ok += 1
                cost += r["meta"]["cost_usd_list"] or 0
                d = r["data"]
                print(f"  ok  {v['id']}  {d['start']['value'] or '—':<10} {d['title'][:60]}  ({r['meta']['seconds']}s)", flush=True)
            except Exception as e:  # noqa: BLE001
                if "limit" in str(e).lower() and not limited:
                    # se terminó el cupo del plan: no tiene sentido seguir intentando
                    limited = True
                    print(f"  LÍMITE  {e}", flush=True)
                    pool.shutdown(wait=False, cancel_futures=True)
                elif not limited:
                    fail += 1
                    print(f"  ERR {v['id']}  {e}", flush=True)
    finally:
        pool.shutdown(wait=True)
    print(f"Listo: {ok} ok, {fail} con error · costo de lista equivalente ≈ US$ {cost:.2f}")
    if limited:
        sys.exit(75)  # el script que la llama espera y reintenta


if __name__ == "__main__":
    main()
