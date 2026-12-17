'use strict';
// Chống tạo tài khoản khách hàng loạt (/api/guest) và dọn tài khoản khách bỏ dở – review F4, F5.
const test = require('node:test'); const assert = require('node:assert/strict');
const http = require('node:http'); const os = require('node:os'); const fs = require('node:fs'); const path = require('node:path');
const { createApp } = require('../src/app'); const { fileStore, upstashStore } = require('../src/store');
const N = require('../src/game/names'); const { netKey } = require('../src/limits');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ln-ga-'));
async function boot({ store, env = {}, now } = {}) {
  const app = await createApp({ store: store || fileStore(tmp()), env: { TRUST_PROXY_HOPS: '1', ...env }, ...(now ? { now } : {}) });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const call = async (p, body, { ip = '10.0.0.1', tok } = {}) => {
    const r = await fetch(base + p, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': ip, ...(tok ? { Authorization: 'Bearer ' + tok } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, ...(await r.json().catch(() => ({}))) };
  };
  return { app, call };
}
// Upstash REST giả lập (HGETALL, HSET, HDEL, INCR, PEXPIRE) – đủ để kiểm tra bộ đếm và xoá dùng chung qua các lần khởi động
function fakeUpstash() {
  const h = new Map(), kv = new Map(), log = [];
  const srv = http.createServer((req, res) => {
    let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => {
      const [cmd, ...a] = JSON.parse(b); log.push(cmd); let result = null;
      if (cmd === 'HGETALL') { result = []; for (const [k, v] of h) result.push(k, v); }
      else if (cmd === 'HSET') { for (let i = 1; i < a.length; i += 2) h.set(a[i], a[i + 1]); result = 1; }
      else if (cmd === 'HDEL') { for (const k of a.slice(1)) h.delete(k); result = 1; }
      else if (cmd === 'INCR') { kv.set(a[0], (kv.get(a[0]) || 0) + 1); result = kv.get(a[0]); }
      else if (cmd === 'PEXPIRE') result = 1;
      res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ result }));
    });
  });
  return new Promise((r) => srv.listen(0, '127.0.0.1', () => r({ srv, h, kv, log, url: `http://127.0.0.1:${srv.address().port}` })));
}

test('names: number codes are never generated and never count as safe; website may not take guest-format names', async () => {
  let s = 7; const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 5000; i++) { const g = N.guestName(rnd); assert.ok(N.isSafeName(g), g); assert.ok(!N.BAD_NUM.test(/\d+$/.exec(g)[0]), g); }
  for (const bad of ['HappyPony1488', 'HappyPony88', 'SunnyBean14', 'CozyDuck420', 'KindOwl6969', 'CalmPear666', 'RosyPlum1312']) assert.equal(N.isSafeName(bad), false, bad);
  const { app, call } = await boot();
  assert.equal((await call('/api/register', { name: 'HappyPony1234', password: 'longenough1' })).error, 'bad_name');
  assert.ok((await call('/api/register', { name: 'happy_farmer', password: 'longenough1' })).token);
  await app.close();
});

test('/api/guest: global per-minute cap and per-network (/48, /24) cap, independent of the per-IP cap', async () => {
  assert.equal(netKey('2001:db8:1:2:3::9'), '2001:0db8:0001::/48'); assert.equal(netKey('203.0.113.77'), '203.0.113.0/24');
  const a = await boot({ env: { GUEST_GLOBAL_PER_MIN: '5' } }); const st = [];
  for (let i = 0; i < 8; i++) st.push((await a.call('/api/guest', {}, { ip: `10.${i}.0.1` })).status);
  assert.deepEqual(st, [200, 200, 200, 200, 200, 503, 503, 503]); await a.app.close();
  const b = await boot({ env: { GUEST_PER_NET_DAY: '3' } }); const r = [];
  for (let i = 0; i < 5; i++) r.push((await b.call('/api/guest', {}, { ip: `2001:db8:7:${i}::1` })).status); // 5 khác /64, cùng /48
  assert.deepEqual(r, [200, 200, 200, 429, 429]);
  assert.equal((await b.call('/api/guest', {}, { ip: '2001:db8:8::1' })).status, 200, 'another /48 still works');
  await b.app.close();
  let t = 1_700_000_000_000; const c = await boot({ env: { GUEST_GLOBAL_PER_DAY: '2', GUEST_GLOBAL_PER_MIN: '100' }, now: () => t });
  assert.equal((await c.call('/api/guest', {}, { ip: '10.1.0.1' })).status, 200); assert.equal((await c.call('/api/guest', {}, { ip: '10.2.0.1' })).status, 200);
  assert.equal((await c.call('/api/guest', {}, { ip: '10.3.0.1' })).status, 503);
  t += 24 * 3600_000; assert.equal((await c.call('/api/guest', {}, { ip: '10.4.0.1' })).status, 200, 'next day');
  await c.app.close();
});

