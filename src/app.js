'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const C = require('./game/config');
const E = require('./game/engine');
const A = require('./auth');

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8', '.xml': 'application/xml; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json' };
const SEC = {
  'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
};

async function createApp({ store, env = process.env, now = () => Date.now(), publicDir = path.join(__dirname, '..', 'public') }) {
  const baseUrl = (env.BASE_URL || 'http://localhost:3000').replace(/\/$/, '');
  if (!/^https?:\/\/[^\s"<>]+$/.test(baseUrl)) throw new Error('BASE_URL không hợp lệ');
  const hops = Number(env.TRUST_PROXY_HOPS || (env.TRUST_PROXY === '1' ? 1 : 0));
  if (env.NODE_ENV === 'production' && !hops) console.warn('⚠ TRUST_PROXY chưa đặt: sau reverse proxy mọi người sẽ dùng chung 1 IP.');
  const players = Object.assign(Object.create(null), await store.load());           // name -> player (nguồn sự thật, trong RAM)
  const metaIn = players.__meta; delete players.__meta;
  const village = { goal: C.SILO_GOAL_START, points: 0, round: 1, buffUntil: 0, ...(metaIn || {}) };
  village.contrib = Object.assign(Object.create(null), (metaIn && metaIn.contrib) || {});
  let metaDirty = false;
  const posIndex = new Map();                   // "x,y" -> name
  village.nextSlot = Number.isInteger(village.nextSlot) ? village.nextSlot : 0;
  const placeOf = (p) => {
    if (!p.pos) { // ô trống kế tiếp trên đường xoắn ốc; bộ đếm lưu bền nên không phụ thuộc thứ tự key
      let x, y; do { [x, y] = E.spiral(village.nextSlot++).map((v) => v * C.WORLD_SPACING); } while (posIndex.has(x + ',' + y));
      p.pos = [x, y]; dirtyLater.add(p.name); metaDirty = true;
    }
    posIndex.set(p.pos.join(','), p.name);
  };
  const dirtyLater = new Set();
  for (const p of Object.values(players)) { p.tokens ||= []; p.helped ||= { day: '', n: 0, pairs: [] }; p.help ||= { day: '', n: 0 }; }
  const byLower = new Map(Object.keys(players).map((n) => [n.toLowerCase(), n]));
  const tokenIndex = new Map();                  // sha(token) -> name
  for (const p of Object.values(players)) for (const t of p.tokens) tokenIndex.set(t.h, p.name);
  for (const p of Object.values(players)) if (p.pos) posIndex.set(p.pos.join(','), p.name);
  for (const p of Object.values(players)) placeOf(p);
  const dirty = new Set(dirtyLater);
  const tickets = new Map();                     // ticket -> {name, exp}
  const streams = new Map();                     // name -> Set<res>
  const buckets = new Map();                     // name -> Bucket
  const chatLog = []; const lastChat = new Map();
  const acctFail = new A.WindowLimiter(8, 15 * 60_000);
  const ticketBuckets = new Map(); let hashing = 0; let lb = { t: 0, v: null };
  const authLimit = new A.WindowLimiter(10, 60_000);
  const regLimit = new A.WindowLimiter(C.REGISTER_PER_IP_DAY, 24 * 3600_000);
  const streamLimit = new Map();                 // ip -> count
  const staticFiles = new Map();
  for (const f of fs.readdirSync(publicDir)) staticFiles.set('/' + f, path.join(publicDir, f));

  const ipOf = (req) => {
    if (hops) { const x = String(req.headers['x-forwarded-for'] || '').split(',').map((t) => t.trim()).filter(Boolean); if (x.length >= hops) return A.ipKey(x[x.length - hops]); }
    return A.ipKey(req.socket.remoteAddress || '?');
  };
  const send = (res, code, obj, extra = {}) => { res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...SEC, ...extra }); res.end(JSON.stringify(obj)); };
  const readJson = (req) => new Promise((resolve, reject) => {
    let n = 0; const chunks = [];
    req.on('data', (c) => { n += c.length; if (n > 4096) { if (n - c.length <= 4096) reject(new Error('too_big')); } else chunks.push(c); });
    req.on('end', () => { try { const o = JSON.parse(Buffer.concat(chunks).toString() || '{}'); resolve(o && typeof o === 'object' && !Array.isArray(o) ? o : {}); } catch { reject(new Error('bad_json')); } });
    req.on('error', reject);
  });
  const authed = (req) => {
    const m = /^Bearer (\S{20,100})$/.exec(req.headers.authorization || '');
    if (!m) return null;
    const h = A.sha(m[1]); const name = tokenIndex.get(h); const p = name && players[name];
    if (!p) return null;
    const t = p.tokens.find((x) => x.h === h);
    if (!t || t.exp < now()) return null;
    return p;
  };
  const issueToken = (p) => {
    const tok = A.newToken(); const h = A.sha(tok);
    const kept = p.tokens.filter((t) => t.exp > now());
    p.tokens.filter((t) => !kept.includes(t)).forEach((t) => tokenIndex.delete(t.h));
    while (kept.length > 4) tokenIndex.delete(kept.shift().h);
    p.tokens = kept;
    p.tokens.push({ h, exp: now() + C.TOKEN_TTL_MS });
    tokenIndex.set(h, p.name); dirty.add(p.name);
    return tok;
  };
  const push = (name, event, data) => {
    const s = streams.get(name); if (!s) return;
    const msg = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const r of s) { if (r.writableLength > 65536) { r.destroy(); continue; } r.write(msg); }
  };
  const broadcast = (event, data) => { for (const n of streams.keys()) push(n, event, data); };
  const onlineList = () => [...streams.keys()].sort();
  let onlineTimer = null;
  const scheduleOnline = () => { if (onlineTimer) return; onlineTimer = setTimeout(() => { onlineTimer = null; broadcast('online', onlineList()); }, 1000); onlineTimer.unref(); };
  const pushState = (p) => push(p.name, 'state', E.view(p, now()));

  const villageView = () => ({ goal: village.goal, points: village.points, round: village.round, buffUntil: village.buffUntil,
    top: Object.entries(village.contrib).sort((a, b) => b[1] - a[1]).slice(0, 5) });
  const buffOn = () => now() < village.buffUntil;
  const DUMMY = await A.hashPassword('dummy-password');
  const busy = (res) => send(res, 503, { error: 'busy' });

  async function api(req, res, url) {
    const ip = ipOf(req); const m = req.method; const p = url.pathname;
    if (p === '/healthz') return send(res, 200, { ok: true, players: Object.keys(players).length, online: streams.size });
    if (p === '/api/register' && m === 'POST') {
      if (!authLimit.hit(ip)) return send(res, 429, { error: 'rate_limited' });
      const b = await readJson(req);
      if (!A.validName(b.name)) return send(res, 400, { error: 'bad_name' });
      if (!A.validPassword(b.password)) return send(res, 400, { error: 'bad_password' });
      if (byLower.has(b.name.toLowerCase())) return send(res, 409, { error: 'name_taken' });
      if (Object.keys(players).length >= C.MAX_PLAYERS) return send(res, 503, { error: 'server_full' });
      if (!regLimit.hit(ip)) return send(res, 429, { error: 'register_limit' });
      if (hashing >= 4) return busy(res);
      hashing++; let pw; try { pw = await A.hashPassword(b.password); } finally { hashing--; }
      if (byLower.has(b.name.toLowerCase())) return send(res, 409, { error: 'name_taken' });
      const pl = E.newPlayer(b.name, now());
      Object.assign(pl, { tokens: [] }, { pw });
      players[b.name] = pl; byLower.set(b.name.toLowerCase(), b.name); placeOf(pl); dirty.add(b.name);
      return send(res, 200, { token: issueToken(pl) });
    }
    if (p === '/api/login' && m === 'POST') {
      if (!authLimit.hit(ip)) return send(res, 429, { error: 'rate_limited' });
      const b = await readJson(req);
      const name = typeof b.name === 'string' ? byLower.get(b.name.toLowerCase()) : null;
      const pl = name && players[name];
      const pw = typeof b.password === 'string' ? b.password.slice(0, 128) : '';
      const ref = pl ? pl.pw : DUMMY;
      const akey = 'u:' + String(b.name || '').toLowerCase().slice(0, 32);
      if (acctFail.full(akey)) return send(res, 429, { error: 'rate_limited' });
      if (hashing >= 4) return busy(res);
      hashing++; let ok; try { ok = (await A.verifyPassword(pw, ref.salt, ref.hash)) && !!pl; } finally { hashing--; }
      if (!ok) { acctFail.hit(akey); return send(res, 401, { error: 'bad_credentials' }); }
      return send(res, 200, { token: issueToken(pl) });
    }
    if (p === '/api/config' && m === 'GET') return send(res, 200, { crops: C.CROPS, maxPlots: C.MAX_PLOTS, startPlots: C.START_PLOTS }, { 'Cache-Control': 'public, max-age=300' });
    if (p === '/api/leaderboard' && m === 'GET') {
      if (now() - lb.t < 5000 && lb.v) return send(res, 200, lb.v);
      const top = Object.values(players).sort((a, b) => b.xp - a.xp || b.totalEarned - a.totalEarned).slice(0, 20)
        .map((x) => ({ name: x.name, level: E.levelOf(x.xp), xp: x.xp, coins: x.coins }));
      lb = { t: now(), v: { top, online: onlineList().length } };
      return send(res, 200, lb.v);
    }
    const me = authed(req);
    if (!me) return send(res, 401, { error: 'unauthorized' });
    if (p === '/api/me' && m === 'GET') return send(res, 200, { state: E.view(me, now()), online: onlineList(), chat: chatLog, village: villageView() });
    if (p === '/api/world' && m === 'GET') {
      const cl = (v, d) => { if (v == null || v === '') return d; const n = Math.trunc(Number(v)); return Number.isFinite(n) ? Math.max(-1000, Math.min(1000, n)) : d; };
      const cx = cl(url.searchParams.get('cx'), me.pos[0]), cy = cl(url.searchParams.get('cy'), me.pos[1]);
      const farms = [];
      for (let y = cy - C.WORLD_RADIUS_Y; y <= cy + C.WORLD_RADIUS_Y; y++) for (let x = cx - C.WORLD_RADIUS_X; x <= cx + C.WORLD_RADIUS_X; x++) {
        const o = players[posIndex.get(x + ',' + y)]; if (!o) continue;
        const t = now(); let growing = 0, ready = 0; for (const c of o.plots) if (c) (t >= c.readyAt ? ready++ : growing++);
        farms.push({ name: o.name, x, y, level: E.levelOf(o.xp), online: streams.has(o.name), growing, ready });
      }
      return send(res, 200, { cx, cy, rx: C.WORLD_RADIUS_X, ry: C.WORLD_RADIUS_Y, me: me.pos, farms, total: Object.keys(players).length, online: streams.size });
    }
    if (p === '/api/logout' && m === 'POST') {
      const h = A.sha(req.headers.authorization.slice(7));
      me.tokens = me.tokens.filter((t) => t.h !== h); tokenIndex.delete(h); dirty.add(me.name);
      for (const [k, v] of tickets) if (v.name === me.name) tickets.delete(k);
      for (const r of [...(streams.get(me.name) || [])]) r.end();
      return send(res, 200, { ok: true });
    }
    if (p === '/api/ticket' && m === 'POST') {
      let tb = ticketBuckets.get(me.name); if (!tb) ticketBuckets.set(me.name, (tb = new A.Bucket(0.5, 3)));
      if (!tb.take()) return send(res, 429, { error: 'rate_limited' });
      for (const [k, v] of tickets) if (v.exp < now()) tickets.delete(k);
      const t = A.newToken(); tickets.set(A.sha(t), { name: me.name, exp: now() + C.TICKET_TTL_MS });
      return send(res, 200, { ticket: t });
    }
    if (p.startsWith('/api/farm/') && m === 'GET') {
      const n = byLower.get(decodeURIComponent(p.slice(10)).toLowerCase()); const o = n && players[n];
      if (!o) return send(res, 404, { error: 'no_such_player' });
      const v = E.view(o, now());
      return send(res, 200, { farm: { name: v.name, level: v.level, plots: v.plots, serverNow: v.serverNow } });
    }
    if (p === '/api/action' && m === 'POST') {
      let bk = buckets.get(me.name); if (!bk) buckets.set(me.name, (bk = new A.Bucket(8, 16)));
      if (!bk.take()) return send(res, 429, { error: 'rate_limited' });
      const b = await readJson(req);
      return send(res, 200, act(me, b));
    }
    return send(res, 404, { error: 'not_found' });
  }

  // Một hành động chạy đồng bộ hoàn toàn: kiểm tra + ghi không bị xen kẽ.
  function act(me, b) {
    const t = now(); let r;
    switch (b.type) {
      case 'buy': r = E.buy(me, b); break;
      case 'plant': r = E.plant(me, b, t, buffOn() ? C.SILO_BUFF_MULT : 1); break;
      case 'water': r = E.water(me, b, t); break;
      case 'harvest': r = E.harvest(me, b, t); break;
      case 'sell': r = E.sell(me, b); break;
      case 'expand': r = E.expand(me); break;
      case 'helpWater': {
        const n = typeof b.user === 'string' ? byLower.get(b.user.toLowerCase()) : null;
        const o = n && players[n];
        if (!o) return { error: 'no_such_player' };
        r = E.helpWater(me, o, b, t);
        if (r.ok) { dirty.add(o.name); pushState(o); push(o.name, 'event', { msg: `${me.name} vừa tưới giúp bạn 💧` }); }
        break;
      }
      case 'donate': {
        r = E.donate(me, b);
        if (r.ok) {
          village.points += r.points; village.contrib[me.name] = (village.contrib[me.name] || 0) + r.points; metaDirty = true;
          while (village.points >= village.goal) {
            village.points -= village.goal; village.round++; village.goal = Math.round(village.goal * C.SILO_GOAL_GROWTH);
            village.buffUntil = Math.max(now(), village.buffUntil) + C.SILO_BUFF_MS; village.contrib = Object.create(null);
            broadcast('event', { msg: '🎉 Kho thóc làng đã đầy! Cả làng được buff cây chín nhanh hơn 20% trong 20 phút!' });
          }
          broadcast('village', villageView());
        }
        break;
      }
      case 'chat': {
        const text = typeof b.text === 'string' ? b.text.replace(/[\u0000-\u001f\u007f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, C.CHAT_MAX) : '';
        if (!text) return { error: 'bad_request' };
        const last = lastChat.get(me.name);
        if (last && (t - last.t < 2000 || (last.text === text && t - last.t < 15000))) return { error: 'chat_too_fast' };
        lastChat.set(me.name, { t, text });
        const msg = { from: me.name, text, t }; chatLog.push(msg); if (chatLog.length > C.CHAT_HISTORY) chatLog.shift();
        broadcast('chat', msg);
        return { ok: true };
      }
      default: return { error: 'bad_request' };
    }
    if (r.ok) { dirty.add(me.name); pushState(me); }
    return r.ok ? { ok: true, ...r, state: E.view(me, t) } : r;
  }

  function stream(req, res, url) {
    const ip = ipOf(req);
    const key = A.sha(url.searchParams.get('ticket') || '');
    const tk = tickets.get(key); tickets.delete(key); // dùng một lần
    if (!tk || tk.exp < now()) return send(res, 401, { error: 'bad_ticket' });
    if ((streams.get(tk.name) || { size: 0 }).size >= 5) return send(res, 429, { error: 'too_many_streams' });
    if ((streamLimit.get(ip) || 0) >= 20) return send(res, 429, { error: 'too_many_streams' });
    streamLimit.set(ip, (streamLimit.get(ip) || 0) + 1);
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no', ...SEC });
    res.write('retry: 3000\n\n');
    const first = !streams.has(tk.name);
    if (first) streams.set(tk.name, new Set());
    streams.get(tk.name).add(res);
    pushState(players[tk.name]); push(tk.name, 'village', villageView());
    if (first) scheduleOnline();
    else push(tk.name, 'online', onlineList());
    const hb = setInterval(() => res.write(': hb\n\n'), 25_000);
    req.on('close', () => {
      clearInterval(hb); { const c = (streamLimit.get(ip) || 1) - 1; if (c > 0) streamLimit.set(ip, c); else streamLimit.delete(ip); }
      const s = streams.get(tk.name); if (s) { s.delete(res); if (!s.size) { streams.delete(tk.name); scheduleOnline(); } }
    });
  }

  function serveStatic(req, res, url) {
    let p = url.pathname === '/' ? '/index.html' : url.pathname;
    if (p === '/ads.txt' && /^pub-\d{8,20}$/.test(env.ADSENSE_PUB || '')) { res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', ...SEC }); return res.end(`google.com, ${env.ADSENSE_PUB}, DIRECT, f08c47fec0942fa0\n`); }
    if (p === '/lien-he' || p === '/chinh-sach') p += '.html';
    const f = staticFiles.get(p);
    if (!f || (req.method !== 'GET' && req.method !== 'HEAD')) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', ...SEC }); return res.end('Không tìm thấy trang'); }
    const ext = path.extname(f); let body = fs.readFileSync(f);
    if (['.html', '.xml', '.txt', '.webmanifest'].includes(ext)) body = Buffer.from(body.toString().replaceAll('%BASE_URL%', baseUrl));
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=3600', ...SEC });
    res.end(req.method === 'HEAD' ? undefined : body);
  }

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://x');
      if (url.pathname === '/api/stream') return stream(req, res, url);
      if (url.pathname === '/healthz' || url.pathname.startsWith('/api/')) return await api(req, res, url);
      return serveStatic(req, res, url);
    } catch (e) {
      if (!res.headersSent) {
        const big = e.message === 'too_big';
        if (big) res.on('finish', () => req.destroy());
        send(res, big ? 413 : 400, { error: big ? 'too_big' : 'bad_request' }, big ? { Connection: 'close' } : {});
      }
    }
  });
  server.requestTimeout = 15_000; server.headersTimeout = 10_000;

  let saving = false;
  async function flush() {
    if (saving || !(dirty.size || metaDirty)) return;
    saving = true; const names = [...dirty]; dirty.clear();
    const wasMeta = metaDirty; metaDirty = false; if (wasMeta) names.push('__meta');
    try { await store.save({ ...players, __meta: village }, names); } catch (e) { names.forEach((n) => (n === '__meta' ? (metaDirty = true) : dirty.add(n))); console.error('save failed:', e.message); }
    saving = false;
  }
  const timer = setInterval(flush, 5000); timer.unref();
  async function close() { clearInterval(timer); for (const s of streams.values()) for (const r of s) r.end(); await new Promise((r) => server.close(r)); saving = false; await flush(); }
  return { server, flush, close, players, village };
}
module.exports = { createApp };
