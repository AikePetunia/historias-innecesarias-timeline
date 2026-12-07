#!/usr/bin/env bash
# Espera a que termine la extracción y regenera los datos y el build del sitio.
# Uso: bash transcription-pipeline/finish_site.sh [PID]
set -u
cd "$(dirname "$0")/.."

PID="${1:-}"
if [ -n "$PID" ]; then
  while kill -0 "$PID" 2>/dev/null; do sleep 30; done
else
  while pgrep -f 'transcription-pipeline/extract_api.py --all' >/dev/null; do sleep 30; done
fi

echo "$(date '+%F %T') · extracción terminada"
python3 transcription-pipeline/build_site_data.py
# ubicaciones de las historias nuevas: buscarlas, comprobarlas y volver a generar
python3 transcription-pipeline/geocode.py
python3 transcription-pipeline/verify_places.py
# fuentes (de la descripción de cada video), fecha de publicación y fotos de las personas
python3 transcription-pipeline/fetch_descriptions.py
python3 transcription-pipeline/fetch_dates.py
python3 transcription-pipeline/fetch_photos.py --participantes
python3 transcription-pipeline/build_site_data.py
echo "$(date '+%F %T') · datos del sitio regenerados"

cd site
npm run build
echo "$(date '+%F %T') · build del sitio terminado"

if npx astro dev status >/dev/null 2>&1; then
  npx astro dev stop
fi
npx astro dev --background
echo "$(date '+%F %T') · dev server reiniciado en http://localhost:4321"
