#!/usr/bin/env bash
# Web-optimized copy of the final film, sent to the founder's private Telegram chat (@fleet_masterbot).
# usage: tools/deliver_telegram.sh out/final.mp4 "caption"
set -euo pipefail
src=${1:?final mp4}; cap=${2:-"Swarm Riding for Dummies"}
web="${src%.mp4}-web.mp4"
# H.264 High 4.1, 1080x1920 30 fps, CRF 23 capped at 5 Mb/s, AAC 128k stereo, faststart: plays inline on phones and web.
timeout -k 10 600 ffmpeg -v error -y -i "$src" -c:v libx264 -profile:v high -level 4.1 -preset slow -crf 23 \
  -maxrate 5M -bufsize 10M -pix_fmt yuv420p -r 30 -g 60 -c:a aac -b:a 128k -ac 2 -ar 48000 -movflags +faststart "$web"
bytes=$(stat -f%z "$web"); echo "web copy: $web $((bytes/1024/1024)) MB"
[ "$bytes" -lt 49000000 ] || { echo "too big for Bot API (50 MB)"; exit 1; }
set -a; . ~/.foresyn/.secrets/deadman.env; set +a
dur=$(ffprobe -v error -show_entries format=duration -of csv=p=0 "$web" | cut -d. -f1)
timeout -k 10 300 curl -sS -m 290 "https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendVideo" \
  -F chat_id="${OPS_CHAT_ID}" --form-string caption="$cap" -F supports_streaming=true \
  -F width=1080 -F height=1920 -F duration="$dur" -F video=@"$web" \
  | python3 -c "import json,sys;r=json.load(sys.stdin);print('telegram ok' if r.get('ok') else r, (r.get('result') or {}).get('message_id',''))"