test('/api/guest (review R1): refused requests cost 0 Redis commands; 1 INCR per new guest; the global daily cap survives a restart', async () => {
  const up = await fakeUpstash();
  const a = await boot({ store: upstashStore(up.url, 'tok'), env: { GUEST_PER_IP_DAY: '2', GUEST_GLOBAL_PER_DAY: '3' } });
  const b0 = up.log.length;
  assert.equal((await a.call('/api/guest', {}, { ip: '10.9.0.1' })).status, 200);
  assert.deepEqual(up.log.slice(b0), ['INCR', 'PEXPIRE'], 'first guest of the day: INCR + PEXPIRE');
  const b1 = up.log.length;
  assert.equal((await a.call('/api/guest', {}, { ip: '10.9.0.1' })).status, 200);
  assert.deepEqual(up.log.slice(b1), ['INCR'], 'later guests: one INCR');
  const b2 = up.log.length;
  for (let i = 0; i < 20; i++) assert.equal((await a.call('/api/guest', {}, { ip: '10.9.0.1' })).status, 429); // per-IP cap (RAM)
  assert.equal(up.log.length, b2, '20 refused requests: 0 Redis commands');
  await a.app.flush(); await a.app.close();
  const b = await boot({ store: upstashStore(up.url, 'tok'), env: { GUEST_GLOBAL_PER_DAY: '3' } }); // restart: RAM empty
  assert.equal((await b.call('/api/guest', {}, { ip: '10.9.1.1' })).status, 200, '3rd guest of the day');
  assert.equal((await b.call('/api/guest', {}, { ip: '10.9.2.1' })).status, 503, 'global daily cap kept across the restart (Redis)');
  const b3 = up.log.length;
  for (let i = 0; i < 10; i++) assert.equal((await b.call('/api/guest', {}, { ip: `10.9.${3 + i}.1` })).status, 503);
  assert.equal(up.log.length, b3, 'once Redis said "over", refusals cost 0 commands');
  await b.app.close(); up.srv.close();
});

test('IPv6 (review R5): keys use the expanded address; every textual form of one /64 or /48 maps to one key', async () => {
  const A = require('../src/auth');
  const k64 = new Set(), k48 = new Set();
  for (let i = 1; i <= 40; i++) { const ip = `2001:db8::${i.toString(16)}`; k64.add(A.ipKey(ip)); k48.add(netKey(ip)); }
  assert.equal(k64.size, 1); assert.equal(k48.size, 1);
  assert.equal(new Set(['2001:db8:abcd::5', '2001:db8:abcd:0:1::5', '2001:DB8:ABCD:0000:ffff::1', '[2001:db8:abcd::9]'].map(A.ipKey)).size, 1);
  assert.equal(new Set(['2001:db8:0:1::1', '2001:db8::1:0:0:1', '2001:db8:0:2::5'].map(netKey)).size, 1);
  assert.equal(A.ipKey('::ffff:203.0.113.9'), '203.0.113.9'); assert.equal(netKey('::ffff:203.0.113.9'), '203.0.113.0/24');
  const { app, call } = await boot({ env: { GUEST_PER_IP_DAY: '5' } }); let ok = 0;
  for (let i = 1; i <= 12; i++) if ((await call('/api/guest', {}, { ip: `2001:db8::${i.toString(16)}` })).status === 200) ok++;
  assert.equal(ok, 5, 'one /64 written in compressed forms is one key');
  await app.close();
});

