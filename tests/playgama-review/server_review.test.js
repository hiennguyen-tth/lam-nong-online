'use strict';
// Reviewer's own server tests for the re-review of 8448d65 (guest pruning, rate-limit counters on Upstash, IPv6 keys,
// names). Written independently of test/guest-abuse.test.js. Run: node --test tests/playgama-review/server_review.test.js
const test = require('node:test'); const assert = require('node:assert/strict');
const http = require('node:http'); const os = require('node:os'); const fs = require('node:fs'); const path = require('node:path');
const { createApp } = require('../../src/app'); const { fileStore, upstashStore } = require('../../src/store');
const N = require('../../src/game/names'); const A = require('../../src/auth'); const { netKey } = require('../../src/limits');

const DAY = 24 * 3600_000;
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'rv-srv-'));
async function boot({ store, env = {}, clock } = {}) {
  const app = await createApp({ store: store || fileStore(tmp()), env: { TRUST_PROXY_HOPS: '1', ...env }, ...(clock ? { now: () => clock.t } : {}) });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const call = async (p, body, { ip = '10.1.1.1', tok } = {}) => {
    const r = await fetch(base + p, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': ip, ...(tok ? { Authorization: 'Bearer ' + tok } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, ...(await r.json().catch(() => ({}))) };
  };
  return { app, call, base };
}
// own Upstash REST stand-in: counts every command the server sends
function fakeUpstash(seed = {}) {
  const h = new Map(Object.entries(seed).map(([k, v]) => [k, JSON.stringify(v)])), kv = new Map(), cmds = [];
  const srv = http.createServer((req, res) => {
    let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => {
      const [cmd, ...a] = JSON.parse(b); cmds.push(cmd); let result = null;
      if (cmd === 'HGETALL') { result = []; for (const [k, v] of h) result.push(k, v); }
      else if (cmd === 'HSET') { for (let i = 1; i < a.length; i += 2) h.set(a[i], a[i + 1]); result = 1; }
      else if (cmd === 'HDEL') { for (const k of a.slice(1)) h.delete(k); result = 1; }
      else if (cmd === 'INCR') { kv.set(a[0], (kv.get(a[0]) || 0) + 1); result = kv.get(a[0]); }
      else if (cmd === 'PEXPIRE') result = 1;
      res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ result }));
    });
  });
  return new Promise((r) => srv.listen(0, '127.0.0.1', () => r({ srv, h, kv, cmds, url: `http://127.0.0.1:${srv.address().port}` })));
}

test('prune: website accounts (no guest flag) are never deleted, even idle for a year with 0 XP, also when the server is full', async () => {
  const clock = { t: Date.now() };
  const { app, call } = await boot({ clock });
  const w = await call('/api/register', { name: 'web_user_1', password: 'password123' }, { ip: '10.2.0.1' });
  assert.equal(w.status, 200);
  clock.t += 365 * DAY;
  assert.deepEqual(app.pruneGuests(0), []); assert.ok(app.players.web_user_1);
  assert.deepEqual(app.pruneGuests(-1), []);
  await app.close();
});

test('prune: guest with XP > 0 is kept; guest with an open event stream is kept', async () => {
  const clock = { t: Date.now() };
  const { app, call, base } = await boot({ clock });
  const g1 = await call('/api/guest', {}, { ip: '10.3.0.1' }); const g2 = await call('/api/guest', {}, { ip: '10.3.0.2' });
  app.players[g1.name].xp = 1;
  const t = await call('/api/ticket', {}, { tok: g2.token, ip: '10.3.0.2' });
  const ctl = new AbortController(); const s = await fetch(`${base}/api/stream?ticket=${t.ticket}`, { signal: ctl.signal, headers: { 'X-Forwarded-For': '10.3.0.2' } });
  assert.equal(s.status, 200);
  clock.t += 30 * DAY;
  const gone = app.pruneGuests(7 * DAY);
  assert.ok(!gone.includes(g1.name), 'guest with XP pruned'); assert.ok(!gone.includes(g2.name), 'online guest pruned');
  ctl.abort(); await new Promise((r) => setTimeout(r, 100));
  await app.close();
});

test('prune: FINDING – a guest who bought seeds and planted (0 XP) is deleted after the idle limit', async () => {
  const clock = { t: Date.now() };
  const { app, call } = await boot({ clock });
  const g = await call('/api/guest', {}, { ip: '10.4.0.1' });
  assert.equal((await call('/api/action', { type: 'buy', crop: 'wheat', qty: 2 }, { tok: g.token, ip: '10.4.0.1' })).ok, true);
  const p0 = await call('/api/action', { type: 'plant', plot: 0, crop: 'carrot' }, { tok: g.token, ip: '10.4.0.1' });
  const me = await call('/api/me', null, { tok: g.token, ip: '10.4.0.1' });
  const progressed = me.state.coins !== 50 || me.state.plots.some(Boolean);
  assert.ok(progressed, JSON.stringify(p0));
  assert.equal(me.state.xp, 0);
  clock.t += 8 * DAY;
  const gone = app.pruneGuests(7 * DAY);
  // documents the behaviour (the review reports it): progress without XP is not protected
  console.log('# OBSERVATION guest with purchases/planted crops and 0 XP pruned after 8 idle days:', gone.includes(g.name));
  await app.close();
});

