"""The package against the server code of the base commit (what is live today, WITHOUT /api/guest), run from a git
worktree: the client falls back to POST /api/register with a generated safe name + random password, the player is
online without any registration step, the same farm comes back after a reload, and once the live server's limit of 5
registrations per IP per day is reached the player gets offline mode with an explanation instead of an error."""
import os, pathlib, re, shutil, subprocess, sys, tempfile
import pglib
from pglib import PG, Server, build_test_package

BASE = os.environ.get("PG_BASE_COMMIT", "ced01a6")  # the owner's main (live on Render)


def main():
    build_test_package()
    tmp = pathlib.Path(tempfile.mkdtemp(prefix="pg-old-"))
    wt = tmp / "base"
    subprocess.run(["git", "worktree", "add", "--detach", str(wt), BASE], cwd=pglib.ROOT, check=True, capture_output=True)
    orig_root = pglib.ROOT
    pglib.ROOT = wt                      # Server() starts `node server.js` in ROOT
    srv = Server()
    pglib.ROOT = orig_root
    g = PG("oldserver")
    # the 6th registration is refused by the base server on purpose (HTTP 429): Chromium logs that response
    g.expected_console = [r"status of 429 \(Too Many Requests\)"]
    try:
        g.check("setup: base server has no /api/guest (POST -> 401)", srv.call("/api/guest", {}, ip="10.44.0.1").get("status") == 401)
        g.new_ctx(1280, 720)
        g.open()
        ok = g.play()
        name = g.ev("document.getElementById('hud-name').textContent")
        g.check("real click on Play -> online guest via the /api/register fallback", ok and not g.ev("PGNet.offline") and "net:register-fallback" in g.log(), g.log()[-4:])
        g.check("fallback name is a generated safe name", re.fullmatch(r"[A-Z][a-z]+[A-Z][a-z]+\d{2,4}", name or "") is not None, name)
        g.pg.wait_for_timeout(2500)
        g.tap_plot(0)
        g.check("real click plants on the base server", g.until("PGNet.api('/api/me').then(j=>!!j.state.plots[0])", 25))
        g.pg.reload()
        g.until("window.__pgReadyAt", 60)
        g.play()
        back = g.ev("PGNet.api('/api/me').then(j=>({n:j.state.name,p:!!j.state.plots[0]}))")
        g.check("after a reload the same farm comes back (credentials in Bridge storage)", back["n"] == name and back["p"], [name, back])
        # same IP: the base server allows 5 registrations per IP per day -> 4 more fresh players, then the 6th
        hdr = {"X-Forwarded-For": "10.44.9.9"}
        last_state = None
        for i in range(6):
            if g.ctx:
                g.ctx.close()
            g.ctx = g.b.new_context(viewport={"width": 1280, "height": 720}, extra_http_headers=hdr)
            g.pg = g.ctx.new_page()
            g.pg.on("pageerror", lambda e: g.errors.append(f"oldserver: pageerror: {e}"))
            g.pg.on("console", lambda m: m.type == "error" and g.errors.append(f"oldserver: console.error: {m.text}"))
            g.pg.route(g.base + pglib.BRIDGE_PATH, lambda r: r.fulfill(status=200, content_type="application/javascript", body=pglib.MOCK))
            g.pg.add_init_script(pglib.INIT)
            g.pg.goto(g.base + "index.html")
            g.until("window.PGNet && (PGNet.state==='online'||PGNet.state==='offline')", 60)
            last_state = g.ev("({s:PGNet.state,r:window.__pgNet.reason,status:document.getElementById('pg-status').textContent})")
        g.check("6th new player from one IP on the base server: offline mode with the right explanation (no error screen)", last_state["s"] == "offline" and last_state["r"] == "register_limit" and "new farmers" in last_state["status"], last_state)
        g.press("#pg-play")
        g.check("... and Play enters the offline game", g.until("document.body.classList.contains('is-game') && PGNet.offline", 20))
    finally:
        rc = g.finish()
        srv.stop()
        subprocess.run(["git", "worktree", "remove", "--force", str(wt)], cwd=pglib.ROOT, capture_output=True)
        shutil.rmtree(tmp, ignore_errors=True)
    sys.exit(rc)


if __name__ == "__main__":
    main()
