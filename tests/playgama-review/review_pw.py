#!/usr/bin/env python3
"""Independent reviewer's adversarial Playwright suite for the Playgama build (Chromium, real mouse/touch input).

Written for the review; does not import the builder's tests/playgama/pglib.py. Setup:
  * package built with API_BASE=http://localhost:<API_PORT> into a temp dir (only game-config.js / privacy text differ
    from dist/playgama, checked by the review separately)
  * package served by a threaded static server on 127.0.0.1:<PKG_PORT>  (origin A)
  * game API = this branch's `node server.js` on localhost:<API_PORT>       (origin B, a different origin)
  * Bridge = tests/playgama-review/mock_bridge.js (own stand-in, records every call), or the REAL vendored 2.5.3 file
Usage: python3 review_pw.py [scenario ...]   (default: all). Results: JSON lines + summary; exit 1 on any failure.
"""
import functools, http.server, json, os, pathlib, random, re, shutil, signal, socketserver, subprocess, sys, tempfile, threading, time, urllib.request
from playwright.sync_api import sync_playwright

HERE = pathlib.Path(__file__).resolve().parent
ROOT = HERE.parent.parent
API_PORT = int(os.environ.get("RV_API_PORT", "39500"))
PKG_PORT = int(os.environ.get("RV_PKG_PORT", "39501"))
API = f"http://localhost:{API_PORT}"
PKG_URL = f"http://127.0.0.1:{PKG_PORT}/index.html"
OUT = pathlib.Path(os.environ.get("RV_OUT", "/tmp/rv-out")); OUT.mkdir(parents=True, exist_ok=True)
PKG = pathlib.Path(tempfile.mkdtemp(prefix="rv-pkg-"))
MOCK = (HERE / "mock_bridge.js").read_text()
SAFE = re.compile(r"^(Sunny|Happy|Lucky|Merry|Jolly|Brave|Kind|Calm|Busy|Swift|Cozy|Bright|Gentle|Golden|Green|Rosy|Sweet|Quiet|Clever|Cheery|Breezy|Mellow|Rainy|Snowy)[A-Z][a-z]+\d{2,4}$")
EMOJI_RE = r"[\u2190-\u21FF\u2300-\u23FF\u25A0-\u25FF\u2600-\u27BF\u2B00-\u2BFF\uFE0F\u200D]|[\uD83C-\uD83E][\uDC00-\uDFFF]"
RESULTS = []


def check(name, ok, detail=""):
    RESULTS.append({"check": name, "ok": bool(ok), "detail": detail if not ok else ""})
    print(("PASS " if ok else "FAIL ") + name + ("" if ok else f"  -- {str(detail)[:400]}"), flush=True)
    return ok


# ---------------------------------------------------------------- servers
class Static(socketserver.ThreadingMixIn, http.server.HTTPServer):
    daemon_threads = True
    allow_reuse_address = True


def start_static():
    h = functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(PKG))
    h.log_message = lambda *a, **k: None
    s = Static(("127.0.0.1", PKG_PORT), h)
    threading.Thread(target=s.serve_forever, daemon=True).start()
    return s


class Api:
    def __init__(self, env=None):
        self.data = pathlib.Path(tempfile.mkdtemp(prefix="rv-data-"))
        self.env = dict(os.environ, PORT=str(API_PORT), DATA_DIR=str(self.data), TRUST_PROXY_HOPS="1", **(env or {}))
        self.p = None

    def start(self):
        self.p = subprocess.Popen(["node", "server.js"], cwd=ROOT, env=self.env, stdout=open(OUT / "server.log", "a"), stderr=subprocess.STDOUT)
        for _ in range(100):
            try:
                urllib.request.urlopen(API + "/healthz", timeout=1); return self
            except Exception:
                time.sleep(0.1)
        raise RuntimeError("server did not start")

    def stop(self):
        if self.p:
            self.p.send_signal(signal.SIGTERM)
            try: self.p.wait(10)
            except Exception: self.p.kill()
            self.p = None

    def call(self, path, body=None, token=None, ip=None, method=None):
        req = urllib.request.Request(API + path, data=json.dumps(body).encode() if body is not None else None, method=method or ("POST" if body is not None else "GET"))
        req.add_header("Content-Type", "application/json")
        req.add_header("X-Forwarded-For", ip or f"10.{random.randint(0,255)}.{random.randint(0,255)}.{random.randint(1,254)}")
        if token: req.add_header("Authorization", "Bearer " + token)
        try:
            with urllib.request.urlopen(req, timeout=10) as r: return r.status, json.loads(r.read() or b"{}")
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read() or b"{}")


def build_pkg():
    env = dict(os.environ, API_BASE=API, PORTAL_OUT=str(PKG))
    subprocess.run(["node", "scripts/build-portal.js", "playgama"], cwd=ROOT, env=env, check=True, stdout=subprocess.DEVNULL)


