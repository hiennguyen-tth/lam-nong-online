'use strict';
// Thế giới chung: cuốc đất, giúp cuốc/thu hoạch, làm chung, vị trí nhân vật + AOI qua SSE.
const test = require('node:test'); const assert = require('node:assert/strict');
const http = require('node:http'); const os = require('node:os'); const fs = require('node:fs'); const path = require('node:path');
const E = require('../src/game/engine'); const C = require('../src/game/config');
const { createApp } = require('../src/app'); const { fileStore } = require('../src/store');

const P = (n = 'a') => { const p = E.newPlayer(n, -1e9); p.totalEarned = 50; return p; };
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ln-w-'));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let clock = 1_700_000_000_000;
async function boot() {
  const app = await createApp({ store: fileStore(tmp()), now: () => clock, env: {} });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const call = async (p, body, tok) => { const r = await fetch(base + p, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', ...(tok ? { Authorization: 'Bearer ' + tok } : {}) }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, ...(await r.json().catch(() => ({}))) }; };
  return { app, base, call };
}
function openStream(base, ticket) {
  return new Promise((resolve) => {
    const events = []; const req = http.get(`${base}/api/stream?ticket=${ticket}`, (res) => {
      let buf = ''; res.setEncoding('utf8');
      res.on('data', (d) => { buf += d; let i; while ((i = buf.indexOf('\n\n')) >= 0) { const blk = buf.slice(0, i); buf = buf.slice(i + 2); const ev = /event: (\w+)/.exec(blk), da = /data: (.*)/.exec(blk); if (ev) events.push({ ev: ev[1], data: JSON.parse(da[1]) }); } });
      resolve({ events, close: () => req.destroy() });
    }); req.on('error', () => {});
  });
}

test('cuốc đất: chỉ ô trống, 1 lần; gieo vào ô đã cuốc chín nhanh hơn 10%; thu hoạch xong phải cuốc lại', () => {
  const p = P(); p.seeds = { carrot: 5 };
  assert.ok(E.till(p, { plot: 0 }).ok); assert.equal(E.till(p, { plot: 0 }).error, 'already_tilled');
  const r = E.plant(p, { plot: 0, crop: 'carrot' }, 0); assert.equal(r.tilled, true);
  assert.equal(p.plots[0].readyAt, Math.round(30000 * C.TILL_MULT));
  assert.equal(E.till(p, { plot: 0 }).error, 'plot_busy');
  E.plant(p, { plot: 1, crop: 'carrot' }, 0); assert.equal(p.plots[1].readyAt, 30000, 'không cuốc vẫn gieo được như cũ');
  E.harvest(p, { plot: 0 }, 99999); assert.equal(E.view(p, 0).tilled[0], false); assert.ok(E.till(p, { plot: 0 }).ok);
  for (const plot of [-1, 99, 1.5, '0']) assert.equal(E.till(p, { plot }).error, 'bad_request');
});

test('giúp cuốc / thu hoạch giúp: nông sản về chủ vườn, thưởng chung trần với tưới giúp', () => {
  const o = P('o'), h = P('h');
  assert.equal(E.helpTill(o, o, { plot: 0 }, 0).error, 'cannot_help_self');
  const t = E.helpTill(h, o, { plot: 0 }, 0); assert.ok(t.ok); assert.equal(t.rewarded, true); assert.equal(o.tilled[0], true);
  E.plant(o, { plot: 1, crop: 'carrot' }, 0);
  assert.equal(E.helpHarvest(h, o, { plot: 1 }, 10).error, 'not_ready');
  const hv = E.helpHarvest(h, o, { plot: 1 }, 99999); assert.ok(hv.ok); assert.equal(hv.rewarded, false, 'cùng cặp trong ngày chỉ thưởng 1 lần');
  assert.equal(o.produce.carrot, 1); assert.ok(!h.produce.carrot); assert.equal(o.plots[1], null);
  const n = E.newPlayer('newbie', 0); E.plant(o, { plot: 2, crop: 'carrot' }, 0);
  assert.equal(E.helpHarvest(n, o, { plot: 2 }, 99999).rewarded, false, 'nick mới không được thưởng');
});

test('làm chung: 2 người trên cùng nông trại trong 10 giây → cả hai +XP, có giãn cách và trần/ngày', () => {
  const st = { work: new Map(), pairs: new Map() }; const a = P('a'), b = P('b'); const players = { a, b };
  assert.equal(E.coopTouch(st, 'a', a, 0, players), null);
  const co = E.coopTouch(st, 'a', b, 5000, players); assert.equal(co.partner, 'a'); assert.equal(a.xp, C.COOP_XP); assert.equal(b.xp, C.COOP_XP);
  assert.equal(E.coopTouch(st, 'a', a, 6000, players), null, 'cặp vừa được thưởng phải chờ');
  assert.equal(E.coopTouch(st, 'a', a, 5000 + C.COOP_PAIR_COOLDOWN_MS + 1, players), null, 'quá 10 giây kể từ lần b làm → không tính');
  let t = 1e7; for (let i = 0; i < C.COOP_DAILY_CAP + 5; i++) { E.coopTouch(st, 'a', a, t, players); E.coopTouch(st, 'a', b, t + 1, players); t += C.COOP_PAIR_COOLDOWN_MS + 2; }
  assert.equal(a.coop.n, C.COOP_DAILY_CAP); assert.ok(a.xp <= C.COOP_XP * (C.COOP_DAILY_CAP + 1));
});

test('API: till/helpTill/helpHarvest, sự kiện coop, /api/world?detail=1 có ruộng', async () => {
  const { app, call, base } = await boot();
  const ta = (await call('/api/register', { name: 'anna', password: 'longenough1' })).token;
  const tb = (await call('/api/register', { name: 'binh', password: 'longenough1' })).token;
  const sa = await openStream(base, (await call('/api/ticket', {}, ta)).ticket); await wait(60);
  assert.ok((await call('/api/action', { type: 'till', plot: 0 }, ta)).ok);
  const pl = await call('/api/action', { type: 'plant', plot: 0, crop: 'carrot' }, ta); assert.equal(pl.state.plots[0].readyAt - pl.state.plots[0].plantedAt, 27000);
  const h = await call('/api/action', { type: 'helpTill', user: 'anna', plot: 1 }, tb); assert.ok(h.ok); assert.ok(h.coop, 'binh làm ngay sau anna trên cùng nông trại'); assert.equal(h.coop.with, 'anna');
  await wait(60);
  assert.ok(sa.events.some((e) => e.ev === 'event' && e.data.code === 'helped_till' && e.data.name === 'binh'));
  assert.ok(sa.events.some((e) => e.ev === 'coop' && e.data.a === 'binh' && e.data.b === 'anna'));
  clock += 30000;
  const hv = await call('/api/action', { type: 'helpHarvest', user: 'anna', plot: 0 }, tb); assert.ok(hv.ok); assert.equal(hv.crop, 'carrot');
  const me = await call('/api/me', null, ta); assert.equal(me.state.produce.carrot, 1); assert.equal(me.state.tilled[1], true);
  assert.equal((await call('/api/action', { type: 'helpTill', user: 'nobody', plot: 0 }, tb)).error, 'no_such_player');
  const w = await call('/api/world?detail=1', null, tb);
  const anna = w.farms.find((f) => f.name === 'anna'); assert.ok(Array.isArray(anna.plots)); assert.equal(anna.tilled[1], true); assert.equal(w.unit, C.WORLD_UNIT);
  assert.ok(!('plots' in (await call('/api/world', null, tb)).farms[0]), 'không detail thì không gửi ruộng');
  const f = await call('/api/farm/anna', null, tb); assert.deepEqual([f.farm.x, f.farm.y], anna ? [anna.x, anna.y] : []);
  sa.close(); await app.close();
});

test('vị trí nhân vật: kiểm tra đầu vào, gửi theo vùng quan tâm (AOI), bỏ người ở xa và người offline', async () => {
  const { app, call, base } = await boot();
  const toks = {}; for (const n of ['p_one', 'p_two', 'p_far']) toks[n] = (await call('/api/register', { name: n, password: 'longenough1' })).token;
  for (const bad of [{}, { x: 'a', z: 0 }, { x: 1e9, z: 0 }, { x: 0, z: 0, a: 'dance<script>' }, { x: 0, z: NaN }, { x: 0, z: 0, k: -1 }]) assert.equal((await call('/api/move', bad, toks.p_one)).status, 400, JSON.stringify(bad));
  assert.equal((await call('/api/move', { x: 0, z: 0 })).status, 401);
  const s1 = await openStream(base, (await call('/api/ticket', {}, toks.p_one)).ticket);
  const s2 = await openStream(base, (await call('/api/ticket', {}, toks.p_two)).ticket);
  const s3 = await openStream(base, (await call('/api/ticket', {}, toks.p_far)).ticket);
  assert.ok((await call('/api/move', { x: 10, z: 10, h: 1, a: 'walk', k: 1 }, toks.p_one)).ok);
  assert.ok((await call('/api/move', { x: 12, z: 11, h: 0, a: 'water', k: 7 }, toks.p_two)).ok);
  assert.ok((await call('/api/move', { x: 5000, z: 5000, a: 'idle' }, toks.p_far)).ok);
  await wait(500);
  const last = (s, ) => [...s.events].reverse().find((e) => e.ev === 'pos');
  const p1 = last(s1).data.p; assert.deepEqual(p1.map((r) => r[0]), ['p_two'], 'p_one thấy p_two, không thấy p_far, không thấy chính mình');
  assert.deepEqual(p1[0].slice(1), [12, 11, 0, 'water', 7]);
  assert.deepEqual(last(s3).data.p, [], 'p_far ở xa không thấy ai');
  s2.close(); await wait(2300);
  assert.deepEqual(last(s1).data.p, [], 'p_two offline thì biến mất');
  let limited = false; for (let i = 0; i < 40; i++) if ((await call('/api/move', { x: 1, z: 1 }, toks.p_one)).status === 429) limited = true;
  assert.ok(limited, 'giới hạn tần suất gửi vị trí');
  s1.close(); s3.close(); await app.close();
});

test('thưởng xem quảng cáo: +20 xu, tối đa 5 lần/ngày, cách nhau ≥20 giây, sang ngày mới mở lại', async () => {
  const p = P('ad'); const c0 = p.coins; let t = Date.UTC(2026, 11, 17, 1);
  const r = E.adReward(p, t); assert.ok(r.ok); assert.equal(p.coins, c0 + C.AD_REWARD_COINS); assert.equal(r.left, C.AD_REWARD_DAILY - 1);
  assert.equal(E.adReward(p, t + 1000).error, 'rate_limited', 'quá nhanh sau lần trước');
  for (let i = 1; i < C.AD_REWARD_DAILY; i++) assert.ok(E.adReward(p, (t += C.AD_REWARD_GAP_MS)).ok);
  assert.equal(E.adReward(p, (t += C.AD_REWARD_GAP_MS)).error, 'ad_limit');
  assert.equal(p.coins, c0 + C.AD_REWARD_COINS * C.AD_REWARD_DAILY); assert.equal(E.view(p, t).adsLeft, 0);
  assert.ok(E.adReward(p, t + 24 * 3600_000).ok, 'ngày mới');
  const { app, call } = await boot();
  const tok = (await call('/api/register', { name: 'adwatch', password: 'longenough1' })).token;
  const a = await call('/api/action', { type: 'adReward' }, tok); assert.ok(a.ok); assert.equal(a.state.coins, C.START_COINS + 20); assert.equal(a.state.adsLeft, 4);
  assert.equal((await call('/api/action', { type: 'adReward' }, tok)).error, 'rate_limited');
  await app.close();
});

test('chat: lọc từ tục cơ bản nhiều ngôn ngữ, không che chữ thường', async () => {
  const { clean } = require('../src/game/profanity');
  for (const bad of ['fuck you', 'Fucking hell', 'đéo biết', 'Scheiße!', 'иди нахуй', '你他妈的', '씨발', 'puta madre']) assert.notEqual(clean(bad), bad, bad);
  for (const ok of ['hello friend', 'classic farming', 'Shitake? no: shiitake', 'cà rốt ngon', 'Spaß', 'Привет', '你好', 'analysis', 'scunthorpe']) assert.equal(clean(ok), ok, ok);
  const { app, call, base } = await boot();
  const tok = (await call('/api/register', { name: 'chatty', password: 'longenough1' })).token;
  const st = await openStream(base, (await call('/api/ticket', {}, tok)).ticket); await wait(60);
  assert.ok((await call('/api/action', { type: 'chat', text: 'what the fuck' }, tok)).ok); await wait(60);
  const m = st.events.find((e) => e.ev === 'chat'); assert.equal(m.data.text, 'what the ****');
  st.close(); await app.close();
});
