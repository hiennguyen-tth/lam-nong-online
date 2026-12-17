// Reviewer's own Playgama Bridge stand-in (written independently of tests/playgama/pglib.py). Served in place of
// vendor/playgama-bridge/playgama-bridge.js by review_pw.py. Configured by window.__MOCKCFG (set by an init script):
//   lang, device ('desktop'|'mobile'|'tablet'), audio (bool), ext (isExternalCallsSupported), initDelay (ms),
//   adMode ('manual'|'auto'|'fail'), rewardMode ('full'|'closed_no_reward'|'rewarded_then_failed'), store (initial JSON)
// Everything the game does is recorded in window.__mock.calls as {t, what, arg}.
(function () {
  var cfg = window.__MOCKCFG || {};
  var rec = { calls: [], ls: {}, adOpen: false, listeners: {} };
  window.__mock = rec;
  var now = function () { return performance.now(); };
  var log = function (what, arg) { rec.calls.push({ t: now(), what: what, arg: arg === undefined ? null : arg }); };
  var on = function (ev, cb) { (rec.listeners[ev] = rec.listeners[ev] || []).push(cb); };
  var emit = function (ev, v) { (rec.listeners[ev] || []).forEach(function (f) { try { f(v); } catch (e) { log('listener-threw', String(e)); } }); };
  rec.emit = emit;
  var store = cfg.store ? JSON.parse(JSON.stringify(cfg.store)) : {};
  var initialized = false;
  var EV = { INTERSTITIAL_STATE_CHANGED: 'interstitial_state_changed', REWARDED_STATE_CHANGED: 'rewarded_state_changed',
    AUDIO_STATE_CHANGED: 'audio_state_changed', PAUSE_STATE_CHANGED: 'pause_state_changed', BANNER_STATE_CHANGED: 'banner_state_changed' };
  function guard(name) { if (!initialized) log('CALL-BEFORE-INIT', name); }
  var B = {
    EVENT_NAME: EV,
    get isInitialized() { return initialized; },
    initialize: function () {
      log('initialize');
      rec.initCalls = (rec.initCalls || 0) + 1;
      if (rec.initCalls <= (cfg.initFail || 0)) return new Promise(function (r, j) { setTimeout(function () { log('initialize-rejected'); j(new Error('mock init failure')); }, 50); });
      return new Promise(function (r) { setTimeout(function () { initialized = true; log('initialized'); r(); }, cfg.initDelay || 30); });
    },
    setGameLoadingProgress: function (p) { guard('progress'); log('progress', p); },
    platform: {
      id: 'playgama',
      get language() { guard('language'); log('language'); return cfg.lang || 'en'; },
      get isAudioEnabled() { return cfg.audio !== false; },
      get isExternalCallsSupported() { return cfg.ext !== false; },
      isExternalLinksAllowed: false,
      payload: null,
      sendMessage: function (m) {
        guard('sendMessage');
        var loader = document.getElementById('loader');
        log('sendMessage', { m: m, styled: document.documentElement.classList.contains('pg-styled'),
          loaderVisible: !!(loader && !loader.hidden && loader.getClientRects().length && getComputedStyle(loader).visibility !== 'hidden' && getComputedStyle(loader).display !== 'none'),
          playVisible: !!(document.getElementById('pg-play') && document.getElementById('pg-play').getClientRects().length) });
        return Promise.resolve();
      },
      on: function (ev, cb) { log('platform.on', ev); on(ev, cb); },
    },
    device: { get type() { return cfg.device || 'desktop'; } },
    storage: {
      get: function (keys) { guard('storage.get'); log('storage.get', keys); keys = [].concat(keys); return Promise.resolve(keys.map(function (k) { return store[k] === undefined ? null : store[k]; })); },
      set: function (keys, vals) { guard('storage.set'); keys = [].concat(keys); vals = [].concat(vals); log('storage.set', keys); keys.forEach(function (k, i) { store[k] = vals[i]; }); rec.store = store; return Promise.resolve(); },
      delete: function (keys) { log('storage.delete', keys); [].concat(keys).forEach(function (k) { delete store[k]; }); return Promise.resolve(); },
    },
    advertisement: {
      isInterstitialSupported: true,
      get isRewardedSupported() { return cfg.rewarded !== false; },
      isBannerSupported: false,
      on: function (ev, cb) { log('ads.on', ev); on(ev, cb); },
      showInterstitial: function (pl) {
        log('showInterstitial', pl === undefined ? null : pl);
        emit(EV.INTERSTITIAL_STATE_CHANGED, 'loading');
        if (cfg.adMode === 'fail') { setTimeout(function () { emit(EV.INTERSTITIAL_STATE_CHANGED, 'failed'); }, 50); return; }
        setTimeout(function () { rec.adOpen = 'interstitial'; emit(EV.INTERSTITIAL_STATE_CHANGED, 'opened'); }, 50);
        if (cfg.adMode !== 'manual') setTimeout(function () { rec.closeAd(); }, 1500); // default: auto-close
      },
      showRewarded: function (pl) {
        log('showRewarded', pl === undefined ? null : pl);
        emit(EV.REWARDED_STATE_CHANGED, 'loading');
        setTimeout(function () { rec.adOpen = 'rewarded'; emit(EV.REWARDED_STATE_CHANGED, 'opened'); }, 50);
        var m = cfg.rewardMode || 'full';
        setTimeout(function () {
          if (m === 'full') { emit(EV.REWARDED_STATE_CHANGED, 'rewarded'); emit(EV.REWARDED_STATE_CHANGED, 'closed'); }
          else if (m === 'closed_no_reward') emit(EV.REWARDED_STATE_CHANGED, 'closed');
          else if (m === 'rewarded_then_failed') { emit(EV.REWARDED_STATE_CHANGED, 'rewarded'); emit(EV.REWARDED_STATE_CHANGED, 'failed'); }
          else if (m === 'failed') emit(EV.REWARDED_STATE_CHANGED, 'failed');
          rec.adOpen = false;
        }, cfg.rewardHoldMs || 400);
      },
      showBanner: function () { log('showBanner'); }, hideBanner: function () {},
    },
    player: { isAuthorizationSupported: false, isAuthorized: false },
    payments: { isSupported: false },
    leaderboards: { type: 'not_available' },
  };
  rec.closeAd = function () { if (rec.adOpen === 'interstitial') { rec.adOpen = false; emit(EV.INTERSTITIAL_STATE_CHANGED, 'closed'); } };
  window.bridge = B;
})();