test('save traffic (review R1): with Upstash the background save runs every 30 s and writes only changed players in one HSET', async () => {
  const up = await fakeUpstash();
  const { app, call } = await boot({ store: upstashStore(up.url, 'tok') });
  assert.equal(app.saveIntervalMs, 30_000);
  const g = await call('/api/guest', {}, { ip: '10.8.0.1' });
  await app.flush(); const b0 = up.log.length;
  for (let i = 0; i < 6; i++) await call('/api/action', { type: 'till', plot: i }, { ip: '10.8.0.1', tok: g.token });
  await app.flush();
  assert.deepEqual(up.log.slice(b0), ['HSET'], '6 actions -> 1 HSET at the next save');
  const b1 = up.log.length; await app.flush(); assert.equal(up.log.length, b1, 'nothing changed -> no command');
  for (let i = 0; i < 5; i++) await call('/api/me', null, { ip: '10.8.0.1', tok: g.token });
  await app.flush(); assert.equal(up.log.length, b1, 'reading (and last-seen) does not cause a write within a day');
  await app.close(); up.srv.close();
  const f = await boot(); assert.equal(f.app.saveIntervalMs, 5000, 'file store keeps 5 s'); await f.app.close();
});

test('pruning (review R3/R4): any state change protects a guest; last-seen is refreshed on every request', async () => {
  let t = 1_700_000_000_000;
  const { app, call } = await boot({ now: () => t });
  const buyer = await call('/api/guest', {}, { ip: '10.6.0.1' }), planter = await call('/api/guest', {}, { ip: '10.6.0.2' });
  const idle = await call('/api/guest', {}, { ip: '10.6.0.3' }), active = await call('/api/guest', {}, { ip: '10.6.0.4' });
  assert.ok((await call('/api/action', { type: 'buy', crop: 'wheat', qty: 1 }, { ip: '10.6.0.1', tok: buyer.token })).ok);
  assert.ok((await call('/api/action', { type: 'plant', plot: 0, crop: 'carrot' }, { ip: '10.6.0.2', tok: planter.token })).ok);
  t += 8 * 24 * 3600_000;
  assert.equal((await call('/api/me', null, { ip: '10.6.0.4', tok: active.token })).status, 200); // active guest comes back
  assert.deepEqual(app.pruneGuests(7 * 24 * 3600_000), [idle.name], 'only the untouched, idle guest');
  assert.ok(app.players[buyer.name] && app.players[planter.name] && app.players[active.name]);
  // server-full mode (1 h): a guest active 2 minutes ago is kept even after 59-minute gaps
  const g = await call('/api/guest', {}, { ip: '10.6.0.5' });
  for (let i = 0; i < 3; i++) { t += 59 * 60_000; await call('/api/me', null, { ip: '10.6.0.5', tok: g.token }); }
  t += 2 * 60_000;
  assert.ok(!app.pruneGuests(3600_000).includes(g.name), 'active guest not pruned in server-full mode');
  t += 61 * 60_000;
  assert.ok(app.pruneGuests(3600_000).includes(g.name), 'untouched guest idle > 1 h is pruned when full');
  await app.close();
});
test('pruning: idle guests without progress are removed (tokens dead, slot freed); others are kept', async () => {
  let t = 1_700_000_000_000; const up = await fakeUpstash();
  const { app, call } = await boot({ store: upstashStore(up.url, 'tok'), now: () => t });
  const idle = await call('/api/guest', {}, { ip: '10.1.1.1' });
  const busy = await call('/api/guest', {}, { ip: '10.1.1.2' });
  const web = await call('/api/register', { name: 'web_farmer', password: 'longenough1' }, { ip: '10.1.1.3' });
  app.players[busy.name].xp = 3; // progressed guest
  await app.flush();
  t += 8 * 24 * 3600_000;
  const recent = await call('/api/guest', {}, { ip: '10.1.1.4' });
  const gone = app.pruneGuests(7 * 24 * 3600_000);
  assert.deepEqual(gone, [idle.name]);
  assert.ok(!app.players[idle.name] && app.players[busy.name] && app.players.web_farmer && app.players[recent.name]);
  assert.equal((await call('/api/me', null, { tok: idle.token })).status, 401, 'token of the pruned guest is dead');
  assert.equal((await call('/api/login', { name: idle.name, password: idle.password })).status, 401);
  await new Promise((r) => setTimeout(r, 50));
  assert.ok(!up.h.has(idle.name) && up.h.has(busy.name) && up.h.has('web_farmer'), 'HDEL on Redis');
  assert.ok(web.token);
  await app.close(); up.srv.close();
});

