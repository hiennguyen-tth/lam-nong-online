'use strict';
// Tài khoản khách (/api/guest) và danh sách tên an toàn – dùng cho bản build Playgama (chơi ngay, không đăng ký).
const test = require('node:test'); const assert = require('node:assert/strict');
const os = require('node:os'); const fs = require('node:fs'); const path = require('node:path');
const { createApp } = require('../src/app'); const { fileStore } = require('../src/store');
const N = require('../src/game/names'); const A = require('../src/auth');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ln-g-'));
async function boot(dir, env = {}) {
  const app = await createApp({ store: fileStore(dir), env });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const call = async (p, body, tok, extra = {}) => {
    const r = await fetch(base + p, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', ...(tok ? { Authorization: 'Bearer ' + tok } : {}), ...extra }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, headers: r.headers, ...(await r.json().catch(() => ({}))) };
  };
  return { app, base, call };
}

test('tên khách: mọi tổ hợp hợp lệ, ≤16 ký tự, không chứa chuỗi con nhạy cảm', () => {
  const BAD = ['ass', 'fag', 'cum', 'sex', 'nig', 'tit', 'cock', 'dick', 'porn', 'rape', 'anal', 'hoe', 'fuck', 'shit', 'piss', 'slut', 'whore', 'bitch', 'cunt', 'nazi', 'kill', 'die', 'hell', 'damn', 'butt', 'poo', 'pee', 'nude', 'gay', 'jew', 'isis', 'kkk', 'wank', 'twat', 'prick', 'puss', 'fat', 'ugly', 'dumb', 'stupid', 'idiot', 'lsd', 'weed', 'drug'];
  let n = 0;
  for (const a of N.ADJ) for (const b of N.NOUN) {
    const lo = (a + b).toLowerCase(); n++;
    for (const w of BAD) assert.ok(!lo.includes(w), `${a}${b} chứa "${w}"`);
    const name = a + b + '1'.repeat(Math.max(2, Math.min(4, 16 - a.length - b.length)));
    assert.ok(A.validName(name), name); assert.ok(name.length <= 16, name); assert.ok(N.isSafeName(name), name);
  }
  assert.equal(n, N.ADJ.length * N.NOUN.length);
  let s = 1; const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 2000; i++) { const g = N.guestName(rnd); assert.ok(N.isSafeName(g) && A.validName(g), g); }
  for (const bad of ['admin', 'SunnyCarrot', 'SunnyCarrot1', 'SunnyCarrot12345', 'sunnycarrot12', 'xSunnyCarrot12', 'SunnyCarrot12x', 'Sunny_Carrot12', 42, null]) assert.ok(!N.isSafeName(bad), String(bad));
});

test('/api/guest: chơi ngay không cần đăng ký; tên an toàn; mật khẩu dùng để đăng nhập lại; CORS', async () => {
  const { app, call, base } = await boot(tmp());
  assert.equal((await call('/api/config')).guest, true, '/api/config báo có /api/guest');
  const g = await call('/api/guest', {}, null, { Origin: 'https://playgama.example' });
  assert.equal(g.status, 200); assert.ok(g.token && g.password && g.name);
  assert.ok(N.isSafeName(g.name), g.name); assert.equal(g.headers.get('access-control-allow-origin'), '*');
  const me = await call('/api/me', null, g.token); assert.equal(me.state.name, g.name); assert.equal(me.state.coins, 50);
  assert.ok(!JSON.stringify(me).includes(g.password));
  const l = await call('/api/login', { name: g.name, password: g.password }); assert.ok(l.token);
  const g2 = await call('/api/guest', {}); assert.notEqual(g2.name, g.name);
  assert.equal(app.players[g.name].guest, true);
  const pre = await fetch(base + '/api/guest', { method: 'OPTIONS', headers: { Origin: 'https://x.example', 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'content-type' } });
  assert.equal(pre.status, 204); assert.match(pre.headers.get('access-control-allow-headers'), /Content-Type/);
  assert.equal((await call('/api/guest')).status, 401, 'chỉ POST tạo tài khoản');
  await app.close();
});

test('/api/guest: giới hạn theo IP mỗi ngày (GUEST_PER_IP_DAY) và theo phút', async () => {
  const { app, call } = await boot(tmp(), { GUEST_PER_IP_DAY: '3' });
  const codes = []; for (let i = 0; i < 5; i++) codes.push((await call('/api/guest', {})).status);
  assert.deepEqual(codes.slice(0, 3), [200, 200, 200]); assert.ok(codes.slice(3).every((c) => c === 429), codes.join());
  await app.close();
  const b = await boot(tmp()); let limited = 0;
  for (let i = 0; i < 14; i++) if ((await b.call('/api/guest', {})).status === 429) limited++;
  assert.ok(limited >= 3, 'authLimit 10/phút vẫn áp dụng'); await b.app.close();
});

test('/api/guest: tài khoản khách được lưu bền như tài khoản thường', async () => {
  const dir = tmp(); const a = await boot(dir);
  const g = await a.call('/api/guest', {}); await a.app.close();
  const b = await boot(dir);
  const l = await b.call('/api/login', { name: g.name, password: g.password }); assert.ok(l.token);
  await b.app.close();
});