# ---------------------------------------------------------------- browser helpers
class G:
    def __init__(self, pw, name, w=1280, h=720, mobile=False, cfg=None, real_bridge=False, locale="fr-FR", ip=None):
        self.name = name
        self.b = pw.chromium.launch(args=["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--autoplay-policy=no-user-gesture-required"])
        kw = dict(viewport={"width": w, "height": h}, locale=locale)
        self.ip = ip or f"10.{random.randint(0,255)}.{random.randint(0,255)}.{random.randint(1,254)}"
        if mobile:
            kw.update(is_mobile=True, has_touch=True, device_scale_factor=2,
                      user_agent="Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36")
        self.ctx = self.b.new_context(**kw)
        self.mobile = mobile
        self.console, self.pageerrors, self.requests = [], [], []
        cfg = dict(cfg or {})
        if mobile and "device" not in cfg: cfg["device"] = "mobile"
        self.ctx.add_init_script("window.__MOCKCFG = " + json.dumps(cfg) + ";")
        # Web Storage / cookie / IndexedDB / Oscillator trap (counts any use by the page)
        self.ctx.add_init_script("""(() => { const T = window.__trap = {ls:0, cookie:0, idb:0, osc:0, audioctx:0};
          for (const k of ['getItem','setItem','removeItem','clear','key']) { const o = Storage.prototype[k]; Storage.prototype[k] = function(...a){ T.ls++; return o.apply(this,a); }; }
          try { const d = Object.getOwnPropertyDescriptor(Document.prototype,'cookie'); Object.defineProperty(document,'cookie',{get(){T.cookie++;return d.get.call(document)},set(v){T.cookie++;d.set.call(document,v)}}); } catch(e){}
          try { const o = IDBFactory.prototype.open; IDBFactory.prototype.open = function(...a){ T.idb++; return o.apply(this,a); }; } catch(e){}
          try { const o = BaseAudioContext.prototype.createOscillator; BaseAudioContext.prototype.createOscillator = function(...a){ T.osc++; return o.apply(this,a); }; } catch(e){}
          try { const O = window.OscillatorNode; window.OscillatorNode = function(...a){ T.osc++; return new O(...a); }; } catch(e){}
        })();""")
        # WebGL draw-call counter: the 3D loop is "frozen" when no draw call happens (CSS animations of HUD buttons
        # keep running during an ad and must not count)
        self.ctx.add_init_script("""(()=>{window.__draws=0;for(const P of [WebGLRenderingContext.prototype, WebGL2RenderingContext.prototype]){for(const f of ['drawElements','drawArrays']){const o=P[f];P[f]=function(...a){window.__draws++;return o.apply(this,a)}}}})()""")
        if not real_bridge:
            self.ctx.route("**/vendor/playgama-bridge/playgama-bridge.js", lambda r: r.fulfill(status=200, content_type="text/javascript", body=MOCK))
        # per-context client IP for the server's per-IP limits: added below the CORS layer (route), so the page's
        # requests stay "simple" exactly as in production
        self.ctx.route(API + "/**", lambda r: r.continue_(headers={**r.request.headers, "x-forwarded-for": self.ip}))
        self.pg = self.ctx.new_page()
        self.pg.on("console", lambda m: self.console.append((m.type, m.text)))
        self.pg.on("pageerror", lambda e: self.pageerrors.append(str(e)))
        self.pg.on("request", lambda r: self.requests.append((time.time(), r.url)))

    def open(self):
        self.pg.goto(PKG_URL, wait_until="domcontentloaded")
        return self

    def ev(self, js, arg=None):
        return self.pg.evaluate(js, arg) if arg is not None else self.pg.evaluate(js)

    def until(self, js, timeout=30):
        t = time.time() + timeout
        while time.time() < t:
            try:
                if self.ev(js): return True
            except Exception:
                pass
            self.pg.wait_for_timeout(200)
        return False

    def center(self, sel):
        bb = self.pg.locator(sel).first.bounding_box()
        return (bb["x"] + bb["width"] / 2, bb["y"] + bb["height"] / 2) if bb else None

    def tap(self, x, y):
        if self.mobile: self.pg.touchscreen.tap(x, y)
        else: self.pg.mouse.click(x, y)

    def press(self, sel, timeout=15):
        self.pg.locator(sel).first.wait_for(state="visible", timeout=timeout * 1000)
        c = self.center(sel); self.tap(*c)

    def calls(self, what=None):
        c = self.ev("window.__mock ? window.__mock.calls : []")
        return [x for x in c if what is None or x["what"] == what]

    def play(self):
        self.until("document.getElementById('pg-play') && document.getElementById('pg-play').getClientRects().length>0", 40)
        self.press("#pg-play")
        return self.until("!document.getElementById('game').hidden && document.getElementById('hud-name').textContent.length>0", 120)

    def plot_xy(self, i, owner=None):
        return self.ev("([i,o])=>{const F=window.__farm3d;if(!F)return null;const me=o||document.getElementById('hud-name').textContent;const p=F.plotXZ(me,i);if(!p)return null;const s=F.project(p[0],0.3,p[1]);const r=document.getElementById('scene').getBoundingClientRect();return [r.left+s.x,r.top+s.y,s.ok]}", [i, owner])

    def tap_plot(self, i):
        p = self.plot_xy(i)
        if not p: return False
        self.tap(p[0], p[1]); return True

    def draws(self, ms=1000):
        a = self.ev("window.__draws"); self.pg.wait_for_timeout(ms); return self.ev("window.__draws") - a

    def visible_text(self):
        return self.ev("document.body.innerText")

    def me(self):
        return self.ev("PGNet.api('/api/me')")

    def shot(self, n):
        try: self.pg.screenshot(path=str(OUT / f"{self.name}_{n}.png"))
        except Exception: pass

    def errors(self, allow=()):
        bad = [m for m in self.console if m[0] == "error" and not any(a in m[1] for a in allow)]
        return bad + [("pageerror", e) for e in self.pageerrors]

    def foreign_requests(self):
        return [u for _, u in self.requests if not (u.startswith(f"http://127.0.0.1:{PKG_PORT}/") or u.startswith(API + "/") or u.startswith("data:") or u.startswith("blob:"))]

    def close(self):
        try: self.b.close()
        except Exception: pass


EMOJI_SCAN_JS = """(re) => { const R = new RegExp(re); const out = [];
  const vis = (el) => { if (!el || !el.getClientRects().length) return false; const cs = getComputedStyle(el); return cs.visibility !== 'hidden' && cs.display !== 'none' && parseFloat(cs.opacity) > 0.01; };
  const tw = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = tw.nextNode(); n; n = tw.nextNode()) { const p = n.parentElement; if (!p || p.closest('.pgi-t,script,style,option')) continue; if (R.test(n.data) && vis(p)) out.push('text:' + n.data.trim().slice(0,60)); }
  for (const el of document.querySelectorAll('body *')) {
    if (!vis(el)) continue;
    for (const ps of ['::before','::after']) { const c = getComputedStyle(el, ps).content; if (c && c !== 'none' && c !== 'normal' && R.test(c)) out.push(ps + ':' + el.tagName + '#' + el.id + ' ' + c); }
    if (el.tagName === 'LI') { const cs = getComputedStyle(el); const lst = cs.listStyleType; if (cs.display === 'list-item' && lst && R.test(lst)) out.push('::marker:' + (el.parentElement && el.parentElement.id) + ' ' + lst); }
    for (const a of ['title','aria-label','placeholder','alt']) { const v = el.getAttribute(a); if (v && R.test(v)) out.push('attr ' + a + ':' + v); }
    if (el.tagName === 'text' || el.tagName === 'tspan') out.push('svg-text:' + el.textContent);
  }
  for (const o of document.querySelectorAll('option')) if (R.test(o.textContent)) out.push('option:' + o.textContent);
  if (R.test(document.title)) out.push('title:' + document.title);
  const x = [...document.querySelectorAll('.pgi-x')].filter(vis).length; if (x) out.push('unmapped icons (.pgi-x): ' + x);
  return out; }"""

KEYWORDS = re.compile(r"\b(WASD|W A S D|arrow keys|keyboard|mouse|click|Shift|Esc|Escape)\b", re.I)


def open_each_panel(g, cb=None):
    """Open every nav panel with real input, call cb(panel) while it is open."""
    for p in ["shop", "barn", "village", "map", "friends", "chat"]:
        try:
            g.press(f"#nav button[data-panel={p}]")
            if not g.until(f"!document.getElementById('sheet').hidden && !document.querySelector('#sheet section[data-panel={p}]').hidden", 25):
                if g.ev("!!document.getElementById('btn-skip') && !document.getElementById('btn-skip').hidden"): g.press("#btn-skip")
                g.until(f"!document.getElementById('sheet').hidden && !document.querySelector('#sheet section[data-panel={p}]').hidden", 15)
            g.pg.wait_for_timeout(700)
            if cb: cb(p)
        except Exception as e:
            check(f"{g.name}: open panel {p}", False, str(e))


