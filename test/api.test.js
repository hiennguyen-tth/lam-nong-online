'use strict';
const test = require('node:test'); const assert = require('node:assert/strict');
const http = require('node:http'); const os = require('node:os'); const fs = require('node:fs'); const path = require('node:path');
const { createApp } = require('../src/app'); const { fileStore } = require('../src/store');

let clock = 1_700_000_000_000;
async function boot(dir) {
  const app = await createApp({ store: fileStore(dir), now: () => clock, env: {} });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const call = async (p, body, tok, method) => {
    const r = await fetch(base + p, { method: method || (body ? 'POST' : 'GET'), headers: { 'Content-Type': 'application/json', ...(tok ? { Authorization: 'Bearer ' + tok } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, ...(await r.json().catch(() => ({}))) };
  };
  return { app, base, call };
}
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ln-'));
function openStream(base, ticket) { // SSE tối giản
  return new Promise((resolve) => {
    const events = []; const req = http.get(`${base}/api/stream?ticket=${ticket}`, (res) => {
      let buf = ''; res.setEncoding('utf8');
      res.on('data', (d) => { buf += d; let i; while ((i = buf.indexOf('\n\n')) >= 0) { const blk = buf.slice(0, i); buf = buf.slice(i + 2); const ev = /event: (\w+)/.exec(blk), da = /data: (.*)/.exec(blk); if (ev) events.push({ ev: ev[1], data: JSON.parse(da[1]) }); } });
      resolve({ events, status: res.statusCode, close: () => req.destroy() });
    }); req.on('error', () => {});
  });
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

test('đăng ký/đăng nhập, từ chối đầu vào xấu, bảo mật cơ bản', async () => {
  const { app, call, base } = await boot(tmp());
  assert.equal((await call('/api/register', { name: 'ab', password: 'longenough1' })).error, 'bad_name');
  assert.equal((await call('/api/register', { name: '<script>', password: 'longenough1' })).error, 'bad_name');
  assert.equal((await call('/api/register', { name: 'admin', password: 'longenough1' })).error, 'bad_name');
  assert.equal((await call('/api/register', { name: 'nongdan', password: 'short' })).error, 'bad_password');
  const r = await call('/api/register', { name: 'NongDan', password: 'longenough1' }); assert.ok(r.token);
  assert.equal((await call('/api/register', { name: 'nongdan', password: 'longenough1' })).error, 'name_taken');
  assert.equal((await call('/api/login', { name: 'nongdan', password: 'wrongwrong' })).status, 401);
  const l = await call('/api/login', { name: 'nongdan', password: 'longenough1' }); assert.ok(l.token);
  assert.equal((await call('/api/me')).status, 401);
  assert.equal((await call('/api/me', null, 'x'.repeat(43))).status, 401);
  const me = await call('/api/me', null, l.token); assert.equal(me.state.coins, 50);
  assert.ok(!JSON.stringify(me).includes('pw'));
  const h = await fetch(base + '/'); assert.match(h.headers.get('content-security-policy'), /default-src 'self'/);
  assert.equal(h.headers.get('x-content-type-options'), 'nosniff');
  const big = await fetch(base + '/api/login', { method: 'POST', body: 'x'.repeat(10000) }); assert.equal(big.status, 413);
  for (const bad of ['/../package.json', '/%2e%2e/package.json', '/src/app.js', '/..%2fserver.js']) assert.equal((await fetch(base + bad)).status, 404, bad);
  await app.close();
});

test('chặn đăng ký hàng loạt theo IP', async () => {
  const { app, call } = await boot(tmp()); let limited = 0;
  for (let i = 0; i < 8; i++) { const r = await call('/api/register', { name: 'user' + i, password: 'longenough1' }); if (r.status === 429) limited++; }
  assert.ok(limited >= 3); await app.close();
});

test('vòng chơi đầy đủ: mua → trồng → tưới → chín → thu hoạch → bán; server tính giờ', async () => {
  const { app, call } = await boot(tmp());
  const { token } = await call('/api/register', { name: 'farmer', password: 'longenough1' });
  const act = (b) => call('/api/action', b, token);
  assert.ok((await act({ type: 'plant', plot: 0, crop: 'carrot' })).ok);
  assert.equal((await act({ type: 'harvest', plot: 0 })).error, 'not_ready');
  assert.equal((await act({ type: 'sell', item: 'carrot', qty: 1 })).error, 'not_enough_items');
  clock += 31_000;
  assert.ok((await act({ type: 'harvest', plot: 0 })).ok);
  const s = await act({ type: 'sell', item: 'carrot', qty: 1 }); assert.equal(s.gain, 9);
  assert.equal(s.state.coins, 59);
  assert.equal((await act({ type: 'hack', coins: 1e9 })).error, 'bad_request');
  assert.equal((await act({ type: 'buy', crop: 'carrot', qty: -5 })).error, 'bad_request');
  assert.equal((await call('/api/me', null, token)).state.coins, 59); // client không thể tự đặt coins
  await app.close();
});

test('rate limit hành động', async () => {
  const { app, call } = await boot(tmp());
  const { token } = await call('/api/register', { name: 'spammer', password: 'longenough1' });
  let n429 = 0; for (let i = 0; i < 40; i++) if ((await call('/api/action', { type: 'water', plot: 0 }, token)).status === 429) n429++;
  assert.ok(n429 > 10); await app.close();
});

test('multiplayer: online, thăm vườn, tưới giúp realtime, chat qua SSE', async () => {
  const { app, call, base } = await boot(tmp());
  const a = (await call('/api/register', { name: 'alice', password: 'longenough1' })).token;
  const b = (await call('/api/register', { name: 'bobby', password: 'longenough1' })).token;
  const ta = (await call('/api/ticket', {}, a)).ticket, tb = (await call('/api/ticket', {}, b)).ticket;
  const sa = await openStream(base, ta), sb = await openStream(base, tb);
  assert.equal((await openStream(base, ta)).status, 401, 'ticket chỉ dùng 1 lần');
  assert.equal((await openStream(base, 'bogus')).status, 401);
  await wait(1200); // sự kiện online được gộp (debounce 1s)
  assert.deepEqual(sb.events.filter((e) => e.ev === 'online').pop().data, ['alice', 'bobby']);
  app.players.bobby.createdAt = 0; app.players.bobby.totalEarned = 99; // đủ tuổi để nhận thưởng
  await call('/api/action', { type: 'plant', plot: 0, crop: 'carrot' }, a);
  const farm = await call('/api/farm/alice', null, b); assert.equal(farm.farm.plots[0].crop, 'carrot');
  assert.ok(!('coins' in farm.farm));
  const h = await call('/api/action', { type: 'helpWater', user: 'alice', plot: 0 }, b); assert.ok(h.ok && h.rewarded);
  assert.equal((await call('/api/action', { type: 'helpWater', user: 'alice', plot: 0 }, b)).error, 'already_watered');
  assert.equal((await call('/api/action', { type: 'helpWater', user: 'bobby', plot: 0 }, b)).error, 'cannot_help_self');
  assert.equal((await call('/api/action', { type: 'helpWater', user: 'ghost', plot: 0 }, b)).error, 'no_such_player');
  await call('/api/action', { type: 'chat', text: 'xin chào <b>làng</b>' }, a);
  assert.equal((await call('/api/action', { type: 'chat', text: 'nhanh quá' }, a)).error, 'chat_too_fast');
  await wait(150);
  assert.ok(sa.events.some((e) => e.ev === 'event' && /bobby/.test(e.data.msg)), 'alice nhận thông báo tưới giúp');
  const chat = sb.events.find((e) => e.ev === 'chat'); assert.equal(chat.data.from, 'alice'); assert.ok(!/[<>]/.test(chat.data.text));
  sa.close(); sb.close(); await app.close();
});

test('tưới giúp người chơi offline và dữ liệu bền qua khởi động lại', async () => {
  const dir = tmp(); let s = await boot(dir);
  const a = (await s.call('/api/register', { name: 'alice', password: 'longenough1' })).token;
  const b = (await s.call('/api/register', { name: 'bobby', password: 'longenough1' })).token;
  await s.call('/api/action', { type: 'plant', plot: 1, crop: 'carrot' }, a);
  assert.ok((await s.call('/api/action', { type: 'helpWater', user: 'alice', plot: 1 }, b)).ok); // alice offline
  await s.app.close(); // flush
  s = await boot(dir);
  const l = await s.call('/api/login', { name: 'alice', password: 'longenough1' }); assert.ok(l.token);
  const me = await s.call('/api/me', null, l.token);
  assert.equal(me.state.plots[1].crop, 'carrot'); assert.equal(me.state.plots[1].watered, true);
  assert.equal((await s.call('/api/me', null, a)).state.name, 'alice', 'token cũ vẫn hợp lệ');
  const lo = await s.call('/api/logout', {}, a); assert.ok(lo.ok);
  assert.equal((await s.call('/api/me', null, a)).status, 401);
  await s.app.close();
});

test('SEO: landing có meta/JSON-LD, sitemap & robots dùng BASE_URL tuyệt đối', async () => {
  const app = await createApp({ store: fileStore(tmp()), env: { BASE_URL: 'https://lamnong.example' } });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r)); const base = `http://127.0.0.1:${app.server.address().port}`;
  const html = await (await fetch(base + '/')).text();
  for (const re of [/<title>[^<]{20,}/, /meta name="description"/, /rel="canonical" href="https:\/\/lamnong\.example\/"/, /og:title/, /application\/ld\+json/, /<h1>/, /lang="en"/]) assert.match(html, re);
  assert.ok(!html.includes('%BASE_URL%'));
  assert.match(await (await fetch(base + '/sitemap.xml')).text(), /https:\/\/lamnong\.example\//);
  assert.match(await (await fetch(base + '/robots.txt')).text(), /Sitemap: https:\/\/lamnong\.example\/sitemap\.xml/);
  assert.equal((await fetch(base + '/healthz')).status, 200);
  await app.close();
});

test('bản đồ làng: người chơi nằm cạnh nhau, thấy online, chỉ thấy thông tin công khai', async () => {
  const { app, call, base } = await boot(tmp());
  const toks = []; for (const n of ['u_one', 'u_two', 'u_three']) toks.push((await call('/api/register', { name: n, password: 'longenough1' })).token);
  const w = await call('/api/world', null, toks[0]);
  assert.equal(w.farms.length, 3); assert.equal(w.total, 3);
  assert.deepEqual(w.me, [0, 0]);
  const pos = new Set(w.farms.map((f) => f.x + ',' + f.y)); assert.equal(pos.size, 3);
  assert.ok(w.farms.every((f) => !('coins' in f) && !('pw' in f)));
  const st = await openStream(base, (await call('/api/ticket', {}, toks[1])).ticket); await wait(80);
  assert.equal((await call('/api/world', null, toks[0])).farms.find((f) => f.name === 'u_two').online, true);
  assert.equal((await call('/api/world?cx=99999&cy=abc', null, toks[0])).farms.length, 0); // cx kẹp ≤1000
  assert.equal((await call('/api/world')).status, 401);
  st.close(); await app.close();
});

test('kho thóc chung: góp → đầy → buff cả làng → cây chín nhanh hơn; lưu bền', async () => {
  const dir = tmp(); let s = await boot(dir);
  const t = (await s.call('/api/register', { name: 'donor', password: 'longenough1' })).token;
  s.app.players.donor.produce.pumpkin = 2; // 2 × 260 = 520 > 300
  assert.equal((await s.call('/api/action', { type: 'donate', item: 'pumpkin', qty: 5 }, t)).error, 'not_enough_items');
  const d = await s.call('/api/action', { type: 'donate', item: 'pumpkin', qty: 2 }, t); assert.ok(d.ok);
  const v = (await s.call('/api/me', null, t)).village;
  assert.equal(v.round, 2); assert.equal(v.points, 520 - 300); assert.equal(v.goal, 390); assert.ok(v.buffUntil > clock);
  await s.call('/api/action', { type: 'plant', plot: 0, crop: 'carrot' }, t);
  const me = await s.call('/api/me', null, t); assert.equal(me.state.plots[0].readyAt - me.state.plots[0].plantedAt, 24000);
  await s.app.close(); s = await boot(dir);
  const l = await s.call('/api/login', { name: 'donor', password: 'longenough1' });
  const v2 = (await s.call('/api/me', null, l.token)).village; assert.equal(v2.round, 2); assert.equal(v2.points, 220);
  assert.equal((await s.call('/healthz')).players, 1, '__meta không bị tính là người chơi');
  await s.app.close();
});

test('bảo mật: tên nguy hiểm bị từ chối, khoá tài khoản sau nhiều lần sai, logout đóng stream', async () => {
  const { app, call, base } = await boot(tmp());
  for (const name of ['__proto__', '__meta', 'constructor', 'toString', 'valueOf', '__x__']) assert.equal((await call('/api/register', { name, password: 'longenough1' })).error, 'bad_name', name);
  const t = (await call('/api/register', { name: 'victim', password: 'longenough1' })).token;
  let locked = false; for (let i = 0; i < 9; i++) { const r = await call('/api/login', { name: 'victim', password: 'wrongwrong' + i }); if (r.status === 429) locked = true; }
  assert.ok(locked);
  const st = await openStream(base, (await call('/api/ticket', {}, t)).ticket); await wait(50);
  const tk2 = (await call('/api/ticket', {}, t)).ticket; await call('/api/logout', {}, t);
  assert.equal((await openStream(base, tk2)).status, 401, 'ticket bị huỷ khi logout');
  await wait(100); assert.equal((await fetch(base + '/healthz').then((r) => r.json())).online, 0, 'stream đã bị đóng');
  st.close(); await app.close();
});

test('hồi quy QC: tên toàn số không trùng vị trí; /api/world mặc định về nhà mình; vị trí được lưu bền', async () => {
  const dir = tmp(); let s = await boot(dir); const toks = {};
  for (const n of ['alice', '123', 'bob', '456', 'carol']) toks[n] = (await s.call('/api/register', { name: n, password: 'longenough1' }, undefined)).token;
  const w = await s.call('/api/world', null, toks.carol);
  assert.equal(w.farms.length, 5, 'đủ 5 nhà, không ai bị đè');
  assert.equal(new Set(w.farms.map((f) => f.x + ',' + f.y)).size, 5);
  const carol = w.farms.find((f) => f.name === 'carol'); assert.deepEqual([w.cx, w.cy], [carol.x, carol.y], 'mặc định căn giữa nhà mình');
  const before = Object.fromEntries(Object.values(s.app.players).map((p) => [p.name, p.pos.join(',')]));
  await s.app.close(); s = await boot(dir);
  const after = Object.fromEntries(Object.values(s.app.players).map((p) => [p.name, p.pos.join(',')]));
  assert.deepEqual(after, before, 'vị trí không đổi sau restart');
  const t = (await s.call('/api/register', { name: 'dave', password: 'longenough1' })).token;
  const w2 = await s.call('/api/world', null, t); assert.equal(w2.farms.length, 6);
  await s.app.close();
});
