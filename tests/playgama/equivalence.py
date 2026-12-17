"""The browser tests run against dist/qc/pg-test (API_BASE = local server). This proves the shipped dist/playgama differs
from it ONLY by the API address string (every other byte identical), so the test results apply to the shipped build."""
import json, sys
from pglib import build_test_package, same_as_shipped, SHIPPED

if not (SHIPPED / "index.html").exists():
    print("FAIL dist/playgama missing: run scripts/build-portal.sh playgama first"); sys.exit(1)
build_test_package()
n, diffs = same_as_shipped()
print(("PASS" if not diffs else "FAIL") + f" equivalence: {n} files compared, differences beyond the API address: {json.dumps(diffs)}")
sys.exit(1 if diffs else 0)
