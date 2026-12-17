// Farm Village Online – Playgama build only: guest play, connection to the village server, offline mode, safe names and
// preset chat. game.js (patched by scripts/build-playgama.js) calls window.PGNet.api() instead of fetch().
//
// 1.2.1-1.2.3 No registration: there is no sign-in form. On start a guest account is created automatically
//   (POST /api/guest; on a server without that endpoint: POST /api/register with a generated safe name and a random
//   password). {name, password, token} are kept in PGStore (Bridge storage) so the same farm comes back next time and a
//   expired token is renewed with /api/login. If anything fails the player still plays (offline mode).
// 1.2.5 / isExternalCallsSupported: the only host outside the archive is the game's own API server (GAME_CONFIG.apiBase).
//   If the platform reports isExternalCallsSupported === false the server is never called: offline mode.
// Server asleep (Render free plan): the title screen says "connecting" / "waking up (up to a minute)", retries every 4 s
//   for up to 90 s, offers "Play offline" after 8 s and switches to offline when the server stays unreachable.
// Offline mode: the same game rules (src/game/engine.js + config.js, bundled as fvo-engine.js) run in the browser on a
//   separate local farm saved in PGStore; neighbours, map, chat and the shared silo need the server. From the game the
//   player can retry "Connect to the village" at any time.
// 4.1.12 Player names: only names built from the fixed word lists of src/game/names.js (guest names) are shown; any other
//   name (e.g. chosen on the website) is shown as "Farmer #1234". Chat: only fixed phrases can be sent, and only messages
//   that are exactly one of those phrases are shown (translated); free text from website players is never displayed.
(function () {
  'use strict';
  var W = window, D = document, log = W.__pgLog = W.__pgLog || [];
  var GC = W.GAME_CONFIG || {}, API = String(GC.apiBase || '').replace(/\/$/, '');
  var EN = W.FVOEngine; // {C: config, E: engine, N: names}
  var S = W.PGStore || { getItem: function () { return null; }, setItem: function () {}, removeItem: function () {}, flush: function () {} };
  var T = function (k, p) { return W.I18N ? W.I18N.t(k, p) : k; };
  var $ = function (id) { return D.getElementById(id); };
  var PHRASES = ['Hello!', 'Thanks for the help!', 'Nice farm!', "Let's fill the silo!", 'Come visit my farm!', 'Good luck!', 'See you later!', 'Need help watering?'];
  var net = { state: 'idle', reason: '', offline: false, forced: false, gen: 0 };
  W.__pgNet = net;

  // ---------- helpers ----------
  var rnd = function () { var a = new Uint32Array(1); crypto.getRandomValues(a); return a[0] / 4294967296; };
  var randPw = function () { var a = new Uint8Array(24); crypto.getRandomValues(a); return Array.prototype.map.call(a, function (x) { return ('0' + x.toString(16)).slice(-2); }).join(''); };
  var cred = function () { try { return JSON.parse(S.getItem('fvo_cred') || 'null'); } catch (e) { return null; } };
  var saveCred = function (c) { S.setItem('fvo_cred', JSON.stringify(c)); S.flush(); };
  function hash4(s) { var h = 2166136261; for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return String((h >>> 0) % 9000 + 1000); }
  function dn(name) { name = String(name == null ? '' : name); return EN.N.isSafeName(name) ? name : T('pg_farmer_n', { n: hash4(name.toLowerCase()) }); }
  W.__pgDN = dn;
  function http(path, body, method, tok, ms) {
    var ctl = new AbortController(), tm = setTimeout(function () { ctl.abort(); }, ms || 15000);
    return fetch(API + path, { method: method || (body ? 'POST' : 'GET'), signal: ctl.signal,
      headers: Object.assign({ 'Content-Type': 'application/json' }, tok ? { Authorization: 'Bearer ' + tok } : {}), body: body ? JSON.stringify(body) : undefined })
      .then(function (r) { return r.json().catch(function () { return { error: 'bad_response' }; }).then(function (j) { j = j && typeof j === 'object' ? j : { error: 'bad_response' }; j._status = r.status; return j; }); })
      .catch(function () { return { error: 'network', _status: 0 }; })
      .then(function (j) { clearTimeout(tm); return j; });
  }

  // ---------- account (guest) ----------
  function login(c) { return http('/api/login', { name: c.name, password: c.pw }).then(function (j) { if (j.token) { c.token = j.token; saveCred(c); log.push('net:login'); return true; } return j.error || 'login_failed'; }); }
  function createGuest() {
    if (!net.hasGuest) return registerFallback(0); // server without /api/guest (GET /api/config has no 'guest' flag)
    return http('/api/guest', {}).then(function (j) {
      if (j.token && j.name && j.password && EN.N.isSafeName(j.name)) { saveCred({ name: j.name, pw: j.password, token: j.token }); log.push('net:guest'); return true; }
      if (j._status === 401 || j._status === 404) return registerFallback(0); // server without /api/guest (not deployed yet)
      return j.error || 'guest_failed';
    });
  }
  function registerFallback(n) {
    var name = (cred() && cred().offlineName && n === 0) ? cred().offlineName : EN.N.guestName(rnd), pw = randPw();
    return http('/api/register', { name: name, password: pw }).then(function (j) {
      if (j.token) { saveCred({ name: name, pw: pw, token: j.token }); log.push('net:register-fallback'); return true; }
      if (j.error === 'name_taken' && n < 6) return registerFallback(n + 1);
      return j.error || 'register_failed';
    });
  }
  function ensureAccount() {
    var c = cred();
    if (c && c.token && c.name && c.pw) {
      return http('/api/me', null, 'GET', c.token).then(function (j) {
        if (j.state) return true;
        if (j._status === 401) return login(c).then(function (r) { return r === true ? true : r === 'bad_credentials' ? createGuest() : r; });
        return j.error || 'me_failed';
      });
    }
    return createGuest();
  }

  // ---------- connecting (title screen) ----------
  var waiters = [], onState = function () {};
  function setState(s, reason) {
    net.state = s; net.reason = reason || ''; if (s === 'online') net.offline = false; else if (s === 'offline') net.offline = true;
    log.push('net:' + s + (reason ? ':' + reason : ''));
    onState();
    if (s === 'online' || s === 'offline') { var w = waiters; waiters = []; w.forEach(function (f) { f(s); }); }
  }
  var settled = function () { return net.state === 'online' || net.state === 'offline' ? Promise.resolve(net.state) : new Promise(function (r) { waiters.push(r); }); };
  function connect(maxMs) {
    if (W.__pgExt === false) { setState('offline', 'platform'); return Promise.resolve('offline'); }
    if (!API) { setState('offline', 'no-api'); return Promise.resolve('offline'); }
    var t0 = Date.now(), gen = ++net.gen;
    var stale = function () { return gen !== net.gen || net.forced; };
    setState('connecting');
    var attempt = function () {
      return http('/api/config', null, 'GET', null, 10000).then(function (cfg) {
        if (stale()) return 'offline';
        if (cfg.crops) {
          net.hasGuest = cfg.guest === true;
          return ensureAccount().then(function (r) {
            if (stale()) return 'offline';
            if (r === true) { setState('online'); return 'online'; }
            if (r === 'network' && Date.now() - t0 < maxMs) return wait();
            setState('offline', String(r)); return 'offline';
          });
        }
        return wait();
      });
    };
    var wait = function () {
      if (stale()) return 'offline';
      if (Date.now() - t0 >= maxMs) { setState('offline', 'unreachable'); return 'offline'; }
      if (net.state === 'connecting') setState('waking');
      return new Promise(function (r) { setTimeout(r, 4000); }).then(attempt);
    };
    return attempt();
  }

  // ---------- offline mode (same rules as the server, src/game/engine.js) ----------
  var off = null;
  function offLoad() {
    if (off) return off;
    var c = cred(), raw = null; try { raw = JSON.parse(S.getItem('fvo_off') || 'null'); } catch (e) { raw = null; }
    var C = EN.C, E = EN.E;
    if (raw && raw.p && Array.isArray(raw.p.plots)) off = raw;
    else {
      var name = (c && c.name) || (c && c.offlineName) || EN.N.guestName(rnd);
      if (!c) S.setItem('fvo_cred', JSON.stringify({ offlineName: name }));
      off = { p: E.newPlayer(name, Date.now()), v: { goal: C.SILO_GOAL_START, points: 0, round: 1, buffUntil: 0, contrib: {} } };
    }
    off.p.pos = [0, 0];
    return off;
  }
  var offSave = function () { S.setItem('fvo_off', JSON.stringify(off)); };
  function villageView(v) { return { goal: v.goal, points: v.points, round: v.round, buffUntil: v.buffUntil, top: Object.keys(v.contrib).map(function (k) { return [k, v.contrib[k]]; }).sort(function (a, b) { return b[1] - a[1]; }).slice(0, 5) }; }
  function local(path, body) {
    var o = offLoad(), p = o.p, v = o.v, C = EN.C, E = EN.E, t = Date.now();
    var farm = function () { var g = 0, r = 0; p.plots.forEach(function (c) { if (c) { if (t >= c.readyAt) r++; else g++; } }); return { name: p.name, x: 0, y: 0, level: E.levelOf(p.xp), online: true, growing: g, ready: r }; };
    if (path === '/api/config') return { crops: C.CROPS, maxPlots: C.MAX_PLOTS, startPlots: C.START_PLOTS };
    if (path === '/api/me') return { state: E.view(p, t), online: [p.name], chat: [], village: villageView(v) };
    if (path === '/api/leaderboard') return { top: [{ name: p.name, level: E.levelOf(p.xp), xp: p.xp, coins: p.coins }], online: 1 };
    if (path === '/api/move') return { ok: true };
    if (path.indexOf('/api/world') === 0) {
      var f = farm(); f.plots = E.plotsView(p); f.tilled = p.plots.map(function (c, i) { return !c && !!(p.tilled && p.tilled[i]); });
      return { cx: 0, cy: 0, rx: C.WORLD_RADIUS_X, ry: C.WORLD_RADIUS_Y, me: [0, 0], farms: [f], total: 1, online: 1, unit: C.WORLD_UNIT, square: [1, 1], serverNow: t };
    }
    if (path.indexOf('/api/farm/') === 0) {
      if (decodeURIComponent(path.slice(10)).toLowerCase() !== p.name.toLowerCase()) return { error: 'no_such_player' };
      var vw = E.view(p, t); return { farm: { name: vw.name, level: vw.level, plots: vw.plots, tilled: vw.tilled, serverNow: t, x: 0, y: 0 } };
    }
    if (path === '/api/action') {
      var b = body || {}, r, buff = t < v.buffUntil;
      switch (b.type) {
        case 'buy': r = E.buy(p, b); break;
        case 'plant': r = E.plant(p, b, t, buff ? C.SILO_BUFF_MULT : 1); break;
        case 'water': r = E.water(p, b, t); break;
        case 'harvest': r = E.harvest(p, b, t); break;
        case 'sell': r = E.sell(p, b); break;
        case 'expand': r = E.expand(p); break;
        case 'till': r = E.till(p, b); break;
        case 'adReward': r = E.adReward ? E.adReward(p, t) : { error: 'pg_offline' }; break; // same daily limit as the server
        case 'donate':
          r = E.donate(p, b);
          if (r.ok) {
            v.points += r.points; v.contrib[p.name] = (v.contrib[p.name] || 0) + r.points;
            while (v.points >= v.goal) { v.points -= v.goal; v.round++; v.goal = Math.round(v.goal * C.SILO_GOAL_GROWTH); v.buffUntil = Math.max(t, v.buffUntil) + C.SILO_BUFF_MS; v.contrib = {}; }
            setTimeout(function () { if (W.__fvoVillage) W.__fvoVillage(villageView(v)); }, 0);
          }
          break;
        default: return { error: 'pg_offline' };
      }
      if (r.ok) offSave();
      return r.ok ? Object.assign({ ok: true }, r, { state: E.view(p, t) }) : r;
    }
    return { error: 'pg_offline' };
  }

  // ---------- API used by game.js ----------
  var reauthing = null;
  function reauth() {
    if (!reauthing) reauthing = (function () { var c = cred(); return c && c.pw ? login(c).then(function (r) { return r === true ? true : r === 'bad_credentials' ? createGuest() : false; }) : createGuest(); })()
      .then(function (r) { reauthing = null; return r === true; });
    return reauthing;
  }
  function api(path, body, method) {
    if (net.offline) return Promise.resolve(local(path, body, method));
    var c = cred() || {};
    return http(path, body, method, c.token).then(function (j) {
      if (j._status === 401 && path !== '/api/login') {
        return reauth().then(function (ok) { if (!ok) return { error: 'unauthorized' }; return http(path, body, method, (cred() || {}).token).then(strip); });
      }
      return strip(j);
    });
  }
  function strip(j) { delete j._status; return j; }
  function move(b) {
    if (net.offline) return;
    var c = cred(); if (!c || !c.token) return;
    fetch(API + '/api/move', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + c.token }, body: JSON.stringify(b), keepalive: true }).catch(function () {});
  }
  function phrase(text) { return PHRASES.indexOf(String(text)); }
  function phrases(box, send) {
    if (!box) return;
    var draw = function () {
      box.replaceChildren();
      PHRASES.forEach(function (p, i) {
        var b = D.createElement('button'); b.type = 'button'; b.className = 'btn sm wood'; b.textContent = T('pg_p' + (i + 1));
        b.addEventListener('click', function () { send(p); }); box.appendChild(b);
      });
    };
    draw(); W.addEventListener('i18n:change', draw);
  }

  // ---------- title screen: Play / Play offline / status / privacy, game_ready ----------
  function status(txt) { var s = $('pg-status'); if (s) s.textContent = txt || ''; }
  function title(game) {
    var play = $('pg-play'), offBtn = $('pg-offline'), started = false, offTimer = 0;
    var paint = function () {
      var s = net.state;
      var busy = /^(register_limit|rate_limited|server_full|busy)$/.test(net.reason);
      status(s === 'connecting' ? T('pg_connecting') : s === 'waking' ? T('pg_waking') : s === 'offline' ? T(busy ? 'pg_offline_busy' : 'pg_offline_status') : s === 'online' ? T('pg_ready') : '');
      if (s === 'offline' && offBtn) offBtn.hidden = true;
    };
    onState = paint; W.addEventListener('i18n:change', paint);
    var go = function (mode) {
      if (started) return; started = true; clearTimeout(offTimer);
      if (mode === 'offline' && net.state !== 'offline') { net.forced = true; net.gen++; setState('offline', 'player'); }
      if (play) play.disabled = true; if (offBtn) offBtn.hidden = true;
      Promise.resolve(game.play()).then(function (ok) {
        if (!ok) { started = false; if (play) play.disabled = false; return; }
        var bar = $('pg-offline-bar'); if (bar) bar.hidden = !net.offline;
      });
    };
    if (play) play.addEventListener('click', function () {
      if (net.state === 'online' || net.state === 'offline') return go(net.state);
      play.disabled = true; paint();
      offTimer = setTimeout(function () { if (offBtn && net.state !== 'online') offBtn.hidden = false; }, 8000);
      settled().then(function (s) { if (!net.forced) { play.disabled = false; go(s); } });
    });
    if (offBtn) offBtn.addEventListener('click', function () { go('offline'); });
    var on = $('pg-online');
    if (on) on.addEventListener('click', function () {
      on.disabled = true; net.forced = false; net.state = 'idle';
      connect(20000).then(function (s) {
        on.disabled = false;
        if (s === 'online') { $('pg-offline-bar').hidden = true; if (W.__fvoReenter) W.__fvoReenter(); }
        else if (W.__fvoToast) W.__fvoToast(T('pg_still_offline'), true);
      });
    });
    // privacy & credits dialog
    var dlg = $('pg-privacy');
    var openP = function () { if (dlg) { dlg.hidden = false; var c = $('pg-privacy-close'); if (c) c.focus(); } };
    D.querySelectorAll('[data-pg-privacy]').forEach(function (b) { b.addEventListener('click', openP); });
    if ($('pg-privacy-close')) $('pg-privacy-close').addEventListener('click', function () { dlg.hidden = true; });
    // game_ready once the title screen is interactive: 3D scene (or the 2D fallback) up, texts translated, Play visible
    var t0 = performance.now();
    (function check() {
      var sceneOk = D.body.classList.contains('has3d') || D.body.classList.contains('no3d');
      var vis = play && play.getClientRects().length > 0 && getComputedStyle(play).visibility !== 'hidden';
      if (!(sceneOk && vis) && performance.now() - t0 < 30000) { setTimeout(check, 100); return; }
      requestAnimationFrame(function () { requestAnimationFrame(function () {
        W.__pgReadyAt = { t: Math.round(performance.now()), scene: sceneOk, play: !!vis, net: net.state };
        if (W.PortalAds) W.PortalAds.loadingDone();
      }); });
    })();
    paint();
  }

  W.PGNet = {
    get offline() { return net.offline; }, get state() { return net.state; },
    get touch() { return D.documentElement.classList.contains('pg-touch'); },
    api: api, move: move, dn: dn, phrase: phrase, phrases: phrases, title: title, PHRASES: PHRASES,
  };
  connect(90000); // start right away (in the background of the title screen)
})();
