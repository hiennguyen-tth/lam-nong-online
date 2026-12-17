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
function fakeUpstash(seed = {}, latencyMs = 0) {
  const h = new Map(Object.entries(seed).map(([k, v]) => [k, JSON.stringify(v)])), kv = new Map(), cmds = [];
  const srv = http.createServer((req, res) => {
    let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => {
      const [cmd, ...a] = JSON.parse(b); cmds.push(cmd); let result = null;
      if (cmd === 'HGETALL') { result = []; for (const [k, v] of h) result.push(k, v); }
      else if (cmd === 'HSET') { for (let i = 1; i < a.length; i += 2) h.set(a[i], a[i + 1]); result = 1; }
      else if (cmd === 'HDEL') { for (const k of a.slice(1)) h.delete(k); result = 1; }
      else if (cmd === 'INCR') { kv.set(a[0], (kv.get(a[0]) || 0) + 1); result = kv.get(a[0]); }
      else if (cmd === 'PEXPIRE') result = 1;
      setTimeout(() => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ result })); }, latencyMs);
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


// ---------------- re-review of 07377f5 ----------------
const since = (u, i) => u.cmds.slice(i);

test('R1: Upstash commands – success, genuinely refused per-IP request, global daily cap, restart', async () => {
  const u = await fakeUpstash();
  const env = { GUEST_PER_IP_DAY: '2', GUEST_GLOBAL_PER_DAY: '4' };
  let { app, call } = await boot({ store: upstashStore(u.url, 'x'), env });
  let i = u.cmds.length;
  assert.equal((await call('/api/guest', {}, { ip: '10.8.0.1' })).status, 200);
  console.log('# first guest of the day:', JSON.stringify(since(u, i)));
  i = u.cmds.length; assert.equal((await call('/api/guest', {}, { ip: '10.8.0.1' })).status, 200);
  console.log('# second guest:', JSON.stringify(since(u, i)));
  i = u.cmds.length; const ref = await call('/api/guest', {}, { ip: '10.8.0.1' });   // 3rd from the same IP: per-IP cap 2
  assert.equal(ref.status, 429);
  console.log('# genuinely refused (per-IP cap) request cost:', since(u, i).length, JSON.stringify(since(u, i)));
  assert.equal(since(u, i).filter((c) => c === 'INCR' || c === 'PEXPIRE').length, 0);
  // global daily cap 4: two more guests from other IPs, then refusals
  for (const ip of ['10.8.1.1', '10.8.2.1']) assert.equal((await call('/api/guest', {}, { ip })).status, 200);
  i = u.cmds.length; const r5 = await call('/api/guest', {}, { ip: '10.8.3.1' });
  console.log(`# 5th guest (global day cap 4) -> ${r5.status}, commands ${JSON.stringify(since(u, i))}`);
  assert.equal(r5.status, 503);
  i = u.cmds.length; for (let k = 0; k < 5; k++) await call('/api/guest', {}, { ip: `10.8.4.${k + 1}` });
  const n = since(u, i).filter((c) => c === 'INCR' || c === 'PEXPIRE').length;
  console.log('# 5 more refused after the cap:', n, 'counter commands');
  assert.equal(n, 0);
  await app.close();
  // restart: the daily cap survives (RAM counters are empty, Redis is not)
  ({ app, call } = await boot({ store: upstashStore(u.url, 'x'), env }));
  i = u.cmds.length; const r6 = await call('/api/guest', {}, { ip: '10.8.5.1' });
  console.log(`# after restart -> ${r6.status}, ${JSON.stringify(since(u, i).filter((c) => c !== 'HSET'))}`);
  assert.equal(r6.status, 503);
  await app.close(); u.srv.close();
});

