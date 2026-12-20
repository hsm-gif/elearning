#!/bin/sh
# Copie les vidéos (.mp4) et les sous-titres (.srt) de la formation dans le dossier media/.
# Usage : ./scripts/copier-videos.sh /chemin/vers/videos
set -e
SRC="${1:?Indiquez le dossier qui contient les vidéos V01 à V23}"
DEST="$(dirname "$0")/../media"
mkdir -p "$DEST"
n=0
for f in "$SRC"/V[0-9][0-9]_*.mp4 "$SRC"/V[0-9][0-9]_*.webm "$SRC"/V[0-9][0-9]_*.srt; do
  [ -f "$f" ] || continue
  cp "$f" "$DEST/"
  n=$((n+1))
done
echo "$n fichiers copiés dans $DEST"