# ---------------------------------------------------------------- scenarios
def sc_fresh(pw, api):
    """Fresh guest start, no registration, desktop + phone portrait; game_ready once and timing; hints; emoji; Esc."""
    for tag, kw in [("desktop", dict(w=1280, h=720)), ("phone", dict(w=390, h=844, mobile=True))]:
        g = G(pw, f"fresh_{tag}", cfg={"lang": "en", "initDelay": 400}, **kw).open()
        try:
            # before initialize resolved: nothing of the game visible / requested
            g.pg.wait_for_timeout(150)
            early = g.ev("({styled: document.documentElement.classList.contains('pg-styled'), init: (window.__mock.calls.find(c=>c.what==='initialized')||null)})")
            check(f"{tag}: game UI hidden while the Bridge initializes", not early["styled"] or early["init"] is not None, early)
            ok = g.play()
            check(f"{tag}: Play with real {'tap' if g.mobile else 'click'} -> in the game without any registration", ok, g.ev("window.__pgLog.slice(-15)"))
            name = g.ev("document.getElementById('hud-name').textContent")
            check(f"{tag}: guest name is a generated safe name ({name})", bool(SAFE.match(name or "")), name)
            inputs = g.ev("[...document.querySelectorAll('input,textarea')].filter(e=>!['hidden','range','checkbox','radio'].includes(e.type)).map(e=>e.type+'#'+e.id)")
            check(f"{tag}: no text/password inputs anywhere in the page", len(inputs) == 0, inputs)
            calls = g.calls()
            t_init = next((c["t"] for c in calls if c["what"] == "initialized"), None)
            ready = [c for c in calls if c["what"] == "sendMessage" and c["arg"]["m"] == "game_ready"]
            prog = [c["arg"] for c in calls if c["what"] == "progress"]
            check(f"{tag}: game_ready sent exactly once", len(ready) == 1, ready)
            if ready:
                r = ready[0]
                check(f"{tag}: game_ready after initialize, with game visible and no loader", r["t"] > t_init and r["arg"]["styled"] and not r["arg"]["loaderVisible"] and r["arg"]["playVisible"], r)
                check(f"{tag}: loading progress reported and 100 before game_ready", 100 in prog and next(c["t"] for c in calls if c["what"] == "progress" and c["arg"] == 100) <= r["t"], prog)
            bad = [c for c in calls if c["what"] == "CALL-BEFORE-INIT"]
            check(f"{tag}: no Bridge API used before initialize()", not bad, bad)
            gets = g.calls("storage.get")
            check(f"{tag}: exactly one storage.get at start", len(gets) == 1, gets)
            # resources started before init (except index.html + bridge file)
            res = g.ev("performance.getEntriesByType('resource').map(e=>[e.name,e.startTime])")
            pre = [n for n, st in res if st < t_init and "playgama-bridge" not in n]
            check(f"{tag}: no game file requested before the Bridge initialized", not pre, pre)
            # Wait until world is loaded, then real input on a plot
            g.pg.wait_for_timeout(2500)
            planted = False
            for _ in range(3):
                if g.tap_plot(0): g.pg.wait_for_timeout(1500)
                st = g.me()
                if st.get("state") and st["state"]["plots"][0]: planted = True; break
            check(f"{tag}: real input on plot 0 plants on the server", planted, g.ev("window.__pgLog.slice(-10)"))
            # hints by device
            txt = g.visible_text()
            kws = sorted(set(m.group(0) for m in KEYWORDS.finditer(txt)))
            if g.mobile:
                check("phone: no keyboard/mouse words visible in the game", not kws, kws)
                check("phone: joystick shown", g.ev("(()=>{const j=document.getElementById('joy');return !!j && j.getClientRects().length>0})()"))
            else:
                check("desktop: hint mentions mouse/keyboard wording", bool(kws), txt[:300])
                check("desktop: joystick (touch control) hidden", g.ev("(()=>{const j=document.getElementById('joy');return !j || j.getClientRects().length===0})()"))
            # emoji in the game screen + all panels
            found = {}
            def scan(p): 
                found[p] = g.ev(EMOJI_SCAN_JS, EMOJI_RE)
                if g.mobile:
                    k = sorted(set(m.group(0) for m in KEYWORDS.finditer(g.visible_text())))
                    if k: found[p + ":kw"] = k
            scan("game")
            open_each_panel(g, scan)
            g.shot("panels")
            # Esc with a panel open: must do nothing
            g.pg.keyboard.press("Escape"); g.pg.wait_for_timeout(500)
            check(f"{tag}: Esc does nothing (panel stays open)", g.ev("!document.getElementById('sheet').hidden"))
            g.press("#sheet-close"); g.pg.wait_for_timeout(400)
            # privacy dialog
            g.press("#btn-emote"); g.pg.wait_for_timeout(500)
            if g.ev("!!document.querySelector('.emotes [data-pg-privacy]') && document.querySelector('.emotes [data-pg-privacy]').getClientRects().length>0"):
                g.press(".emotes [data-pg-privacy]"); g.pg.wait_for_timeout(500); scan("privacy")
                check(f"{tag}: privacy dialog has a close control", g.ev("!!document.getElementById('pg-privacy-close')"))
                g.press("#pg-privacy-close")
            leaks = {k: v for k, v in found.items() if v}
            check(f"{tag}: no emoji / unmapped icons / keyboard words on screen (text, ::before/::after, list markers, attrs, svg text)", not leaks, leaks)
            # storage, synth, network, console
            trap = g.ev("window.__trap")
            check(f"{tag}: page never touched Web Storage / cookies / IndexedDB", trap["ls"] == 0 and trap["cookie"] == 0 and trap["idb"] == 0, trap)
            check(f"{tag}: no OscillatorNode created", trap["osc"] == 0, trap)
            aud = g.ev("window.__pgAudio")
            check(f"{tag}: recorded audio loaded from the archive", len(aud.get("loaded", [])) >= 5 and not aud.get("failed"), aud)
            check(f"{tag}: no requests outside archive + game API", not g.foreign_requests(), g.foreign_requests()[:5])
            check(f"{tag}: page scroll impossible", g.ev("document.scrollingElement.scrollHeight<=innerHeight+1 && document.scrollingElement.scrollWidth<=innerWidth+1"))
            check(f"{tag}: 0 console errors / page errors", not g.errors(), g.errors()[:5])
        finally:
            g.close()


def sc_real_bridge(pw, api):
    """The real, unmodified Bridge 2.5.3 file (its built-in mock platform on 127.0.0.1): game_ready once, play works."""
    g = G(pw, "realbridge", real_bridge=True)
    real = (PKG / "vendor/playgama-bridge/playgama-bridge.js").read_text()
    hook = """
;(function(){var b=window.bridge;window.__rb={msgs:[],gets:0,sets:0,progress:[]};var oi=b.initialize.bind(b);
b.initialize=function(){return oi.apply(null,arguments).then(function(r){var P=Object.getPrototypeOf(b.platform),S=Object.getPrototypeOf(b.storage);
var sm=P.sendMessage;P.sendMessage=function(m){__rb.msgs.push(m);return sm.apply(this,arguments)};
var g=S.get,s=S.set;S.get=function(){__rb.gets++;return g.apply(this,arguments)};S.set=function(){__rb.sets++;return s.apply(this,arguments)};return r;});};})();"""
    g.ctx.route("**/vendor/playgama-bridge/playgama-bridge.js", lambda r: r.fulfill(status=200, content_type="text/javascript", body=real + hook))
    g.open()
    try:
        g.until("window.__pgLog && window.__pgLog.includes('game_ready')", 60)
        t_ready = time.time()
        gone = g.until("!document.getElementById('loading-overlay')", 30)
        RESULTS.append({"check": "real Bridge: OBSERVATION seconds from game_ready to the SDK's own loading overlay being removed", "ok": True, "detail": round(time.time() - t_ready, 1), "observation": True})
        print("OBS  SDK overlay removed", round(time.time() - t_ready, 1), "s after game_ready; removed:", gone)
        ok = g.play()
        check("real Bridge 2.5.3: Play -> game, online", ok and g.ev("PGNet.state")=="online", g.ev("window.__pgLog"))
        g.pg.wait_for_timeout(1500)
        rb = g.ev("window.__rb")
        check("real Bridge: game_ready sent exactly once", rb["msgs"].count("game_ready") == 1, rb)
        check("real Bridge: one storage.get", rb["gets"] == 1, rb)
        check("real Bridge: no console errors / page errors", not g.errors(), g.errors()[:5])
        check("real Bridge: no requests outside archive + API", not g.foreign_requests(), g.foreign_requests()[:5])
    finally:
        g.close()


