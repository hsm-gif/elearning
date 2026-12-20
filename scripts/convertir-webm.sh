#!/bin/sh
# Crée la version WebM (VP9 + Opus) de chaque vidéo MP4 du dossier media/.
# Le navigateur choisit le format qu'il sait lire : WebM d'abord (lu partout sans codec du système),
# MP4 sinon. Utile sur les postes Windows sans codecs H.264/AAC (éditions « N », certains Firefox).
# Besoin : ffmpeg. Usage : ./scripts/convertir-webm.sh
set -e
cd "$(dirname "$0")/../media"
for f in V[0-9][0-9]_*.mp4; do
  b="${f%.mp4}"
  [ -s "$b.webm" ] && [ "$b.webm" -nt "$f" ] && continue
  ffmpeg -v error -y -i "$f" -map 0:v:0 -map 0:a:0 -c:v libvpx-vp9 -deadline realtime -cpu-used 8 -row-mt 1 \
    -b:v 0 -crf 42 -c:a libopus -b:a 64k "$b.tmp.webm"
  mv "$b.tmp.webm" "$b.webm"
  echo "$b.webm"
done
