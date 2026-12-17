"""bridge.initialize() slow or failing (review F8). Mock Bridge with ?pginit=...
A fail1:   the first initialize() rejects, the retry 3 s later succeeds -> normal start: one storage.get after init,
           game_ready exactly once, the guest account is saved through Bridge storage, 0 errors.
B slow:    initialize() resolves only after 25 s -> the game starts by itself after 20 s and is playable (online guest);
           no game_ready / storage call before init; when init succeeds: exactly one storage.get, game_ready exactly
           once, the session's data (guest credentials) is written through Bridge storage, the platform pause event is
           now handled; the player's progress was kept in memory meanwhile.
C never:   initialize() never resolves -> playable after 20 s, no SDK call at all apart from initialize, no errors.
D failall: three attempts fail -> the game starts after the third (~13 s), playable, nothing written, no errors."""
import json, sys, time
from pglib import PG, Server, build_test_package


def main():
    build_test_package()
    srv = Server()
    g = PG("bridge_init")
    try:
        # A
        g.new_ctx(1280, 720)
        g.open("pginit=fail1")
        g.until("window.__pgReadyAt", 60)
        g.pg.wait_for_timeout(1500)
        n = g.calls()
        g.check("A fail1: initialize retried after a rejection", n.count("initialize") == 2 and "initialize:rejected" in n and "initialize:resolved" in n, n[:8])
        g.check("A: one storage.get, after init resolved", [x for x in n if x.startswith("storage.get")] == ['storage.get:["fvo"]'] and n.index("initialize:resolved") < n.index('storage.get:["fvo"]'))
        g.check("A: game_ready exactly once", n.count("sendMessage:game_ready") == 1)
        g.check("A: Play -> online guest; credentials saved through Bridge storage", g.play() and g.until("'fvo_cred' in JSON.parse((window.__pgDB||{}).fvo||'{}')", 10))
        # B
        g.new_ctx(1280, 720)
        t0 = time.time()
        g.open("pginit=slow")
        up = g.until("window.__pgReadyAt", 40)
        t_up = round(time.time() - t0, 1)
        n = g.calls()
        g.check(f"B slow: title interactive after the 20 s limit ({t_up} s) while initialize() is still pending", up and 19 <= t_up < 25 and "initialize:resolved" not in n, n)
        g.check("B: no game_ready and no storage call before init", "sendMessage:game_ready" not in n and not any(x.startswith("storage.") for x in n))
        played = g.play()
        g.check("B: Play works (online guest) before the Bridge is ready", played and not g.ev("PGNet.offline"))
        g.until("window.__pgCalls.some(c=>c[0]==='sendMessage:game_ready')", 15)
        g.pg.wait_for_timeout(1500)
        n = g.calls()
        g.check("B: after the late init: exactly one storage.get and exactly one game_ready", sum(x.startswith("storage.get") for x in n) == 1 and n.count("sendMessage:game_ready") == 1 and n.index("initialize:resolved") < n.index("sendMessage:game_ready"), n[-8:])
        db = g.ev("JSON.parse((window.__pgDB||{}).fvo||'{}')")
        cred = json.loads(db.get("fvo_cred", "null") or "null")
        g.check("B: the session's guest credentials are written through Bridge storage after the late init", bool(cred and cred.get("name") == g.ev("document.getElementById('hud-name').textContent")), db.keys() if db else None)
        g.ev("window.__pgFire('pause_state_changed', true)")
        g.pg.wait_for_timeout(500)
        p = g.ev("__farm3d.info().running")
        g.ev("window.__pgFire('pause_state_changed', false)")
        g.check("B: platform pause handled after the late init", p is False and "ads:bridge-late" in g.log())
        # C
        g.new_ctx(1280, 720)
        g.open("pginit=never")
        up = g.until("window.__pgReadyAt", 40)
        g.check("C never: game starts after 20 s and is playable", up and g.play())
        g.pg.wait_for_timeout(1500)
        n = g.calls()
        g.check("C: no SDK call except initialize (nothing before init completes)", all(x in ("loaded", "initialize") for x in n), n)
        g.check("C: init-timeout logged, nothing written", "init-timeout" in g.log() and not any(x.startswith("storage.set") for x in n))
        # D
        g.new_ctx(1280, 720)
        t0 = time.time()
        g.open("pginit=failall")
        up = g.until("window.__pgReadyAt", 40)
        g.check(f"D failall: three attempts, then the game starts ({round(time.time() - t0, 1)} s) and is playable", up and g.calls().count("initialize") == 3 and "init-gave-up" in g.log() and g.play())
        g.check("D: no storage call", not any(x.startswith("storage.") for x in g.calls()))
        g.check("all: no Web Storage call by the page", g.ev("window.__webStorage.length") == 0)
    finally:
        rc = g.finish()
        srv.stop()
    sys.exit(rc)


if __name__ == "__main__":
    main()