def sc_server_down(pw, api):
    """Server down at start -> waiting UI, Play offline, playable; then server comes up: Connect to the village."""
    api.stop()
    g = G(pw, "down", w=390, h=844, mobile=True).open()
    try:
        g.until("document.getElementById('pg-play') && document.getElementById('pg-play').getClientRects().length>0", 30)
        g.press("#pg-play")
        g.pg.wait_for_timeout(2000)
        st = g.ev("document.getElementById('pg-status').textContent")
        check("server down: title shows a status message, not a dead screen", len(st) > 5, st)
        shown = g.until("!document.getElementById('pg-offline').hidden", 15)
        check("server down: 'Play offline' appears within 15 s", shown)
        g.shot("waiting")
        g.press("#pg-offline")
        ok = g.until("!document.getElementById('game').hidden", 30)
        check("server down: Play offline -> game", ok)
        g.pg.wait_for_timeout(2000)
        g.until("!window.__mock.adOpen && window.__pgLog.includes('resume')", 6)  # v2: the interstitial after Play
        planted = False
        for _ in range(5):
            g.tap_plot(0); g.pg.wait_for_timeout(1200)
            if g.me()["state"]["plots"][0]: planted = True; break
        check("offline: real tap plants (local engine)", planted)
        check("offline: badge visible", g.ev("!document.getElementById('pg-offline-bar').hidden"))
        api.start()
        g.press("#pg-online")
        ok = g.until("!PGNet.offline && document.getElementById('pg-offline-bar').hidden", 40)
        check("server back: 'Connect to the village' switches online without reload", ok, g.ev("window.__pgLog.slice(-10)"))
        nm = g.ev("document.getElementById('hud-name').textContent")
        check("server back: online name is safe", bool(SAFE.match(nm or "")), nm)
        errs = g.errors(allow=("ERR_CONNECTION_REFUSED",))
        check("server down: no errors besides the refused connections", not errs, errs[:5])
    finally:
        g.close()


def sc_midsession(pw, api):
    """Server dies mid-session: actions fail gracefully, UI stays usable; server back: reconnects and actions work."""
    g = G(pw, "mid").open()
    try:
        check("mid: start online", g.play() and g.until("PGNet.state==='online'", 5))
        g.pg.wait_for_timeout(2000)
        api.stop()
        g.pg.wait_for_timeout(1000)
        g.tap_plot(1); g.pg.wait_for_timeout(2500)
        toast = g.ev("document.getElementById('toast').textContent")
        check("mid: action while server down shows a message (no crash)", len(toast) > 3, toast)
        g.press("#nav button[data-panel=barn]"); g.pg.wait_for_timeout(3000)
        if g.ev("!!document.getElementById('btn-skip') && !document.getElementById('btn-skip').hidden"): g.press("#btn-skip")
        check("mid: UI still responds (panel opens) while the server is down", g.until("!document.getElementById('sheet').hidden", 20))
        g.press("#sheet-close")
        g.shot("down")
        api.start()
        g.pg.wait_for_timeout(1000)
        ok = False
        for _ in range(40):
            g.tap_plot(2); g.pg.wait_for_timeout(1500)
            st = g.ev("PGNet.api('/api/me')")
            if st.get("state") and (st["state"]["plots"][2] or (st["state"].get("tilled") or [0, 0, 0])[2]): ok = True; break
        check("mid: after the server returns, real taps reach the server again", ok, st)
        # live updates after the restart: another player's preset phrase must arrive through the event stream
        st, other = api.call("/api/guest", {})
        got = False
        for _ in range(12):
            api.call("/api/action", {"type": "chat", "text": "Good luck!"}, token=other["token"])
            if g.until("document.getElementById('chatlog').textContent.includes('Good luck!')", 5): got = True; break
        check("mid: event stream reconnected (another player's phrase arrives live after the restart)", got)
        errs = g.errors(allow=("ERR_CONNECTION_REFUSED", "ERR_EMPTY_RESPONSE", "ERR_CONNECTION_RESET", "ERR_INCOMPLETE_CHUNKED_ENCODING"))
        check("mid: no page errors / unexpected console errors", not errs, errs[:5])
    finally:
        g.close()


def sc_storage(pw, api):
    """Storage write frequency under heavy play (60 s, ~1 real action/s), offline and online."""
    for mode in ["offline", "online"]:
        g = G(pw, f"storage_{mode}", cfg={"ext": mode == "online"}).open()
        try:
            g.play(); g.pg.wait_for_timeout(2000)
            n0 = len(g.calls("storage.set")); t0 = time.time(); acts = 0
            while time.time() - t0 < 60:
                g.tap_plot(acts % 9); acts += 1
                g.pg.wait_for_timeout(700)
                if acts % 10 == 0:
                    g.pg.keyboard.press("m") if False else None
            sets = g.calls("storage.set")[n0:]
            check(f"storage {mode}: {acts} actions in 60 s -> {len(sets)} storage.set (<= 4)", len(sets) <= 4, len(sets))
            # reload: the farm/creds come back
            store = g.ev("window.__mock.store")
            check(f"storage {mode}: something was saved to Bridge storage", bool(store and store.get("fvo")), store)
            if mode == "offline":
                plots = g.ev("PGNet.api('/api/me').then(j=>j.state.plots.filter(Boolean).length)")
                g2 = G(pw, "storage_reload", cfg={"ext": False, "store": store}).open()
                try:
                    g2.play(); g2.pg.wait_for_timeout(1000)
                    plots2 = g2.ev("PGNet.api('/api/me').then(j=>j.state.plots.filter(Boolean).length)")
                    check("storage offline: farm comes back after reload (from Bridge storage)", plots2 == plots and plots > 0, (plots, plots2))
                finally:
                    g2.close()
        finally:
            g.close()


