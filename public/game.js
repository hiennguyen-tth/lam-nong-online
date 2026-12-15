'use strict';
// Farm Village Online (Làng Nông Online) – logic giao diện. Mọi chữ hiển thị lấy từ i18n.js. Cảnh 3D nằm ở farm3d.js (window.Farm3D); nếu không có WebGL thì dùng lưới 2D bên dưới.
(() => {
  const $ = (id) => document.getElementById(id);
  const GC = window.GAME_CONFIG || {}, API = String(GC.apiBase || '').replace(/\/$/, ''); // bản build cổng game: API ở tên miền khác
  const T = (k, p) => (window.I18N ? window.I18N.t(k, p) : k);
  const PANELS = ['shop', 'barn', 'village', 'map', 'friends', 'chat'];
  const cropName = (k) => { const v = T('crop_' + k); return v === 'crop_' + k ? (cfg && cfg.crops[k] ? cfg.crops[k].name : k) : v; };
  const store = { get: (k) => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch { /* chế độ riêng tư */ } } };
  let village = null, mapC = null, panel = null, token = store.get('ln_token'), cfg = null, st = null, es = null, offset = 0, sel = null, visiting = null, visitFarm = null, retry = 1000;
  // ----- Quảng cáo của cổng game (chỉ có ở bản build cổng game; trên website không có PortalAds nên mọi thứ là no-op) -----
  const PA = window.PortalAds || null, T0 = Date.now(); let lastAd = 0, sells = 0, adPaused = false;
  async function adBreak(reason) { // chỉ ở điểm nghỉ tự nhiên; không trong 60 giây đầu; tối đa 1 lần / 3 phút
    if (!PA || !st || adPaused) return; const now = Date.now();
    if (now - T0 < 60000 || now - lastAd < 180000) return; lastAd = now;
    try { await PA.interstitial(reason); } catch { /* không có quảng cáo cũng không sao */ }
  }
  let lastOnline = [], F = null, use2d = false, unread = 0, lastLevel = 0, toastT = 0, muted = store.get('ln_mute') === '1', actx = null;

  const api = async (path, body, method) => {
    let r;
    try { r = await fetch(API + path, { method: method || (body ? 'POST' : 'GET'), headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined }); }
    catch { return { error: 'network' }; }
    const j = await r.json().catch(() => ({ error: 'bad_response' }));
    if (r.status === 401 && token && path !== '/api/login') logout(true);
    return j;
  };
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const btn = (cls, text, fn) => { const b = el('button', cls, text); b.type = 'button'; b.addEventListener('click', fn); return b; };
  const toast = (m, bad) => { const t = $('toast'); t.textContent = m; t.className = 'toast show' + (bad ? ' bad' : ''); clearTimeout(toastT); toastT = setTimeout(() => { t.className = 'toast'; }, bad ? 4500 : 2600); };
  const say = (e) => { const m = T('err_' + e); toast(m === 'err_' + e ? T('err_prefix', { e }) : m, true); sfx('err'); };
  const fmt = (ms) => { const s = Math.ceil(ms / 1000); return s >= 60 ? T('t_m', { m: Math.floor(s / 60), ss: String(s % 60).padStart(2, '0') }) : T('t_s', { s }); };
  const dur = (ms) => (ms >= 60000 ? T('d_min', { n: ms / 60000 }) : T('d_sec', { n: ms / 1000 }));
  const nowS = () => Date.now() + offset;

  // ----- Âm thanh nhỏ tự tổng hợp (không tải file) -----
  const NOTES = { plant: [[180, 0.1, 'sine', 90]], water: [[700, 0.07, 'triangle', 1100], [900, 0.09, 'triangle', 1400]], harvest: [[660, 0.08, 'triangle'], [990, 0.14, 'triangle']],
    coin: [[1320, 0.06, 'square'], [1760, 0.12, 'square']], buy: [[520, 0.06, 'triangle'], [780, 0.08, 'triangle']], err: [[150, 0.16, 'sawtooth', 110]], level: [[523, 0.1, 'triangle'], [659, 0.1, 'triangle'], [784, 0.1, 'triangle'], [1047, 0.22, 'triangle']], tap: [[440, 0.04, 'sine']] };
  function sfx(kind) {
    if (muted || adPaused || !NOTES[kind]) return;
    try {
      const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return; actx = actx || new AC(); if (actx.state === 'suspended') actx.resume();
      let t = actx.currentTime;
      for (const [f, d, type, f2] of NOTES[kind]) {
        const o = actx.createOscillator(), g = actx.createGain(); o.type = type; o.frequency.setValueAtTime(f, t); if (f2) o.frequency.exponentialRampToValueAtTime(f2, t + d);
        g.gain.setValueAtTime(type === 'square' || type === 'sawtooth' ? 0.035 : 0.09, t); g.gain.exponentialRampToValueAtTime(0.0001, t + d + 0.04);
        o.connect(g).connect(actx.destination); o.start(t); o.stop(t + d + 0.05); t += d;
      }
    } catch { /* không có âm thanh cũng không sao */ }
  }
  const paintSound = () => { const b = $('btn-sound'); b.textContent = muted ? '🔇' : '🔊'; b.setAttribute('aria-pressed', String(!muted)); };

  // ----- Cảnh 3D / dự phòng 2D -----
  function attach3d() {
    F = window.Farm3D; if (!F) return fallback2d();
    if (F.setFormat) F.setFormat(fmt);
    use2d = false; document.body.classList.add('has3d'); document.body.classList.remove('no3d'); $('loader').hidden = true;
    F.onTile = (i) => clickPlot(i);
    F.onProp = (name) => { sfx('tap'); openPanel({ barn: 'barn', silo: 'village', shop: 'shop', expand: 'shop' }[name]); if (name === 'expand') $('btn-expand').focus(); };
    F.setMode(st ? 'game' : 'title'); syncView(); layout();
  }
  function fallback2d() {
    if (F) return; use2d = true; document.body.classList.add('no3d'); const l = $('loader'); l.hidden = !!st;
    l.removeAttribute('data-i18n'); l.dataset.i18n = 'no3d'; l.textContent = T('no3d'); if (st) renderFarm2d();
  }
  window.addEventListener('farm3d:ready', attach3d); window.addEventListener('farm3d:fail', fallback2d);
  const m3d = $('m3d'); if (m3d) m3d.addEventListener('error', fallback2d);
  setTimeout(() => { if (!F && !use2d) fallback2d(); }, 15000);
  function syncView() { // đẩy dữ liệu ruộng hiện tại sang lớp hiển thị
    if (!st) return;
    renderFarm2d();
    if (!F) return;
    if (visiting) F.setFarm({ plots: visitFarm.plots, off: visitFarm.off, view: 'visit', owner: visiting, canExpand: false });
    else F.setFarm({ plots: st.plots, off: offset, view: 'own', owner: st.name, canExpand: st.nextPlotPrice != null });
    F.setLabels({ barn: T('lbl_barn'), silo: T('lbl_silo'), shop: T('lbl_shop'), expand: st.nextPlotPrice != null ? T('lbl_expand', { p: st.nextPlotPrice }) : '' });
  }
  function layout() { // báo cho cảnh 3D biết vùng nào bị giao diện che
    if (!F) return; const stage = $('stage'), W = stage.clientWidth, H = stage.clientHeight; let t = 0, r = 0, b = 0;
    if (st) {
      t = $('hud').offsetHeight + 8; b = H - $('bottom').offsetTop; const sh = $('sheet');
      if (!sh.hidden) { if (sh.offsetWidth > W * 0.7) b = Math.max(b, H - sh.offsetTop); else r = W - sh.offsetLeft; }
    } else {
      const card = $('auth'), logo = document.querySelector('.logo'), ui = $('landing');
      if (card.offsetWidth > W * 0.7) { t = ui.offsetTop + logo.offsetTop + logo.offsetHeight; b = H - (ui.offsetTop + card.offsetTop); } else r = W - (ui.offsetLeft + card.offsetLeft) + 12;
    }
    F.setInsets({ t, r, b, l: 0 });
  }
  if ('ResizeObserver' in window) new ResizeObserver(layout).observe($('stage')); else window.addEventListener('resize', layout);

  // ----- Khởi động / tài khoản -----
  async function boot() {
    if (window.I18N) await window.I18N.ready;
    cfg = await api('/api/config');
    if (!cfg.crops) { cfg = null; setTimeout(boot, 4000); return; }
    if (PA) PA.loadingDone();
    if (token) enter();
  }
  async function auth(kind) {
    const err = $('auth-err'); err.textContent = '';
    if (!cfg) { err.textContent = T('waking'); return; }
    const bs = [$('btn-login'), $('btn-register')]; bs.forEach((b) => (b.disabled = true));
    const j = await api('/api/' + kind, { name: $('f-name').value.trim(), password: $('f-pass').value });
    bs.forEach((b) => (b.disabled = false));
    if (j.error) { const m = T('err_' + j.error); err.textContent = m === 'err_' + j.error ? j.error : m; return; }
    token = j.token; store.set('ln_token', token); $('f-pass').value = ''; sfx('level'); enter();
  }
  async function enter() {
    const me = await api('/api/me');
    if (me.error) return;
    $('landing').hidden = true; $('game').hidden = false; document.body.classList.replace('is-title', 'is-game'); $('loader').hidden = true;
    lastLevel = me.state.level; st = me.state;
    if (F) F.setMode('game');
    apply(me.state); renderVillage(me.village); renderOnline(me.online); $('chatlog').textContent = ''; me.chat.forEach((m) => addChat(m, true)); unread = 0; paintBadges();
    connect(); loadBoard(); layout(); window.scrollTo(0, 0); if (PA) PA.gameplayStart();
  }
  async function connect() {
    if (es) es.close();
    const t = await api('/api/ticket', {});
    if (!t.ticket) { if (token) { setTimeout(connect, retry); retry = Math.min(retry * 2, 30000); } return; }
    es = new EventSource(API + '/api/stream?ticket=' + encodeURIComponent(t.ticket));
    es.addEventListener('state', (e) => { retry = 1000; apply(JSON.parse(e.data)); });
    es.addEventListener('village', (e) => renderVillage(JSON.parse(e.data)));
    es.addEventListener('online', (e) => renderOnline(JSON.parse(e.data)));
    es.addEventListener('chat', (e) => addChat(JSON.parse(e.data)));
    es.addEventListener('event', (e) => { const d = JSON.parse(e.data); toast(d.code === 'helped_you' ? T('ev_helped', { name: d.name }) : d.code === 'silo_full' ? T('ev_silo') : d.msg); });
    es.onerror = () => { es.close(); if (!token) return; toast(T('reconnect'), true); setTimeout(connect, retry); retry = Math.min(retry * 2, 30000); };
  }
  function logout(silent) {
    if (!silent && token) api('/api/logout', {});
    if (PA) PA.gameplayStop();
    token = null; store.set('ln_token', null); if (es) es.close(); st = null; visiting = null; sel = null; closePanel();
    $('visit-bar').hidden = true; $('game').hidden = true; $('landing').hidden = false; $('farm2d').hidden = true; document.body.classList.replace('is-game', 'is-title');
    if (F) { F.setMode('title'); F.demo(); layout(); } else if (use2d) $('loader').hidden = false;
  }

  // ----- Trạng thái người chơi -----
  function apply(s) {
    const prevCoins = st ? st.coins : s.coins;
    st = s; offset = s.serverNow - Date.now();
    $('hud-name').textContent = s.name; $('hud-lv').textContent = T('hud_lv', { n: s.level }); $('hud-coins').textContent = s.coins;
    const pct = Math.max(0, Math.min(100, ((s.xp - s.xpThis) / (s.xpNext - s.xpThis)) * 100));
    $('hud-xp').style.width = pct + '%'; $('hud-xpbar').setAttribute('aria-valuenow', String(Math.round(pct)));
    if (s.coins !== prevCoins) { const c = $('hud-coins').parentElement; c.classList.remove('bump'); void c.offsetWidth; c.classList.add('bump'); }
    if (lastLevel && s.level > lastLevel) { toast(T('levelup', { n: s.level })); sfx('level'); setTimeout(() => adBreak('level_up'), 1500); }
    lastLevel = s.level;
    if (!sel || !(s.seeds[sel] > 0)) sel = Object.keys(cfg.crops).find((k) => s.seeds[k] > 0) || null;
    renderSeedbar(); renderBarn(); renderShop(); renderGive(); paintBadges();
    const b = $('btn-expand'); b.hidden = s.nextPlotPrice == null; b.disabled = s.coins < s.nextPlotPrice; b.textContent = T('expand', { p: s.nextPlotPrice });
    if (!visiting) syncView();
  }
  function paintBadges() {
    const n = st ? Object.values(st.produce).reduce((a, x) => a + (x || 0), 0) : 0;
    const bb = $('badge-barn'); bb.hidden = !n; bb.textContent = n > 99 ? '99+' : n;
    const bc = $('badge-chat'); bc.hidden = !unread; bc.textContent = unread > 9 ? '9+' : unread;
  }
  const plotsNow = () => (visiting ? visitFarm.plots : st.plots);
  function renderFarm2d() { // lưới 2D: dùng khi không có WebGL, đồng thời là bản dễ tiếp cận cho bàn phím / trình đọc màn hình
    const f = $('farm2d'); if (!st) { f.hidden = true; return; }
    const plots = plotsNow(); f.hidden = false; f.classList.toggle('sr-only', !use2d);
    f.dataset.cols = plots.length > 25 ? 6 : plots.length > 16 ? 5 : plots.length > 9 ? 4 : 3;
    if (f.children.length !== plots.length) { f.replaceChildren(); plots.forEach((_, i) => f.appendChild(btn('plot', '', () => clickPlot(i)))); }
    tick();
  }
  function tick() {
    if (!st) return;
    const plots = plotsNow(), t = Date.now() + (visiting ? visitFarm.off : offset), kids = $('farm2d').children;
    for (let i = 0; i < kids.length; i++) {
      const b = kids[i], c = plots[i];
      if (!c) { if (b.dataset.k !== 'e') { b.dataset.k = 'e'; b.className = 'plot'; b.textContent = '＋'; b.setAttribute('aria-label', T('plot_empty', { n: i + 1 })); } continue; }
      const ready = t >= c.readyAt, cr = cfg.crops[c.crop] || { emoji: '🌱' }, label = ready ? T('ready') : fmt(c.readyAt - t) + (c.watered ? ' 💧' : '');
      b.dataset.k = 'c'; b.className = 'plot' + (ready ? ' ready' : '') + (c.watered ? ' wet' : '');
      if (use2d) b.replaceChildren(el('span', '', ready ? cr.emoji : '🌱'), el('small', '', label));
      else if (b.childElementCount) b.textContent = '';
      b.setAttribute('aria-label', T('plot_crop', { n: i + 1, crop: cropName(c.crop), state: ready ? T('state_ready') : T('state_left', { t: label }) }));
    }
    const hint = $('hint');
    if (visiting) hint.hidden = true;
    else { hint.hidden = st.level >= 4; hint.textContent = sel || st.plots.some(Boolean) ? T('hint') : T('hint_noseed'); }
  }
  async function clickPlot(i) {
    if (!st) return;
    if (visiting) {
      const who = visiting, r = await api('/api/action', { type: 'helpWater', user: who, plot: i });
      if (r.error) { if (F) F.fx('deny', i); return say(r.error); }
      sfx('water'); if (F) { F.fx('water', i); F.floatText(i, r.rewarded ? '💧 +1🪙 +1 XP' : T('fx_helped')); }
      toast(T(r.rewarded ? 'helped_reward' : 'helped')); if (r.state) apply(r.state);
      return visiting === who ? openFarm(who, true) : undefined;
    }
    const c = st.plots[i], t = nowS(); let r, kind;
    if (!c) {
      if (!sel) { toast(T('need_seed'), true); openPanel('shop'); return; }
      kind = 'plant'; r = await api('/api/action', { type: 'plant', plot: i, crop: sel });
    } else if (t >= c.readyAt) { kind = 'harvest'; r = await api('/api/action', { type: 'harvest', plot: i }); }
    else { kind = 'water'; r = await api('/api/action', { type: 'water', plot: i }); }
    if (r.error) { if (F) F.fx('deny', i); return say(r.error); }
    sfx(kind);
    if (F) {
      F.fx(kind, i, c && c.crop);
      if (kind === 'harvest') { const cr = cfg.crops[c.crop]; F.floatText(i, T('fx_harvest', { e: cr.emoji, xp: cr.xp }), 'gold'); }
      else if (kind === 'water') F.floatText(i, T('fx_water'), 'blue');
    } else toast(kind === 'harvest' ? T('toast_harvest', { e: cfg.crops[c.crop].emoji }) : kind === 'water' ? T('toast_water') : T('toast_plant'));
    if (r.state) apply(r.state);
  }
  function renderSeedbar() {
    const bar = $('seedbar'); bar.replaceChildren(); bar.hidden = !!visiting;
    for (const [k, c] of Object.entries(cfg.crops)) {
      const n = st.seeds[k] || 0; if (!n) continue;
      const b = btn('seed' + (sel === k ? ' sel' : ''), '', () => { sel = k; sfx('tap'); renderSeedbar(); });
      b.append(el('span', 'em', c.emoji), el('small', '', cropName(k)), el('i', 'n', '×' + n)); b.setAttribute('aria-pressed', String(sel === k)); b.setAttribute('aria-label', T('seed_aria', { crop: cropName(k), n }));
      bar.appendChild(b);
    }
    const more = btn('seed add', '', () => openPanel('shop')); more.append(el('span', 'em', '🛒'), el('small', '', bar.children.length ? T('buy_more') : T('buy_seeds'))); bar.appendChild(more);
  }
  const act = async (body, ok) => { const r = await api('/api/action', body); if (r.error) return say(r.error); ok(r); if (r.state) apply(r.state); };
  function renderShop() {
    const d = $('shop'); d.replaceChildren();
    for (const [k, c] of Object.entries(cfg.crops)) {
      const locked = st.level < c.level, row = el('div', 'row' + (locked ? ' locked' : ''));
      const info = el('div', 'row-info'); info.append(el('b', '', `${c.emoji} ${cropName(k)}`), el('small', '', locked ? T('locked', { n: c.level }) : T('shop_row', { t: dur(c.growMs), p: c.sellPrice, xp: c.xp })));
      const buy = (q) => { const b = btn('btn sm' + (q > 1 ? ' gold' : ''), `×${q} · ${c.seedPrice * q}🪙`, () => act({ type: 'buy', crop: k, qty: q }, () => { sfx('buy'); sel = k; toast(T('bought', { n: q, crop: cropName(k), e: c.emoji })); })); b.disabled = locked || st.coins < c.seedPrice * q; b.setAttribute('aria-label', T('buy_aria', { n: q, crop: cropName(k), p: c.seedPrice * q })); return b; };
      const bs = el('div', 'row-btns'); bs.append(buy(1), buy(5)); row.append(info, bs); d.appendChild(row);
    }
  }
  function renderBarn() {
    const d = $('barn'); d.replaceChildren(); let any = false;
    for (const [k, n] of Object.entries(st.produce)) {
      if (!n || !cfg.crops[k]) continue; any = true; const c = cfg.crops[k], q = Math.min(n, 99), row = el('div', 'row');
      const info = el('div', 'row-info'); info.append(el('b', '', `${c.emoji} ${cropName(k)} ×${n}`), el('small', '', T('barn_row', { p: c.sellPrice })));
      const bs = el('div', 'row-btns'); bs.append(btn('btn sm gold', T('sell', { n: q, p: q * c.sellPrice }), () => act({ type: 'sell', item: k, qty: q }, (r) => { sfx('coin'); toast(`+${r.gain}🪙`); loadBoard(); if (++sells % 3 === 0) setTimeout(() => adBreak('sell'), 800); })));
      row.append(info, bs); d.appendChild(row);
    }
    if (!any) d.appendChild(el('p', 'empty', T('barn_empty')));
  }
  function renderVillage(v) {
    village = v; $('silo-round').textContent = T('silo_round', { n: v.round }); const pct = Math.min(100, (v.points / v.goal) * 100);
    $('silo-bar').style.width = pct + '%'; $('silo-pb').setAttribute('aria-valuenow', String(Math.round(pct)));
    $('silo-text').textContent = T('silo_points', { a: v.points, b: v.goal });
    const top = $('silo-top'); top.replaceChildren(); v.top.forEach(([n, p]) => top.appendChild(el('li', '', T('silo_row', { name: n, p }))));
    if (!v.top.length) top.appendChild(el('li', 'empty', T('silo_none')));
    if (F) F.setSilo(v.points / v.goal);
    renderGive(); updateBuff();
  }
  function updateBuff() {
    const b = $('silo-buff'); if (!village || !st) { b.hidden = true; return; } const left = village.buffUntil - nowS();
    b.hidden = left <= 0; if (left > 0) b.textContent = T('buff', { t: fmt(left) });
  }
  function renderGive() {
    const d = $('silo-give'); if (!st) return; d.replaceChildren();
    for (const [k, n] of Object.entries(st.produce)) {
      if (!n || !cfg.crops[k]) continue; const c = cfg.crops[k], q = Math.min(n, 99);
      d.appendChild(btn('btn sm wood', T('silo_give', { e: c.emoji, n: q, p: q * c.sellPrice }), () => act({ type: 'donate', item: k, qty: q }, () => { sfx('coin'); toast(T('silo_thanks')); })));
    }
    if (!d.children.length) d.appendChild(el('p', 'empty', T('silo_give_none')));
  }

  // ----- Bảng trượt (cửa hàng, kho, làng, bản đồ, bạn bè, chat) -----
  function openPanel(name) {
    if (!st || !PANELS.includes(name)) return;
    if (panel === name) return closePanel();
    panel = name; $('sheet').hidden = false; $('game').classList.add('sheet-open'); $('sheet-title').textContent = T('title_' + name);
    document.querySelectorAll('#sheet section[data-panel]').forEach((s) => (s.hidden = s.dataset.panel !== name));
    document.querySelectorAll('#nav button').forEach((b) => b.classList.toggle('sel', b.dataset.panel === name));
    if (name === 'map') loadMap(); if (name === 'friends') loadBoard();
    if (name === 'chat') { unread = 0; paintBadges(); const l = $('chatlog'); l.scrollTop = l.scrollHeight; }
    layout();
  }
  function closePanel() { panel = null; $('sheet').hidden = true; $('game').classList.remove('sheet-open'); document.querySelectorAll('#nav button').forEach((b) => b.classList.remove('sel')); layout(); }

  // ----- Bản đồ làng -----
  const hash = (x, y) => { let h = (x * 374761393 + y * 668265263) | 0; h = (h ^ (h >>> 13)) * 1274126177; return ((h ^ (h >>> 16)) >>> 0); };
  async function loadMap(cx, cy) {
    const q = cx == null ? '' : `?cx=${cx}&cy=${cy}`; const w = await api('/api/world' + q); if (w.error) return say(w.error);
    mapC = w; const m = $('map'); m.replaceChildren(); const by = new Map(w.farms.map((f) => [f.x + ',' + f.y, f]));
    $('map-info').textContent = T('map_info', { n: w.total, o: w.online, x: w.cx, y: w.cy });
    for (let y = w.cy - w.ry; y <= w.cy + w.ry; y++) for (let x = w.cx - w.rx; x <= w.cx + w.rx; x++) {
      const f = by.get(x + ',' + y); const t = el('button', 'tile'); t.type = 'button';
      if (f) {
        t.classList.add('farm'); if (f.name === st.name) t.classList.add('me');
        t.textContent = f.name === st.name ? '⭐' : '🏡'; t.title = T('map_tile', { name: f.name, lv: f.level, g: f.growing, r: f.ready });
        t.setAttribute('aria-label', t.title);
        if (f.online) t.appendChild(el('span', 'dot')); if (f.ready) t.appendChild(el('span', 'rd', '🌟' + f.ready));
        t.appendChild(el('span', 'nm', f.name));
        t.addEventListener('click', () => { if (f.name === st.name) home(); else openFarm(f.name); if ($('sheet').offsetWidth > $('stage').clientWidth * 0.7) closePanel(); });
      } else {
        const h = hash(x, y) % 100; const road = (x % 2 !== 0) || (y % 2 !== 0);
        if (road) { t.classList.add('road'); t.textContent = h < 6 ? '🌳' : ''; } else { if (h < 12) t.classList.add('water'); t.textContent = h < 12 ? '🌊' : h < 30 ? '🌲' : h < 38 ? '🌼' : ''; }
        t.disabled = true; t.setAttribute('aria-hidden', 'true');
      }
      m.appendChild(t);
    }
  }
  const pan = (dx, dy) => mapC && loadMap(mapC.cx + dx * 3, mapC.cy + dy * 3);
  function renderOnline(list) {
    lastOnline = list; $('online-h').textContent = T('online_h', { n: list.length }); const ul = $('online'); ul.replaceChildren();
    const others = st ? list.filter((n) => n !== st.name).length : 0, bo = $('badge-online'); bo.hidden = !others; bo.textContent = others > 99 ? '99+' : others;
    for (const n of list) {
      const li = el('li', '', n); if (st && n !== st.name) li.appendChild(btn('btn sm', T('visit'), () => openFarm(n))); else li.appendChild(el('small', 'muted', ' ' + T('you')));
      ul.appendChild(li);
    }
  }
  async function openFarm(name, quiet) {
    const r = await api('/api/farm/' + encodeURIComponent(name)); if (r.error) return quiet ? undefined : say(r.error);
    if (quiet && visiting !== r.farm.name) return;
    visiting = r.farm.name; visitFarm = { ...r.farm, off: r.farm.serverNow - Date.now() };
    $('visit-bar').hidden = false; $('visit-label').textContent = T('visit_label', { name: visiting, lv: r.farm.level }); visitFarm.level = r.farm.level;
    renderSeedbar(); syncView(); layout(); if (!quiet) { sfx('tap'); if (F) F.resetView(); }
  }
  function home() { if (!visiting) return; visiting = null; $('visit-bar').hidden = true; apply(st); layout(); adBreak('return_home'); }
  function addChat(m, old) {
    const log = $('chatlog'), line = el('div'); line.appendChild(el('b', '', m.from + ': ')); line.appendChild(document.createTextNode(m.text));
    log.appendChild(line); while (log.children.length > 80) log.removeChild(log.firstChild); log.scrollTop = log.scrollHeight;
    if (!old && panel !== 'chat' && st && m.from !== st.name) { unread++; paintBadges(); }
  }
  async function loadBoard() {
    const j = await api('/api/leaderboard'); const ol = $('board'); if (!j.top) return; ol.replaceChildren();
    j.top.slice(0, 10).forEach((p) => { const li = el('li', '', T('board_row', { name: p.name, lv: p.level, xp: p.xp })); if (st && p.name !== st.name) li.appendChild(btn('btn sm', T('visit'), () => openFarm(p.name))); ol.appendChild(li); });
  }

  $('auth').addEventListener('submit', (e) => { e.preventDefault(); auth('login'); });
  $('btn-register').addEventListener('click', () => { if ($('auth').reportValidity()) auth('register'); });
  $('btn-logout').addEventListener('click', () => logout());
  $('btn-home').addEventListener('click', home);
  $('btn-sound').addEventListener('click', () => { muted = !muted; store.set('ln_mute', muted ? '1' : null); paintSound(); sfx('tap'); });
  $('btn-expand').addEventListener('click', () => act({ type: 'expand' }, () => { sfx('level'); toast(T('expanded')); }));
  $('sheet-close').addEventListener('click', closePanel);
  document.querySelectorAll('#nav button').forEach((b) => b.addEventListener('click', () => { sfx('tap'); openPanel(b.dataset.panel); }));
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && panel) closePanel(); });
  $('chatform').addEventListener('submit', async (e) => { e.preventDefault(); const v = $('chatin').value; if (!v.trim()) return; const r = await api('/api/action', { type: 'chat', text: v }); if (r.error) say(r.error); else $('chatin').value = ''; });
  $('m-up').addEventListener('click', () => pan(0, -1)); $('m-down').addEventListener('click', () => pan(0, 1));
  $('m-left').addEventListener('click', () => pan(-1, 0)); $('m-right').addEventListener('click', () => pan(1, 0)); $('m-me').addEventListener('click', () => loadMap());
  setInterval(updateBuff, 1000); setInterval(tick, 1000);
  setInterval(() => { if (panel === 'map' && token && !document.hidden) loadMap(mapC && mapC.cx, mapC && mapC.cy); }, 20000);
  setInterval(() => { if (visiting && token && !document.hidden) openFarm(visiting, true); }, 15000);
  setInterval(() => { if (token && panel === 'friends' && !document.hidden) loadBoard(); }, 60000);
  paintSound();
  if (PA) PA.init({ // quảng cáo đang hiện: tắt tiếng, dừng vẽ 3D; xong thì chạy lại
    pause: () => { adPaused = true; try { if (actx) actx.suspend(); } catch { /* */ } if (F) F.stop(); },
    resume: () => { adPaused = false; try { if (actx) actx.resume(); } catch { /* */ } if (F) F.start(); },
  });
  if (window.I18N) { document.querySelectorAll('select.lang-sel').forEach((s) => window.I18N.picker(s)); if (F) F.setFormat(fmt); }
  window.addEventListener('i18n:change', () => { // đổi ngôn ngữ: vẽ lại mọi phần chữ do JS tạo
    if (F) F.setFormat(fmt);
    if (use2d) $('loader').textContent = T('no3d');
    if (!st) return;
    apply(st); if (village) renderVillage(village); renderOnline(lastOnline); loadBoard();
    if (panel) $('sheet-title').textContent = T('title_' + panel);
    if (panel === 'map' && mapC) loadMap(mapC.cx, mapC.cy);
    if (visiting && visitFarm) { $('visit-label').textContent = T('visit_label', { name: visiting, lv: visitFarm.level }); syncView(); }
    $('farm2d').replaceChildren(); renderFarm2d(); layout();
  });
  if (!GC.portal && 'serviceWorker' in navigator && location.protocol === 'https:') window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));
  if (window.Farm3D) attach3d();
  boot();
})();
