'use strict';
// Farm Village Online – ad adapter for game portals. Only copied into portal builds (scripts/build-portal.sh);
// the normal website never loads this file or any portal SDK.
// API: PortalAds.init({pause, resume}), loadingDone(), gameplayStart(), gameplayStop(),
//      interstitial(reason) → Promise (always resolves), rewarded(reason) → Promise<boolean> (true chỉ khi xem hết),
//      save(key, value) / load(keys) → lưu tiến trình qua kho lưu trữ của cổng game (Playgama Bridge storage, CrazyGames SDK.data).
(() => {
  const cfg = window.GAME_CONFIG || {}, target = cfg.portal || 'generic';
  let hooks = { pause() {}, resume() {} }, ready = Promise.resolve(), playing = false;
  const log = (...a) => { if (cfg.debug) console.log('[PortalAds]', target, ...a); };
  const load = (src) => new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.async = true; s.onload = res; s.onerror = () => rej(new Error('load ' + src)); document.head.appendChild(s); });
  const safe = (fn) => { try { return fn(); } catch (e) { log('error', e); return undefined; } };
  // wraps an ad call: pause game + audio while it shows, always resolve (never block the game)
  function adFlow(start, maxMs = 60000) {
    return new Promise((resolve) => {
      let paused = false, done = false;
      const pause = () => { if (!paused) { paused = true; safe(hooks.pause); } };
      const finish = (v) => { if (done) return; done = true; if (paused) safe(hooks.resume); resolve(v); };
      const t = setTimeout(() => finish(false), maxMs);
      try { start({ pause, finish: (v) => { clearTimeout(t); finish(v); } }); } catch (e) { log('ad error', e); clearTimeout(t); finish(false); }
    });
  }

  const impl = {
    generic: { init() {}, loadingDone() {}, gameplayStart() {}, gameplayStop() {}, interstitial: () => Promise.resolve(false), rewarded: () => Promise.resolve(false) },

    // GameMonetize HTML5 SDK: window.SDK_OPTIONS before https://api.gamemonetize.com/sdk.js, sdk.showBanner(),
    // events SDK_READY / SDK_GAME_PAUSE / SDK_GAME_START.
    gamemonetize: (() => {
      let current = null, sdkReady = false;
      return {
        init() {
          window.SDK_OPTIONS = {
            gameId: cfg.gameId || '',
            onEvent(e) {
              log('event', e && e.name);
              switch (e && e.name) {
                case 'SDK_READY': sdkReady = true; break;
                case 'SDK_GAME_PAUSE': if (current) current.pause(); else safe(hooks.pause); break;
                case 'SDK_GAME_START': if (current) { const c = current; current = null; c.finish(true); } else safe(hooks.resume); break;
                default: break;
              }
            },
          };
          ready = load('https://api.gamemonetize.com/sdk.js').catch((e) => log(e));
        },
        loadingDone() {}, gameplayStart() {}, gameplayStop() {},
        interstitial() {
          return ready.then(() => adFlow((ad) => {
            const sdk = window.sdk;
            if (!sdk || typeof sdk.showBanner !== 'function') return ad.finish(false);
            current = ad; sdk.showBanner();
            setTimeout(() => { if (current === ad && !sdkReady) { current = null; ad.finish(false); } }, 4000); // no ad shown
          }));
        },
        // SDK GameMonetize không có API quảng cáo thưởng riêng: coi là xem xong khi quảng cáo thật sự hiện rồi trả game lại (SDK_GAME_PAUSE → SDK_GAME_START)
        rewarded() { return this.interstitial(); },
      };
    })(),

    // GameDistribution HTML5 SDK: window.GD_OPTIONS before https://html5.api.gamedistribution.com/main.min.js, gdsdk.showAd(),
    // events SDK_READY / SDK_GAME_PAUSE / SDK_GAME_START / SDK_REWARDED_WATCH_COMPLETE. The SDK itself rate-limits ads.
    gamedistribution: (() => {
      let current = null, sdkReady = false, reward = false;
      const show = (type) => ready.then(() => adFlow((ad) => {
        const gd = window.gdsdk;
        if (!gd || typeof gd.showAd !== 'function') return ad.finish(false);
        reward = false; current = ad;
        const r = type ? gd.showAd(type) : gd.showAd();
        if (r && typeof r.then === 'function') r.then(() => { if (current === ad) { current = null; ad.finish(type ? reward : true); } }, () => { if (current === ad) { current = null; ad.finish(false); } });
        setTimeout(() => { if (current === ad && !sdkReady) { current = null; ad.finish(false); } }, 4000);
      }));
      return {
        init() {
          window.GD_OPTIONS = {
            gameId: cfg.gameId || '',
            onEvent(e) {
              log('event', e && e.name);
              switch (e && e.name) {
                case 'SDK_READY': sdkReady = true; break;
                case 'SDK_GAME_PAUSE': if (current) current.pause(); else safe(hooks.pause); break;
                case 'SDK_GAME_START': if (current) { const c = current; current = null; c.finish(reward || true); } else safe(hooks.resume); break;
                case 'SDK_REWARDED_WATCH_COMPLETE': reward = true; break;
                default: break;
              }
            },
          };
          if (!document.getElementById('gamedistribution-jssdk')) {
            ready = new Promise((res) => { const s = document.createElement('script'); s.id = 'gamedistribution-jssdk'; s.src = 'https://html5.api.gamedistribution.com/main.min.js'; s.onload = res; s.onerror = () => { log('sdk load failed'); res(); }; document.head.appendChild(s); });
          }
        },
        loadingDone() {}, gameplayStart() {}, gameplayStop() {},
        interstitial() { return show(); },
        rewarded() { return show('rewarded').then((v) => v === true && reward); },
      };
    })(),

    // Playgama Bridge: https://bridge.playgama.com/v1/stable/playgama-bridge.js, bridge.initialize(),
    // bridge.advertisement.showInterstitial()/showRewarded(), state events opened/closed/failed/rewarded.
    playgama: (() => {
      let current = null, reward = false;
      const B = () => window.bridge;
      return {
        init() {
          ready = load('https://bridge.playgama.com/v1/stable/playgama-bridge.js').then(() => B().initialize()).then(() => {
            const b = B();
            b.advertisement.on(b.EVENT_NAME.INTERSTITIAL_STATE_CHANGED, (s) => { log('interstitial', s); if (!current) return; if (s === 'opened') current.pause(); else if (s === 'closed' || s === 'failed') { const c = current; current = null; c.finish(s === 'closed'); } });
            b.advertisement.on(b.EVENT_NAME.REWARDED_STATE_CHANGED, (s) => { log('rewarded', s); if (!current) return; if (s === 'opened') current.pause(); else if (s === 'rewarded') reward = true; else if (s === 'closed' || s === 'failed') { const c = current; current = null; c.finish(reward); } });
          }).catch((e) => log(e));
        },
        loadingDone() { ready.then(() => safe(() => B().platform.sendMessage('game_ready'))); },
        gameplayStart() { ready.then(() => safe(() => B().platform.sendMessage('gameplay_started'))); },
        gameplayStop() { ready.then(() => safe(() => B().platform.sendMessage('gameplay_stopped'))); },
        interstitial(reason) { return ready.then(() => adFlow((ad) => { if (!B() || !B().advertisement) return ad.finish(false); current = ad; B().advertisement.showInterstitial(reason); })); },
        save(k, v) { return ready.then(() => { const b = B(); if (!b || !b.storage) return; return v == null ? b.storage.delete(k) : b.storage.set(k, v); }).catch((e) => log('save', e)); },
        load(keys) { return ready.then(() => { const b = B(); return b && b.storage ? b.storage.get(keys) : null; }).catch(() => null); },
        rewarded(reason) { return ready.then(() => adFlow((ad) => { if (!B() || !B().advertisement) return ad.finish(false); reward = false; current = ad; B().advertisement.showRewarded(reason); })); },
      };
    })(),

    // CrazyGames SDK v3: https://sdk.crazygames.com/crazygames-sdk-v3.js, await CrazyGames.SDK.init(),
    // SDK.ad.requestAd('midgame'|'rewarded', {adStarted, adFinished, adError}), SDK.game.*. No external login is used.
    crazygames: (() => {
      const S = () => window.CrazyGames && window.CrazyGames.SDK;
      const req = (type) => ready.then(() => adFlow((ad) => {
        if (!S()) return ad.finish(false);
        S().ad.requestAd(type, { adStarted: () => ad.pause(), adFinished: () => ad.finish(true), adError: (e) => { log('adError', e); ad.finish(false); } });
      }));
      return {
        init() { ready = load('https://sdk.crazygames.com/crazygames-sdk-v3.js').then(() => S().init()).then(() => safe(() => S().game.loadingStart())).catch((e) => log(e)); },
        loadingDone() { ready.then(() => safe(() => S().game.loadingStop())); },
        gameplayStart() { if (playing) return; playing = true; ready.then(() => safe(() => S().game.gameplayStart())); },
        gameplayStop() { if (!playing) return; playing = false; ready.then(() => safe(() => S().game.gameplayStop())); },
        interstitial() { return req('midgame'); },
        rewarded() { return req('rewarded'); },
        save(k, v) { return ready.then(() => { const d = S() && S().data; if (d) { if (v == null) d.removeItem(k); else d.setItem(k, v); } }).catch(() => {}); },
        load(keys) { return ready.then(() => { const d = S() && S().data; return d ? keys.map((k) => d.getItem(k)) : null; }).catch(() => null); },
      };
    })(),
  };

  const P = impl[target] || impl.generic;
  let inited = false;
  window.PortalAds = {
    target,
    init(h) { if (inited) return; inited = true; hooks = { ...hooks, ...(h || {}) }; safe(() => P.init()); },
    loadingDone: () => safe(() => P.loadingDone()),
    gameplayStart: () => safe(() => P.gameplayStart()),
    gameplayStop: () => safe(() => P.gameplayStop()),
    interstitial: (reason) => P.interstitial(reason || 'break').catch(() => false),
    rewarded: (reason) => P.rewarded(reason || 'reward').then((v) => v === true).catch(() => false),
    hasRewarded: target !== 'generic',
    selfThrottle: target === 'playgama' || target === 'gamedistribution', // cổng tự giới hạn tần suất quảng cáo xen kẽ
    save: (k, v) => (P.save ? Promise.resolve(P.save(k, v == null ? null : String(v))) : Promise.resolve()),
    load: (keys) => (P.load ? Promise.resolve(P.load(keys)) : Promise.resolve(null)),
  };
})();