test('R1 race: concurrent /api/guest from many IPs with Upstash latency – per-minute cap (30) and the hashing guard', async () => {
  const u = await fakeUpstash({}, 40);
  const { app, call } = await boot({ store: upstashStore(u.url, 'x') });
  const i = u.cmds.length;
  const rs = await Promise.all(Array.from({ length: 80 }, (_, k) => call('/api/guest', {}, { ip: `10.9.${k}.1` })));
  const ok = rs.filter((r) => r.status === 200).length;
  console.log(`# OBSERVATION 80 concurrent requests from 80 IPs: ${ok} guests created (GUEST_GLOBAL_PER_MIN=30); INCR sent: ${since(u, i).filter((c) => c === 'INCR').length}`);
  await app.close(); u.srv.close();
});

test('R1 race at unit level: 80 concurrent Counters.take() with a 40 ms Redis', async () => {
  const { Counters } = require('../../src/limits');
  let incr = 0; const store = { incr: async () => { incr++; await new Promise((r) => setTimeout(r, 40)); return incr; } };
  const c = new Counters({ store });
  const rules = (k) => [{ name: 'ip:' + k, windowMs: DAY, max: 30 }, { name: 'all:min', windowMs: 60_000, max: 30, code: 'busy' }, { name: 'all:day', windowMs: DAY, max: 1500, persist: true, code: 'busy' }];
  const res = await Promise.all(Array.from({ length: 80 }, (_, k) => c.take(rules(k))));
  console.log(`# OBSERVATION concurrent take(): ${res.filter((r) => r === null).length} of 80 allowed with per-minute max 30`);
});

test('R3 adversarial: website accounts and guests with ANY progress are never pruned', async () => {
  const clock = { t: Date.now() };
  const { app, call } = await boot({ clock });
  const mk = async (ip) => call('/api/guest', {}, { ip });
  const w = await call('/api/register', { name: 'web_untouched', password: 'password123' }, { ip: '10.10.0.1' });
  assert.equal(w.status, 200);
  const g = {};
  for (const k of ['buy', 'till', 'plant', 'chat', 'helped', 'helper', 'idle', 'loginonly']) g[k] = await mk(`10.10.1.${Object.keys(g).length + 1}`);
  const act = (k, body) => call('/api/action', body, { tok: g[k].token, ip: '10.10.2.1' });
  assert.equal((await act('buy', { type: 'buy', crop: 'carrot', qty: 1 })).ok, true);
  assert.equal((await act('till', { type: 'till', plot: 1 })).ok, true);
  assert.equal((await act('plant', { type: 'plant', plot: 0, crop: 'carrot' })).ok, true);
  const c = await act('chat', { type: 'chat', text: 'Hello!' }); assert.equal(c.ok, true, JSON.stringify(c));
  // another guest helps (tills) the 'helped' guest's plot: the helped guest did nothing itself
  const ht = await call('/api/action', { type: 'helpTill', plot: 2, user: g.helped.name }, { tok: g.helper.token, ip: '10.10.2.2' });
  console.log('# help-till on an untouched guest:', JSON.stringify(ht).slice(0, 120));
  await call('/api/login', { name: g.loginonly.name, password: g.loginonly.password }, { ip: '10.10.2.3' });
  clock.t += 400 * DAY;
  const gone = app.pruneGuests(0);
  assert.ok(app.players.web_untouched, 'website account pruned');
  for (const k of ['buy', 'till', 'plant']) assert.ok(!gone.includes(g[k].name), `guest with progress (${k}) pruned`);
  console.log('# OBSERVATION chat-only guest (no saved state) pruned:', gone.includes(g.chat.name));
  if (ht.ok) { assert.ok(!gone.includes(g.helped.name), 'guest whose plot a friend tilled pruned'); assert.ok(!gone.includes(g.helper.name)); }
  assert.ok(gone.includes(g.idle.name) && gone.includes(g.loginonly.name), 'untouched idle guests pruned');
  assert.ok(gone.every((n) => [g.idle.name, g.loginonly.name, g.chat.name].includes(n)), 'something else pruned: ' + gone);
  console.log('# pruned:', gone.length, 'of 8 guests (expected: idle, loginonly' + (ht.ok ? '' : ', helped, helper') + ')');
  await app.close();
});

