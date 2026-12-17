// Farm Village Online – Playgama build only: plays RECORDED audio files shipped in the archive (audio/<id>.ogg, .mp3 where
// the browser has no Ogg Vorbis). Requirement 3.3.2: no code-synthesized sound - the build replaces the game's Web Audio
// synthesizer (sfx() in game.js) by PGAudio.play(kind). 3.3.1: background music (two loops: title, farm).
// Sources and licences: portal/playgama/audio/manifest.json, docs/playgama/README.md (CC0 / CC BY 4.0).
//
//   PGAudio.unlock()           first user gesture: creates the AudioContext, loads the effects and the music
//   PGAudio.play(kind)         tap | plant | water | harvest | coin | buy | err | level
//   PGAudio.userMute(on)       the game's own sound button (HUD speaker, saved in PGStore 'ln_mute')
//   PGAudio.reason(r, on)      'ad' | 'platform' | 'hidden' | 'audio' (platform audio off): any reason -> silent
// Hidden tab: the AudioContext is suspended while document.hidden (3.3.5). window.__pgAudio: QA record.
(function () {
  'use strict';
  var SFX = { tap: 'click', plant: 'land_grass', water: 'bubbles', harvest: 'pop', coin: 'coin', buy: 'coin_drop', err: 'error', level: 'lvl_mallet' };
  var MUSIC = { title: 'm_quiet_village_1', game: 'm_poor_but_happy' };
  var QA = window.__pgAudio = { loaded: [], failed: [], played: [], music: null, reasons: [], user: false };
  var EXT = (function () { try { return document.createElement('audio').canPlayType('audio/ogg; codecs="vorbis"') ? '.ogg' : '.mp3'; } catch (e) { return '.mp3'; } })();
  QA.ext = EXT;
  var ac = null, master, sfxG, musG, buf = {}, pend = {}, cur = null, curId = null, user = false, R = {};
  function load(id) {
    if (buf[id]) return Promise.resolve(buf[id]);
    if (pend[id]) return pend[id];
    pend[id] = fetch('audio/' + id + EXT).then(function (r) { if (!r.ok) throw new Error(r.status); return r.arrayBuffer(); })
      .then(function (b) { return new Promise(function (res, rej) { ac.decodeAudioData(b, res, rej); }); })
      .then(function (b) { buf[id] = b; QA.loaded.push(id); return b; })
      .catch(function () { QA.failed.push(id); return null; });
    return pend[id];
  }
  function silent() { return user || Object.keys(R).length > 0 || document.hidden; }
  function apply() {
    QA.reasons = Object.keys(R); QA.user = user;
    if (!ac) return;
    var off = silent();
    master.gain.setTargetAtTime(off ? 0 : 1, ac.currentTime, 0.02);
    if (off && ac.state === 'running') ac.suspend().catch(function () {});
    if (!off && ac.state === 'suspended') ac.resume().catch(function () {});
  }
  function wanted() { return document.body && document.body.classList.contains('is-game') ? 'game' : 'title'; }
  function music() {
    if (!ac) return;
    var id = MUSIC[wanted()];
    if (id === curId) return;
    curId = id;
    var old = cur; cur = null;
    if (old) { try { old.g.gain.setTargetAtTime(0, ac.currentTime, 0.4); old.s.stop(ac.currentTime + 2); } catch (e) { /* */ } }
    load(id).then(function (b) {
      if (!b || curId !== id) return;
      var s = ac.createBufferSource(), g = ac.createGain();
      s.buffer = b; s.loop = true; g.gain.value = 0; s.connect(g); g.connect(musG); s.start();
      g.gain.setTargetAtTime(1, ac.currentTime, 0.5);
      cur = { s: s, g: g }; QA.music = id;
    });
  }
  var P = window.PGAudio = {
    unlock: function () {
      if (ac) { apply(); return; }
      var AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
      try { ac = new AC(); } catch (e) { return; }
      master = ac.createGain(); master.connect(ac.destination);
      sfxG = ac.createGain(); sfxG.gain.value = 0.9; sfxG.connect(master);
      musG = ac.createGain(); musG.gain.value = 0.32; musG.connect(master);
      Object.keys(SFX).forEach(function (k) { load(SFX[k]); });
      document.addEventListener('visibilitychange', apply);
      setInterval(music, 500);
      apply(); music();
    },
    play: function (kind) {
      var id = SFX[kind]; if (!ac || !id || silent()) return;
      var b = buf[id];
      if (!b) { var t0 = performance.now(); load(id).then(function (x) { if (x && performance.now() - t0 < 400) P.play(kind); }); return; }
      var s = ac.createBufferSource(); s.buffer = b; s.connect(sfxG); s.start();
      QA.played.push(id); if (QA.played.length > 200) QA.played.splice(0, 100);
    },
    userMute: function (on) { user = !!on; apply(); },
    reason: function (r, on) { if (on) R[r] = 1; else delete R[r]; apply(); },
    get ctx() { return ac; },
  };
  // first user gesture anywhere unlocks audio (browsers block sound before it)
  var first = function () { P.unlock(); };
  ['pointerdown', 'keydown', 'touchend'].forEach(function (t) { window.addEventListener(t, first, { capture: true, passive: true }); });
})();
