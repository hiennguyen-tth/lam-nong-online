"""Playgama package test harness (Chromium via Playwright, real mouse / touchscreen input).

* The package under test is built by scripts/build-portal.js playgama with API_BASE pointing at a LOCAL game server
  (`node server.js`, fresh data dir) because this sandbox cannot reach lam-nong-online.onrender.com. `same_as_shipped()`
  proves that this test build differs from the shipped dist/playgama only by the API address string.
* The archive is served by its own 127.0.0.1 server (origin A); the API runs on another port (origin B): every API call
  is a real cross-origin request (CORS preflight, EventSource).
* EVERY request is recorded (all frames). Anything that does not go to the archive server or the API server is aborted
  and reported as a violation.
* bridge='mock': vendor/playgama-bridge/playgama-bridge.js (a file in the archive) is answered with MOCK, a recording
  window.bridge with the documented v2 API. Query parameters: pgmode (ad outcome), pgdev (device.type), pglang
  (platform.language), pginit=slow|fail1|failall|never (initialize outcome), pgaudio=0 (isAudioEnabled false), pgrw=0 (no rewarded), pgext=0 (isExternalCallsSupported false).
  Storage lives in window.name (survives reloads of the same tab, never Web Storage).
* bridge='real': the vendored, unmodified Bridge 2.5.3 runs (its built-in 'mock' platform on 127.0.0.1).
* Each browser context gets its own X-Forwarded-For address (server started with TRUST_PROXY_HOPS=1), so the server's
  per-IP guest limits behave like for many different players.
"""
import functools, http.server, json, os, pathlib, re, shutil, socket, socketserver, subprocess, sys, threading, time, urllib.request
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parents[2]
ARGS = ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--autoplay-policy=no-user-gesture-required"]
BRIDGE_PATH = "vendor/playgama-bridge/playgama-bridge.js"
SHIPPED = ROOT / "dist" / "playgama"
TESTBUILD = ROOT / "dist" / "qc" / "pg-test"
OUT = ROOT / "dist" / "qc" / "playgama"
LIVE_API = "https://lam-nong-online.onrender.com"

