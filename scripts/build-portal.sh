#!/usr/bin/env bash
# Build portal zips: scripts/build-portal.sh <gamemonetize|gamedistribution|playgama|crazygames|generic|all>
# Env API_BASE overrides the API server (default https://lam-nong-online.onrender.com).
set -euo pipefail
cd "$(dirname "$0")/.."
targets=("$@"); [ "${#targets[@]}" -eq 0 ] && { echo "usage: $0 <gamemonetize|gamedistribution|playgama|crazygames|generic|all>"; exit 2; }
[ "${targets[0]}" = all ] && targets=(gamemonetize gamedistribution playgama crazygames generic)
for t in "${targets[@]}"; do
  node scripts/build-portal.js "$t"
  zipf="dist/farm-village-$t.zip"; rm -f "$zipf"
  if command -v zip >/dev/null; then (cd "dist/$t" && zip -qr -X "../farm-village-$t.zip" .)
  else (cd "dist/$t" && python3 -m zipfile -c "../farm-village-$t.zip" ./*); fi
  n=$(unzip -Z1 "$zipf" | grep -vc '/$'); [ "$n" -lt 1000 ] || { echo "too many files: $n"; exit 1; }
  unzip -Z1 "$zipf" | grep -qx 'index.html' || { echo "index.html not at zip root"; exit 1; }
  echo "→ $zipf ($n files, $(du -h "$zipf" | cut -f1))"
done
