// Farm Village Online – Playgama build only. scripts/build-playgama.js inlines this file into index.html right after the
// Playgama Bridge <script> (first script in <head>, synchronous, file inside the archive: vendor/playgama-bridge/).
// Nothing of the game (CSS, three.js, game code, fonts, sounds) is requested before bridge.initialize() and the single
// storage.get have finished: the loader at the end of index.html waits for window.__pgBoot (Bridge "Required steps" 2, 4).
//
//   window.__pgBoot   Promise<boolean>: true = Bridge initialized (false after 20 s / 3 failed attempts; see below)
//   window.PGStore    localStorage-compatible object (getItem/setItem/removeItem/key/length/flush). The build rewrites the
//                     game's `localStorage` to PGStore, so progress is saved ONLY through bridge.storage (3.2.1): all items
//                     live in ONE Bridge key 'fvo' (JSON), read with ONE storage.get(['fvo']) at startup and written with ONE
//                     storage.set at most every 20 s (first change at once, later ones coalesced), at once when the tab
//                     is hidden / the page is left, and at natural breaks (PGStore.flush(): before every interstitial,
//                     after the guest account was created). If the startup read fails, nothing is ever written.
//   window.__pgLang   bridge.platform.language (3.4: the only source of the UI language)
//   window.__pgExt    bridge.platform.isExternalCallsSupported (false -> the game never calls its server: offline mode)
//   html.pg-touch / html.pg-desktop   from bridge.device.type (1.4.7, 1.5.3: hints and the joystick follow the device type)
//   Esc               swallowed in the capture phase (1.5.2: Esc is not used by the game)
//   window.__pgLog    QA: what the boot, ads and network layers did, in order.
(function () {
  'use strict';
  var W = window, D = document, log = W.__pgLog = W.__pgLog || [];
  ['keydown', 'keyup', 'keypress'].forEach(function (t) {
    W.addEventListener(t, function (e) {
      if (e.key === 'Escape' || e.key === 'Esc' || e.code === 'Escape') { e.stopImmediatePropagation(); if (t === 'keydown') log.push('esc-ignored'); }
    }, true);
  });
  var B = W.bridge || null;
  W.__pgProgress = function (p) { try { if (B && B.isInitialized !== false) B.setGameLoadingProgress(p); } catch (e) { /* optional */ } };

  // ---- storage (3.2.1, Required step 4) --------------------------------------------------------------------------
  var SKEY = 'fvo', data = {}, writable = false, pending = false, MIN_GAP = 20000, last = -1e9, timer = 0;
  var has = function (k) { return Object.prototype.hasOwnProperty.call(data, k); };
  function write() {
    pending = false; clearTimeout(timer); timer = 0;
    if (!writable || !B) return;
    last = Date.now();
    try { log.push('storage-set'); Promise.resolve(B.storage.set([SKEY], [JSON.stringify(data)])).catch(function () { log.push('storage-set-failed'); }); }
    catch (e) { log.push('storage-set-failed'); }
  }
  function changed() {
    if (pending) return;
    pending = true;
    var wait = last + MIN_GAP - Date.now();
    if (wait <= 0 || D.visibilityState === 'hidden') Promise.resolve().then(function () { if (pending) write(); });
    else timer = setTimeout(function () { if (pending) write(); }, wait);
  }
  function flush() { if (pending) write(); }
  D.addEventListener('visibilitychange', function () { if (D.visibilityState === 'hidden') flush(); });
  W.addEventListener('pagehide', flush);
  W.PGStore = {
    getItem: function (k) { k = String(k); return has(k) ? data[k] : null; },
    setItem: function (k, v) { k = String(k); v = String(v); if (data[k] === v) return; data[k] = v; changed(); },
    removeItem: function (k) { k = String(k); if (has(k)) { delete data[k]; changed(); } },
    clear: function () { data = {}; changed(); },
    key: function (i) { var k = Object.keys(data)[i]; return k === undefined ? null : k; },
    get length() { return Object.keys(data).length; },
    flush: flush,
    get writable() { return writable; },
  };

  // ---- initialize, read platform settings, load the save (Required steps 2-4) -----------------------------------------
  // initialize() is retried (3 attempts: now, +3 s, +10 s). If it has not succeeded after 20 s the game starts anyway
  // (window.__pgBoot resolves false): progress is kept in memory. When initialize() succeeds later, the platform values
  // are applied, the save is read and merged (keys of this session win), writing starts, and the event 'pg:bridge-ready'
  // tells pg-ads.js to hook the ad/pause/audio events and to send game_ready if the title is already interactive.
  var attempts = 0, settled = false, finish = null;
  var setDevice = function (dev) {
    var c = D.documentElement.classList; c.remove('pg-touch'); c.remove('pg-desktop');
    c.add(dev === 'mobile' || dev === 'tablet' ? 'pg-touch' : 'pg-desktop');
  };
  function afterInit(late) {
    log.push(late ? 'init:ok-late' : 'init:ok');
    W.__pgProgress(10);
    try { W.__pgLang = B.platform.language || 'en'; } catch (e) { W.__pgLang = 'en'; }
    log.push('language:' + W.__pgLang);
    try { W.__pgExt = B.platform.isExternalCallsSupported; } catch (e) { W.__pgExt = undefined; }
    log.push('external-calls:' + W.__pgExt);
    var dev = 'desktop'; try { dev = (B.device && B.device.type) || 'desktop'; } catch (e) { /* desktop */ }
    setDevice(dev); log.push('device:' + dev);
    return Promise.resolve().then(function () { return B.storage.get([SKEY]); }).then(function (v) {
      v = Array.isArray(v) ? v[0] : v;
      if (typeof v === 'string') v = v ? JSON.parse(v) : null;
      var kept = [];
      if (v && typeof v === 'object') Object.keys(v).forEach(function (k) { if (has(k)) kept.push(k); else data[k] = String(v[k]); });
      if (kept.length) log.push('storage-merge-kept-local:' + kept.join(','));
      writable = true;
      log.push('storage-loaded:' + Object.keys(data).length);
      if (late && Object.keys(data).length) { pending = false; changed(); } // write what this session did before init
    }).catch(function () { log.push('storage-get-failed'); }).then(function () { W.__pgProgress(30); });
  }
  W.__pgBoot = new Promise(function (resolve) {
    finish = function (ok) { if (settled) return; settled = true; if (!ok) setDevice('desktop'); resolve(ok); };
    if (!B) { log.push('boot:no-bridge'); finish(false); return; }
    var to = setTimeout(function () { if (!settled) { log.push('init-timeout'); finish(false); } }, 20000);
    (function attempt() {
      attempts++;
      Promise.resolve().then(function () { return B.initialize(); }).then(function () {
        var late = settled;
        return afterInit(late).then(function () {
          if (!late) { clearTimeout(to); finish(true); return; }
          W.__pgLateBridge = true;
          try { if (W.I18N && W.I18N.match && W.I18N.match(W.__pgLang) && W.I18N.match(W.__pgLang) !== W.I18N.lang) W.I18N.set(W.__pgLang); } catch (e) { /* keep */ }
          W.dispatchEvent(new Event('pg:bridge-ready'));
        });
      }, function (e) {
        log.push('init-failed:' + attempts + ':' + (e && e.message || e));
        if (attempts < 3) setTimeout(attempt, attempts === 1 ? 3000 : 10000);
        else { log.push('init-gave-up'); clearTimeout(to); finish(false); }
      });
    })();
  });
})();
