#!/usr/bin/env bash
# Extrae todos los videos pendientes. Si se termina el cupo del plan de Claude Code,
# espera 30 minutos y vuelve a intentar, hasta que no quede nada pendiente.
cd "$(dirname "$0")/.."
while true; do
  python3 transcription-pipeline/extract.py --all --jobs "${JOBS:-3}"
  code=$?
  if [ "$code" -eq 75 ]; then
    echo "$(date '+%H:%M') · límite de uso alcanzado, reintento en 30 minutos"
    sleep 1800
  else
    echo "$(date '+%H:%M') · terminado (código $code)"
    break
  fi
done
