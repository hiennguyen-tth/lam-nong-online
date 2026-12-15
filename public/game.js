'use strict';
(() => {
  const $ = (id) => document.getElementById(id);
  const ERR = { bad_name: 'Tên không hợp lệ (3–16 ký tự: chữ, số, _).', bad_password: 'Mật khẩu 8–128 ký tự.', name_taken: 'Tên đã có người dùng.',
    bad_credentials: 'Sai tên hoặc mật khẩu.', rate_limited: 'Bạn thao tác quá nhanh, chờ chút nhé.', register_limit: 'Đã đạt giới hạn tạo tài khoản hôm nay.',
    level_too_low: 'Chưa đủ cấp để dùng cây này.', not_enough_coins: 'Không đủ xu.', no_seed: 'Hết hạt giống – hãy mua thêm.', plot_busy: 'Ô này đang có cây.',
    plot_empty: 'Ô này đang trống.', not_ready: 'Cây chưa chín.', already_ready: 'Cây đã chín rồi.', already_watered: 'Ô này đã được tưới ở vụ này.',
    cannot_help_self: 'Không thể tưới giúp chính mình.', not_enough_items: 'Không đủ nông sản.', max_plots: 'Đã đạt tối đa số ô.', chat_too_fast: 'Chat chậm lại một chút.',
    server_full: 'Máy chủ đầy.', unauthorized: 'Phiên hết hạn, hãy đăng nhập lại.', no_such_player: 'Không tìm thấy người chơi.' };
  let village = null, mapC = null, tab = 'farm', token = localStorage.getItem('ln_token'), cfg = null, st = null, es = null, offset = 0, sel = null, visiting = null, visitFarm = null, retry = 1000;

  const api = async (path, body, method) => {
    const r = await fetch(path, { method: method || (body ? 'POST' : 'GET'), headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const j = await r.json().catch(() => ({ error: 'bad_response' }));
    if (r.status === 401 && token && path !== '/api/login') logout(true);
    return j;
  };
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const toast = (m, bad) => { const t = $('toast'); t.textContent = m; t.className = 'toast' + (bad ? ' bad' : ''); };
  const say = (e) => toast(ERR[e] || 'Lỗi: ' + e, true);
  const fmt = (ms) => { const s = Math.ceil(ms / 1000); return s >= 60 ? Math.floor(s / 60) + 'p' + String(s % 60).padStart(2, '0') : s + 's'; };
  const nowS = () => Date.now() + offset;

  async function boot() {
    cfg = (await api('/api/config')); 
    loadBoard();
    if (token) enter();
  }
  async function auth(kind) {
    $('auth-err').textContent = '';
    const j = await api('/api/' + kind, { name: $('f-name').value.trim(), password: $('f-pass').value });
    if (j.error) return ($('auth-err').textContent = ERR[j.error] || j.error);
    token = j.token; localStorage.setItem('ln_token', token); $('f-pass').value = ''; enter();
  }
  async function enter() {
    const me = await api('/api/me');
    if (me.error) return;
    $('landing').hidden = true; $('game').hidden = false; $('hud').hidden = false;
    apply(me.state); renderVillage(me.village); renderOnline(me.online); $('chatlog').textContent = ''; me.chat.forEach(addChat);
    connect(); loadBoard(); buildShop();
  }
  async function connect() {
    if (es) es.close();
    let t; try { t = await api('/api/ticket', {}); } catch { t = {}; }
    if (!t.ticket) { if (token) { setTimeout(connect, retry); retry = Math.min(retry * 2, 30000); } return; }
    es = new EventSource('/api/stream?ticket=' + encodeURIComponent(t.ticket));
    es.addEventListener('state', (e) => { retry = 1000; apply(JSON.parse(e.data)); });
    es.addEventListener('village', (e) => renderVillage(JSON.parse(e.data)));
    es.addEventListener('online', (e) => renderOnline(JSON.parse(e.data)));
    es.addEventListener('chat', (e) => addChat(JSON.parse(e.data)));
    es.addEventListener('event', (e) => toast(JSON.parse(e.data).msg));
    es.onerror = () => { es.close(); if (!token) return; toast('Mất kết nối, đang thử lại (máy chủ miễn phí có thể mất ~1 phút để thức dậy)…', true); setTimeout(connect, retry); retry = Math.min(retry * 2, 30000); };
  }
  function logout(silent) {
    if (!silent && token) api('/api/logout', {});
    token = null; localStorage.removeItem('ln_token'); if (es) es.close(); st = null; visiting = null;
    $('farm-title').textContent = 'Nông trại của bạn'; $('visit-bar').hidden = true; $('seedbar').hidden = false; setTab('farm');
    $('game').hidden = true; $('hud').hidden = true; $('landing').hidden = false; loadBoard();
  }
  function apply(s) {
    st = s; offset = s.serverNow - Date.now();
    $('hud-name').textContent = s.name; $('hud-level').textContent = s.level; $('hud-coins').textContent = s.coins;
    $('hud-xp').style.width = Math.min(100, ((s.xp - s.xpThis) / (s.xpNext - s.xpThis)) * 100) + '%';
    renderSeedbar(); renderBarn(); renderShop(); renderGive(); if (!visiting) renderFarm();
    const b = $('btn-expand'); b.hidden = !!visiting || s.nextPlotPrice == null; b.textContent = `➕ Mở thêm 1 ô đất (${s.nextPlotPrice}🪙)`;
  }
  function renderFarm() {
    const f = $('farm'), plots = visiting ? visitFarm.plots : st.plots;
    f.className = 'farm ' + (plots.length > 16 ? 'c6' : plots.length > 9 ? 'c4' : '');
    f.replaceChildren();
    plots.forEach((c, i) => {
      const b = el('button', 'plot'); b.dataset.i = i; b.type = 'button';
      if (!c) { b.textContent = '＋'; b.setAttribute('aria-label', 'Ô trống ' + (i + 1)); }
      f.appendChild(b); b.addEventListener('click', () => clickPlot(i));
    });
    tick();
  }
  function tick() {
    if (!st || $('game').hidden) return;
    const plots = visiting ? visitFarm.plots : st.plots;
    const t = Date.now() + (visiting ? visitFarm.off : offset);
    [...$('farm').children].forEach((b, i) => {
      const c = plots[i]; if (!c) return;
      const ready = t >= c.readyAt, cr = cfg.crops[c.crop];
      b.className = 'plot' + (ready ? ' ready' : '') + (c.watered ? ' wet' : '');
      b.replaceChildren(el('span', '', ready ? cr.emoji : '🌱'), el('small', '', ready ? 'Chín!' : fmt(c.readyAt - t) + (c.watered ? ' 💧' : '')));
    });
  }
  async function clickPlot(i) {
    if (visiting) { const r = await api('/api/action', { type: 'helpWater', user: visiting, plot: i }); if (r.error) return say(r.error); toast('Đã tưới giúp 💧' + (r.rewarded ? ' +1🪙 +1 XP' : '')); return openFarm(visiting); }
    const c = st.plots[i], t = nowS();
    let r;
    if (!c) { if (!sel) return toast('Hãy chọn hạt giống trước.', true); r = await api('/api/action', { type: 'plant', plot: i, crop: sel }); }
    else if (t >= c.readyAt) r = await api('/api/action', { type: 'harvest', plot: i });
    else r = await api('/api/action', { type: 'water', plot: i });
    if (r.error) say(r.error); else { toast('Xong!'); if (r.state) apply(r.state); }
  }
  function renderSeedbar() {
    const bar = $('seedbar'); bar.replaceChildren();
    for (const [k, c] of Object.entries(cfg.crops)) {
      const n = st.seeds[k] || 0; if (!n && sel !== k) continue;
      const b = el('button', sel === k ? 'sel' : '', `${c.emoji} ×${n}`); b.type = 'button';
      b.addEventListener('click', () => { sel = sel === k ? null : k; renderSeedbar(); }); bar.appendChild(b);
    }
    if (!bar.children.length) bar.appendChild(el('span', 'muted', 'Chưa có hạt giống – mua ở cửa hàng →'));
  }
  function buildShop() { renderShop(); }
  function renderShop() {
    const d = $('shop'); d.replaceChildren();
    for (const [k, c] of Object.entries(cfg.crops)) {
      const row = el('div', 'shoprow'); const locked = st.level < c.level;
      row.appendChild(el('span', '', `${c.emoji} ${c.name} · ${c.seedPrice}🪙` + (locked ? ` (cấp ${c.level})` : '')));
      const b = el('button', '', 'Mua 1'); b.disabled = locked || st.coins < c.seedPrice; b.type = 'button';
      b.addEventListener('click', async () => { const r = await api('/api/action', { type: 'buy', crop: k, qty: 1 }); if (r.error) say(r.error); else apply(r.state); });
      row.appendChild(b); d.appendChild(row);
    }
  }
  function renderBarn() {
    const d = $('barn'); d.replaceChildren(); let any = false;
    for (const [k, n] of Object.entries(st.produce)) {
      if (!n) continue; any = true; const c = cfg.crops[k]; const row = el('div', 'shoprow');
      row.appendChild(el('span', '', `${c.emoji} ${c.name} ×${n}`));
      const b = el('button', '', `Bán ${Math.min(n, 99)} (+${Math.min(n, 99) * c.sellPrice}🪙)`); b.type = 'button';
      b.addEventListener('click', async () => { const r = await api('/api/action', { type: 'sell', item: k, qty: Math.min(n, 99) }); if (r.error) say(r.error); else { toast(`+${r.gain}🪙`); apply(r.state); loadBoard(); } });
      row.appendChild(b); d.appendChild(row);
    }
    if (!any) d.appendChild(el('span', 'muted', 'Kho trống.'));
  }
  function renderVillage(v) {
    village = v; $('silo-round').textContent = '· Vụ ' + v.round; $('silo-bar').style.width = Math.min(100, (v.points / v.goal) * 100) + '%';
    $('silo-text').textContent = `${v.points} / ${v.goal} điểm`;
    const top = $('silo-top'); top.replaceChildren(); v.top.forEach(([n, p]) => top.appendChild(el('li', '', `${n} – ${p} điểm`)));
    renderGive(); updateBuff();
  }
  function updateBuff() {
    const b = $('silo-buff'); if (!village) return; const left = village.buffUntil - nowS();
    b.hidden = left <= 0; if (left > 0) b.textContent = `✨ Mùa bội thu! Cây gieo bây giờ chín nhanh hơn 20% (còn ${fmt(left)})`;
  }
  function renderGive() {
    const d = $('silo-give'); if (!st) return; d.replaceChildren();
    for (const [k, n] of Object.entries(st.produce)) {
      if (!n) continue; const c = cfg.crops[k]; const b = el('button', 'alt', `Góp ${c.emoji}×${Math.min(n, 99)} (+${Math.min(n, 99) * c.sellPrice})`); b.type = 'button';
      b.addEventListener('click', async () => { const r = await api('/api/action', { type: 'donate', item: k, qty: Math.min(n, 99) }); if (r.error) say(r.error); else { toast('Cảm ơn bạn đã góp cho làng! 💚'); apply(r.state); } });
      d.appendChild(b);
    }
  }
  // ----- Bản đồ làng -----
  const hash = (x, y) => { let h = (x * 374761393 + y * 668265263) | 0; h = (h ^ (h >>> 13)) * 1274126177; return ((h ^ (h >>> 16)) >>> 0); };
  async function loadMap(cx, cy) {
    const q = cx == null ? '' : `?cx=${cx}&cy=${cy}`; const w = await api('/api/world' + q); if (w.error) return say(w.error);
    mapC = w; const m = $('map'); m.replaceChildren(); const by = new Map(w.farms.map((f) => [f.x + ',' + f.y, f]));
    $('map-info').textContent = `· ${w.total} nông trại · ${w.online} đang online · (${w.cx},${w.cy})`;
    for (let y = w.cy - w.ry; y <= w.cy + w.ry; y++) for (let x = w.cx - w.rx; x <= w.cx + w.rx; x++) {
      const f = by.get(x + ',' + y); const t = el('button', 'tile'); t.type = 'button';
      if (f) {
        t.classList.add('farm'); if (f.name === st.name) t.classList.add('me');
        t.textContent = f.name === st.name ? '⭐' : '🏡'; t.title = `${f.name} · Lv ${f.level} · ${f.growing} đang lớn · ${f.ready} chín`;
        t.setAttribute('aria-label', t.title);
        if (f.online) t.appendChild(el('span', 'dot')); if (f.ready) t.appendChild(el('span', 'rd', '🌟' + f.ready));
        t.appendChild(el('span', 'nm', f.name));
        t.addEventListener('click', () => { if (f.name === st.name) home(); else openFarm(f.name); setTab('farm'); });
      } else {
        const h = hash(x, y) % 100; const road = (x % 2 !== 0) || (y % 2 !== 0);
        if (road) { t.classList.add('road'); t.textContent = h < 6 ? '🌳' : ''; } else { if (h < 12) t.classList.add('water'); t.textContent = h < 12 ? '🌊' : h < 30 ? '🌲' : h < 38 ? '🌼' : ''; }
        t.disabled = true;
      }
      m.appendChild(t);
    }
  }
  function setTab(t) {
    tab = t; $('mapview').hidden = t !== 'map'; $('farmview').hidden = t !== 'farm';
    $('tab-farm').classList.toggle('sel', t === 'farm'); $('tab-map').classList.toggle('sel', t === 'map'); if (t === 'map') loadMap();
  }
  const pan = (dx, dy) => mapC && loadMap(mapC.cx + dx * 3, mapC.cy + dy * 3);
  function renderOnline(list) {
    $('online-n').textContent = list.length; const ul = $('online'); ul.replaceChildren();
    for (const n of list) {
      const li = el('li', '', n); if (st && n !== st.name) { const b = el('button', '', 'Thăm'); b.type = 'button'; b.addEventListener('click', () => openFarm(n)); li.appendChild(b); }
      ul.appendChild(li);
    }
  }
  async function openFarm(name) {
    const r = await api('/api/farm/' + encodeURIComponent(name)); if (r.error) return say(r.error);
    visiting = r.farm.name; visitFarm = { ...r.farm, at: Date.now(), off: r.farm.serverNow - Date.now() };
    $('farm-title').textContent = `Nông trại của ${visiting} (Lv ${r.farm.level})`; $('visit-bar').hidden = false;
    $('visit-label').textContent = 'Bấm cây đang lớn để tưới giúp 💧'; $('seedbar').hidden = true; $('btn-expand').hidden = true; renderFarm();
  }
  function home() { visiting = null; $('farm-title').textContent = 'Nông trại của bạn'; $('visit-bar').hidden = true; $('seedbar').hidden = false; apply(st); }
  function addChat(m) {
    const log = $('chatlog'), line = el('div'); line.appendChild(el('b', '', m.from + ': ')); line.appendChild(document.createTextNode(m.text));
    log.appendChild(line); while (log.children.length > 80) log.removeChild(log.firstChild); log.scrollTop = log.scrollHeight;
  }
  async function loadBoard() {
    const j = await api('/api/leaderboard'); const ol = $('board'); if (!j.top) return; ol.replaceChildren();
    j.top.slice(0, 10).forEach((p) => ol.appendChild(el('li', '', `${p.name} · Lv ${p.level} · ${p.xp} XP`)));
  }

  $('auth').addEventListener('submit', (e) => { e.preventDefault(); auth('login'); });
  $('btn-register').addEventListener('click', () => { if ($('auth').reportValidity()) auth('register'); });
  $('btn-logout').addEventListener('click', () => logout());
  $('btn-home').addEventListener('click', home);
  $('btn-expand').addEventListener('click', async () => { const r = await api('/api/action', { type: 'expand' }); if (r.error) say(r.error); else apply(r.state); });
  $('chatform').addEventListener('submit', async (e) => { e.preventDefault(); const v = $('chatin').value; if (!v.trim()) return; const r = await api('/api/action', { type: 'chat', text: v }); if (r.error) say(r.error); else $('chatin').value = ''; });
  $('tab-farm').addEventListener('click', () => setTab('farm')); $('tab-map').addEventListener('click', () => setTab('map'));
  $('m-up').addEventListener('click', () => pan(0, -1)); $('m-down').addEventListener('click', () => pan(0, 1));
  $('m-left').addEventListener('click', () => pan(-1, 0)); $('m-right').addEventListener('click', () => pan(1, 0)); $('m-me').addEventListener('click', () => loadMap());
  setInterval(updateBuff, 1000); setInterval(() => { if (tab === 'map' && token) loadMap(mapC && mapC.cx, mapC && mapC.cy); }, 20000);
  setInterval(tick, 1000); setInterval(() => { if (token) loadBoard(); }, 60000);
  boot();
})();
