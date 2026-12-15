'use strict';
// Logic thuần: không I/O, không đọc đồng hồ (now được truyền vào). Mọi hàm trả {ok:true,...} hoặc {error:'code'}.
const C = require('./config');

const err = (code) => ({ error: code });
const isInt = (n) => Number.isSafeInteger(n);

function levelOf(xp) {
  let lv = 1;
  while (xp >= C.xpForLevel(lv + 1)) lv++;
  return lv;
}

function newPlayer(name, now) {
  const plots = [];
  for (let i = 0; i < C.START_PLOTS; i++) plots.push(null);
  return {
    name, createdAt: now, coins: C.START_COINS, xp: 0,
    seeds: { ...C.START_SEEDS }, produce: {},
    plots, // null = ô trống ; {crop, plantedAt, readyAt, watered, helped}
    totalEarned: 0, help: { day: '', n: 0 }, helped: { day: '', n: 0, pairs: [] },
  };
}

const dayKey = (now) => new Date(now).toISOString().slice(0, 10);
const cropOk = (c) => typeof c === 'string' && Object.prototype.hasOwnProperty.call(C.CROPS, c);
const plotOk = (p, i) => isInt(i) && i >= 0 && i < p.plots.length;
const qtyOk = (q) => isInt(q) && q >= 1 && q <= C.MAX_QTY;

function buy(p, { crop, qty }) {
  if (!cropOk(crop) || !qtyOk(qty)) return err('bad_request');
  const c = C.CROPS[crop];
  if (levelOf(p.xp) < c.level) return err('level_too_low');
  const cost = c.seedPrice * qty;
  if (p.coins < cost) return err('not_enough_coins');
  p.coins -= cost;
  p.seeds[crop] = (p.seeds[crop] || 0) + qty;
  return { ok: true };
}

function plant(p, { plot, crop }, now, growMult = 1) {
  if (!plotOk(p, plot) || !cropOk(crop)) return err('bad_request');
  if (p.plots[plot]) return err('plot_busy');
  if (levelOf(p.xp) < C.CROPS[crop].level) return err('level_too_low');
  if (!(p.seeds[crop] > 0)) return err('no_seed');
  p.seeds[crop]--;
  p.plots[plot] = { crop, plantedAt: now, readyAt: now + Math.round(C.CROPS[crop].growMs * growMult), watered: false };
  return { ok: true };
}

function reduce(cell, now, ratio) {
  const remain = Math.max(0, cell.readyAt - now);
  cell.readyAt -= Math.floor(remain * ratio);
}

function water(p, { plot }, now) {
  if (!plotOk(p, plot)) return err('bad_request');
  const cell = p.plots[plot];
  if (!cell) return err('plot_empty');
  if (now >= cell.readyAt) return err('already_ready');
  if (cell.watered) return err('already_watered');
  cell.watered = true;
  reduce(cell, now, C.WATER_REDUCE);
  return { ok: true };
}

// helper tưới giúp owner. Cả hai thay đổi đều nằm trong hàm này để nguyên tử.
function helpWater(helper, owner, { plot }, now) {
  if (helper.name === owner.name) return err('cannot_help_self');
  if (!plotOk(owner, plot)) return err('bad_request');
  const cell = owner.plots[plot];
  if (!cell) return err('plot_empty');
  if (now >= cell.readyAt) return err('already_ready');
  if (cell.watered) return err('already_watered'); // cờ dùng chung: chủ + mọi người chỉ 1 lần / chu kỳ
  cell.watered = true;
  reduce(cell, now, C.HELP_REDUCE);
  const day = dayKey(now);
  if (helper.help.day !== day) helper.help = { day, n: 0 };
  if (owner.helped.day !== day) owner.helped = { day, n: 0, pairs: [] };
  const pair = helper.name;
  let rewarded = false;
  // thưởng chỉ khi: cặp helper→owner chưa thưởng hôm nay, và cả hai chưa chạm trần
  const eligible = now - helper.createdAt >= C.HELP_MIN_AGE_MS && helper.totalEarned >= C.HELP_MIN_EARNED;
  if (eligible && !owner.helped.pairs.includes(pair) && helper.help.n < C.HELP_DAILY_CAP && owner.helped.n < C.HELP_DAILY_CAP) {
    owner.helped.pairs.push(pair);
    owner.helped.n++;
    owner.xp += C.OWNER_XP;
    helper.help.n++;
    helper.coins += C.HELP_COINS;
    helper.totalEarned += C.HELP_COINS;
    helper.xp += C.HELP_XP;
    rewarded = true;
  }
  return { ok: true, rewarded };
}

function harvest(p, { plot }, now) {
  if (!plotOk(p, plot)) return err('bad_request');
  const cell = p.plots[plot];
  if (!cell) return err('plot_empty');
  if (now < cell.readyAt) return err('not_ready');
  p.produce[cell.crop] = (p.produce[cell.crop] || 0) + 1;
  p.xp += C.CROPS[cell.crop].xp;
  p.plots[plot] = null;
  return { ok: true, crop: cell.crop };
}

function sell(p, { item, qty }) {
  if (!cropOk(item) || !qtyOk(qty)) return err('bad_request');
  if ((p.produce[item] || 0) < qty) return err('not_enough_items');
  p.produce[item] -= qty;
  const gain = C.CROPS[item].sellPrice * qty;
  p.coins += gain;
  p.totalEarned += gain;
  return { ok: true, gain };
}

// Góp nông sản vào kho thóc chung của làng: tốn hàng thật, không sinh xu.
function donate(p, { item, qty }) {
  if (!cropOk(item) || !qtyOk(qty)) return err('bad_request');
  if ((p.produce[item] || 0) < qty) return err('not_enough_items');
  p.produce[item] -= qty;
  p.xp += C.SILO_DONATE_XP * qty;
  return { ok: true, points: C.CROPS[item].sellPrice * qty };
}

// Ô thứ n trên đường xoắn ốc quanh trung tâm (0,0)
function spiral(n) {
  let x = 0, y = 0, dx = 1, dy = 0, seg = 1, passed = 0, turns = 0;
  for (let i = 0; i < n; i++) {
    x += dx; y += dy; passed++;
    if (passed === seg) { passed = 0; [dx, dy] = [-dy, dx]; if (++turns % 2 === 0) seg++; }
  }
  return [x, y];
}

function expand(p) {
  if (p.plots.length >= C.MAX_PLOTS) return err('max_plots');
  const price = C.plotPrice(p.plots.length + 1, C.START_PLOTS);
  if (p.coins < price) return err('not_enough_coins');
  p.coins -= price;
  p.plots.push(null);
  return { ok: true };
}

// Chuẩn hoá dữ liệu gửi xuống client (không lộ hash mật khẩu…)
function view(p, now) {
  return {
    name: p.name, coins: p.coins, xp: p.xp, level: levelOf(p.xp),
    xpThis: C.xpForLevel(levelOf(p.xp)), xpNext: C.xpForLevel(levelOf(p.xp) + 1),
    seeds: p.seeds, produce: p.produce,
    plots: p.plots.map((c) => c && { crop: c.crop, readyAt: c.readyAt, plantedAt: c.plantedAt, watered: c.watered }),
    nextPlotPrice: p.plots.length < C.MAX_PLOTS ? C.plotPrice(p.plots.length + 1, C.START_PLOTS) : null,
    serverNow: now,
  };
}

module.exports = { levelOf, newPlayer, buy, plant, water, helpWater, harvest, sell, expand, donate, spiral, view, dayKey };
