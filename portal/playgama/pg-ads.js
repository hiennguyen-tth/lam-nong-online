// Farm Village Online – Playgama build only: window.PortalAds on top of the Playgama Bridge (same API as
// portal/portal-ads.js, which the other portal builds use). Loaded after bridge.initialize() (window.__pgBoot).
// Docs: wiki.playgama.com/playgama/bridge-sdk (api.md "Required steps", api/platform.md, api/advertisement/*).
//
// Pause / mute: ONE controller with a set of reasons, so sound never comes back while another reason still applies:
//   'ad'        interstitial or rewarded state 'opened' (until 'closed' / 'failed')        -> pause + mute
//   'platform'  PAUSE_STATE_CHANGED(true)                                                 -> pause + mute
//   'hidden'    document.visibilityState === 'hidden' (own fallback, 3.3.5)               -> pause + mute
//   'audio'     platform.isAudioEnabled false at startup / AUDIO_STATE_CHANGED(false)    -> mute only
// The game's pause/resume hooks (stop/start the 3D loop, block effects) run when the first pause reason appears and when
// the last one clears; muting is done by PGAudio (pg-audio.js).
//
// Interstitial (2.1.x): game.js asks for one only at natural breaks (level up, every 3rd sale, coming back home from a
// neighbour's farm). No cooldown of our own (Required step 7): the Bridge decides; a call that comes too early ends as
// 'failed' and the game continues. Progress is flushed to storage before the ad.
// Rewarded (2.2.x): rewarded(reason) resolves true ONLY when the state 'rewarded' arrived for that request and the
// request ended 'closed'; failed / skipped / no 'opened' / timeout -> false. The current game has NO rewarded offer
// (nothing in the game calls it); the function is kept for the shared PortalAds API and is tested at adapter level.
// game_ready (Required step 6): loadingDone() sends it ONCE (pg-net.js calls it when the title screen is interactive);
// if the Bridge was not initialized yet, it is sent as soon as initialize() succeeds (event 'pg:bridge-ready').
(function () {
  'use strict';
  var log = window.__pgLog = window.__pgLog || [];
  var B = null, hooks = { pause: function () {}, resume: function () {} }, hooked = false;
  var P = {}, paused = false, interOk = false, rewOk = false, it = null, rw = null, readySent = false;
  var A = function () { return window.PGAudio; };
  function apply() {
    var p = Object.keys(P).length > 0;
    if (!hooked) return;
    if (p && !paused) { paused = true; log.push('pause'); try { hooks.pause(); } catch (e) { log.push('pause-hook-threw'); } }
    if (!p && paused) { paused = false; log.push('resume'); try { hooks.resume(); } catch (e) { log.push('resume-hook-threw'); } }
  }
  function pauseR(r, on) {
    var had = !!P[r]; if (on) P[r] = 1; else delete P[r];
    if (had !== !!on) log.push((on ? '+' : '-') + r);
    if (A()) A().reason(r, !!on);
    apply();
  }
  function muteR(on) { log.push((on ? '+' : '-') + 'audio'); if (A()) A().reason('audio', !!on); }
  function onInter(s) {
    log.push('interstitial:' + s);
    if (s === 'opened') pauseR('ad', true);
    else if (s === 'closed' || s === 'failed') { pauseR('ad', !!(rw && rw.open)); if (it) it(s); }
  }
  function onReward(s) {
    log.push('rewarded:' + s);
    var cur = rw;
    if (s === 'opened') { if (cur) cur.open = cur.started = true; pauseR('ad', true); }
    else if (s === 'rewarded') { if (cur) cur.rewarded = true; }
    else if (s === 'closed' || s === 'failed') { if (cur) { cur.open = false; cur.end(s); } pauseR('ad', false); }
  }
  var wantReady = false;
  function attach() { // hook the Bridge's ad / pause / audio events (once)
    if (B || !window.bridge) return !!B;
    B = window.bridge;
    var E = B.EVENT_NAME || {};
    try { B.advertisement.on(E.INTERSTITIAL_STATE_CHANGED, onInter); } catch (e) { log.push('on-inter-failed'); }
    try { B.advertisement.on(E.REWARDED_STATE_CHANGED, onReward); } catch (e) { log.push('on-reward-failed'); }
    try { B.platform.on(E.PAUSE_STATE_CHANGED, function (v) { log.push('platform-pause:' + !!v); pauseR('platform', !!v); }); } catch (e) { log.push('on-pause-failed'); }
    try { B.platform.on(E.AUDIO_STATE_CHANGED, function (v) { log.push('platform-audio:' + !!v); muteR(!v); }); } catch (e) { log.push('on-audio-failed'); }
    try { if (B.platform.isAudioEnabled === false) muteR(true); } catch (e) { /* */ }
    try { interOk = !!B.advertisement.isInterstitialSupported; } catch (e) { interOk = false; }
    try { rewOk = !!B.advertisement.isRewardedSupported; } catch (e) { rewOk = false; }
    log.push('ads:bridge:interstitial=' + interOk + ':rewarded=' + rewOk);
    return true;
  }
  function sendReady() {
    if (readySent || !wantReady || !B) return;
    readySent = true;
    try { B.setGameLoadingProgress(100); } catch (e) { /* optional */ }
    try { B.platform.sendMessage('game_ready'); log.push('game_ready'); } catch (e) { log.push('game_ready-failed'); }
  }
  var ready = Promise.resolve(window.__pgBoot).then(function (ok) {
    if (ok) return attach();
    log.push('ads:no-bridge-yet');
    return false;
  }).catch(function () { return false; });
  // initialize() succeeded after the 20 s start limit (boot.js): hook the Bridge now; game_ready if the title is up
  window.addEventListener('pg:bridge-ready', function () { if (attach()) { log.push('ads:bridge-late'); sendReady(); } });
  var vis = function () { pauseR('hidden', document.visibilityState === 'hidden'); };
  document.addEventListener('visibilitychange', vis);
  vis();

  window.PortalAds = {
    target: 'playgama',
    init: function (h) { hooks = { pause: (h && h.pause) || function () {}, resume: (h && h.resume) || function () {} }; hooked = true; apply(); },
    loadingDone: function () {
      if (wantReady) return; wantReady = true;
      ready.then(function (ok) { if (ok) sendReady(); else log.push('game_ready:waiting-for-bridge'); });
    },
    gameplayStart: function () {}, gameplayStop: function () {},
    // ced01a6's game.js: rewarded button only when the platform supports rewarded ads (Required step 8: hide otherwise)
    get hasRewarded() { return !!(B && rewOk); },
    selfThrottle: true, // the Bridge controls interstitial frequency; game.js adds no cooldown of its own
    // saves go through PGStore (boot.js) only; these exist for game.js's API and do nothing (no second writer)
    save: function () { return Promise.resolve(); },
    load: function () { return Promise.resolve(null); },
    rewardedSupported: function () { return rewOk; },
    interstitial: function (reason) {
      return ready.then(function () {
        if (!B || !interOk) { log.push('interstitial:unsupported'); return false; }
        if (it || rw) { log.push('interstitial:busy'); return false; }
        try { if (window.PGStore) window.PGStore.flush(); } catch (e) { /* */ }
        var done = new Promise(function (r) { it = r; setTimeout(function () { r('timeout'); }, 60000); });
        try { log.push('showInterstitial:' + (reason || '')); B.advertisement.showInterstitial(); } catch (e) { log.push('showInterstitial-threw'); it('failed'); }
        return done.then(function (s) { it = null; if (s === 'timeout') { log.push('interstitial:timeout'); pauseR('ad', false); } return s === 'closed'; });
      });
    },
    rewarded: function (reason) {
      return ready.then(function () {
        if (!B || !rewOk) { log.push('reward:unsupported'); return false; }
        if (rw || it) { log.push('reward:busy'); return false; }
        var end; var fin = new Promise(function (r) { end = r; });
        var cur = rw = { started: false, open: false, rewarded: false, end: end };
        var tm = setTimeout(function () { end('timeout'); }, 90000);
        try { log.push('showRewarded:' + (reason || '')); B.advertisement.showRewarded(); } catch (e) { log.push('showRewarded-threw'); end('failed'); }
        return fin.then(function (s) {
          clearTimeout(tm); rw = null;
          if (cur.open) pauseR('ad', false);
          var ok = s === 'closed' && cur.rewarded && cur.started;
          log.push(ok ? 'reward:granted' : 'reward:none:' + s);
          return ok;
        });
      });
    },
  };
})();