test('R4: an untouched guest that made a request a moment ago is not pruned in server-full mode; open stream protects', async () => {
  const clock = { t: Date.now() };
  const { app, call } = await boot({ clock });
  const g = await call('/api/guest', {}, { ip: '10.11.0.1' });
  clock.t += 59 * 60_000; await call('/api/me', null, { tok: g.token, ip: '10.11.0.1' });
  clock.t += 2 * 60_000;
  assert.deepEqual(app.pruneGuests(3600_000), []);
  await app.close();
});

test('R4 residual: after a restart, last-seen comes from storage (written at most once a day for untouched guests)', async () => {
  const clock = { t: Date.now() };
  const u = await fakeUpstash();
  let { app, call } = await boot({ store: upstashStore(u.url, 'x'), clock });
  const g = await call('/api/guest', {}, { ip: '10.12.0.1' });
  await call('/api/me', null, { tok: g.token, ip: '10.12.0.1' });
  await app.close();
  ({ app, call } = await boot({ store: upstashStore(u.url, 'x'), clock }));
  clock.t += 20 * 3600_000; await call('/api/me', null, { tok: g.token, ip: '10.12.0.1' }); // active now (seen in RAM)
  await app.close();                                                                      // normal stop: is 'seen' saved?
  ({ app } = await boot({ store: upstashStore(u.url, 'x'), clock }));
  clock.t += 5 * 60_000;
  const gone = app.pruneGuests(3600_000);
  console.log('# OBSERVATION untouched guest active 5 min before, after a restart, pruned in full mode:', gone.includes(g.name));
  await app.close(); u.srv.close();
});

test('R5: IPv6 textual forms of one /64 give one key; /48 one key; IPv4-mapped -> IPv4', () => {
  const same64 = ['2001:db8::1', '2001:db8:0:0::ffff', '2001:DB8:0:0:0:0:0:2', '2001:0db8:0000:0000:1:2:3:4', '[2001:db8::5]', '2001:db8::0.0.1.1'];
  assert.equal(new Set(same64.map(A.ipKey)).size, 1, JSON.stringify(same64.map(A.ipKey)));
  assert.equal(new Set(['2001:db8:abcd::5', '2001:db8:abcd:0:1::5'].map(A.ipKey)).size, 1);
  assert.equal(new Set(['2001:db8:0:1::1', '2001:db8::1:0:0:1', '2001:db8:0:2::5', '2001:db8:0:ffff::'].map(netKey)).size, 1);
  assert.equal(A.ipKey('::ffff:1.2.3.4'), '1.2.3.4'); assert.equal(A.ipKey('::ffff:0102:0304'), '1.2.3.4');
  assert.equal(netKey('::ffff:1.2.3.4'), '1.2.3.0/24');
  assert.notEqual(A.ipKey('2001:db8:0:1::1'), A.ipKey('2001:db8:0:2::1'));
  for (const bad of ['1::2::3', 'zz::1', '1:2:3:4:5:6:7:8:9']) console.log(`# invalid ${bad} -> key ${A.ipKey(bad)}`);
});