test('prune when full: active guest without an event stream whose last "seen" is just over 1 h old can be deleted (seen refreshes only hourly)', async () => {
  const clock = { t: Date.now() };
  const { app, call } = await boot({ clock });
  const g = await call('/api/guest', {}, { ip: '10.5.0.1' });
  await call('/api/me', null, { tok: g.token, ip: '10.5.0.1' }); // seen = t0 (first auth)
  clock.t += 59 * 60_000; await call('/api/me', null, { tok: g.token, ip: '10.5.0.1' }); // active, seen NOT refreshed (< 1 h)
  clock.t += 2 * 60_000; // 61 min after last refresh, 2 min after last real activity
  const gone = app.pruneGuests(3600_000);
  console.log('# OBSERVATION guest active 2 min ago (no stream) pruned in server-full mode:', gone.includes(g.name));
  await app.close();
});

test('Upstash: commands per /api/guest request, and from ONE IPv4 address hammering after its daily cap', async () => {
  const u = await fakeUpstash();
  const { app, call } = await boot({ store: upstashStore(u.url, 'x') });
  const base = u.cmds.length;
  const ok = await call('/api/guest', {}, { ip: '10.6.0.1' });
  assert.equal(ok.status, 200);
  const perGuest = u.cmds.length - base;
  console.log(`# commands for one successful guest (first of its windows): ${perGuest} -> ${JSON.stringify(u.cmds.slice(base))}`);
  // exhaust the per-IP day counter for 10.6.0.2 directly in the fake Redis, then measure a rejected request
  for (const k of u.kv.keys()) if (k.includes('g:ip:10.6.0.1')) u.kv.set(k.replace('10.6.0.1', '10.6.0.2'), 999);
  const b2 = u.cmds.length;
  const r = await call('/api/guest', {}, { ip: '10.6.0.2' });
  console.log(`# rejected request (${r.status} ${r.error}) cost ${u.cmds.length - b2} Redis command(s): ${JSON.stringify(u.cmds.slice(b2))}`);
  assert.ok(u.cmds.length - b2 >= 1);
  await app.close(); u.srv.close();
});

test('IPv6: textual forms – keys for addresses of one /64', async () => {
  const keys64 = new Set(), keys48 = new Set();
  for (let i = 1; i <= 40; i++) { const ip = `2001:db8::${i.toString(16)}`; keys64.add(A.ipKey(ip)); keys48.add(netKey(ip)); }
  console.log(`# 40 addresses in 2001:db8:0:0::/64 (compressed '2001:db8::x') -> ${keys64.size} distinct per-IP keys, ${keys48.size} distinct /48 keys`);
  const same = ['2001:db8:abcd::5', '2001:db8:abcd:0:1::5'].map(A.ipKey);
  console.log(`# two addresses of 2001:db8:abcd:0::/64 -> per-IP keys ${JSON.stringify(same)}`);
  const { app, call } = await boot();
  let ok = 0; for (let i = 1; i <= 40; i++) if ((await call('/api/guest', {}, { ip: `2001:db8::${i.toString(16)}` })).status === 200) ok++;
  console.log(`# /api/guest from 40 addresses of ONE /64 (2001:db8::x): ${ok} accounts created (per-/64 limit 30, auth limit 10/min)`);
  // a /48 whose 3rd group is 0: compressed forms
  const k3 = new Set(['2001:db8:0:1::1', '2001:db8::1:0:0:1', '2001:db8:0:2::5'].map(netKey));
  console.log(`# three addresses in 2001:db8:0::/48 -> ${k3.size} distinct /48 keys: ${[...k3].join(' | ')}`);
  await app.close();
});

test('names: blocked number codes masked; website cannot register guest-format names', async () => {
  for (const n of ['HappyPony1488', 'SunnyDuck88', 'CozyOwl69', 'KindPear420', 'CalmPlum666']) assert.equal(N.isSafeName(n), false, n);
  assert.equal(N.isSafeName('HappyPony1234'), true);
  const { app, call } = await boot();
  assert.equal((await call('/api/register', { name: 'HappyPony1234', password: 'password123' }, { ip: '10.7.0.1' })).status, 400);
  assert.equal((await call('/api/register', { name: 'happypony1234', password: 'password123' }, { ip: '10.7.0.2' })).status, 200,
    'lower-case variant is a normal website name (not shown as safe since SAFE_RE is case-sensitive)');
  assert.equal(N.isSafeName('happypony1234'), false);
  await app.close();
});

test('migration: an Upstash store starts from its own data only (no import of an existing players.json)', async () => {
  const dir = tmp(); fs.writeFileSync(path.join(dir, 'players.json'), JSON.stringify({ old_web_user: { name: 'old_web_user' } }));
  const u = await fakeUpstash();
  const { app } = await boot({ store: upstashStore(u.url, 'x') });
  assert.equal(app.players.old_web_user, undefined);
  await app.close(); u.srv.close();
});