def sc_ads(pw, api):
    """Ads only at natural breaks; pause + mute during ads; failed ad harmless; rewarded adapter."""
    g = G(pw, "ads", cfg={"adMode": "manual"}).open()
    try:
        g.play(); g.pg.wait_for_timeout(2500)
        # v2: the game asks for one interstitial right after Play (ced01a6 'game_start'); close it, count only later ads
        if g.until("window.__mock.adOpen==='interstitial'", 4): g.ev("window.__mock.closeAd()"); g.pg.wait_for_timeout(800)
        n_start = len(g.calls("showInterstitial"))
        check("ads: at most one interstitial right after Play", n_start <= 1, n_start)
        # Unlock audio by real input already done (Play). plain play 20 s
        t0 = time.time()
        i = 0
        while time.time() - t0 < 20:
            g.tap_plot(i % 9); i += 1; g.pg.wait_for_timeout(900)
        open_each_panel(g)
        g.press("#sheet-close")
        check("ads: ~25 s of plain play + panels requests no further ad", len(g.calls("showInterstitial")) == n_start, g.calls("showInterstitial"))
        # natural break: level up via selling. Give the player harvest via the server? -> use the real flow: wait for carrots.
        # Faster natural break: visit a neighbour and come back.
        st, nb = api.call("/api/guest", {})
        g.press("#nav button[data-panel=friends]")
        g.until("[...document.querySelectorAll('#board li button')].length>0", 25)
        g.pg.wait_for_timeout(800)
        idx = g.ev("(n)=>[...document.querySelectorAll('#board li')].findIndex(li=>li.textContent.includes(n)&&li.querySelector('button'))", nb["name"])
        if idx < 0:
            g.press("#sheet-close"); g.pg.wait_for_timeout(500); g.press("#nav button[data-panel=friends]"); g.pg.wait_for_timeout(2500)
            idx = g.ev("(n)=>[...document.querySelectorAll('#board li')].findIndex(li=>li.textContent.includes(n)&&li.querySelector('button'))", nb["name"])
        check("ads: neighbour listed in Friends with a Visit button", idx >= 0)
        g.press(f"#board li:nth-child({idx + 1}) button")
        if not g.until("!document.getElementById('visit-bar').hidden", 40):
            if g.ev("!!document.getElementById('btn-skip') && !document.getElementById('btn-skip').hidden"): g.press("#btn-skip")
            g.until("!document.getElementById('visit-bar').hidden", 20)
        check("ads: still no further ad while visiting", len(g.calls("showInterstitial")) == n_start)
        if g.ev("!document.getElementById('sheet').hidden"): g.press("#sheet-close"); g.pg.wait_for_timeout(400)
        g.press("#btn-home")
        got = g.until(f"window.__mock.calls.filter(c=>c.what==='showInterstitial').length>{n_start}", 20)
        check("ads: 'Back to my farm' (natural break) -> one interstitial", got)
        g.until("window.__mock.adOpen==='interstitial'", 5); g.pg.wait_for_timeout(600)
        a = g.ev("({ac: window.__pgAudio, ctx: (window.__pgAudio && window.__pgAudio.reasons)})")
        # frames frozen while the ad is open
        d_ad = g.draws(1200); s1, s2 = d_ad, 0
        check("ads: 3D loop stopped while the ad is open (0 WebGL draw calls in 1.2 s)", s1 == s2, s1)
        check("ads: audio reason 'ad' active while the ad is open", "ad" in (a["ac"] or {}).get("reasons", []), a)
        acs = g.ev("window.__pgAudioCtxState ? window.__pgAudioCtxState() : null")
        g.ev("window.__mock.closeAd()"); g.pg.wait_for_timeout(1500)
        d_after = g.draws(1200); s3, s4 = d_after, 0
        check("ads: 3D loop runs again after 'closed'", s3 != s4, s3)
        check("ads: audio reason cleared after 'closed'", "ad" not in g.ev("window.__pgAudio.reasons"))
        check("ads: exactly one interstitial for one break", len(g.calls("showInterstitial")) == n_start + 1, len(g.calls("showInterstitial")))
        # rewarded adapter: never granted without 'rewarded'
        res = {}
        for m in ["closed_no_reward", "rewarded_then_failed", "failed", "full"]:
            g.ev(f"window.__MOCKCFG.rewardMode='{m}'")
            res[m] = g.ev("PortalAds.rewarded('review')")
        check("rewarded adapter: granted only for opened->rewarded->closed", res == {"closed_no_reward": False, "rewarded_then_failed": False, "failed": False, "full": True}, res)
        btns = g.ev("[...document.querySelectorAll('button')].filter(b=>b.getClientRects().length).map(b=>b.innerText).filter(t=>/\\b(ad|ads|watch|video|reward)\\b/i.test(t))")
        check("ads: no rewarded/'watch ad' button in the UI", not btns, btns)
        check("ads: no console errors", not g.errors(), g.errors()[:5])
    finally:
        g.close()


def sc_pause_audio(pw, api):
    """Platform audio off at start; AUDIO/PAUSE events; hidden tab."""
    g = G(pw, "audio", cfg={"audio": False}).open()
    try:
        g.play(); g.pg.wait_for_timeout(2000)
        st = g.ev("window.__pgAudio")
        check("audio: isAudioEnabled=false at start -> muted reason present", "audio" in st.get("reasons", []), st)
        g.press("#btn-sound"); g.pg.wait_for_timeout(300); g.press("#btn-sound"); g.pg.wait_for_timeout(300)
        check("audio: game's own sound toggle cannot unmute while platform audio is off", "audio" in g.ev("window.__pgAudio.reasons"))
        g.ev("window.__mock.emit('audio_state_changed', true)"); g.pg.wait_for_timeout(300)
        check("audio: AUDIO_STATE_CHANGED(true) clears the mute", "audio" not in g.ev("window.__pgAudio.reasons"))
        g.ev("window.__mock.emit('pause_state_changed', true)"); g.pg.wait_for_timeout(600)
        d_ad = g.draws(1200); s1, s2 = d_ad, 0
        check("pause: PAUSE_STATE_CHANGED(true) freezes the scene and mutes", s1 == s2 and "platform" in g.ev("window.__pgAudio.reasons"))
        g.ev("window.__mock.emit('pause_state_changed', false)"); g.pg.wait_for_timeout(600)
        check("pause: resume clears", "platform" not in g.ev("window.__pgAudio.reasons"))
    finally:
        g.close()


LANGS = {"vi": "Chơi", "ja": None, "th": None, "ru": None, "de": "Spielen", "ko": "플레이", "zh": None, "pt": None, "id": None, "fr": None, "es": "Jugar"}