test('saving: Upstash interval 30 s; dirty-only HSET; SIGTERM-style close saves; changes made BY OTHER players are saved', async () => {
  const u = await fakeUpstash();
  let { app, call } = await boot({ store: upstashStore(u.url, 'x') });
  assert.equal(app.saveIntervalMs, 30000);
  const a = await call('/api/guest', {}, { ip: '10.13.0.1' }); const b = await call('/api/guest', {}, { ip: '10.13.0.2' });
  await app.flush();
  const owner = app.players[a.name]; owner.createdAt -= 2 * 3600_000;
  await call('/api/action', { type: 'till', plot: 0 }, { tok: a.token, ip: '10.13.0.1' });
  await call('/api/action', { type: 'plant', plot: 0, crop: 'carrot' }, { tok: a.token, ip: '10.13.0.1' });
  await app.flush();
  const i = u.cmds.length;
  const hw = await call('/api/action', { type: 'helpWater', plot: 0, user: a.name }, { tok: b.token, ip: '10.13.0.2' });
  console.log('# helper waters owner plot:', JSON.stringify(hw).slice(0, 100));
  await app.close(); // what server.js does on SIGTERM
  console.log('# commands at close:', JSON.stringify(since(u, i)));
  const saved = JSON.parse(u.h.get(a.name));
  assert.ok(hw.ok, JSON.stringify(hw)); assert.deepEqual(saved.plots[0], JSON.parse(JSON.stringify(owner.plots[0])), 'helper change to the owner not in Redis after close');
  ({ app } = await boot({ store: upstashStore(u.url, 'x') }));
  assert.deepEqual(app.players[a.name].plots[0], owner.plots[0], 'owner plot after restart differs from what the helper left');
  await app.close(); u.srv.close();
});

test('saving: a crash (no close) loses changes made since the last 30 s save (documented trade-off)', async () => {
  const u = await fakeUpstash();
  let { app, call } = await boot({ store: upstashStore(u.url, 'x') });
  const a = await call('/api/guest', {}, { ip: '10.14.0.1' }); await app.flush();
  await call('/api/action', { type: 'till', plot: 0 }, { tok: a.token, ip: '10.14.0.1' });
  // simulate a crash: stop listening without close()/flush
  const crashed = app;
  crashed.server.closeAllConnections(); crashed.server.close();
  ({ app } = await boot({ store: upstashStore(u.url, 'x') }));
  console.log('# OBSERVATION till survived a crash within the 30 s window:', !!(app.players[a.name].tilled || [])[0]);
  await app.close(); try { await crashed.close(); } catch { /* already closed */ } u.srv.close();
});

test('compat: data written by the 4134c84 server (same "players" hash, no new fields) loads; such accounts are never pruned', async () => {
  const E = require('../../src/game/engine');
  const old = E.newPlayer('old_web_player', Date.now() - 400 * DAY); Object.assign(old, { tokens: [], pw: { salt: '00', hash: '00' } });
  const u = await fakeUpstash({ old_web_player: old, __meta: { goal: 100, points: 5, round: 2, buffUntil: 0, contrib: {} } });
  const { app } = await boot({ store: upstashStore(u.url, 'x') });
  assert.ok(app.players.old_web_player); assert.equal(app.village.round, 2);
  assert.deepEqual(app.pruneGuests(0), []);
  await app.close(); u.srv.close();
});


// ---------------- review of playgama-port-v2 (ced01a6 merged) ----------------
test('v2 N1: concurrent take() never allows more than the per-minute max (unit, 40 ms Redis)', async () => {
  const { Counters } = require('../../src/limits');
  let incr = 0; const store = { incr: async () => { incr++; await new Promise((r) => setTimeout(r, 40)); return incr; } };
  const c = new Counters({ store });
  const rules = (k) => [{ name: 'ip:' + k, windowMs: DAY, max: 30 }, { name: 'all:min', windowMs: 60_000, max: 30, code: 'busy' }, { name: 'all:day', windowMs: DAY, max: 1500, persist: true, code: 'busy' }];
  const res = await Promise.all(Array.from({ length: 80 }, (_, k) => c.take(rules(k))));
  assert.equal(res.filter((r) => r === null).length, 30); assert.equal(incr, 30);
  // Redis says the day is full -> reservations released, nothing else allowed
  const c2 = new Counters({ store: { incr: async () => 9999 } });
  const r2 = await Promise.all(Array.from({ length: 10 }, (_, k) => c2.take(rules('b' + k))));
  assert.ok(r2.every((r) => r && r.code === 'busy'));
  assert.equal(c2.get(rules('b0')[0]), 0, 'per-IP reservation not released');
});