test('pruning: a guest seen recently (logged in) is kept; a full server prunes idle guests before refusing', async () => {
  let t = 1_700_000_000_000;
  const { app, call } = await boot({ now: () => t });
  const g1 = await call('/api/guest', {}, { ip: '10.2.0.1' }); const g2 = await call('/api/guest', {}, { ip: '10.2.0.2' });
  t += 10 * 24 * 3600_000;
  assert.equal((await call('/api/me', null, { tok: g2.token })).status, 200); // g2 comes back → seen
  assert.deepEqual(app.pruneGuests(7 * 24 * 3600_000), [g1.name]);
  // capacity: fill to MAX_PLAYERS with idle, progress-less guests (directly), then a new guest still gets in
  const C = require('../src/game/config'); const E = require('../src/game/engine');
  for (let i = 0; Object.keys(app.players).length < C.MAX_PLAYERS; i++) { const n = 'x' + i; app.players[n] = Object.assign(E.newPlayer(n, t - 2 * 3600_000), { guest: true, tokens: [], pos: [100000 + i, 0] }); }
  const g3 = await call('/api/guest', {}, { ip: '10.2.0.3' });
  assert.equal(g3.status, 200, 'idle guests older than GUEST_PRUNE_FULL_HOURS were pruned first');
  assert.ok(app.players[g2.name], 'the returning guest is kept');
  await app.close();
});

test('limits (review N1): concurrent requests cannot pass the RAM caps while one waits for Redis', async () => {
  const { Counters } = require('../src/limits');
  let incrs = 0;
  const slowStore = { incr: async () => { incrs++; await new Promise((r) => setTimeout(r, 40)); return incrs; } };
  const c = new Counters({ store: slowStore });
  const rules = [{ name: 'ip', windowMs: 60_000, max: 3, code: 'register_limit' }, { name: 'all', windowMs: 60_000, max: 1000, code: 'busy', persist: true }];
  const res = await Promise.all(Array.from({ length: 80 }, () => c.take(rules)));
  assert.equal(res.filter((r) => r === null).length, 3, 'exactly 3 allowed'); assert.equal(incrs, 3, 'Redis only for allowed requests');
  // refusal by Redis releases the RAM reservation of the other rules
  const c2 = new Counters({ store: { incr: async () => 999 } });
  const r2 = await c2.take([{ name: 'ip2', windowMs: 60_000, max: 3, code: 'x' }, { name: 'all2', windowMs: 60_000, max: 10, code: 'busy', persist: true }]);
  assert.equal(r2.code, 'busy'); assert.equal(c2.get({ name: 'ip2', windowMs: 60_000 }), 0, 'per-IP reservation released');
  const { app, call } = await boot({ env: { GUEST_GLOBAL_PER_MIN: '5' } });
  const st = await Promise.all(Array.from({ length: 30 }, (_, i) => call('/api/guest', {}, { ip: `10.77.${i}.1` })));
  const okN = st.filter((x) => x.status === 200).length; await app.close();
  // never more than the per-minute cap (some requests may also get 503 'busy' from the 4-hashes-at-once guard)
  assert.ok(okN >= 1 && okN <= 5, `HTTP: 30 concurrent requests -> ${okN} created (cap 5)`);
  assert.ok(st.every((x) => [200, 429, 503].includes(x.status)));
});

test('last-seen survives a restart (review N3): close() persists the in-RAM value', async () => {
  let t = 1_700_000_000_000; const dir = tmp();
  const a = await boot({ store: fileStore(dir), now: () => t });
  const g = await a.call('/api/guest', {}, { ip: '10.5.5.1' }); await a.app.flush();
  t += 3 * 3600_000; await a.call('/api/me', null, { ip: '10.5.5.1', tok: g.token }); await a.app.close();
  const b = await boot({ store: fileStore(dir), now: () => t + 2 * 60_000 });
  assert.equal(b.app.players[g.name].seen, t); assert.ok(!b.app.pruneGuests(3600_000).includes(g.name));
  await b.app.close();
});
