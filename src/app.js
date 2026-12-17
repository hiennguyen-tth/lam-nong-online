'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const C = require('./game/config');
const E = require('./game/engine');
const A = require('./auth');
const N = require('./game/names');
const { Counters, netKey } = require('./limits');
const crypto = require('node:crypto');
const { clean: cleanChat } = require('./game/profanity');

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8', '.xml': 'application/xml; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp',
  '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json' };
const GZIP = new Set(['.html', '.js', '.mjs', '.css', '.txt', '.xml', '.json', '.svg', '.webmanifest']);
// API cho phép gọi từ mọi nguồn (bản build trên cổng game chạy ở tên miền khác). An toàn vì xác thực bằng Bearer token, không dùng cookie.
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type, Authorization', 'Access-Control-Max-Age': '86400' };
const BASE_SEC = { 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'strict-origin-when-cross-origin' };
// CSP mặc định rất chặt (chỉ 'self'). Chỉ nới khi chủ trang chủ động bật quảng cáo (adsPub) hoặc cho phép cổng game nhúng iframe (frameAncestors).
function buildSecurityHeaders({ adsPub = '', frameAncestors = [] } = {}) {
  const G = 'https://pagead2.googlesyndication.com https://*.googlesyndication.com https://*.doubleclick.net https://*.google.com https://*.adtrafficquality.google https://*.gstatic.com';
  const fa = frameAncestors.length ? `'self' ${frameAncestors.join(' ')}` : "'none'";
  const csp = adsPub
    ? `default-src 'self'; img-src 'self' data: https:; style-src 'self' 'unsafe-inline'; script-src 'self' ${G}; connect-src 'self' ${G}; frame-src ${G}; frame-ancestors ${fa}; base-uri 'none'; form-action 'self'`
    : `default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors ${fa}; base-uri 'none'; form-action 'self'`;
  return { ...BASE_SEC, ...(frameAncestors.length ? {} : { 'X-Frame-Options': 'DENY' }), 'Content-Security-Policy': csp };
}
// ---- Đa ngôn ngữ: trang chủ được dựng sẵn bằng ngôn ngữ của ?lang= (mặc định tiếng Anh) để máy tìm kiếm đọc được ----
const escHtml = (v) => String(v).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
function matchLang(x, codes) {
  if (!x) return null; x = String(x).trim().toLowerCase().replace('_', '-');
  const exact = codes.find((c) => c.toLowerCase() === x); if (exact) return exact;
  const base = x.split('-')[0]; if (base === 'zh' && codes.includes('zh-CN')) return 'zh-CN';
  return codes.find((c) => c.split('-')[0] === base) || null;
}
function localize(html, lang, dicts, baseUrl) {
  const d = dicts[lang] || {}, en = dicts.en || {};
  const tr = (k, p) => { let v = d[k]; if (v == null) v = en[k]; if (v == null) return null; return p ? v.replace(/\{(\w+)\}/g, (m, n) => (p[n] != null ? p[n] : m)) : v; };
  const params = (attrs) => { const p = {}; for (const m of attrs.matchAll(/data-i18n-([a-z]+)="([^"]*)"/g)) if (m[1] !== 'html' && m[1] !== 'attr') p[m[1]] = m[2]; return p; };
  const faq = []; for (let i = 1; tr('faq_q' + i) != null; i++) faq.push({ '@type': 'Question', name: tr('faq_q' + i), acceptedAnswer: { '@type': 'Answer', text: tr('faq_a' + i) } });
  const faqLd = JSON.stringify({ '@type': 'FAQPage', '@id': `${baseUrl}/#faq`, inLanguage: lang, mainEntity: faq }).replace(/</g, '\\u003c');
  const canonical = lang === 'en' ? `${baseUrl}/` : `${baseUrl}/?lang=${lang}`;
  return html
    .replace('<html lang="en">', `<html lang="${lang}">`)
    .replaceAll('%CANONICAL%', canonical).replace('%FAQ_LD%', faqLd)
    .replace(/%T:(\w+)%/g, (m, k) => escHtml(tr(k) ?? ''))
    .replace(/<([a-z][a-z0-9]*)(\s[^>]*?data-i18n="(\w+)"[^>]*)>([^<]*)<\/\1>/g, (m, tag, attrs, k) => { const v = tr(k, params(attrs)); return v == null ? m : `<${tag}${attrs}>${escHtml(v)}</${tag}>`; })
    .replace(/<([a-z][a-z0-9]*)(\s[^>]*?data-i18n-html="(\w+)"[^>]*)>([\s\S]*?)<\/\1>/g, (m, tag, attrs, k) => { const v = tr(k); return v == null ? m : `<${tag}${attrs}>${v}</${tag}>`; })
    .replace(/<[a-z][^>]*?\sdata-i18n-attr="([^"]+)"[^>]*>/g, (tag, spec) => {
      for (const pair of spec.split(';')) { const [a, k] = pair.split(':').map((x) => x && x.trim()); const v = a && k && tr(k); if (v != null) tag = tag.replace(new RegExp(`(\\s${a}=")[^"]*"`), (_, pre) => `${pre}${escHtml(v)}"`); }
      return tag;
    });
}
function listFiles(dir, prefix = '', out = new Map(), depth = 0) { // public/ và thư mục con (vendor, fonts, icons)
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name.startsWith('.')) continue;
    if (e.isDirectory()) { if (depth < 3) listFiles(path.join(dir, e.name), prefix + '/' + e.name, out, depth + 1); } else if (e.isFile()) out.set(prefix + '/' + e.name, path.join(dir, e.name));
  }
  return out;
}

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
  const num = (k) => (Number(env[k]) > 0 ? Number(env[k]) : C[k]); // giới hạn khách: biến môi trường hoặc config.js
  const counters = new Counters({ store, now });
  const DAY = 24 * 3600_000;
  const streamLimit = new Map();                 // ip -> count
  const staticFiles = listFiles(publicDir);
  const staticCache = new Map();                 // đường dẫn(|ngôn ngữ) -> {tag, body, gz}
  const dicts = {};                              // từ điển giao diện public/i18n/*.json
  for (const [p, f] of staticFiles) { const m = /^\/i18n\/([A-Za-z-]+)\.json$/.exec(p); if (m) { try { dicts[m[1]] = JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { console.error('i18n', m[1], e.message); } } }
  const langCodes = Object.keys(dicts);
  // Quảng cáo: tắt mặc định. Bật bằng publisherId trong public/ads-config.js hoặc biến môi trường ADSENSE_PUB.
  let adsPub = /^pub-\d{8,20}$/.test(env.ADSENSE_PUB || '') ? env.ADSENSE_PUB : '';
  if (!adsPub && staticFiles.has('/ads-config.js')) { const m = /publisherId\s*:\s*['"]ca-(pub-\d{10,20})['"]/.exec(fs.readFileSync(staticFiles.get('/ads-config.js'), 'utf8')); if (m) adsPub = m[1]; }
  const frameAncestors = String(env.FRAME_ANCESTORS || '').split(/[\s,]+/).filter((o) => /^https:\/\/[a-z0-9*.-]+(:\d+)?$/i.test(o));
  const SEC = buildSecurityHeaders({ adsPub, frameAncestors });

  const ipOf = (req) => {
    if (hops) { const x = String(req.headers['x-forwarded-for'] || '').split(',').map((t) => t.trim()).filter(Boolean); if (x.length >= hops) return A.ipKey(x[x.length - hops]); }
    return A.ipKey(req.socket.remoteAddress || '?');
  };
  const send = (res, code, obj, extra = {}) => { res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...SEC, ...CORS, ...extra }); res.end(JSON.stringify(obj)); };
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
    p.seen = now(); // lần vào gần nhất, mỗi yêu cầu (trong RAM; lưu cùng lần ghi bình thường) – review R4
    if (now() - (p.seenSaved || 0) > 24 * 3600_000) { p.seenSaved = p.seen; dirty.add(p.name); } // tự ghi tối đa 1 lần/ngày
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

  // ---- Thế giới chung: vị trí nhân vật (chỉ trong RAM), gửi theo vùng quan tâm (AOI) qua SSE ----
  const ANIMS = new Set(['idle', 'walk', 'run', 'hoe', 'sow', 'water', 'harvest', 'wave', 'cheer']);
  const presence = new Map();                    // name -> {x, z, h, a, k, t}
  const moveBuckets = new Map(); const sentKey = new Map(); let presDirty = new Set(), aoiTick = 0;
  const coopState = { work: new Map(), pairs: new Map() };
  const U = C.WORLD_UNIT;
  const farmCenter = (o) => [o.pos[0] * U, o.pos[1] * U];
  const homePresence = (name) => { const o = players[name]; const [x, z] = o ? farmCenter(o) : [0, 0]; return { x: x + 4.2, z: z - 1.4, h: 0, a: 'idle', k: 0, t: now() }; };
  const near = (x, z, r = C.AOI_RADIUS) => { const out = []; for (const [n, q] of presence) { if (!streams.has(n)) continue; const d = (q.x - x) ** 2 + (q.z - z) ** 2; if (d <= r * r) out.push([d, n, q]); } return out.sort((a, b) => a[0] - b[0]); };
  const r2 = (v) => Math.round(v * 100) / 100;
  function aoiBroadcast() {
    aoiTick++;
    if (!streams.size) { presDirty = new Set(); return; }
    const full = aoiTick % 10 === 0, t = now();
    for (const name of streams.keys()) {
      let me = presence.get(name); if (!me) presence.set(name, (me = homePresence(name)));
      const list = near(me.x, me.z).filter(([, n]) => n !== name).slice(0, C.AOI_MAX);
      const key = list.map(([, n]) => n).join(',');
      if (!full && sentKey.has(name) && key === sentKey.get(name) && !list.some(([, n]) => presDirty.has(n))) continue;
      sentKey.set(name, key);
      push(name, 'pos', { t, full, p: list.map(([, n, q]) => [n, r2(q.x), r2(q.z), r2(q.h), q.a, q.k]) });
    }
    presDirty = new Set();
    if (aoiTick % 300 === 0) { for (const [k, v] of coopState.pairs) if (t - v > C.COOP_PAIR_COOLDOWN_MS) coopState.pairs.delete(k); for (const [n, q] of presence) if (!streams.has(n) && t - q.t > C.PRESENCE_STALE_MS) presence.delete(n); }
  }
  const aoiTimer = setInterval(aoiBroadcast, 200); aoiTimer.unref();
  // báo cho người đang đứng gần một nông trại rằng ruộng ở đó vừa đổi (chủ vườn đã có 'state' riêng)
  function pushFarm(o) {
    const [x, z] = farmCenter(o), t = now(), data = { o: o.name, plots: E.plotsView(o), tilled: o.plots.map((c, i) => !c && !!(o.tilled && o.tilled[i])), serverNow: t };
    for (const [, n] of near(x, z)) if (n !== o.name) push(n, 'farm', data);
  }
  function pushNear(o, event, data) { const [x, z] = farmCenter(o); for (const [, n] of near(x, z)) push(n, event, data); }

  const villageView = () => ({ goal: village.goal, points: village.points, round: village.round, buffUntil: village.buffUntil,
    top: Object.entries(village.contrib).sort((a, b) => b[1] - a[1]).slice(0, 5) });
  const buffOn = () => now() < village.buffUntil;
  // Dọn tài khoản khách (guest:true) chưa từng có XP và không vào game quá maxIdleMs, để MAX_PLAYERS không bị lấp đầy.
  // Không đụng tới tài khoản website, khách đã có tiến trình (XP > 0) hay người đang online.
  // "Chưa từng chơi": không có hành động nào làm đổi trạng thái (mua, gieo, cuốc, tưới, bán, góp, mở rộng, giúp…) – review R3
  const untouched = (p) => !p.touched && p.xp === 0 && (p.totalEarned || 0) === 0 && p.coins === C.START_COINS
    && p.plots.length === C.START_PLOTS && !p.plots.some(Boolean) && !(p.tilled || []).some(Boolean)
    && !Object.values(p.produce || {}).some(Boolean) && JSON.stringify(p.seeds || {}) === JSON.stringify(C.START_SEEDS);
  function pruneGuests(maxIdleMs) {
    const t = now(), gone = [];
    for (const [name, p] of Object.entries(players)) {
      if (!p.guest || !untouched(p) || streams.has(name) || t - (p.seen || p.createdAt || 0) <= maxIdleMs) continue;
      for (const tk of p.tokens || []) tokenIndex.delete(tk.h);
      if (p.pos && posIndex.get(p.pos.join(',')) === name) posIndex.delete(p.pos.join(','));
      delete players[name]; byLower.delete(name.toLowerCase()); presence.delete(name); dirty.delete(name);
      buckets.delete(name); moveBuckets.delete(name); ticketBuckets.delete(name); delete village.contrib[name];
      for (const [k, v] of tickets) if (v.name === name) tickets.delete(k);
      gone.push(name);
    }
    if (gone.length) {
      metaDirty = true; lb = { t: 0, v: null };
      if (typeof store.remove === 'function') store.remove(gone).catch((e) => console.error('prune remove failed:', e.message));
      console.log(`pruned ${gone.length} idle guest account(s)`);
    }
    return gone;
  }
  pruneGuests(num('GUEST_PRUNE_DAYS') * DAY);
  const pruneTimer = setInterval(() => pruneGuests(num('GUEST_PRUNE_DAYS') * DAY), 6 * 3600_000); pruneTimer.unref();
  const DUMMY = await A.hashPassword('dummy-password');
  const busy = (res) => send(res, 503, { error: 'busy' });

  async function api(req, res, url) {
    const ip = ipOf(req); const m = req.method; const p = url.pathname;
    if (p === '/healthz') return send(res, 200, { ok: true, players: Object.keys(players).length, online: streams.size });
    if (p === '/api/register' && m === 'POST') {
      if (!authLimit.hit(ip)) return send(res, 429, { error: 'rate_limited' });
      const b = await readJson(req);
      if (!A.validName(b.name) || N.looksLikeGuest(b.name)) return send(res, 400, { error: 'bad_name' }); // dạng tên khách dành cho /api/guest
      if (!A.validPassword(b.password)) return send(res, 400, { error: 'bad_password' });
      if (byLower.has(b.name.toLowerCase())) return send(res, 409, { error: 'name_taken' });
      if (Object.keys(players).length >= C.MAX_PLAYERS) pruneGuests(num('GUEST_PRUNE_FULL_HOURS') * 3600_000);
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
    // Tài khoản khách (bản build cổng game Playgama): không cần đăng ký. Máy chủ tự đặt tên an toàn (src/game/names.js) và
    // mật khẩu ngẫu nhiên; client lưu {name, password} trong bộ nhớ của cổng game để đăng nhập lại khi token hết hạn.
    if (p === '/api/guest' && m === 'POST') {
      if (!authLimit.hit(ip)) return send(res, 429, { error: 'rate_limited' });
      if (Object.keys(players).length >= C.MAX_PLAYERS) pruneGuests(num('GUEST_PRUNE_FULL_HOURS') * 3600_000);
      if (Object.keys(players).length >= C.MAX_PLAYERS) return send(res, 503, { error: 'server_full' });
      if (hashing >= 4) return busy(res);
      // chống tạo hàng loạt: theo IP (IPv6 theo /64), theo mạng (/24, /48), và tổng toàn máy chủ; đếm cả trên Redis nếu có
      const over = await counters.take([
        { name: 'g:ip:' + ip, windowMs: DAY, max: num('GUEST_PER_IP_DAY'), code: 'register_limit' },
        { name: 'g:net:' + netKey(ip), windowMs: DAY, max: num('GUEST_PER_NET_DAY'), code: 'register_limit' },
        { name: 'g:all:min', windowMs: 60_000, max: num('GUEST_GLOBAL_PER_MIN'), code: 'busy' },
        { name: 'g:all:day', windowMs: DAY, max: num('GUEST_GLOBAL_PER_DAY'), code: 'busy', persist: true }, // chỉ luật này đếm trên Redis
      ]);
      if (over) return send(res, over.code === 'busy' ? 503 : 429, { error: over.code });
      const rnd = () => crypto.randomInt(0, 2 ** 32) / 2 ** 32;
      let name = null;
      for (let i = 0; i < 30 && !name; i++) { const n = N.guestName(rnd); if (A.validName(n) && !byLower.has(n.toLowerCase())) name = n; }
      if (!name) return busy(res);
      const password = A.newToken();
      hashing++; let pw; try { pw = await A.hashPassword(password); } finally { hashing--; }
      if (byLower.has(name.toLowerCase())) return busy(res);
      const pl = E.newPlayer(name, now());
      Object.assign(pl, { tokens: [], pw, guest: true });
      players[name] = pl; byLower.set(name.toLowerCase(), name); placeOf(pl); dirty.add(name);
      return send(res, 200, { token: issueToken(pl), name, password });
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
    if (p === '/api/config' && m === 'GET') return send(res, 200, { crops: C.CROPS, maxPlots: C.MAX_PLOTS, startPlots: C.START_PLOTS, guest: true }, { 'Cache-Control': 'public, max-age=300' }); // guest: có /api/guest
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
      const farms = []; const detail = url.searchParams.get('detail') === '1';
      for (let y = cy - C.WORLD_RADIUS_Y; y <= cy + C.WORLD_RADIUS_Y; y++) for (let x = cx - C.WORLD_RADIUS_X; x <= cx + C.WORLD_RADIUS_X; x++) {
        const o = players[posIndex.get(x + ',' + y)]; if (!o) continue;
        const t = now(); let growing = 0, ready = 0; for (const c of o.plots) if (c) (t >= c.readyAt ? ready++ : growing++);
        const f = { name: o.name, x, y, level: E.levelOf(o.xp), online: streams.has(o.name), growing, ready };
        if (detail && Math.abs(x - cx) <= 2 && Math.abs(y - cy) <= 2) { f.plots = E.plotsView(o); f.tilled = o.plots.map((c, i) => !c && !!(o.tilled && o.tilled[i])); }
        farms.push(f);
      }
      return send(res, 200, { cx, cy, rx: C.WORLD_RADIUS_X, ry: C.WORLD_RADIUS_Y, me: me.pos, farms, total: Object.keys(players).length, online: streams.size, unit: U, square: [1, 1], serverNow: now() });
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
      return send(res, 200, { farm: { name: v.name, level: v.level, plots: v.plots, tilled: v.tilled, serverNow: v.serverNow, x: o.pos[0], y: o.pos[1] } });
    }
    if (p === '/api/move' && m === 'POST') {
      let bk = moveBuckets.get(me.name); if (!bk) moveBuckets.set(me.name, (bk = new A.Bucket(10, 20)));
      if (!bk.take()) return send(res, 429, { error: 'rate_limited' });
      const b = await readJson(req);
      const num = (v, lim) => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= lim;
      if (!num(b.x, 50000) || !num(b.z, 50000) || (b.h != null && !num(b.h, 100)) || (b.a != null && !ANIMS.has(b.a)) || (b.k != null && !(Number.isSafeInteger(b.k) && b.k >= 0))) return send(res, 400, { error: 'bad_request' });
      const q = presence.get(me.name) || homePresence(me.name);
      Object.assign(q, { x: b.x, z: b.z, h: b.h ?? q.h, a: b.a || 'idle', k: b.k ?? q.k, t: now() });
      presence.set(me.name, q); presDirty.add(me.name);
      return send(res, 200, { ok: true });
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
    const t = now(); let r, owner = null;
    switch (b.type) {
      case 'buy': r = E.buy(me, b); break;
      case 'plant': r = E.plant(me, b, t, buffOn() ? C.SILO_BUFF_MULT : 1); break;
      case 'water': r = E.water(me, b, t); break;
      case 'harvest': r = E.harvest(me, b, t); break;
      case 'sell': r = E.sell(me, b); break;
      case 'expand': r = E.expand(me); break;
      case 'till': r = E.till(me, b); break;
      case 'adReward': r = E.adReward(me, t); break;
      case 'helpWater': case 'helpTill': case 'helpHarvest': {
        const n = typeof b.user === 'string' ? byLower.get(b.user.toLowerCase()) : null;
        const o = n && players[n];
        if (!o) return { error: 'no_such_player' };
        r = E[b.type](me, o, b, t);
        if (r.ok) {
          owner = o; dirty.add(o.name); pushState(o);
          const code = { helpWater: 'helped_you', helpTill: 'helped_till', helpHarvest: 'helped_harvest' }[b.type];
          const msg = { helpWater: `${me.name} vừa tưới giúp bạn 💧`, helpTill: `${me.name} vừa cuốc đất giúp bạn`, helpHarvest: `${me.name} vừa thu hoạch giúp bạn` }[b.type];
          push(o.name, 'event', { msg, code, name: me.name, crop: r.crop });
        }
        break;
      }
      case 'donate': {
        r = E.donate(me, b);
        if (r.ok) {
          village.points += r.points; village.contrib[me.name] = (village.contrib[me.name] || 0) + r.points; metaDirty = true;
          while (village.points >= village.goal) {
            village.points -= village.goal; village.round++; village.goal = Math.round(village.goal * C.SILO_GOAL_GROWTH);
            village.buffUntil = Math.max(now(), village.buffUntil) + C.SILO_BUFF_MS; village.contrib = Object.create(null);
            broadcast('event', { msg: '🎉 Kho thóc làng đã đầy! Cả làng được buff cây chín nhanh hơn 20% trong 20 phút!', code: 'silo_full' });
          }
          broadcast('village', villageView());
        }
        break;
      }
      case 'chat': {
        const text = typeof b.text === 'string' ? b.text.replace(/[\u0000-\u001f\u007f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, C.CHAT_MAX) : '';
        if (!text) return { error: 'bad_request' };
        const shown = cleanChat(text);
        const last = lastChat.get(me.name);
        if (last && (t - last.t < 2000 || (last.text === text && t - last.t < 15000))) return { error: 'chat_too_fast' };
        lastChat.set(me.name, { t, text });
        const msg = { from: me.name, text: shown, t }; chatLog.push(msg); if (chatLog.length > C.CHAT_HISTORY) chatLog.shift();
        broadcast('chat', msg);
        return { ok: true };
      }
      default: return { error: 'bad_request' };
    }
    if (r.ok && ['plant', 'till', 'water', 'harvest'].includes(b.type)) owner = me;
    if (r.ok && owner) { // ruộng thay đổi: báo người xung quanh + kiểm tra "làm chung"
      pushFarm(owner);
      const co = E.coopTouch(coopState, owner.name, me, t, players);
      if (co) {
        const other = players[co.partner]; dirty.add(other.name); pushState(other);
        r.coop = { with: co.partner, xp: co.xp[me.name] };
        const ev = { a: me.name, b: co.partner, farm: owner.name, xp: co.xp };
        pushNear(owner, 'coop', ev);
        for (const n of [me.name, co.partner]) { const q = presence.get(n); if (!q || (q.x - farmCenter(owner)[0]) ** 2 + (q.z - farmCenter(owner)[1]) ** 2 > C.AOI_RADIUS ** 2) push(n, 'coop', ev); }
      }
    }
    if (r.ok) { me.touched = true; dirty.add(me.name); pushState(me); }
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
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no', ...SEC, ...CORS });
    res.write('retry: 3000\n\n');
    if (!presence.has(tk.name)) { presence.set(tk.name, homePresence(tk.name)); presDirty.add(tk.name); }
    const first = !streams.has(tk.name);
    if (first) streams.set(tk.name, new Set());
    streams.get(tk.name).add(res);
    pushState(players[tk.name]); push(tk.name, 'village', villageView());
    if (first) scheduleOnline();
    else push(tk.name, 'online', onlineList());
    const hb = setInterval(() => res.write(': hb\n\n'), 25_000);
    req.on('close', () => {
      clearInterval(hb); { const c = (streamLimit.get(ip) || 1) - 1; if (c > 0) streamLimit.set(ip, c); else streamLimit.delete(ip); }
      const s = streams.get(tk.name); if (s) { s.delete(res); if (!s.size) { streams.delete(tk.name); sentKey.delete(tk.name); scheduleOnline(); } }
    });
  }

  function serveStatic(req, res, url) {
    let p = url.pathname === '/' ? '/index.html' : url.pathname;
    if (p === '/ads.txt' && adsPub) { res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', ...SEC }); return res.end(`google.com, ${adsPub}, DIRECT, f08c47fec0942fa0\n`); }
    if (p === '/lien-he' || p === '/chinh-sach') p += '.html';
    const f = staticFiles.get(p);
    if (!f || (req.method !== 'GET' && req.method !== 'HEAD')) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', ...SEC }); return res.end('Không tìm thấy trang'); }
    const ext = path.extname(f); let stat;
    try { stat = fs.statSync(f); } catch { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', ...SEC }); return res.end('Không tìm thấy trang'); }
    const tag0 = `W/"${stat.size.toString(36)}-${Math.round(stat.mtimeMs).toString(36)}`;
    const tag = (p === '/index.html' ? `${tag0}-${matchLang(url.searchParams.get('lang'), langCodes) || 'en'}` : tag0) + '"';
    const lang = p === '/index.html' ? (matchLang(url.searchParams.get('lang'), langCodes) || 'en') : '';
    const ckey = lang ? p + '|' + lang : p;
    let c = staticCache.get(ckey);
    if (!c || c.tag !== tag) {
      let body = fs.readFileSync(f);
      if (['.html', '.xml', '.txt', '.webmanifest'].includes(ext)) body = Buffer.from(body.toString().replaceAll('%BASE_URL%', baseUrl));
      if (lang) body = Buffer.from(localize(body.toString(), lang, dicts, baseUrl));
      c = { tag, body, gz: GZIP.has(ext) && body.length > 1024 ? zlib.gzipSync(body, { level: 8 }) : null }; staticCache.set(ckey, c);
    }
    // thư viện/phông có tên kèm phiên bản → cache vĩnh viễn; ảnh 1 ngày; còn lại luôn hỏi lại máy chủ (ETag → 304) để không kẹt bản cũ
    const cache = /^\/(vendor|fonts)\//.test(p) ? 'public, max-age=31536000, immutable' : /\.(png|jpg|webp|svg|ico)$/.test(p) ? 'public, max-age=86400' : 'no-cache';
    const head = { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': cache, ETag: tag, ...(c.gz ? { Vary: 'Accept-Encoding' } : {}), ...SEC };
    if (req.headers['if-none-match'] === tag) { res.writeHead(304, head); return res.end(); }
    const gz = c.gz && /\bgzip\b/.test(String(req.headers['accept-encoding'] || ''));
    const out = gz ? c.gz : c.body; if (gz) head['Content-Encoding'] = 'gzip'; head['Content-Length'] = out.length;
    res.writeHead(200, head);
    res.end(req.method === 'HEAD' ? undefined : out);
  }

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://x');
      const isApi = url.pathname === '/healthz' || url.pathname.startsWith('/api/');
      if (isApi && req.method === 'OPTIONS') { res.writeHead(204, { ...CORS, 'Content-Length': '0' }); return res.end(); }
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
  // Ghi nền chỉ những người chơi đã đổi (dirty), gộp vào 1 lệnh HSET mỗi lần. Upstash Free có hạn mức lệnh/tháng nên khi
  // dùng Upstash mặc định ghi mỗi 30 giây (file: 5 giây); đổi bằng SAVE_INTERVAL_MS. Tắt máy chủ (SIGTERM) vẫn ghi ngay.
  const saveIntervalMs = Number(env.SAVE_INTERVAL_MS) >= 1000 ? Number(env.SAVE_INTERVAL_MS) : store.kind === 'upstash' ? 30_000 : 5000;
  const timer = setInterval(flush, saveIntervalMs); timer.unref();
  async function close() { clearInterval(timer); clearInterval(aoiTimer); clearInterval(pruneTimer); for (const p of Object.values(players)) if (p.seen && p.seen !== p.seenSaved) { p.seenSaved = p.seen; dirty.add(p.name); } /* review N3: keep last-seen across a restart */ for (const s of streams.values()) for (const r of s) r.end(); const closed = new Promise((r) => server.close(r)); if (server.closeAllConnections) server.closeAllConnections(); await closed; saving = false; await flush(); }
  return { server, flush, close, players, village, presence, pruneGuests, saveIntervalMs, counters };
}
module.exports = { createApp, buildSecurityHeaders, localize };
