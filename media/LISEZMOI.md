# Vidéos de la formation

Les 23 vidéos de narration en français, en deux formats : MP4 (H.264/AAC 1080p) et WebM (VP9/Opus).
Le navigateur prend le WebM s'il sait le lire, sinon le MP4. Les deux formats évitent l'écran
« Aucune vidéo dont le format ou le type MIME est géré » sur les postes Windows sans codecs H.264.
Les sous-titres `.srt` sont convertis automatiquement en WebVTT par le serveur.

Pour installer une nouvelle version : `./scripts/copier-videos.sh /chemin/vers/videos`,
puis `./scripts/convertir-webm.sh` pour régénérer les fichiers WebM (besoin de ffmpeg).