MOCK = r"""(function(){var q=new URLSearchParams(location.search),M=function(){return window.__pgMode||q.get('pgmode')||'complete'},
T=function(){return Math.round(performance.now())};var C=window.__pgCalls=[];var L=function(n){C.push([n,T()])};
var E={INTERSTITIAL_STATE_CHANGED:'interstitial_state_changed',REWARDED_STATE_CHANGED:'rewarded_state_changed',PAUSE_STATE_CHANGED:'pause_state_changed',
AUDIO_STATE_CHANGED:'audio_state_changed',VISIBILITY_STATE_CHANGED:'visibility_state_changed',ORIENTATION_STATE_CHANGED:'orientation_state_changed'};
var subs={};var on=function(m){return function(e,cb){L(m+'.on:'+e);(subs[e]=subs[e]||[]).push(cb)}};var off=function(e,cb){subs[e]=(subs[e]||[]).filter(function(x){return x!==cb})};
var emit=function(e,v){L('emit:'+e+':'+v);(subs[e]||[]).slice().forEach(function(cb){try{cb(v)}catch(x){L('handler-threw:'+x)}})};
window.__pgFire=emit;
var db={};try{if(window.name.indexOf('pgdb:')===0)db=JSON.parse(window.name.slice(5))}catch(e){db={}}
window.__pgDB=db;var persist=function(){window.name='pgdb:'+JSON.stringify(db)};
var inited=false;var need=function(n){if(!inited)L('CALLED-BEFORE-INIT:'+n)};
var ad={isInterstitialSupported:true,isRewardedSupported:q.get('pgrw')!=='0',isBannerSupported:false,interstitialState:null,rewardedState:null,
 minimumDelayBetweenInterstitial:60,on:on('advertisement'),off:off};
var run=function(kind){var m=M(),hold=window.__pgHold||400,EV=kind==='rewarded'?E.REWARDED_STATE_CHANGED:E.INTERSTITIAL_STATE_CHANGED;
 var set=function(s){ad[kind+'State']=s;emit(EV,s)};L('show'+(kind==='rewarded'?'Rewarded':'Interstitial')+':'+m);
 setTimeout(function(){set('loading');setTimeout(function(){
  if(m==='fail'){set('failed');return}
  if(m==='noopen'){set('closed');return}
  set('opened');setTimeout(function(){
   if(m==='startfail'){set('failed');return}
   if(kind==='rewarded'&&(m==='complete'||m==='rewardfail'))set('rewarded');
   if(m==='rewardfail'){set('failed');return}
   set('closed')},hold)},60)},20)};
ad.showInterstitial=function(){need('showInterstitial');run('interstitial')};
ad.showRewarded=function(){need('showRewarded');run('rewarded')};
window.bridge={EVENT_NAME:E,
 initialize:function(){L('initialize');var md=q.get('pginit')||'';window.__pgInitN=(window.__pgInitN||0)+1;var n=window.__pgInitN;
  return new Promise(function(r,j){if(md==='never')return;if(md==='fail1'&&n===1){setTimeout(function(){L('initialize:rejected');j(new Error('init failed'))},50);return}
  if(md==='failall'){setTimeout(function(){L('initialize:rejected');j(new Error('init failed'))},50);return}
  setTimeout(function(){inited=true;L('initialize:resolved');r()},md==='slow'?25000:50)})},
 get isInitialized(){return inited},
 setGameLoadingProgress:function(p){need('setGameLoadingProgress');L('progress:'+p)},
 platform:{id:'playgama',language:q.get('pglang')||'en',isAudioEnabled:q.get('pgaudio')!=='0',isExternalLinksAllowed:false,isExternalCallsSupported:q.get('pgext')!=='0',payload:null,
  sendMessage:function(m){need('sendMessage');L('sendMessage:'+m);return Promise.resolve()},on:on('platform'),off:off},
 device:{type:q.get('pgdev')||'desktop',os:'other',on:on('device'),off:off},
 storage:{get:function(k){need('storage.get');L('storage.get:'+JSON.stringify(k));var ks=Array.isArray(k)?k:[k];var v=ks.map(function(x){return x in db?db[x]:null});return Promise.resolve(Array.isArray(k)?v:v[0])},
  set:function(k,v){need('storage.set');L('storage.set:'+JSON.stringify(k));var ks=Array.isArray(k)?k:[k],vs=Array.isArray(k)?v:[v];ks.forEach(function(x,i){db[x]=vs[i]});persist();return Promise.resolve()},
  delete:function(k){need('storage.delete');L('storage.delete:'+JSON.stringify(k));(Array.isArray(k)?k:[k]).forEach(function(x){delete db[x]});persist();return Promise.resolve()}},
 advertisement:ad,
 player:{isAuthorizationSupported:false,isAuthorized:false},payments:{isSupported:false},leaderboards:{type:'not_available'}};
L('loaded');})();"""
# real Bridge: record initialize / setGameLoadingProgress on the top-level object; module calls come from ?debug=true logs
REAL_SPY = r"""(()=>{window.__pgReal=[];const T=()=>Math.round(performance.now());let b;
Object.defineProperty(window,'bridge',{configurable:true,get(){return b},set(v){b=v;try{
 const gp=v.setGameLoadingProgress.bind(v);v.setGameLoadingProgress=function(p){__pgReal.push(['progress:'+p,T()]);return gp(p)};
 const ini=v.initialize.bind(v);v.initialize=function(){__pgReal.push(['initialize',T()]);return ini.apply(null,arguments).then(r=>{__pgReal.push(['initialize:resolved',T()]);return r})};
}catch(e){window.__pgSpyErr=String(e)}}});})();"""
SDK_LOG_RE = re.compile(r"%c \[(\w+)\] (\w+)\(\) .*?border-radius: 4px\s*(.*)$", re.S)
INIT = r"""(()=>{window.__webStorage=[];for(const f of ['getItem','setItem','removeItem','clear','key']){const o=Storage.prototype[f];
Storage.prototype[f]=function(){window.__webStorage.push([this===window.sessionStorage?'session':'local',f,String(arguments[0]||'').slice(0,60)]);return o.apply(this,arguments)}}
window.__osc=0;if(window.AudioContext){const o=AudioContext.prototype.createOscillator;AudioContext.prototype.createOscillator=function(){window.__osc++;return o.apply(this,arguments)};}
window.__reqLog=[];const of=window.fetch;window.fetch=function(u){try{window.__reqLog.push([String(u&&u.url||u),Math.round(performance.now())])}catch(e){}return of.apply(this,arguments)};
window.__draws=0;for(const C of [window.WebGLRenderingContext,window.WebGL2RenderingContext]){if(!C)continue;for(const f of ['drawArrays','drawElements','drawArraysInstanced','drawElementsInstanced']){const o=C.prototype[f];if(o)C.prototype[f]=function(){window.__draws++;return o.apply(this,arguments)}}}
const AC=window.AudioContext;window.__taps=[];
if(AC){const orig=AudioNode.prototype.connect;AudioNode.prototype.connect=function(d,...a){if(typeof AudioDestinationNode!=='undefined'&&d instanceof AudioDestinationNode){const c=d.context;let t=c.__tap;if(!t){t=c.__tap=c.createAnalyser();t.fftSize=2048;orig.call(t,d);__taps.push(t)}return orig.call(this,t,...a)}return orig.call(this,d,...a)}}
window.__rms=()=>{let m=0;for(const t of __taps){if(t.context.state!=='running')continue;const b=new Float32Array(t.fftSize);t.getFloatTimeDomainData(b);let s=0;for(const v of b)s+=v*v;m=Math.max(m,Math.sqrt(s/b.length))}return m};
})();"""
# visible text / emoji probe (text nodes + ::before/::after content + attributes a player can see)
VISIBLE = r"""(()=>{const E=/(?:[\u2190-\u21FF\u2300-\u23FF\u25A0-\u25FF\u2600-\u27BF\u2B00-\u2BFF\uFF0B]|[\uD83C-\uD83E][\uDC00-\uDFFF])/;
const vis=e=>{for(let x=e;x&&x!==document.documentElement;x=x.parentElement){const c=getComputedStyle(x);if(c.display==='none'||c.visibility==='hidden'||x.hidden)return false;if(x.classList&&x.classList.contains('pgi-t'))return false}const r=e.getClientRects();return r.length>0&&r[0].width>1};
const out={text:'',emoji:[],placeholderIcons:0};const w=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);
for(let n=w.nextNode();n;n=w.nextNode()){if(!n.data.trim()||!n.parentElement||['SCRIPT','STYLE'].includes(n.parentElement.nodeName))continue;if(!vis(n.parentElement))continue;out.text+=n.data+' ';const m=n.data.match(E);if(m)out.emoji.push(n.data.trim().slice(0,40))}
document.querySelectorAll('*').forEach(e=>{for(const p of ['::before','::after','::marker']){const c=getComputedStyle(e,p).content;if(c&&c!=='none'&&c!=='normal'&&E.test(c)&&vis(e))out.emoji.push('css '+p+' '+c)}
 const cs=getComputedStyle(e);if(cs.display==='list-item'&&vis(e)){const t=cs.listStyleType||'';if(E.test(t))out.emoji.push('css list-style-type '+t);if(cs.listStyleImage&&cs.listStyleImage!=='none')out.emoji.push('css list-style-image '+cs.listStyleImage.slice(0,60))}});
document.querySelectorAll('.pgi-x').forEach(e=>{if(vis(e))out.placeholderIcons++});
document.querySelectorAll('[title],[placeholder],option').forEach(e=>{const v=(e.getAttribute('title')||'')+(e.getAttribute('placeholder')||'')+(e.nodeName==='OPTION'?e.textContent:'');if(E.test(v))out.emoji.push('attr '+v.slice(0,40))});
return out})()"""


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a, **k):
        pass

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()


