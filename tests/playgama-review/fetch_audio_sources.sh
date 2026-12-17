#!/usr/bin/env bash
# Reviewer: download the pinned audio sources named in portal/playgama/audio/manifest.json, check their SHA-256 against
# the manifest, then run audio_provenance.py (shipped files located inside the sources by cross-correlation).
# Usage: bash tests/playgama-review/fetch_audio_sources.sh <empty work dir> <unzipped package dir>
set -euo pipefail
W=$1; P=$2; ROOT=$(cd "$(dirname "$0")/../.." && pwd); mkdir -p "$W"
python3 -I - "$ROOT/portal/playgama/audio/manifest.json" > "$W/urls.txt" <<'PY'
import json, sys, urllib.parse
for k, v in json.load(open(sys.argv[1]))['files'].items():
    u = v['downloaded_from'].replace('https://github.com/', 'https://raw.githubusercontent.com/').replace('/blob/', '/', 1)
    print(k, v['source_sha256'], urllib.parse.quote(u, safe=':/'))
PY
while read -r k h u; do curl -sSL --max-time 120 -o "$W/$k.src" "$u"; got=$(sha256sum "$W/$k.src" | cut -d' ' -f1)
  [ "$got" = "$h" ] && echo "MATCH $k" || echo "MISMATCH $k"; done < "$W/urls.txt"
python3 -I "$ROOT/tests/playgama-review/audio_provenance.py" "$W" "$P/audio"