test('v2 N1: 80 concurrent HTTP /api/guest from 80 IPs with Upstash latency -> at most 30 created', async () => {
  const u = await fakeUpstash({}, 40);
  const { app, call } = await boot({ store: upstashStore(u.url, 'x') });
  const rs = await Promise.all(Array.from({ length: 80 }, (_, k) => call('/api/guest', {}, { ip: `10.20.${k}.1` })));
  const ok = rs.filter((r) => r.status === 200).length;
  console.log(`# v2: ${ok} of 80 concurrent guests created`);
  assert.ok(ok <= 30, String(ok));
  await app.close(); u.srv.close();
});

test('v2: adReward – server limits (5/day, 20 s gap), marks the guest as touched (never pruned), costs no extra Upstash command', async () => {
  const clock = { t: Date.now() };
  const u = await fakeUpstash();
  const { app, call } = await boot({ store: upstashStore(u.url, 'x'), clock });
  const g = await call('/api/guest', {}, { ip: '10.21.0.1' }); await app.flush();
  const i = u.cmds.length; const res = [];
  for (let k = 0; k < 7; k++) { res.push((await call('/api/action', { type: 'adReward' }, { tok: g.token, ip: '10.21.0.1' })).error || 'ok'); clock.t += 21_000; }
  const quick = []; quick.push((await call('/api/action', { type: 'adReward' }, { tok: g.token, ip: '10.21.0.1' })).error);
  console.log('# adReward x7 (21 s apart):', JSON.stringify(res), 'then:', JSON.stringify(quick));
  assert.deepEqual(res, ['ok', 'ok', 'ok', 'ok', 'ok', 'ad_limit', 'ad_limit']);
  assert.equal(app.players[g.name].coins, 50 + 100);
  console.log('# Upstash commands caused by 8 adReward calls (before the next save):', since(u, i).length);
  assert.equal(since(u, i).length, 0);
  clock.t += 400 * DAY; assert.deepEqual(app.pruneGuests(0), []);
  await app.close(); u.srv.close();
});

test('v2 N3: last-seen of an untouched guest survives a normal stop', async () => {
  const clock = { t: Date.now() };
  const u = await fakeUpstash();
  let { app, call } = await boot({ store: upstashStore(u.url, 'x'), clock });
  const g = await call('/api/guest', {}, { ip: '10.22.0.1' });
  await call('/api/me', null, { tok: g.token, ip: '10.22.0.1' }); await app.close();
  ({ app, call } = await boot({ store: upstashStore(u.url, 'x'), clock }));
  clock.t += 20 * 3600_000; await call('/api/me', null, { tok: g.token, ip: '10.22.0.1' }); await app.close();
  ({ app } = await boot({ store: upstashStore(u.url, 'x'), clock }));
  clock.t += 5 * 60_000;
  assert.deepEqual(app.pruneGuests(3600_000), []);
  await app.close(); u.srv.close();
});

test('v2 compat: a player record written by the live ced01a6 server (with ads field, no guest fields) loads and keeps adReward state', async () => {
  const E = require('../../src/game/engine');
  const t = Date.now();
  const old = E.newPlayer('live_web_player', t - 3 * DAY); Object.assign(old, { tokens: [], pw: { salt: '00', hash: '00' }, ads: { day: E.dayKey(t), n: 5, last: t - 1000 } });
  const u = await fakeUpstash({ live_web_player: old, __meta: { goal: 100, points: 7, round: 3, buffUntil: 0, contrib: { live_web_player: 7 } } });
  const { app } = await boot({ store: upstashStore(u.url, 'x') });
  assert.equal(app.players.live_web_player.ads.n, 5); assert.equal(E.view(app.players.live_web_player, t).adsLeft, 0);
  assert.equal(app.village.round, 3); assert.deepEqual(app.pruneGuests(0), []);
  await app.close(); u.srv.close();
});
