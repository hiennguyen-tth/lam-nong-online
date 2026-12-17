"""The website and the other portal builds are unchanged by this branch: public/ is byte-identical to the base commit,
and the gamemonetize / gamedistribution / crazygames / generic zips' contents are file-by-file identical to the same
builds made from the base commit (git worktree)."""
import filecmp, json, os, pathlib, shutil, subprocess, sys, tempfile

ROOT = pathlib.Path(__file__).resolve().parents[2]
BASE = os.environ.get("PG_BASE_COMMIT", "ced01a6")  # the owner's main (live on Render)


def build(repo, target, out):
    env = dict(os.environ, PORTAL_OUT=str(out), API_BASE="https://lam-nong-online.onrender.com")
    subprocess.run(["node", "scripts/build-portal.js", target], cwd=repo, env=env, check=True, stdout=subprocess.DEVNULL)


def tree(d):
    return sorted(str(p.relative_to(d)) for p in pathlib.Path(d).rglob("*") if p.is_file())


def main():
    res, ok = {}, True
    diff = subprocess.run(["git", "diff", "--stat", BASE, "--", "public"], cwd=ROOT, capture_output=True, text=True).stdout.strip()
    res["public_diff"] = diff or "none"; ok &= not diff
    tmp = pathlib.Path(tempfile.mkdtemp(prefix="pg-unchanged-"))
    wt = tmp / "base"
    subprocess.run(["git", "worktree", "add", "--detach", str(wt), BASE], cwd=ROOT, check=True, capture_output=True)
    try:
        for t in ["gamemonetize", "gamedistribution", "crazygames", "generic"]:
            a, b = tmp / ("base-" + t), tmp / ("new-" + t)
            build(wt, t, a); build(ROOT, t, b)
            ta, tb = tree(a), tree(b)
            same = ta == tb and all(filecmp.cmp(a / f, b / f, shallow=False) for f in ta)
            res[t] = {"files": len(ta), "identical": same}
            ok &= same
    finally:
        subprocess.run(["git", "worktree", "remove", "--force", str(wt)], cwd=ROOT, capture_output=True)
        shutil.rmtree(tmp, ignore_errors=True)
    out = ROOT / "dist" / "qc" / "playgama" / "targets_unchanged.json"
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(res, indent=1))
    print(("PASS" if ok else "FAIL") + " targets unchanged " + json.dumps(res))
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()
