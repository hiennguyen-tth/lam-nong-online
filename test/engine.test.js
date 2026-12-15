'use strict';
const test = require('node:test'); const assert = require('node:assert/strict');
const E = require('../src/game/engine'); const C = require('../src/game/config');
const P = (n = 'a') => { const p = E.newPlayer(n, -1e9); p.totalEarned = 50; return p; }; // người chơi "đã có tuổi"

test('mọi cây đều có lãi dương và bán > mua', () => {
  for (const [k, c] of Object.entries(C.CROPS)) assert.ok(c.sellPrice > c.seedPrice, k);
});
test('trồng → chưa chín không thu hoạch được → chín thì thu được, nhận xp', () => {
  const p = P(); assert.ok(E.plant(p, { plot: 0, crop: 'carrot' }, 0).ok);
  assert.equal(E.harvest(p, { plot: 0 }, 1000).error, 'not_ready');
  assert.ok(E.harvest(p, { plot: 0 }, 30000).ok); assert.equal(p.xp, 2); assert.equal(p.produce.carrot, 1);
  assert.equal(E.harvest(p, { plot: 0 }, 30000).error, 'plot_empty');
});
test('không có hạt thì không trồng được; không trồng đè', () => {
  const p = P(); p.seeds = {};
  assert.equal(E.plant(p, { plot: 0, crop: 'carrot' }, 0).error, 'no_seed');
  p.seeds = { carrot: 2 }; E.plant(p, { plot: 0, crop: 'carrot' }, 0);
  assert.equal(E.plant(p, { plot: 0, crop: 'carrot' }, 0).error, 'plot_busy');
});
test('khóa cấp được kiểm tra cả khi mua lẫn khi trồng', () => {
  const p = P(); p.coins = 9999;
  assert.equal(E.buy(p, { crop: 'pumpkin', qty: 1 }).error, 'level_too_low');
  p.seeds.pumpkin = 5; assert.equal(E.plant(p, { plot: 0, crop: 'pumpkin' }, 0).error, 'level_too_low');
});
test('đầu vào xấu: qty âm/thập phân/khổng lồ, plot lạ, crop __proto__', () => {
  const p = P(); const coins = p.coins;
  for (const qty of [-1, 0, 1.5, 1e9, NaN, '5', null, Infinity, 100]) assert.ok(E.buy(p, { crop: 'carrot', qty }).error, String(qty));
  for (const qty of [-5, 0.5, 1e9, '1']) assert.ok(E.sell(p, { item: 'carrot', qty }).error);
  for (const crop of ['__proto__', 'constructor', 'toString', 'hasOwnProperty', 1, null, {}]) {
    assert.ok(E.buy(p, { crop, qty: 1 }).error); assert.ok(E.plant(p, { plot: 0, crop }, 0).error); assert.ok(E.sell(p, { item: crop, qty: 1 }).error);
  }
  for (const plot of [-1, 99, 1.2, '0', null, NaN]) assert.ok(E.harvest(p, { plot }, 0).error);
  assert.equal(p.coins, coins);
});
test('bán không đủ hàng bị từ chối, bán đủ cộng xu đúng', () => {
  const p = P(); assert.equal(E.sell(p, { item: 'carrot', qty: 1 }).error, 'not_enough_items');
  p.produce.carrot = 3; const c0 = p.coins; E.sell(p, { item: 'carrot', qty: 3 }); assert.equal(p.coins, c0 + 27);
});
test('mua-bán vòng lặp luôn không âm tiền lãi vô hạn: không thể bán hạt giống', () => {
  const p = P(); E.buy(p, { crop: 'carrot', qty: 1 });
  assert.equal(E.sell(p, { item: 'carrot', qty: 1 }).error, 'not_enough_items');
});
test('tưới chỉ 1 lần/ô, giảm 20% thời gian còn lại', () => {
  const p = P(); E.plant(p, { plot: 0, crop: 'carrot' }, 0);
  assert.ok(E.water(p, { plot: 0 }, 0).ok); assert.equal(p.plots[0].readyAt, 24000);
  assert.equal(E.water(p, { plot: 0 }, 0).error, 'already_watered');
});
test('xếp chồng tưới: chủ + nhiều tài khoản phụ cũng chỉ giảm 1 lần', () => {
  const o = P('o'); E.plant(o, { plot: 0, crop: 'carrot' }, 0);
  const alts = Array.from({ length: 20 }, (_, i) => P('alt' + i));
  const res = alts.map((a) => E.helpWater(a, o, { plot: 0 }, 0));
  assert.equal(res.filter((r) => r.ok).length, 1);
  assert.equal(E.water(o, { plot: 0 }, 0).error, 'already_watered');
  assert.equal(o.plots[0].readyAt, 24000);
});
test('không tự tưới giúp mình, không tưới ô trống/đã chín', () => {
  const o = P('o'), h = P('h');
  assert.equal(E.helpWater(o, o, { plot: 0 }, 0).error, 'cannot_help_self');
  assert.equal(E.helpWater(h, o, { plot: 0 }, 0).error, 'plot_empty');
  E.plant(o, { plot: 0, crop: 'carrot' }, 0);
  assert.equal(E.helpWater(h, o, { plot: 0 }, 99999).error, 'already_ready');
});
test('thưởng giúp đỡ: mỗi cặp 1 lần/ngày, có trần ngày cho chủ vườn', () => {
  const o = P('o'), h = P('h'); o.plots = Array(36).fill(null);
  for (let i = 0; i < 3; i++) E.plant(o, { plot: i, crop: 'carrot' }, 0), (o.seeds.carrot = 9);
  const c0 = h.coins;
  assert.equal(E.helpWater(h, o, { plot: 0 }, 0).rewarded, true);
  assert.equal(E.helpWater(h, o, { plot: 1 }, 0).rewarded, false); // cùng cặp trong ngày
  assert.equal(h.coins, c0 + C.HELP_COINS);
  // trần của chủ vườn
  const o2 = P('o2'); o2.plots = Array(36).fill(null); o2.seeds.carrot = 99;
  let rewarded = 0;
  for (let i = 0; i < 36; i++) { E.plant(o2, { plot: i, crop: 'carrot' }, 0); const a = P('x' + i); if (E.helpWater(a, o2, { plot: i }, 0).rewarded) rewarded++; }
  assert.equal(rewarded, C.HELP_DAILY_CAP);
});
test('mở rộng ô tốn xu, có trần', () => {
  const p = P(); p.coins = 10; assert.equal(E.expand(p).error, 'not_enough_coins');
  p.coins = 1e6; while (p.plots.length < C.MAX_PLOTS) assert.ok(E.expand(p).ok);
  assert.equal(E.expand(p).error, 'max_plots');
});
test('level tăng theo xp', () => {
  assert.equal(E.levelOf(0), 1); assert.equal(E.levelOf(20), 2); assert.equal(E.levelOf(60), 3); assert.equal(E.levelOf(560), 8);
});
test('view không lộ dữ liệu nhạy cảm', () => {
  const p = P(); p.pw = { salt: 's', hash: 'h' }; p.tokens = [{ h: 'x' }];
  const s = JSON.stringify(E.view(p, 0)); assert.ok(!s.includes('"pw"') && !s.includes('tokens') && !s.includes('hash'));
});
test('spiral: 2000 vị trí đầu không trùng nhau', () => {
  const seen = new Set(); for (let i = 0; i < 2000; i++) seen.add(E.spiral(i).join(','));
  assert.equal(seen.size, 2000);
});
test('góp kho thóc tốn hàng thật, đầu vào xấu bị từ chối, không sinh xu', () => {
  const p = P(); p.produce.carrot = 2; const c0 = p.coins;
  assert.equal(E.donate(p, { item: 'carrot', qty: 3 }).error, 'not_enough_items');
  for (const qty of [-1, 0, 1.5]) assert.ok(E.donate(p, { item: 'carrot', qty }).error);
  assert.ok(E.donate(p, { item: '__proto__', qty: 1 }).error);
  assert.equal(E.donate(p, { item: 'carrot', qty: 2 }).points, 18);
  assert.equal(p.coins, c0); assert.equal(p.produce.carrot, 0);
});
test('buff kho thóc rút ngắn thời gian gieo', () => {
  const p = P(); E.plant(p, { plot: 0, crop: 'carrot' }, 0, 0.8); assert.equal(p.plots[0].readyAt, 24000);
});
test('nick mới tinh tưới giúp được nhưng không nhận thưởng (chống nick ảo)', () => {
  const o = P('o'), n = E.newPlayer('n', 0); E.plant(o, { plot: 0, crop: 'carrot' }, 0);
  const r = E.helpWater(n, o, { plot: 0 }, 0); assert.equal(r.ok, true); assert.equal(r.rewarded, false);
  assert.equal(n.coins, C.START_COINS); assert.equal(o.xp, 0);
});