def sc_lang(pw, api):
    """Language from platform.language (browser locale fr-FR / de-DE ignored); text overflow on a 360x640 phone."""
    en = json.loads((PKG / "i18n" / "en.json").read_text())
    for lang in ["vi", "ja", "th", "ru", "de", "ko", "zh", "pt", "ar", "xx"]:
        exp = {"zh": "zh-CN", "pt": "pt-BR"}.get(lang, lang)
        has = (PKG / "i18n" / f"{exp}.json").exists()
        d = json.loads((PKG / "i18n" / f"{exp if has else 'en'}.json").read_text())
        g = G(pw, f"lang_{lang}", w=360, h=640, mobile=True, cfg={"lang": lang}, locale="de-DE").open()
        try:
            g.until("document.getElementById('pg-play') && document.getElementById('pg-play').getClientRects().length>0", 40)
            g.pg.wait_for_timeout(800)
            btn = g.ev("document.getElementById('pg-play').innerText.trim()")
            want = re.sub(EMOJI_RE.replace("\\uD83C-\\uD83E][\\uDC00-\\uDFFF]", "\U0001F000-\U0001FAFF]"), "", d["pg_play"]).strip()
            check(f"lang {lang}: title in {'its language' if has else 'English (fallback)'} ({btn!r})", want in btn, (want, btn))
            g.play(); g.pg.wait_for_timeout(2000)
            def overflow():
                return g.ev("""() => { const out = []; const W = innerWidth, H = innerHeight;
                  for (const el of document.querySelectorAll('body *')) { if (!el.getClientRects().length) continue; const cs = getComputedStyle(el); if (cs.visibility==='hidden'||cs.display==='none') continue;
                    if (el.closest('.labels,#labels,.pgi-t,#scene')) continue;
                    const r = el.getBoundingClientRect(); const own = [...el.childNodes].some(n=>n.nodeType===3&&n.data.trim());
                    if (!own) continue;
                    if (r.right > W + 1 || r.left < -1 || r.bottom > H + 1) { if (!el.closest('.sheet-body,.list,.chatlog,#chatlog,.card')) out.push(el.tagName+'#'+el.id+'.'+el.className+': '+el.innerText.slice(0,40)); }
                    if ((cs.overflow.includes('hidden') || cs.textOverflow==='ellipsis') && el.scrollWidth > el.clientWidth + 2) out.push('clipped '+el.tagName+'#'+el.id+'.'+el.className+': '+el.innerText.slice(0,40));
                  } return out.slice(0,10); }""")
            o = {"game": overflow()}
            open_each_panel(g, lambda p: o.__setitem__(p, overflow()))
            g.shot("panels")
            names = sorted({x for v in o.values() for x in v if "hud-name" in x or ".nm:" in x})
            o = {k: [x for x in v if "hud-name" not in x and ".nm:" not in x] for k, v in o.items()}
            o = {k: v for k, v in o.items() if v}
            check(f"lang {lang}: no translated text outside the 360x640 screen / clipped (game + 6 panels)", not o, o)
            if lang == "vi":  # language-independent: the player's own name in the HUD on a 360 px phone
                check("360x640 phone: own farmer name in the HUD shown in full (not cut with an ellipsis)", not any("hud-name" in x for x in names), names[:3])
            raw = g.ev("(()=>{const t=document.body.innerText;return (t.match(/\\b(pg|err|title|nav|hud|map|ev)_[a-z0-9_]+\\b/g)||[])})()")
            check(f"lang {lang}: no raw i18n keys visible", not raw, raw)
            if lang in ("ja", "ko", "th", "ru", "vi", "de"):
                eng = [s for s in ["Shop", "Barn", "Village", "Friends", "Leaderboard", "Play offline", "No sign-up"] if s in g.visible_text()]
                check(f"lang {lang}: no untranslated English UI words", not eng, eng)
        finally:
            g.close()


def sc_injection(pw, api):
    """Free text / unsafe names injected through the server API by HTTP never render in the playgama client."""
    BAD = "Shitfarmer_x"         # not a safe guest name
    FREE = "VISIT evil dot com NOW buy gold"
    st, r = api.call("/api/register", {"name": BAD, "password": "password123"}, ip="10.200.0.1")
    tok = r.get("token")
    check("inject: website account with an unsafe name registered by HTTP", st == 200 and tok, (st, r))
    st2, r2 = api.call("/api/register", {"name": "HappyPony1488", "password": "password123"}, ip="10.200.0.2")
    check("inject: website cannot register a guest-format name (HappyPony1488)", st2 == 400, (st2, r2))
    st3, r3 = api.call("/api/register", {"name": "HappyPony2345", "password": "password123"}, ip="10.200.0.3")
    check("inject: website cannot register any guest-format name (HappyPony2345)", st3 == 400, (st3, r3))
    st2, r2 = api.call("/api/register", {"name": "happypony1488", "password": "password123"}, ip="10.200.0.4")
    tok2 = r2.get("token")
    # make the bad player visible everywhere: chat (free + phrase), silo donation, leaderboard, online list, near farm
    api.call("/api/action", {"type": "chat", "text": FREE}, token=tok)
    time.sleep(2.2)
    api.call("/api/action", {"type": "chat", "text": "Hello!"}, token=tok)
    time.sleep(2.2)
    api.call("/api/action", {"type": "chat", "text": "Hello! " + FREE}, token=tok)
    if tok2: api.call("/api/action", {"type": "chat", "text": "Nice farm!"}, token=tok2)
    # keep both online via the SSE stream (in background threads)
    def stream(t):
        try:
            req = urllib.request.Request(API + "/api/stream?token=" + t, headers={"X-Forwarded-For": "10.200.0.9"})
            with urllib.request.urlopen(req, timeout=300) as s:
                while not STOP.is_set(): s.readline()
        except Exception:
            pass
    STOP.clear()
    for t in [tok, tok2]:
        if t: threading.Thread(target=stream, args=(t,), daemon=True).start()
    # harvest + donate is slow; plant a carrot and later donate via server so the name appears in silo top
    for t in [tok]:
        api.call("/api/action", {"type": "till", "plot": 0}, token=t)
        api.call("/api/action", {"type": "plant", "plot": 0, "crop": "carrot"}, token=t)
    g = G(pw, "inject", cfg={"lang": "en"}).open()
    seen = {}
    try:
        g.play(); g.pg.wait_for_timeout(3000)
        def grab(p):
            seen[p] = g.ev("""() => { const a=[document.body.innerText]; for (const el of document.querySelectorAll('*')) for (const n of ['title','aria-label','alt','placeholder']) { const v=el.getAttribute(n); if (v) a.push(v); } for (const el of document.querySelectorAll('#labels *')) a.push(el.textContent); return a.join('\\n'); }""")
        grab("game")
        open_each_panel(g, grab)
        g.shot("panels")
        # also the Vietnamese UI
        g.ev("(()=>{const s=document.querySelector('.lang-sel');s.value='vi';s.dispatchEvent(new Event('change',{bubbles:true}))})()")
        g.pg.wait_for_timeout(800); open_each_panel(g, lambda p: grab("vi_" + p))
        alltext = "\n".join(seen.values())
        check("inject: unsafe website name never shown (all panels, labels, attributes, en+vi)", BAD.lower() not in alltext.lower() and "shitfarmer" not in alltext.lower(), [k for k, v in seen.items() if BAD.lower() in v.lower()])
        check("inject: free chat text never shown", "evil" not in alltext.lower() and "buy gold" not in alltext.lower(), [k for k, v in seen.items() if "evil" in v.lower()])
        masked = re.findall(r"(Farmer|Nông dân) #\d{4}", alltext)
        check("inject: unsafe name is displayed masked ('Farmer #nnnn')", bool(masked), alltext[:500])
        check("inject: preset phrase from the website player is shown", "Hello!" in seen.get("chat", "") or "Xin chào" in alltext, seen.get("chat", "")[:300])
        check("inject: look-alike website name 'happypony1488' never shown", "happypony1488" not in alltext.lower(), [k for k, v in seen.items() if "happypony1488" in v.lower()])
        # emoji markers in the online list with other players online
        g.press("#nav button[data-panel=friends]") if g.ev("document.getElementById('sheet').hidden") else None
        g.ev("(()=>{const s=document.querySelector('.lang-sel');s.value='en';s.dispatchEvent(new Event('change',{bubbles:true}))})()")
        g.pg.wait_for_timeout(500)
        if g.ev("document.querySelector('#sheet section[data-panel=friends]').hidden"):
            g.press("#nav button[data-panel=friends]"); g.pg.wait_for_timeout(2000)
        lis = g.ev("[...document.querySelectorAll('#online li')].map(li=>({t:li.innerText, marker:getComputedStyle(li).listStyleType, display:getComputedStyle(li).display}))")
        g.pg.locator("#online").screenshot(path=str(OUT / "inject_online_list.png"))
        emo_marker = [x for x in lis if re.search("[\U0001F300-\U0001FAFF]", x["marker"] or "")]
        check("emoji: online list items have no emoji list marker (CSS list-style)", not emo_marker, lis[:4])
        check("inject: no page errors", not g.pageerrors, g.pageerrors[:3])
    finally:
        STOP.set()
        g.close()


