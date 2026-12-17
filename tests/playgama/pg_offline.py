"""Server asleep / unreachable / not allowed: the reviewer must never see a dead screen.
A. server down: title says it is connecting / waking up, 'Play offline' appears after ~8 s, real click -> offline farm,
   real tap plants a crop (same rules as the server, local), progress survives a reload (mock Bridge storage), the
   offline badge offers 'Connect to the village'.
B. isExternalCallsSupported === false: offline at once, the API host is never contacted.
C. server waking up (starts 12 s after the page): the title shows the waking message, Play waits and then enters the
   ONLINE game (guest account created) without any further input.
D. offline -> server comes up -> real click on 'Connect to the village' -> online game, badge hidden.
E. server never comes back within the 90 s window: the title switches to offline by itself and Play enters offline.
"""
import re, sys, time
from pglib import PG, Server, build_test_package, API


def seeds(g):
    return g.ev("(()=>{const s=document.querySelector('#seedbar .seed:not(.add) .n');return s?s.textContent:''})()")


def main():
    build_test_package()
    g = PG("offline")
    # the server is stopped on purpose: Chromium logs every refused fetch as "Failed to load resource" (not a page error)
    g.expected_console = [r"Failed to load resource: net::ERR_CONNECTION_REFUSED"]
    srv = None
    try:
        # ---- A: server down
        g.new_ctx(1280, 720)
        g.open()
        g.until("window.__pgReadyAt", 60)
        g.pg.wait_for_timeout(5000)
        st = g.ev("document.getElementById('pg-status').textContent")
        g.check("A: title explains the wait (connecting / waking up)", bool(re.search(r"Connecting|waking", st)), st)
        g.press("#pg-play")
        g.pg.wait_for_timeout(500)
        g.check("A: Play pressed while the server is down: game is not entered, message shown", not g.ev("document.body.classList.contains('is-game')"), g.ev("document.getElementById('pg-status').textContent"))
        g.check("A: 'Play offline' offered within ~8 s", g.until("!document.getElementById('pg-offline').hidden", 12))
        g.shot("A-title-waiting")
        g.press("#pg-offline")
        ok = g.until("document.body.classList.contains('is-game') && !!document.getElementById('hud-name').textContent", 30)
        g.check("A: real click on 'Play offline' -> offline game", ok)
        g.check("A: offline badge with 'Connect to the village' visible", g.visible("#pg-offline-bar") and g.visible("#pg-online"))
        g.pg.wait_for_timeout(2500)
        s0 = seeds(g)
        g.tap_plot(0)
        planted = g.until("PGNet.api('/api/me').then(j=>!!j.state.plots[0])", 20)
        g.check("A: real click on plot 0 plants offline (local rules)", planted, {"seeds_before": s0, "seeds_after": seeds(g)})
        g.shot("A-offline-game")
        name = g.ev("document.getElementById('hud-name').textContent")
        g.check("A: offline farmer name is a generated safe name", re.fullmatch(r"[A-Z][a-z]+[A-Z][a-z]+\d{2,4}", name or "") is not None, name)
        g.ev("Object.defineProperty(document,'visibilityState',{configurable:true,get:()=>'hidden'});document.dispatchEvent(new Event('visibilitychange'))")
        g.pg.wait_for_timeout(300)
        g.pg.reload()
        g.until("window.__pgReadyAt", 60)
        g.press("#pg-play")
        g.until("!document.getElementById('pg-offline').hidden", 12)
        g.press("#pg-offline")
        g.until("document.body.classList.contains('is-game')", 30)
        kept = g.ev("PGNet.api('/api/me').then(j=>({p0:!!j.state.plots[0],name:j.state.name}))")
        g.check("A: offline progress survives a reload (Bridge storage)", kept["p0"] and kept["name"] == name, kept)
        g.check("A: no request outside the archive + API host", not g.violations, g.violations[:3])
        # ---- B: platform forbids external calls
        g.new_ctx(390, 844, mob=True)
        n_api = len([r for r in g.requests if r["url"].startswith(API)])
        g.open("pgext=0&pgdev=mobile")
        g.until("window.__pgReadyAt", 60)
        g.check("B: isExternalCallsSupported=false -> offline status at once", g.until("/offline/i.test(document.getElementById('pg-status').textContent)", 5), g.ev("document.getElementById('pg-status').textContent"))
        g.press("#pg-play")
        g.check("B: Play enters the offline game directly", g.until("document.body.classList.contains('is-game')", 20))
        g.pg.wait_for_timeout(2000)
        g.check("B: the API host is never contacted", len([r for r in g.requests if r["url"].startswith(API)]) == n_api)
        g.shot("B-offline-phone")
        # ---- C: server waking up (starts 12 s after the page)
        g.new_ctx(1280, 720)
        srv = Server(delay=12)
        t0 = time.time()
        g.open()
        g.until("window.__pgReadyAt", 60)
        g.press("#pg-play")
        waking = g.until("/waking/.test(document.getElementById('pg-status').textContent)", 12)
        g.check("C: title shows the 'server is waking up' message while waiting", waking, g.ev("document.getElementById('pg-status').textContent"))
        g.shot("C-waking")
        entered = g.until("document.body.classList.contains('is-game') && !!document.getElementById('hud-name').textContent", 60)
        g.check("C: after the server woke up the online game starts by itself (guest account)", entered and not g.ev("PGNet.offline"), {"seconds": round(time.time() - t0, 1)})
        g.check("C: no offline badge in the online game", not g.visible("#pg-offline-bar"))
        srv.stop(); srv = None
        # ---- D: offline -> online
        g.new_ctx(1280, 720)
        g.open()
        g.until("window.__pgReadyAt", 60)
        g.press("#pg-play")
        g.until("!document.getElementById('pg-offline').hidden", 12)
        g.press("#pg-offline")
        g.until("document.body.classList.contains('is-game')", 30)
        srv = Server()
        g.press("#pg-online")
        on = g.until("!PGNet.offline && document.getElementById('pg-offline-bar').hidden && !!document.getElementById('hud-name').textContent", 40)
        g.check("D: real click on 'Connect to the village' -> online game", on, g.log()[-6:])
        g.pg.wait_for_timeout(2500)
        g.tap_plot(1)
        g.check("D: online after the switch: real click plants on the server", g.until("PGNet.api('/api/me').then(j=>!!(j.state&&j.state.plots.some(Boolean)))", 25))
        srv.stop(); srv = None
        # ---- E: server never answers within the 90 s window
        g.new_ctx(1280, 720)
        g.open()
        g.until("window.__pgReadyAt", 60)
        went = g.until("/can't be reached/.test(document.getElementById('pg-status').textContent)", 110)
        g.check("E: after 90 s without a server the title says so and offers offline play by itself", went, g.ev("document.getElementById('pg-status').textContent"))
        g.press("#pg-play")
        g.check("E: Play then enters the offline game", g.until("document.body.classList.contains('is-game') && PGNet.offline", 20))
        g.check("no Web Storage call by the page", g.ev("window.__webStorage.length") == 0)
    finally:
        if srv:
            srv.stop()
        rc = g.finish()
    sys.exit(rc)


if __name__ == "__main__":
    main()