def free_port():
    s = socket.socket(); s.bind(("127.0.0.1", 0)); p = s.getsockname()[1]; s.close(); return p


API_PORT = int(os.environ.get("PG_API_PORT", "39170"))
API = f"http://127.0.0.1:{API_PORT}"


def build_test_package():
    """dist/qc/pg-test = the playgama build with API_BASE=local server (and dist/playgama = shipped build)."""
    env = dict(os.environ, API_BASE=API, PORTAL_OUT=str(TESTBUILD))
    subprocess.run(["node", "scripts/build-portal.js", "playgama"], cwd=ROOT, env=env, check=True, stdout=subprocess.DEVNULL)
    return TESTBUILD


def same_as_shipped():
    """Every file of the test build equals the shipped build once the API address string is swapped back."""
    diffs, n = [], 0
    for f in sorted(SHIPPED.rglob("*")):
        if f.is_dir():
            continue
        rel = f.relative_to(SHIPPED); g = TESTBUILD / rel; n += 1
        if not g.exists():
            diffs.append(f"missing {rel}"); continue
        a, b = f.read_bytes(), g.read_bytes()
        if a != b and a != b.replace(API.encode(), LIVE_API.encode()).replace(f"127.0.0.1:{API_PORT}".encode(), b"lam-nong-online.onrender.com"):
            diffs.append(str(rel))
    extra = [str(g.relative_to(TESTBUILD)) for g in TESTBUILD.rglob("*") if g.is_file() and not (SHIPPED / g.relative_to(TESTBUILD)).exists()]
    return n, diffs + [f"extra {e}" for e in extra]