def sc_guest_abuse(pw, api):
    """Server: /api/guest rate limits and response hygiene (HTTP only)."""
    ip = "10.99.1.1"
    codes = [api.call("/api/guest", {}, ip=ip)[0] for _ in range(12)]
    check("guest: 10/min auth limit applies to /api/guest (11th+ -> 429)", codes[:10] == [200] * 10 and all(c == 429 for c in codes[10:]), codes)
    st, r = api.call("/api/guest", {"name": "Shitfarmer_y", "password": "x" * 10}, ip="10.99.1.2")
    check("guest: client cannot choose the guest name", st == 200 and SAFE.match(r.get("name", "")) and r["name"] != "Shitfarmer_y", r)
    st, r = api.call("/api/guest", None, ip="10.99.1.3", method="GET")
    check("guest: GET /api/guest not served as guest creation", st != 200 or "token" not in r, (st, r))
    # re-review (F4 fix): many /64s are no longer enough - global 30/min (and /48 100/day) caps apply
    names, codes = set(), []
    for i in range(40):
        st, r = api.call("/api/guest", {}, ip=f"2001:db8:1:{i:x}::1")
        codes.append(st)
        if st == 200: names.add(r["name"])
    check("guest (F4 fix): 40 rapid requests from 40 distinct /64s -> at most 30 accounts (global per-minute cap), rest 503 busy / 429",
          len(names) <= 30 and all(c in (200, 429, 503) for c in codes) and any(c in (429, 503) for c in codes), (len(names), codes))


def sc_nowebgl(pw, api):
    """No WebGL (2D fallback): does the start screen show a WebGL warning (1.4.6)? Is game_ready sent with the loader up?"""
    g = G(pw, "nowebgl", w=390, h=844, mobile=True)
    g.b.close()
    g.b = pw.chromium.launch(args=["--disable-webgl", "--disable-3d-apis"])
    g.ctx = None
    ctx = g.b.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
    ctx.add_init_script("window.__MOCKCFG = {device:'mobile'};")
    ctx.route("**/vendor/playgama-bridge/playgama-bridge.js", lambda r: r.fulfill(status=200, content_type="text/javascript", body=MOCK))
    g.ctx = ctx; g.pg = ctx.new_page(); g.pg.on("pageerror", lambda e: g.pageerrors.append(str(e))); g.pg.on("console", lambda m: g.console.append((m.type, m.text)))
    try:
        g.open(); g.until("document.body.classList.contains('no3d')", 40); g.pg.wait_for_timeout(1500)
        txt = g.visible_text()
        g.shot("title")
        warn = [l for l in txt.split("\n") if "WebGL" in l or "3D" in l and "can" in l]
        check("no-WebGL: no WebGL warning text on the start screen (1.4.6)", not warn, warn)
        r = [c for c in g.calls("sendMessage") if c["arg"]["m"] == "game_ready"]
        check("no-WebGL: game_ready sent once (title interactive)", len(r) == 1 and r[0]["arg"]["playVisible"], r)
        ok = g.play()
        check("no-WebGL: Play -> 2D game works", ok)
        g.pg.wait_for_timeout(1500)
        g.press("#farm2d .plot"); g.pg.wait_for_timeout(1500)
        check("no-WebGL: real tap on a 2D plot reaches the server", g.ev("PGNet.api('/api/me').then(j=>!!(j.state.plots[0]||(j.state.tilled||[])[0]))"))
        txt2 = g.visible_text(); g.shot("game")
        warn2 = [l for l in txt2.split("\n") if "WebGL" in l]
        check("no-WebGL: no WebGL warning text during the game", not warn2, warn2)
    finally:
        g.close()


def sc_square(pw, api):
    """1:1 window (1.6.8) and a small 320x568 phone: nothing outside the screen, HUD vs nav not overlapping."""
    for tag, kw in [("square700", dict(w=700, h=700)), ("phone320", dict(w=320, h=568, mobile=True))]:
        g = G(pw, tag, **kw).open()
        try:
            g.play(); g.pg.wait_for_timeout(2500)
            out = g.ev("""() => { const o=[]; for (const el of document.querySelectorAll('#hud *, #nav *, .notices *, #seeds *, .bottom *')) { if (!el.getClientRects().length) continue; const r=el.getBoundingClientRect(); if (r.right>innerWidth+1||r.left<-1||r.bottom>innerHeight+1||r.top<-1) o.push(el.tagName+'#'+el.id+'.'+el.className); } return o.slice(0,10); }""")
            check(f"{tag}: HUD / nav / seed bar inside the screen", not out, out)
            ov = g.ev("""() => { const a=document.getElementById('hud').getBoundingClientRect(), b=(document.getElementById('nav')||document.body).getBoundingClientRect(); return !(a.bottom<=b.top||b.bottom<=a.top||a.right<=b.left||b.right<=a.left); }""")
            check(f"{tag}: HUD and nav do not overlap", not ov)
            check(f"{tag}: no page scroll", g.ev("document.scrollingElement.scrollHeight<=innerHeight+1 && document.scrollingElement.scrollWidth<=innerWidth+1"))
            g.shot("game")
            open_each_panel(g, lambda p: g.shot("panel_" + p) if p in ("shop", "friends") else None)
        finally:
            g.close()


def sc_lateinit(pw, api):
    """F8: initialize() rejected once (retry) and initialize() slower than the 20 s start limit (late Bridge)."""
    g = G(pw, "initretry", cfg={"initFail": 1}).open()
    try:
        ok = g.play()
        c = g.calls()
        check("init retry: first initialize() rejected, retried, game playable", ok and sum(1 for x in c if x["what"] == "initialize") >= 2 and any(x["what"] == "initialized" for x in c), [x["what"] for x in c][:12])
        r = [x for x in c if x["what"] == "sendMessage" and x["arg"]["m"] == "game_ready"]
        check("init retry: game_ready exactly once", len(r) == 1, r)
        check("init retry: one storage.get", len(g.calls("storage.get")) == 1)
        check("init retry: no Bridge API before initialize resolved", not g.calls("CALL-BEFORE-INIT"), g.calls("CALL-BEFORE-INIT"))
    finally:
        g.close()
    g = G(pw, "initlate", cfg={"initDelay": 26000, "lang": "de"}).open()
    try:
        early = g.pg.locator("#pg-play").is_visible()
        g.pg.wait_for_timeout(10000)
        mid = g.pg.locator("#pg-play").is_visible()
        g.pg.locator("#pg-play").wait_for(state="visible", timeout=45000)
        t_vis = g.ev("performance.now()")
        check("late init: game hidden while the Bridge has not answered (0 s and 10 s), shown after the 20 s limit", not early and not mid and t_vis >= 19500, (early, mid, t_vis))
        check("late init: no game_ready before the Bridge is initialized", not [x for x in g.calls("sendMessage")])
        ok = g.play()
        check("late init: game playable before the Bridge finished", ok)
        g.pg.wait_for_timeout(1500); g.tap_plot(0); g.pg.wait_for_timeout(1500)
        g.until("window.__mock.calls.some(c=>c.what==='initialized')", 30)
        g.pg.wait_for_timeout(2000)
        c = g.calls()
        r = [x for x in c if x["what"] == "sendMessage" and x["arg"]["m"] == "game_ready"]
        check("late init: game_ready sent exactly once after the late initialize", len(r) == 1 and r[0]["t"] > next(x["t"] for x in c if x["what"] == "initialized"), r)
        check("late init: no Bridge API used before initialize resolved", not g.calls("CALL-BEFORE-INIT"), g.calls("CALL-BEFORE-INIT"))
        check("late init: save written to Bridge storage after the late initialize (session progress kept)", len(g.calls("storage.set")) >= 1 and bool((g.ev("window.__mock.store") or {}).get("fvo")), g.calls("storage.set"))
        check("late init: platform language applied after the late initialize", g.until("document.getElementById('nav').innerText.includes('Laden')", 10), g.ev("document.getElementById('nav').innerText"))
        check("late init: no page errors", not g.pageerrors, g.pageerrors)
    finally:
        g.close()


