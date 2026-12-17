#!/usr/bin/env bash
# Full Playgama QC run: build + zip + static scan, npm test, other targets unchanged, equivalence of the test build,
# and the Playwright suites (Chromium) against a local game server. Logs: dist/qc/playgama/logs/, summary.txt.
# Needs: node >= 20, python3 with playwright (pip install playwright; python3 -m playwright install chromium), zip/unzip.
set -u
cd "$(dirname "$0")/../.."
L="$PWD/dist/qc/playgama/logs"; mkdir -p "$L"; : > "$L/summary.txt"
fail=0
step() { local name=$1; shift; local t0=$SECONDS; "$@" > "$L/$name.log" 2>&1; local rc=$?
  local line; line=$(grep -E '^\{"name"|^(PASS|FAIL) (targets|equivalence)|^# (pass|fail) ' "$L/$name.log" | tr '\n' ' ')
  echo "$name rc=$rc $((SECONDS-t0))s $line" | tee -a "$L/summary.txt"; [ $rc -eq 0 ] || fail=1; }
step build bash scripts/build-portal.sh playgama
step scan node scripts/pg-scan.js dist/farm-village-playgama.zip
step npm_test npm test
step targets_unchanged python3 tests/playgama/targets_unchanged.py
cd tests/playgama
for t in equivalence pg_smoke pg_offline pg_ads pg_storage pg_names_chat pg_lang pg_real_bridge pg_oldserver pg_bridge_init; do step "$t" python3 "$t.py"; done
cd ../..
echo "overall: $([ $fail -eq 0 ] && echo PASS || echo FAIL)" | tee -a "$L/summary.txt"
exit $fail