class Server:
    """The real game server (node server.js) with a fresh data directory."""
    def __init__(self, port=API_PORT, delay=0, env=None):
        self.port, self.proc = port, None
        self.data = pathlib.Path(f"/tmp/pg-srv-{port}-{int(time.time()*1000)}")
        self.env = dict(os.environ, PORT=str(port), DATA_DIR=str(self.data), BASE_URL=f"http://127.0.0.1:{port}", TRUST_PROXY_HOPS="1", GUEST_PER_IP_DAY="1000", **(env or {}))
        if delay:
            threading.Timer(delay, self.start).start()
        else:
            self.start()

    def start(self):
        s = socket.socket()
        s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)  # TIME_WAIT is fine; a listening server is not
        try:
            s.bind(("127.0.0.1", self.port))
        except OSError:
            raise RuntimeError(f"port {self.port} is busy (a leftover test server?)")
        finally:
            s.close()
        self.proc = subprocess.Popen(["node", "server.js"], cwd=ROOT, env=self.env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        for _ in range(100):
            try:
                urllib.request.urlopen(f"http://127.0.0.1:{self.port}/healthz", timeout=1)
                if self.proc.poll() is None:
                    return
            except Exception:  # noqa: BLE001
                time.sleep(0.1)
        raise RuntimeError("server did not start")

    def call(self, path, body=None, token=None, ip="10.9.9.9"):
        req = urllib.request.Request(f"http://127.0.0.1:{self.port}{path}", data=json.dumps(body).encode() if body is not None else None,
                                     headers={"Content-Type": "application/json", "X-Forwarded-For": ip, **({"Authorization": "Bearer " + token} if token else {})},
                                     method="POST" if body is not None else "GET")
        try:
            with urllib.request.urlopen(req, timeout=10) as r:
                return json.loads(r.read() or b"{}")
        except urllib.error.HTTPError as e:
            return {"status": e.code, **json.loads(e.read() or b"{}")}

    def stop(self):
        # SIGTERM -> the server ends SSE streams, closes all connections and saves; if it is not gone within 15 s it is
        # killed (an unclean stop of a test server must not crash the test run)
        if self.proc:
            self.proc.terminate()
            try:
                self.proc.wait(15)
            except subprocess.TimeoutExpired:
                self.proc.kill(); self.proc.wait(10)
            self.proc = None
        shutil.rmtree(self.data, ignore_errors=True)


class PG:
    ip_n = 0

    def __init__(self, name, pkg=TESTBUILD):
        self.name = name
        self.out = OUT / name
        self.out.mkdir(parents=True, exist_ok=True)
        self.p = sync_playwright().start()
        self.b = self.p.chromium.launch(args=ARGS)
        self.srv = socketserver.ThreadingTCPServer(("127.0.0.1", 0), functools.partial(Quiet, directory=str(pkg)))
        self.srv.daemon_threads = True
        threading.Thread(target=self.srv.serve_forever, daemon=True).start()
        self.base = f"http://127.0.0.1:{self.srv.server_address[1]}/"
        self.errors, self.checks, self.requests, self.violations, self.n = [], [], [], [], 0
        self.ctx = None
        self.expected_console = []  # regexes for console messages a test provokes on purpose (reported separately)

    def new_ctx(self, w=1280, h=720, mob=False, bridge="mock", init=None):
        if self.ctx:
            self.ctx.close()
        PG.ip_n += 1
        kw = dict(viewport={"width": w, "height": h}, extra_http_headers={"X-Forwarded-For": f"10.1.{PG.ip_n // 250}.{PG.ip_n % 250 + 1}"})
        if mob:
            kw.update(is_mobile=True, has_touch=True, device_scale_factor=2)
        self.ctx = self.b.new_context(**kw)
        self.mob = mob
        pg = self.pg = self.ctx.new_page()
        pg.set_default_timeout(60000)
        self.sdk_calls = []
        pg.on("console", lambda m: m.type == "error" and self.errors.append(f"{self.name}: console.error: {m.text}"))
        pg.on("pageerror", lambda e: self.errors.append(f"{self.name}: pageerror: {e}"))

        def on_info(m):
            if m.type == "info":
                x = SDK_LOG_RE.search(m.text)
                if x:
                    self.sdk_calls.append(f"{x.group(1)}.{x.group(2)}:{x.group(3)[:80]}")
        pg.on("console", on_info)

        def on_req(r):
            u = r.url
            self.requests.append({"url": u.split("?")[0][:200], "type": r.resource_type, "t": time.time()})
            if u.startswith(self.base) or u.startswith(API + "/") or u.startswith("data:") or u.startswith("blob:"):
                return
            self.violations.append(u[:200])
        pg.on("request", on_req)
        if bridge == "mock":
            pg.route(self.base + BRIDGE_PATH, lambda r: r.fulfill(status=200, content_type="application/javascript", body=MOCK))
        pg.route(lambda u: not (u.startswith(self.base) or u.startswith(API + "/") or u.startswith("data:") or u.startswith("blob:")), lambda r: r.abort())
        pg.add_init_script(INIT)
        if bridge == "real":
            pg.add_init_script(REAL_SPY)
        if init:
            pg.add_init_script(init)
        return pg

    def open(self, query=""):
        self.pg.goto(self.base + "index.html" + (("?" + query) if query else ""))

    # ---- assertions / helpers ----
    def check(self, name, cond, detail=""):
        d = detail if isinstance(detail, str) else json.dumps(detail, ensure_ascii=False, default=str)
        self.checks.append({"check": name, "ok": bool(cond), "detail": d[:3000]})
        print(("PASS " if cond else "FAIL ") + f"[{self.name}] {name}" + (f"  [{d[:300]}]" if d else ""), flush=True)
        return bool(cond)

    def na(self, name, why):
        self.checks.append({"check": name, "ok": None, "detail": why})
        print(f"N/A  [{self.name}] {name}  [{why}]", flush=True)

    def ev(self, js, arg=None):
        return self.pg.evaluate(js) if arg is None else self.pg.evaluate(js, arg)

    def until(self, js, timeout=60):
        t = time.time()
        while time.time() - t < timeout:
            try:
                if self.pg.evaluate(js):
                    return True
            except Exception:  # noqa: BLE001
                pass
            self.pg.wait_for_timeout(200)
        return False

    def shot(self, name):
        self.n += 1
        f = self.out / f"{self.n:03d}-{name}.png"
        self.pg.screenshot(path=str(f))
        return f

    def visible(self, sel):
        return self.ev("(s)=>{const e=document.querySelector(s);if(!e)return false;for(let x=e;x;x=x.parentElement){if(x.hidden)return false;const c=getComputedStyle(x);if(c.display==='none'||c.visibility==='hidden')return false}return e.getClientRects().length>0}", sel)

    def tap_xy(self, x, y):
        (self.pg.touchscreen.tap if self.mob else self.pg.mouse.click)(x, y)

    def press(self, sel, moving=False):
        # real input (CDP mouse click / touchscreen tap) after Playwright's actionability checks (visible, stable,
        # receives events at its centre)
        loc = self.pg.locator(sel).first
        loc.wait_for(state="visible")
        if moving:  # animated element (e.g. the pulsing rewarded button) is never "stable": real input at its centre
            box = loc.bounding_box(); self.tap_xy(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2); return
        (loc.tap if self.mob else loc.click)(timeout=30000)

    def calls(self):
        return [x[0] for x in (self.ev("window.__pgCalls?window.__pgCalls.slice():[]") or [])]

    def log(self):
        return self.ev("(window.__pgLog||[]).slice()")

    def play(self, timeout=60):
        """Title screen -> real click/tap on Play -> in the game (no registration step)."""
        self.until("document.getElementById('pg-play') && getComputedStyle(document.getElementById('pg-play')).visibility!=='hidden' && (document.body.classList.contains('has3d')||document.body.classList.contains('no3d'))", 60)
        self.pg.wait_for_timeout(300)
        self.press("#pg-play")
        return self.until("document.body.classList.contains('is-game') && !!document.getElementById('hud-name').textContent", timeout)

    def plot_xy(self, i, owner=None):
        return self.ev("([i,o])=>{const F=window.__farm3d;const me=o||document.getElementById('hud-name').textContent;const p=F.plotXZ(me,i);if(!p)return null;const s=F.project(p[0],0.3,p[1]);const r=document.getElementById('scene').getBoundingClientRect();return {x:r.left+s.x,y:r.top+s.y,ok:s.ok}}", [i, owner])

    def tap_plot(self, i):
        xy = self.plot_xy(i)
        if not xy or not xy["ok"]:
            return False
        self.tap_xy(xy["x"], xy["y"])
        return True

    def visible_text(self):
        return self.ev(VISIBLE)

    def finish(self, extra=None):
        failed = [c for c in self.checks if c["ok"] is False]
        expected = [e for e in self.errors if any(re.search(x, e) for x in self.expected_console)]
        self.errors = [e for e in self.errors if e not in expected]
        extra = {**(extra or {}), "expected_console_messages": {"patterns": self.expected_console, "count": len(expected), "sample": expected[:3]}}
        res = {"name": self.name, "passed": sum(1 for c in self.checks if c["ok"]), "failed": failed, "na": [c for c in self.checks if c["ok"] is None],
               "console_errors": self.errors, "network_violations": self.violations, "requests_total": len(self.requests),
               "hosts": sorted({urlparse(r["url"]).netloc for r in self.requests if r["url"].startswith("http")}), "checks": self.checks, **(extra or {})}
        (self.out / "result.json").write_text(json.dumps(res, indent=1, ensure_ascii=False))
        try:
            if self.ctx:
                self.ctx.close()
            self.b.close(); self.p.stop()
        finally:
            self.srv.shutdown()
        print(json.dumps({"name": self.name, "passed": res["passed"], "failed": len(failed), "na": len(res["na"]), "console_errors": len(self.errors), "expected_console": len(expected),
                          "network_violations": len(self.violations), "requests": len(self.requests), "hosts": res["hosts"]}, ensure_ascii=False))
        return 1 if failed or self.errors or self.violations else 0