def sc_rewarded(pw, api):
    """v2 (ced01a6 merge): rewarded offer + interstitial after Play."""
    g = G(pw, "rewarded", cfg={"rewardMode": "full", "rewardHoldMs": 2500, "adMode": "auto"}).open()
    try:
        g.play()
        got = g.until("window.__mock.calls.some(c=>c.what==='showInterstitial')", 6)
        t_ad = [c for c in g.calls("showInterstitial")]
        RESULTS.append({"check": "v2 OBSERVATION interstitial requested right after Play", "ok": True, "detail": [c["arg"] for c in t_ad], "observation": True})
        print("OBS  interstitial after Play:", got, [c["arg"] for c in t_ad])
        g.pg.wait_for_timeout(2500)
        hud = g.ev("(()=>{const b=document.getElementById('btn-reward');if(!b||!b.getClientRects().length)return null;return {text:b.innerText.trim(),title:b.title,aria:b.getAttribute('aria-label')}})()")
        print("OBS  HUD reward button:", hud)
        check("rewarded: HUD 'watch ad' button shows visible text saying it is an ad and the reward (2.2.1)", hud is None or bool(re.search(r"ad|\+20", hud["text"], re.I)), hud)
        coins0 = g.me()["state"]["coins"]
        g.press("#nav button[data-panel=shop]")
        g.until("!document.querySelector('#sheet section[data-panel=shop]').hidden", 25)
        if g.ev("!!document.getElementById('btn-skip') && !document.getElementById('btn-skip').hidden"): g.press("#btn-skip")
        g.until("!document.getElementById('shop-reward').hidden", 15)
        lbl = g.ev("document.getElementById('shop-reward').innerText")
        check("rewarded: Shop offer states ad + reward in text", bool(re.search(r"ad", lbl, re.I)) and "20" in lbl, lbl)
        g.press("#shop-reward-btn")
        g.until("window.__mock.adOpen==='rewarded'", 5); g.pg.wait_for_timeout(700)
        d_ad = g.draws(800); s1, s2 = d_ad, 0
        reasons = g.ev("window.__pgAudio.reasons")
        check("rewarded: game paused (scene frozen) and muted while the rewarded ad is open", s1 == s2 and "ad" in reasons, reasons)
        mid = g.me()["state"]["coins"]
        check("rewarded: no coins while the ad is still open", mid == coins0, (coins0, mid))
        g.pg.wait_for_timeout(2500)
        c1 = g.me()["state"]["coins"]
        check("rewarded: +20 coins after rewarded + closed", c1 == coins0 + 20, (coins0, c1))
        check("rewarded: placement 'coins' passed to showRewarded", any(c["arg"] == "coins" for c in g.calls("showRewarded")), g.calls("showRewarded"))
        for mode in ["closed_no_reward", "rewarded_then_failed", "failed"]:
            g.ev(f"window.__MOCKCFG.rewardMode='{mode}'"); g.pg.wait_for_timeout(21000 if mode == "closed_no_reward" else 500)
            b0 = g.me()["state"]["coins"]
            if g.ev("document.getElementById('shop-reward-btn').disabled"): g.pg.wait_for_timeout(3000)
            g.press("#shop-reward-btn"); g.pg.wait_for_timeout(3500)
            b1 = g.me()["state"]["coins"]
            check(f"rewarded: {mode} -> no coins", b1 == b0, (b0, b1))
        # quick second full ad: watched again ~4 s after a reward
        g.ev("window.__MOCKCFG.rewardMode='full'; window.__MOCKCFG.rewardHoldMs=1500")
        g.pg.wait_for_timeout(21000)
        b0 = g.me()["state"]["coins"]; g.press("#shop-reward-btn"); g.pg.wait_for_timeout(3000); b1 = g.me()["state"]["coins"]
        g.press("#shop-reward-btn"); g.pg.wait_for_timeout(3000); b2 = g.me()["state"]["coins"]
        toast = g.ev("document.getElementById('toast').textContent")
        print("OBS  two complete rewarded ads ~3 s apart: coins", b0, b1, b2, "toast:", toast)
        check("rewarded: a second fully watched ad within 20 s still pays (2.2.5)", b2 == b1 + 20, (b0, b1, b2, toast))
        check("rewarded: no console/page errors", not g.errors(), g.errors()[:3])
    finally:
        g.close()
    g = G(pw, "norewarded", cfg={"rewarded": False}).open()
    try:
        g.play(); g.pg.wait_for_timeout(2000)
        check("rewarded unsupported: no reward button anywhere (Required step 8)", g.ev("document.getElementById('btn-reward').hidden && document.getElementById('shop-reward').hidden"))
    finally:
        g.close()


STOP = threading.Event()
SCEN = {"fresh": sc_fresh, "realbridge": sc_real_bridge, "ads": sc_ads, "audio": sc_pause_audio, "storage": sc_storage,
        "inject": sc_injection, "lang": sc_lang, "mid": sc_midsession, "down": sc_server_down, "guest": sc_guest_abuse, "nowebgl": sc_nowebgl, "square": sc_square, "lateinit": sc_lateinit, "rewarded": sc_rewarded}


def main():
    want = sys.argv[1:] or list(SCEN)
    build_pkg()
    st = start_static()
    api = Api().start()
    try:
        with sync_playwright() as pw:
            for n in want:
                print(f"=== {n}", flush=True)
                t0 = time.time()
                try:
                    if api.p is None: api.start()
                    SCEN[n](pw, api)
                except Exception as e:
                    check(f"{n}: scenario crashed", False, repr(e))
                print(f"=== {n} done in {time.time()-t0:.0f}s", flush=True)
    finally:
        api.stop(); st.shutdown(); shutil.rmtree(PKG, ignore_errors=True)
    real = [r for r in RESULTS if not r.get("observation")]
    p = sum(r["ok"] for r in real); f = len(real) - p
    (OUT / "results.json").write_text(json.dumps(RESULTS, indent=1, ensure_ascii=False))
    print(f"# review: {p} passed, {f} failed")
    sys.exit(1 if f else 0)


if __name__ == "__main__":
    main()
