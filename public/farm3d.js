// Làng Nông Online – cảnh nông trại 3D (Three.js, toàn bộ mô hình dựng bằng hình khối, không tải asset ngoài).
// Module này chỉ lo phần hiển thị: nhận dữ liệu ô đất từ game.js, báo lại khi người chơi chạm vào ô / công trình.
import * as THREE from './vendor/three-0.160.0.module.min.js';

const P = 1.16;                 // khoảng cách giữa 2 ô đất
const TILE_TOP = 0.2;           // mặt trên của luống đất
const BASE_AZ = Math.PI / 4;    // góc nhìn chéo kiểu isometric
const PARAMS = new URLSearchParams(location.search);
const NOLOOP = PARAMS.has('noloop');
const REDUCED = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;

/* ---------- tiện ích dựng hình ---------- */
function rng(seed) { let a = seed >>> 0; return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _v = new THREE.Vector3(), _s = new THREE.Vector3(), _p = new THREE.Vector3(), _c = new THREE.Color();
const GEO = new Map();
const geo = (key, make) => { let g = GEO.get(key); if (!g) { g = make(); if (g.index) g = g.toNonIndexed(); GEO.set(key, g); } return g; };
const gBox = () => geo('box', () => new THREE.BoxGeometry(1, 1, 1));
const gCyl = (rt, rb, seg) => geo(`cyl${rt}_${rb}_${seg}`, () => new THREE.CylinderGeometry(rt, rb, 1, seg));
const gCone = (seg) => geo('cone' + seg, () => new THREE.ConeGeometry(1, 1, seg));
const gIco = (d) => geo('ico' + d, () => new THREE.IcosahedronGeometry(1, d));
const gSph = (w, h) => geo(`sph${w}_${h}`, () => new THREE.SphereGeometry(1, w, h));

// Gom nhiều khối thành 1 geometry có màu theo đỉnh → mỗi vật thể chỉ tốn 1 draw call.
class B {
  constructor() { this.pos = []; this.col = []; this.stack = [new THREE.Matrix4()]; }
  get M() { return this.stack[this.stack.length - 1]; }
  group(x, y, z, ry, s, fn) {
    const m = new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, ry, 0)), new THREE.Vector3(s, s, s));
    this.stack.push(this.M.clone().multiply(m)); fn(this); this.stack.pop(); return this;
  }
  add(g, color, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = sx, sz = sx) {
    _m.compose(_v.set(x, y, z), _q.setFromEuler(_e.set(rx, ry, rz)), _s.set(sx, sy, sz)).premultiply(this.M);
    const a = g.attributes.position; _c.set(color);
    for (let i = 0; i < a.count; i++) { _p.fromBufferAttribute(a, i).applyMatrix4(_m); this.pos.push(_p.x, _p.y, _p.z); this.col.push(_c.r, _c.g, _c.b); }
    return this;
  }
  // y = đáy của khối (dễ xếp chồng)
  box(color, w, h, d, x = 0, y = 0, z = 0, ry = 0, rx = 0, rz = 0) { return this.add(gBox(), color, x, y + h / 2, z, rx, ry, rz, w, h, d); }
  cyl(color, rt, rb, h, x = 0, y = 0, z = 0, seg = 7, rx = 0, rz = 0) { const k = rb ? rt / rb : 0; return this.add(gCyl(+k.toFixed(3), 1, seg), color, x, y + h / 2, z, rx, 0, rz, rb || rt, h, rb || rt); }
  cone(color, r, h, x = 0, y = 0, z = 0, seg = 6, rx = 0, rz = 0, ry = 0) { return this.add(gCone(seg), color, x, y + h / 2, z, rx, ry, rz, r, h, r); }
  ball(color, r, x = 0, y = 0, z = 0, sy = 1, d = 0, sx = 1, sz = 1, ry = 0) { return this.add(gIco(d), color, x, y, z, 0, ry, 0, r * sx, r * sy, r * sz); }
  // lăng trụ tam giác nằm dọc trục X (mái nhà): dài len, nửa bề ngang halfW, cao h, đáy ở y
  prism(color, len, halfW, h, x = 0, y = 0, z = 0) { return this.add(gCyl(1, 1, 3), color, x, y + h / 3, z, -Math.PI / 2, 0, Math.PI / 2, halfW / 0.866, len, h / 1.5); }
  tri(a, b, c, color, out) { // tam giác tự do, tự lật cho pháp tuyến hướng theo `out`
    _v.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]); _s.set(c[0] - a[0], c[1] - a[1], c[2] - a[2]); _v.cross(_s);
    const flip = _v.x * out[0] + _v.y * out[1] + _v.z * out[2] < 0; _c.set(color);
    for (const q of flip ? [a, c, b] : [a, b, c]) { _p.set(q[0], q[1], q[2]).applyMatrix4(this.M); this.pos.push(_p.x, _p.y, _p.z); this.col.push(_c.r, _c.g, _c.b); }
    return this;
  }
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.computeVertexNormals(); g.computeBoundingSphere(); return g;
  }
}
const shade = (hex, k) => { _c.set(hex); _c.multiplyScalar(k); return _c.getHex(); };

/* ---------- cây trồng: 5 loại × 4 giai đoạn ---------- */
const LEAF = [0x7ed957, 0x5fc14a, 0x4aa83e, 0x3d9439];
function sprout(b, x, z, s, r) {
  s *= 1.75;
  b.cyl(0x8fd36a, 0.012 * s, 0.018 * s, 0.1 * s, x, 0, z, 5);
  const a = r() * 6.28;
  b.add(gIco(0), LEAF[0], x + Math.cos(a) * 0.05 * s, 0.11 * s, z + Math.sin(a) * 0.05 * s, 0.3, -a, 0.5, 0.06 * s, 0.018 * s, 0.035 * s);
  b.add(gIco(0), LEAF[1], x - Math.cos(a) * 0.05 * s, 0.12 * s, z - Math.sin(a) * 0.05 * s, -0.3, -a, -0.5, 0.06 * s, 0.018 * s, 0.035 * s);
}
function tuft(b, x, z, n, h, r, colors, y = 0, lean = 0.45) {
  for (let i = 0; i < n; i++) { const a = (i / n) * 6.28 + r(), l = lean * (0.6 + r() * 0.6); b.cone(colors[i % colors.length], 0.035 + h * 0.07, h * (0.8 + r() * 0.3), x + Math.sin(a) * h * 0.2, y, z + Math.cos(a) * h * 0.2, 5, Math.cos(a) * l, -Math.sin(a) * l); }
}
const CROPS = {
  carrot(b, st, r) {
    for (const [x, z] of [[-0.23, -0.23], [0.23, -0.21], [-0.21, 0.23], [0.24, 0.22], [0, 0]]) {
      const jx = x + (r() - 0.5) * 0.06, jz = z + (r() - 0.5) * 0.06;
      if (st === 0) { sprout(b, jx, jz, 0.9, r); continue; }
      if (st >= 2) b.cyl(0xff7f11, st === 3 ? 0.125 : 0.07, st === 3 ? 0.1 : 0.06, st === 3 ? 0.22 : 0.06, jx, 0, jz, 7);
      if (st === 3) b.cyl(0xffa94d, 0.08, 0.125, 0.03, jx, 0.22, jz, 7);
      tuft(b, jx, jz, st === 1 ? 3 : st === 2 ? 4 : 5, [0, 0.2, 0.3, 0.3][st], r, [0x55c24a, 0x3fae3f, 0x74d95a], st === 3 ? 0.24 : st === 2 ? 0.05 : 0, st === 3 ? 0.3 : 0.45);
    }
  },
  wheat(b, st, r) {
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (let k = 0; k < (st === 0 ? 1 : 2); k++) {
      const x = i * 0.27 + (r() - 0.5) * 0.14, z = j * 0.27 + (r() - 0.5) * 0.14, lx = (r() - 0.5) * 0.3, lz = (r() - 0.5) * 0.3;
      if (st === 0) { sprout(b, x, z, 0.75, r); continue; }
      const h = [0, 0.26, 0.5, 0.66][st] * (0.85 + r() * 0.3), col = [0, 0x7ccf4f, 0xb9d24c, 0xe9b93a][st];
      b.cyl(col, 0.012, 0.02, h, x, 0, z, 4, lx, lz);
      if (st === 1) b.cone(0x9be05e, 0.03, 0.16, x + 0.03, h * 0.55, z, 4, lx + 0.5, lz);
      if (st >= 2) {
        const hx = x - Math.sin(lz) * h * 0.5, hz = z + Math.sin(lx) * h * 0.5;
        b.add(gIco(0), st === 3 ? 0xffd24a : 0xcfe06a, hx, h * 0.98, hz, lx, 0, lz, st === 3 ? 0.05 : 0.035, st === 3 ? 0.15 : 0.1, st === 3 ? 0.05 : 0.035);
        if (st === 3) b.cone(0xf6c443, 0.012, 0.14, x - Math.sin(lz) * h * 0.6, h * 1.08, z + Math.sin(lx) * h * 0.6, 4, lx, lz);
      }
    }
  },
  tomato(b, st, r) {
    if (st === 0) { for (const [x, z] of [[-0.15, 0], [0.15, 0.05], [0, -0.18]]) sprout(b, x, z, 1, r); return; }
    b.box(0xa9753f, 0.035, [0, 0.45, 0.72, 0.8][st], 0.035, 0.02, 0, 0.02);
    const blobs = st === 1 ? [[0, 0.2, 0, 0.19]] : st === 2 ? [[0, 0.2, 0, 0.26], [0.05, 0.46, 0, 0.2]] : [[0, 0.22, 0, 0.3], [0.04, 0.5, 0.02, 0.24], [-0.03, 0.72, 0, 0.15]];
    blobs.forEach(([x, y, z, rad], i) => b.ball(LEAF[(i + 2) % 4], rad, x, y, z, 0.95, 0, 1, 1, r() * 3));
    if (st >= 2) {
      const n = st === 2 ? 5 : 9, col = st === 2 ? 0xb7dc55 : 0xf0352b, rad = st === 2 ? 0.05 : 0.085;
      for (let i = 0; i < n; i++) { const a = (i / n) * 6.28 + 0.4, y = 0.16 + (i % 3) * 0.2 + r() * 0.05, R = (y > 0.5 ? 0.2 : 0.29) + r() * 0.02; b.ball(i % 4 === 3 && st === 3 ? 0xff7a2e : col, rad, Math.cos(a) * R, y, Math.sin(a) * R, 0.92, 1); }
    }
  },
  corn(b, st, r) {
    for (const [x0, z0] of [[-0.22, -0.2], [0.21, -0.22], [-0.2, 0.22], [0.23, 0.2]]) {
      const x = x0 + (r() - 0.5) * 0.05, z = z0 + (r() - 0.5) * 0.05;
      if (st === 0) { sprout(b, x, z, 1, r); continue; }
      const h = [0, 0.32, 0.66, 0.98][st] * (0.92 + r() * 0.16);
      b.cyl(0x6fbf45, 0.02, 0.032, h, x, 0, z, 5);
      const n = [0, 3, 5, 7][st];
      for (let i = 0; i < n; i++) { const a = i * 2.4 + r(), y = h * (0.25 + (0.7 * i) / n), L = 0.2 + st * 0.05; b.add(gCone(4), i % 2 ? 0x58b23f : 0x7fd053, x + Math.sin(a) * L * 0.42, y + L * 0.18, z + Math.cos(a) * L * 0.42, Math.cos(a) * 1.05, 0, -Math.sin(a) * 1.05, 0.045, L, 0.02); }
      if (st === 3) {
        const a = r() * 6.28;
        b.add(gIco(1), 0xffd83d, x + Math.sin(a) * 0.075, h * 0.52, z + Math.cos(a) * 0.075, Math.cos(a) * 0.35, 0, -Math.sin(a) * 0.35, 0.062, 0.16, 0.062);
        b.add(gCone(5), 0x9fd65c, x + Math.sin(a) * 0.05, h * 0.52 - 0.1, z + Math.cos(a) * 0.05, Math.PI + Math.cos(a) * 0.35, 0, -Math.sin(a) * 0.35, 0.075, 0.16, 0.075);
        b.cone(0xe6c36a, 0.03, 0.13, x, h, z, 5);
      } else if (st === 2) b.cone(0xb7d76a, 0.02, 0.08, x, h, z, 5);
    }
  },
  pumpkin(b, st, r) {
    if (st === 0) { for (const [x, z] of [[-0.12, 0.05], [0.14, -0.08]]) sprout(b, x, z, 1.1, r); return; }
    const leaves = [0, 4, 6, 6][st];
    for (let i = 0; i < leaves; i++) { const a = (i / leaves) * 6.28 + 0.5, R = 0.28 + (i % 2) * 0.1; b.cyl(i % 2 ? 0x4aa83e : 0x63c04c, 0.11 + st * 0.012, 0.09, 0.02, Math.cos(a) * R, 0.03 + (i % 3) * 0.025, Math.sin(a) * R, 6, 0.25 * Math.sin(a), 0.25 * Math.cos(a)); }
    b.add(gCyl(1, 1, 5), 0x4d9b3a, 0, 0.03, 0, 0, 0.6, Math.PI / 2, 0.016, 0.7, 0.016);
    b.add(gCyl(1, 1, 5), 0x4d9b3a, 0, 0.03, 0, 0, -0.9, Math.PI / 2, 0.016, 0.62, 0.016);
    if (st === 2) b.add(gSph(8, 5), 0x9cc24a, 0.04, 0.12, 0.03, 0, 0, 0, 0.15, 0.12, 0.15).cyl(0x5a8f3a, 0.018, 0.024, 0.06, 0.04, 0.22, 0.03, 5);
    if (st === 3) {
      b.add(gSph(8, 5), 0xff8d1a, 0.02, 0.24, 0, 0, 0.3, 0, 0.33, 0.25, 0.33).add(gSph(8, 5), 0xffa63d, 0.02, 0.3, 0, 0, 0.3, 0, 0.27, 0.2, 0.27);
      b.cyl(0x6b8f3a, 0.025, 0.04, 0.11, 0.02, 0.46, 0, 5, 0.2, 0.2);
      b.add(gSph(8, 5), 0xf57f17, -0.3, 0.1, 0.27, 0, 1, 0, 0.13, 0.1, 0.13).cyl(0x6b8f3a, 0.014, 0.02, 0.05, -0.3, 0.19, 0.27, 5);
    }
  },
  _generic(b, st, r) {
    if (st === 0) return sprout(b, 0, 0, 1.2, r);
    b.ball(LEAF[1], 0.12 + st * 0.07, 0, 0.12 + st * 0.07, 0, 0.9, 0);
    if (st === 3) for (let i = 0; i < 5; i++) b.ball(0xff5fa2, 0.06, Math.cos(i * 1.26) * 0.28, 0.3 + (i % 2) * 0.12, Math.sin(i * 1.26) * 0.28, 1, 0);
  },
};
const CROP_H = { carrot: [0.15, 0.25, 0.38, 0.58], wheat: [0.12, 0.3, 0.6, 0.82], tomato: [0.15, 0.45, 0.75, 0.9], corn: [0.15, 0.4, 0.75, 1.12], pumpkin: [0.15, 0.2, 0.3, 0.55], _generic: [0.15, 0.3, 0.45, 0.6] };
const cropGeoCache = new Map();
function cropGeo(crop, stage) {
  const kind = CROPS[crop] ? crop : '_generic', key = kind + stage;
  let g = cropGeoCache.get(key);
  if (!g) { const b = new B(); CROPS[kind](b, stage, rng(kind.length * 97 + stage * 13 + 5)); g = b.build(); cropGeoCache.set(key, g); }
  return g;
}

/* ---------- cảnh vật ---------- */
function roundedSquare(half, rad, seg) {
  const pts = [];
  for (let c = 0; c < 4; c++) { const cx = (c === 0 || c === 3 ? 1 : -1) * (half - rad), cz = (c < 2 ? 1 : -1) * (half - rad); for (let i = 0; i <= seg; i++) { const a = (c * Math.PI) / 2 + (i / seg) * (Math.PI / 2); pts.push([cx + Math.cos(a) * rad, cz + Math.sin(a) * rad]); } }
  return pts;
}
function buildIsland(half, r) {
  const b = new B(), pts = roundedSquare(half, 3.6, 6), N = pts.length;
  const GR = [0x86cf4e, 0x7cc647, 0x8fd657];
  for (let i = 0; i < N; i++) { const a = pts[i], c = pts[(i + 1) % N]; b.tri([0, 0, 0], [a[0], 0, a[1]], [c[0], 0, c[1]], GR[i % 3], [0, 1, 0]); }
  const ys = [0, -0.55, -1.5, -3.0, -4.8, -6.6], sc = [1, 1.0, 0.9, 0.72, 0.45, 0.12];
  const cols = [0x6fb83f, 0x8f6239, 0x7a4f2e, 0x65402a, 0x533524];
  const ring = ys.map((y, k) => pts.map(([x, z]) => { const n = k < 2 ? 1 : 1 + (r() - 0.5) * 0.22; return [x * sc[k] * n, y + (k > 1 ? (r() - 0.5) * 0.5 : 0), z * sc[k] * n]; }));
  for (let k = 0; k < ys.length - 1; k++) for (let i = 0; i < N; i++) {
    const j = (i + 1) % N, a = ring[k][i], c = ring[k][j], d = ring[k + 1][i], e = ring[k + 1][j], out = [a[0], -0.3, a[2]];
    const col = k > 0 && r() < 0.14 ? 0x8d8a86 : shade(cols[k], 0.92 + r() * 0.16);
    b.tri(a, c, d, col, out).tri(c, e, d, shade(col, 0.95), out);
  }
  const tip = [0, -7.6, 0], last = ring[ys.length - 1];
  for (let i = 0; i < N; i++) b.tri(last[i], last[(i + 1) % N], tip, 0x4a2f20, [last[i][0], -1, last[i][2]]);
  return b.build();
}
function tree(b, r, s = 1) {
  const h = 0.9 + r() * 0.5;
  b.cyl(0x8a5a32, 0.11 * s, 0.17 * s, h * s, 0, 0, 0, 6);
  const g = [0x3f9e3d, 0x4fb548, 0x63c653];
  b.ball(g[0], 0.75 * s, 0, (h + 0.45) * s, 0, 0.9, 1, 1, 1, r() * 3);
  b.ball(g[1], 0.58 * s, 0.28 * s, (h + 0.95) * s, 0.12 * s, 0.9, 1, 1, 1, r() * 3);
  b.ball(g[2], 0.42 * s, -0.12 * s, (h + 1.4) * s, -0.08 * s, 0.9, 1, 1, 1, r() * 3);
}
function pine(b, r, s = 1) {
  b.cyl(0x7a4f2e, 0.09 * s, 0.13 * s, 0.5 * s, 0, 0, 0, 6);
  [[0.75, 0.9, 0.4, 0x2f8a45], [0.58, 0.8, 0.95, 0x379a4c], [0.4, 0.7, 1.45, 0x44ab55]].forEach(([rad, h, y, c]) => b.cone(c, rad * s, h * s, 0, y * s, 0, 7));
}
function palm(b, r, s = 1) { // cây dừa: thân cong, tán lá rủ
  let x = 0, y = 0; const lean = 0.16;
  for (let i = 0; i < 6; i++) { b.cyl(i % 2 ? 0xa9825a : 0x97714c, 0.085 * s, 0.1 * s, 0.42 * s, x * s, y * s, 0, 6, 0, -lean * i * 0.5); x += Math.sin(lean * i * 0.5) * 0.4; y += 0.39; }
  for (let i = 0; i < 8; i++) { const a = (i / 8) * 6.28 + 0.2, L = 1.15 * s; b.add(gCone(4), i % 2 ? 0x3fa447 : 0x58bd55, x * s + Math.sin(a) * L * 0.42, y * s - 0.12 * s, Math.cos(a) * L * 0.42, Math.cos(a) * 1.9, 0, -Math.sin(a) * 1.9, 0.17 * s, L, 0.04 * s); }
  for (let i = 0; i < 3; i++) b.ball(0x7a5a34, 0.1 * s, x * s + Math.cos(i * 2.1) * 0.12 * s, y * s - 0.12 * s, Math.sin(i * 2.1) * 0.12 * s, 1, 1);
}
function house(b) { // nhà kho mái ngói
  b.box(0xb9b3a7, 2.8, 0.18, 2.2, 0, 0, 0);
  b.box(0xfbe6b5, 2.5, 1.45, 1.9, 0, 0.18, 0);
  b.box(0xe9cf96, 2.52, 0.14, 1.92, 0, 0.18, 0);
  b.prism(0xd65a3f, 2.95, 1.3, 1.05, 0, 1.6, 0);
  b.box(0xb84a33, 3.0, 0.08, 0.14, 0, 2.6, 0);
  b.box(0xb84a33, 2.98, 0.07, 0.12, 0, 1.6, 1.28).box(0xb84a33, 2.98, 0.07, 0.12, 0, 1.6, -1.28);
  b.box(0x8a5a32, 0.62, 0.98, 0.08, -0.45, 0.18, 0.96).box(0x6e4526, 0.5, 0.86, 0.1, -0.45, 0.2, 0.97).ball(0xffd54a, 0.04, -0.28, 0.62, 1.03);
  b.box(0xffffff, 0.66, 0.6, 0.08, 0.6, 0.72, 0.96).box(0x8fd3f4, 0.54, 0.48, 0.1, 0.6, 0.78, 0.97).box(0xffffff, 0.05, 0.5, 0.12, 0.6, 0.77, 0.97).box(0xffffff, 0.54, 0.05, 0.12, 0.6, 0.99, 0.97);
  b.box(0xff7a59, 0.7, 0.1, 0.16, 0.6, 0.6, 1.04);
  for (let i = 0; i < 4; i++) b.ball([0xff5f7a, 0xffd54a, 0xff8fb1, 0xffffff][i], 0.06, 0.38 + i * 0.15, 0.74, 1.06, 1, 0);
  b.box(0xffffff, 0.08, 0.6, 0.6, 1.26, 0.72, 0).box(0x8fd3f4, 0.1, 0.48, 0.48, 1.26, 0.78, 0);
  b.box(0x9a8f84, 0.34, 0.75, 0.34, 0.75, 2.05, -0.45).box(0x7f756b, 0.42, 0.1, 0.42, 0.75, 2.8, -0.45);
  b.box(0xcbb189, 0.9, 0.1, 0.5, -0.45, 0.02, 1.3);
  b.cyl(0x9a6a3a, 0.26, 0.24, 0.5, -1.55, 0.02, 0.75, 8).cyl(0x6e4526, 0.27, 0.27, 0.05, -1.55, 0.2, 0.75, 8);
  b.box(0xc9a15a, 0.5, 0.34, 0.5, 1.75, 0.02, 0.7, 0.3).box(0xd8b36a, 0.42, 0.3, 0.42, 1.72, 0.36, 0.72, 0.8);
}
function silo(b) { // kho thóc của làng
  b.cyl(0xb9b3a7, 1.02, 1.08, 0.2, 0, 0, 0, 10);
  b.cyl(0xf3e2b8, 0.92, 0.92, 2.1, 0, 0.2, 0, 10);
  for (const y of [0.75, 1.35, 1.95]) b.cyl(0xcfa75e, 0.95, 0.95, 0.09, 0, y, 0, 10);
  b.cone(0xd65a3f, 1.2, 0.95, 0, 2.3, 0, 10).cyl(0xb84a33, 1.24, 1.24, 0.07, 0, 2.28, 0, 10);
  b.ball(0xffd54a, 0.1, 0, 3.3, 0, 1, 0);
  b.box(0x8a5a32, 0.5, 0.78, 0.1, 0, 0.2, 0.9).box(0x6e4526, 0.4, 0.68, 0.12, 0, 0.22, 0.91);
  b.box(0x8a5a32, 0.08, 1.9, 0.08, 0.5, 0.2, 0.84).box(0x8a5a32, 0.08, 1.9, 0.08, 0.78, 0.2, 0.62);
  for (let i = 0; i < 6; i++) b.box(0xa9753f, 0.36, 0.05, 0.06, 0.64, 0.45 + i * 0.3, 0.74, 0.66);
}
function stall(b) { // quầy hạt giống
  for (const [x, z] of [[-0.95, -0.55], [0.95, -0.55], [-0.95, 0.55], [0.95, 0.55]]) b.box(0x9a6a3a, 0.1, z > 0 ? 1.5 : 1.75, 0.1, x, 0, z);
  b.box(0xc48a4a, 2.1, 0.7, 0.75, 0, 0, 0.3).box(0xe0a964, 2.2, 0.08, 0.9, 0, 0.7, 0.3);
  for (let i = 0; i < 7; i++) b.add(gBox(), i % 2 ? 0xffffff : 0xf0513c, -0.99 + i * 0.33, 1.7, 0.05, 0.22, 0, 0, 0.33, 0.07, 1.55);
  for (let i = 0; i < 7; i++) b.box(i % 2 ? 0xffffff : 0xf0513c, 0.33, 0.18, 0.05, -0.99 + i * 0.33, 1.35, 0.8);
  const veg = [0xff8a1f, 0xf0352b, 0xffd83d, 0x63c04c];
  for (let k = 0; k < 4; k++) { const x = -0.78 + k * 0.52; b.box(0x8a5a32, 0.42, 0.14, 0.42, x, 0.78, 0.32); for (let i = 0; i < 4; i++) b.ball(veg[k], 0.09, x + (i % 2 ? 0.09 : -0.09), 0.95, 0.32 + (i < 2 ? 0.09 : -0.09), 1, 0); }
  b.box(0xf6e3b4, 0.5, 0.5, 0.6, -1.5, 0, 0.3, 0.2).box(0xe9cf96, 0.45, 0.4, 0.5, 1.5, 0, 0.5, -0.3);
  for (let i = 0; i < 3; i++) b.ball(0x63c04c, 0.11, 1.42 + i * 0.1, 0.45, 0.45 + (i % 2) * 0.1, 1, 0);
}
function signpost(b) { // biển "mở thêm đất"
  b.box(0x8a5a32, 0.1, 1.0, 0.1, 0, 0, 0);
  b.box(0xf3d08a, 0.9, 0.6, 0.08, 0, 0.75, 0.06).box(0xc9973f, 0.98, 0.06, 0.1, 0, 1.33, 0.06).box(0xc9973f, 0.98, 0.06, 0.1, 0, 0.71, 0.06);
  b.box(0x3fae3f, 0.4, 0.11, 0.06, 0, 1.0, 0.11).box(0x3fae3f, 0.11, 0.4, 0.06, 0, 0.855, 0.11);
}
function scarecrow(b) {
  b.box(0x9a6a3a, 0.07, 1.25, 0.07, 0, 0, 0).box(0x9a6a3a, 0.95, 0.06, 0.06, 0, 0.85, 0);
  b.box(0x4f8fe0, 0.42, 0.48, 0.2, 0, 0.5, 0).box(0x3f79c9, 0.3, 0.14, 0.16, -0.36, 0.8, 0).box(0x3f79c9, 0.3, 0.14, 0.16, 0.36, 0.8, 0);
  b.ball(0xf2d6a0, 0.17, 0, 1.16, 0, 1, 1).ball(0x333333, 0.025, -0.06, 1.19, 0.15).ball(0x333333, 0.025, 0.06, 1.19, 0.15);
  b.cone(0xf0d078, 0.36, 0.2, 0, 1.27, 0, 10);
  b.ball(0xe6b93c, 0.07, -0.5, 0.86, 0, 1, 0).ball(0xe6b93c, 0.07, 0.5, 0.86, 0, 1, 0);
}
function buffalo(b) { // chú trâu nằm nghỉ bên ao
  b.ball(0x5b5863, 0.62, 0, 0.55, 0, 0.72, 1, 1.35, 0.85);
  b.ball(0x66636f, 0.33, 0.95, 0.78, 0, 0.9, 1, 1.15, 0.9).box(0x77737f, 0.28, 0.2, 0.3, 1.22, 0.6, 0);
  b.ball(0x222222, 0.035, 1.08, 0.9, 0.24).ball(0x222222, 0.035, 1.08, 0.9, -0.24);
  for (const s of [1, -1]) { b.add(gCone(5), 0xe8dcc0, 0.82, 1.02, s * 0.36, s * 1.2, 0, 0, 0.06, 0.42, 0.06); b.add(gCone(5), 0xe8dcc0, 0.76, 1.2, s * 0.52, s * 0.4, 0, 0.3, 0.045, 0.26, 0.045); b.ball(0x504d58, 0.09, 0.78, 0.9, s * 0.27, 0.6, 0); }
  for (const [x, z] of [[0.45, 0.3], [0.45, -0.3], [-0.5, 0.3], [-0.5, -0.3]]) b.cyl(0x4a4752, 0.1, 0.085, 0.4, x, 0, z, 6);
  b.add(gCyl(0.4, 1, 5), 0x4a4752, -0.88, 0.5, 0, 0, 0, -0.5, 0.035, 0.5, 0.035).ball(0x2f2d35, 0.06, -1.0, 0.27, 0);
}
function buildProps(r) { // mọi thứ đứng yên gom vào 1 mesh
  const b = new B();
  // đường mòn từ nhà kho xuống ruộng
  for (let i = 0; i < 7; i++) b.cyl(i % 2 ? 0xe7cf9c : 0xdcc189, 0.34 + r() * 0.1, 0.34, 0.03, -3.45 - i * 0.36 + (r() - 0.5) * 0.2, 0.005, -3.45 - i * 0.36 + (r() - 0.5) * 0.2, 7);
  // ao làng
  b.group(-6.2, 0, 3.6, 0.3, 1, (g) => {
    g.cyl(0xe2cf9a, 1.85, 1.9, 0.05, 0, 0, 0, 11).cyl(0xd4bd82, 1.2, 1.25, 0.05, 1.3, 0, 0.7, 9);
    for (let i = 0; i < 9; i++) { const a = i * 0.7 + r(); g.ball(i % 3 ? 0x9a9690 : 0xb4b0a8, 0.16 + r() * 0.14, Math.cos(a) * 1.85, 0.08, Math.sin(a) * 1.85, 0.7, 0, 1, 1, r() * 3); }
    for (let i = 0; i < 5; i++) { const a = 2.4 + i * 0.28; g.cyl(0x6fa83f, 0.015, 0.02, 0.55 + r() * 0.3, Math.cos(a) * 1.5, 0, Math.sin(a) * 1.5, 4).cyl(0x7a4f2e, 0.035, 0.035, 0.16, Math.cos(a) * 1.5, 0.5 + r() * 0.2, Math.sin(a) * 1.5, 5); }
  });
  b.group(-4.6, 0, 5.6, 2.5, 0.8, buffalo);
  b.group(6.3, 0, 2.2, 0.55, 1, scarecrow);
  // cuộn rơm, thùng gỗ
  b.add(gCyl(1, 1, 10), 0xe9c85a, 6.3, 0.45, -6.2, Math.PI / 2, 0.5, 0, 0.45, 0.7, 0.45).add(gCyl(1, 1, 10), 0xf1d572, 7.1, 0.45, -5.2, Math.PI / 2, 1.3, 0, 0.45, 0.7, 0.45).add(gCyl(1, 1, 10), 0xe2bd4c, 6.75, 1.15, -5.75, Math.PI / 2, 0.9, 0, 0.4, 0.65, 0.4);
  // hàng rào viền đảo + bụi cỏ + hoa + đá
  const FL = [0xff5f7a, 0xffd54a, 0xffffff, 0xff9ad1, 0xb98cff];
  for (let i = 0; i < 150; i++) {
    const x = (r() - 0.5) * 16.6, z = (r() - 0.5) * 16.6;
    if (Math.abs(x) < 4.6 && Math.abs(z) < 4.6) continue;
    if (Math.abs(x) + Math.abs(z) > 14.3) continue;
    if ((x < -3 && z < -3 && x > -8 && z > -8) || Math.hypot(x + 6.2, z - 3.6) < 2.4) continue;
    const k = r();
    if (k < 0.5) { for (let j = 0; j < 3; j++) b.cone(j % 2 ? 0x5fb83f : 0x9be05e, 0.05, 0.16 + r() * 0.12, x + (j - 1) * 0.07, 0, z + (r() - 0.5) * 0.08, 4, (r() - 0.5) * 0.5, (r() - 0.5) * 0.5); }
    else if (k < 0.85) { b.cyl(0x5fb83f, 0.012, 0.012, 0.16, x, 0, z, 4).ball(FL[i % 5], 0.06, x, 0.2, z, 0.8, 0).ball(0xffe27a, 0.03, x, 0.23, z, 1, 0); }
    else b.ball(r() < 0.5 ? 0x9a9690 : 0xb4b0a8, 0.14 + r() * 0.16, x, 0.06, z, 0.65, 0, 1, 1, r() * 3);
  }
  // mảng cỏ đậm nhạt cho mặt đất bớt phẳng
  for (let i = 0; i < 26; i++) { const x = (r() - 0.5) * 15, z = (r() - 0.5) * 15; if (Math.abs(x) + Math.abs(z) > 13) continue; b.cyl(i % 2 ? 0x79c244 : 0x93da5c, 0.6 + r() * 0.9, 0.6, 0.012, x, 0.002, z, 7); }
  // luống hoa trước nhà
  for (let i = 0; i < 6; i++) b.ball(0x4aa83e, 0.2, 6.9 - i * 0.05, 0.14, 6.2 - i * 0.42, 0.8, 0).ball(FL[i % 5], 0.08, 6.9 - i * 0.05, 0.32, 6.2 - i * 0.42, 1, 0);
  return b.build();
}
function buildField(cols, rows) { // nền ruộng + hàng rào quanh ruộng
  const b = new B(), w = cols * P + 0.5, d = rows * P + 0.5, hx = w / 2 + 0.22, hz = d / 2 + 0.22;
  b.box(0xb98d5c, w + 0.5, 0.05, d + 0.5, 0, 0, 0).box(0xa97b4d, w, 0.03, d, 0, 0.05, 0);
  const post = (x, z) => { b.box(0xf4ead6, 0.13, 0.62, 0.13, x, 0.03, z); b.box(0xdccfb4, 0.17, 0.05, 0.17, x, 0.65, z); };
  const side = (x0, z0, x1, z1, gate) => {
    const len = Math.hypot(x1 - x0, z1 - z0), n = Math.max(2, Math.round(len / 1.1));
    for (let i = 0; i < n; i++) {
      const t0 = i / n, t1 = (i + 1) / n, ax = x0 + (x1 - x0) * t0, az = z0 + (z1 - z0) * t0, bx = x0 + (x1 - x0) * t1, bz = z0 + (z1 - z0) * t1;
      post(ax, az);
      if (gate && i === Math.floor(n / 2)) continue;
      const along = Math.abs(x1 - x0) > Math.abs(z1 - z0);
      for (const y of [0.25, 0.47]) b.box(0xfff6e2, along ? len / n : 0.06, 0.08, along ? 0.06 : len / n, (ax + bx) / 2, y, (az + bz) / 2);
    }
  };
  side(-hx, -hz, hx, -hz); side(hx, -hz, hx, hz, true); side(hx, hz, -hx, hz, true); side(-hx, hz, -hx, -hz);
  return b.build();
}
function buildTile() { // luống đất; màu thật do instanceColor quyết định (khô / ướt)
  const b = new B();
  b.box(0xb5b5b5, 1.04, 0.1, 1.04, 0, 0.03, 0).box(0xe0e0e0, 0.96, 0.09, 0.96, 0, 0.1, 0);
  for (let i = -2; i <= 2; i++) b.add(gCyl(1, 1, 5), 0xffffff, i * 0.19, 0.17, 0, Math.PI / 2, 0, 0, 0.07, 0.9, 0.045);
  return b.build();
}
function buildCloud(r) {
  const b = new B(); const n = 4 + Math.floor(r() * 3);
  for (let i = 0; i < n; i++) b.ball(0xffffff, 0.7 + r() * 0.6, (i - n / 2) * 0.85, r() * 0.3, (r() - 0.5) * 0.8, 0.62, 1, 1.15, 1, r() * 3);
  b.ball(0xffffff, 1.0, 0, 0.5, 0, 0.7, 1);
  return b.build();
}
function buildIslet(r) {
  const b = new B(); const N = 7, R = 1.6;
  const top = []; for (let i = 0; i < N; i++) { const a = (i / N) * 6.28; top.push([Math.cos(a) * R * (0.85 + r() * 0.3), 0, Math.sin(a) * R * (0.85 + r() * 0.3)]); }
  for (let i = 0; i < N; i++) { const a = top[i], c = top[(i + 1) % N]; b.tri([0, 0, 0], a, c, i % 2 ? 0x86cf4e : 0x7cc647, [0, 1, 0]); b.tri(a, c, [0, -2.4, 0], shade(0x7a4f2e, 0.85 + r() * 0.3), [a[0], -0.4, a[2]]); }
  b.group(0.2, 0, -0.1, r() * 6, 0.75, (g) => (r() < 0.5 ? tree(g, r) : pine(g, r)));
  b.ball(0x9a9690, 0.22, -0.7, 0.08, 0.5, 0.7, 0);
  return b.build();
}

/* ---------- khởi tạo ---------- */
function start(canvas, labelBox) {
  let renderer;
  { const probe = document.createElement('canvas'); if (!window.WebGLRenderingContext || !(probe.getContext('webgl2') || probe.getContext('webgl'))) return null; }
  try { renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance', alpha: false }); } catch (e) { return null; }
  if (!renderer.getContext()) return null;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  const QUALITY = [{ dpr: 2, shadow: true }, { dpr: 1.5, shadow: true }, { dpr: 1, shadow: true }, { dpr: 1, shadow: false }];
  let quality = (navigator.hardwareConcurrency || 4) <= 4 && Math.min(innerWidth, innerHeight) < 500 ? 1 : 0;

  const scene = new THREE.Scene();
  { // bầu trời: dải màu dựng bằng canvas
    const c = document.createElement('canvas'); c.width = 4; c.height = 256; const g = c.getContext('2d'); const gr = g.createLinearGradient(0, 0, 0, 256);
    gr.addColorStop(0, '#3fa9f0'); gr.addColorStop(0.45, '#8fd4fb'); gr.addColorStop(0.8, '#d9f3ff'); gr.addColorStop(1, '#fff3d6'); g.fillStyle = gr; g.fillRect(0, 0, 4, 256);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; scene.background = t;
  }
  scene.fog = new THREE.Fog(0xcfeeff, 70, 150);
  const cam = new THREE.PerspectiveCamera(26, 1, 4, 260);
  scene.add(new THREE.HemisphereLight(0xdff2ff, 0x8fb565, 1.2));
  const sun = new THREE.DirectionalLight(0xfff0d0, 2.7);
  sun.position.set(-9, 17, 4); sun.castShadow = true; sun.shadow.mapSize.set(1024, 1024);
  Object.assign(sun.shadow.camera, { left: -13, right: 13, top: 13, bottom: -13, near: 2, far: 45 }); sun.shadow.bias = -0.0006; sun.shadow.normalBias = 0.035;
  scene.add(sun);

  const MAT = new THREE.MeshLambertMaterial({ vertexColors: true });
  const r = rng(20261215);
  const mesh = (g, cast = true, recv = true, mat = MAT) => { const m = new THREE.Mesh(g, mat); m.castShadow = cast; m.receiveShadow = recv; return m; };
  const world = new THREE.Group(); scene.add(world);
  world.add(mesh(buildIsland(9, r), false, true));
  world.add(mesh(buildProps(r)));

  // ao nước
  const water = new THREE.Mesh(new THREE.CylinderGeometry(1.6, 1.6, 0.04, 11), new THREE.MeshLambertMaterial({ color: 0x4fc3f7, transparent: true, opacity: 0.88, emissive: 0x0b4f7a, emissiveIntensity: 0.25 }));
  water.position.set(-6.2, 0.05, 3.6); water.receiveShadow = true; world.add(water);
  { const b = new B(); for (const [x, z, s] of [[0.5, 0.4, 1], [-0.6, -0.3, 0.8], [0.1, -0.8, 0.7]]) { b.cyl(0x3fae3f, 0.22 * s, 0.22 * s, 0.02, x, 0, z, 7); } b.ball(0xff8fb1, 0.09, 0.5, 0.06, 0.4, 0.8, 0).ball(0xffffff, 0.07, -0.6, 0.05, -0.3, 0.8, 0); const m = mesh(b.build(), false, false); m.position.set(-6.2, 0.07, 3.6); world.add(m); }

  // cây cối (tách riêng để đung đưa theo gió)
  const trees = [];
  const TREES = [[-7.4, -3.2, 0, 1.25], [-3.0, -7.5, 0, 1.2], [-7.6, -7.0, 1, 1.5], [-1.2, -8.0, 1, 1.25], [-8.0, -0.6, 1, 1.15], [2.6, -7.6, 0, 1.05], [3.4, 7.9, 2, 1.05], [-7.7, 6.4, 2, 1.15], [-8.1, 1.4, 0, 0.95], [5.0, -7.9, 1, 1.0], [0.6, -7.2, 0, 0.9], [7.7, -1.6, 0, 0.85]];
  for (const [x, z, kind, s] of TREES) { const b = new B(); [tree, pine, palm][kind](b, r, s); const m = mesh(b.build()); m.position.set(x, 0, z); m.rotation.y = r() * 6.28; m.userData.ph = r() * 6.28; m.userData.amp = kind === 2 ? 0.035 : 0.018; world.add(m); trees.push(m); }

  // công trình chạm được
  const props = {}; const hitMat = new THREE.MeshBasicMaterial({ visible: false }); const hits = [];
  const addProp = (name, build, x, z, ry, box, labelY) => {
    const b = new B(); build(b); const m = mesh(b.build()); m.position.set(x, 0, z); m.rotation.y = ry; world.add(m);
    const h = new THREE.Mesh(new THREE.BoxGeometry(box[0], box[1], box[2]), hitMat); h.position.set(0, box[1] / 2, 0); h.userData.prop = name; m.add(h); hits.push(h);
    props[name] = { mesh: m, labelY, el: null, pop: -9 };
  };
  addProp('barn', house, -6.0, -6.0, BASE_AZ, [2.9, 2.7, 2.4], 3.15);
  addProp('silo', silo, -6.3, -1.3, BASE_AZ + 0.2, [2.2, 3.3, 2.2], 3.75);
  addProp('shop', stall, -1.2, -6.2, BASE_AZ - 0.25, [2.6, 1.9, 1.7], 2.3);
  addProp('expand', signpost, 0, 0, BASE_AZ, [1.1, 1.5, 0.6], 1.75);
  const grain = mesh((() => { const b = new B(); b.cone(0xf2c744, 0.75, 0.8, 0, 0, 0, 9).cone(0xffdb5c, 0.45, 0.5, 0.15, 0.25, 0.2, 8); return b.build(); })());
  grain.position.set(-4.75, 0, -0.75); world.add(grain);

  // mây + đảo nhỏ trôi xa
  const clouds = [];
  for (let i = 0; i < 9; i++) { const m = mesh(buildCloud(r), false, false, new THREE.MeshLambertMaterial({ vertexColors: true, emissive: 0xffffff, emissiveIntensity: 0.28 })); m.position.set(-34 + r() * 60, -9 + r() * 7 + (i < 3 ? 13 : 0), -34 + r() * 36 - (i < 3 ? 6 : 0)); m.scale.setScalar(1.2 + r() * 1.6); m.userData.v = 0.12 + r() * 0.2; scene.add(m); clouds.push(m); }
  const islets = [];
  for (const [x, y, z, s] of [[-17, -3.5, -9, 1.4], [-6, -5, -20, 1.1], [15, -6, -15, 1.3]]) { const m = mesh(buildIslet(r), true, false); m.position.set(x, y, z); m.scale.setScalar(s); m.userData.y = y; m.userData.ph = r() * 6; scene.add(m); islets.push(m); }

  // ruộng
  const MAXP = 36;
  const tileMat = new THREE.MeshLambertMaterial({ vertexColors: true });
  const tiles = new THREE.InstancedMesh(buildTile(), tileMat, MAXP); tiles.receiveShadow = true; tiles.castShadow = false; tiles.count = 0; world.add(tiles);
  const DRY = new THREE.Color(0x9a643c), WET = new THREE.Color(0x5f3b24);
  let fieldMesh = null, L = { cols: 0, rows: 0, n: 0 };
  const plotV = []; for (let i = 0; i < MAXP; i++) plotV.push({ mesh: null, crop: null, stage: -1, pop: -9, ph: r() * 6.28, ready: false, wet: false, h: 0, shake: -9 });
  const cropLayer = new THREE.Group(); world.add(cropLayer);
  const tilePos = (i) => [((i % L.cols) - (L.cols - 1) / 2) * P, (Math.floor(i / L.cols) - (L.rows - 1) / 2) * P];

  // con trỏ ô đang chọn + dấu báo chín
  const cursor = new THREE.Mesh((() => { const b = new B(); for (const [w, d, x, z] of [[1.1, 0.07, 0, 0.52], [1.1, 0.07, 0, -0.52], [0.07, 1.1, 0.52, 0], [0.07, 1.1, -0.52, 0]]) b.box(0xffffff, w, 0.05, d, x, 0, z); return b.build(); })(), new THREE.MeshBasicMaterial({ color: 0xfff7c2, transparent: true, opacity: 0.95 }));
  cursor.visible = false; world.add(cursor); let cursorFade = -9, hoverIdx = -1, lastTap = -1;
  const markers = new THREE.InstancedMesh(new THREE.OctahedronGeometry(0.13, 0), new THREE.MeshBasicMaterial({ color: 0xffffff }), MAXP); markers.count = 0; world.add(markers);
  markers.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(MAXP * 3).fill(1), 3);
  const GOLD = new THREE.Color(0xffd23d), BLUE = new THREE.Color(0x4fc3f7);

  // hạt hiệu ứng (bụi đất, giọt nước, sao, khói bếp)
  const NP = 220; const parts = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 0), new THREE.MeshBasicMaterial({ color: 0xffffff }), NP); parts.frustumCulled = false; world.add(parts);
  parts.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(NP * 3).fill(1), 3);
  const pp = []; for (let i = 0; i < NP; i++) { pp.push({ life: 0, max: 1, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, g: 0, s: 0.1 }); _m.makeScale(0, 0, 0); parts.setMatrixAt(i, _m); }
  let pNext = 0, pActive = 0;
  const spawn = (n, x, y, z, o) => {
    for (let k = 0; k < n; k++) {
      const q = pp[pNext]; const a = Math.random() * 6.28, sp = (o.speed || 1) * (0.5 + Math.random() * 0.7);
      q.x = x + (Math.random() - 0.5) * (o.spread || 0); q.y = y + Math.random() * (o.spreadY || 0); q.z = z + (Math.random() - 0.5) * (o.spread || 0);
      q.vx = Math.cos(a) * sp; q.vz = Math.sin(a) * sp; q.vy = (o.up || 0) * (0.6 + Math.random() * 0.8); q.g = o.g == null ? 6 : o.g; q.s = (o.size || 0.07) * (0.7 + Math.random() * 0.6); q.max = q.life = (o.life || 0.7) * (0.7 + Math.random() * 0.6);
      _c.set(Array.isArray(o.color) ? o.color[k % o.color.length] : o.color); parts.setColorAt(pNext, _c); pNext = (pNext + 1) % NP;
    }
    parts.instanceColor.needsUpdate = true;
  };
  const tweens = []; const tween = (dur, fn, done) => tweens.push({ t0: clock, dur, fn, done });

  /* ---------- trạng thái ---------- */
  let clock = 0, mode = 'title', farm = { plots: [], off: 0, view: 'title', canExpand: false }, labelsDirty = true, lastTick = 0;
  const api = { onTile: null, onProp: null };
  const view = { az: 0, el: 0.66, zoom: 1, tx: 0, tz: 0, W: 1, H: 1, inset: { t: 0, r: 0, b: 0, l: 0 }, cur: { t: 0, r: 0, b: 0, l: 0 }, dist: 40, curDist: 0 };
  const stageOf = (c, t) => { if (t >= c.readyAt) return 3; const k = (t - c.plantedAt) / Math.max(1, c.readyAt - c.plantedAt); return k < 0.3 ? 0 : k < 0.65 ? 1 : 2; };
  let fmt = (ms) => { const s = Math.ceil(ms / 1000); return s >= 60 ? Math.floor(s / 60) + 'm' + String(s % 60).padStart(2, '0') : s + 's'; }; // game.js thay bằng bản theo ngôn ngữ

  // nhãn HTML nổi trên cảnh 3D
  const timerEls = []; const propEls = {};
  if (labelBox) {
    for (let i = 0; i < MAXP; i++) { const d = document.createElement('div'); d.className = 'tl'; d.hidden = true; labelBox.appendChild(d); timerEls.push(d); }
    for (const name of Object.keys(props)) { const bt = document.createElement('button'); bt.type = 'button'; bt.className = 'pl pl-' + name; bt.hidden = true; bt.addEventListener('click', () => tapProp(name)); labelBox.appendChild(bt); propEls[name] = bt; }
  }
  const place = (el, x, y, z, ui) => { // ui: nhãn công trình – né vùng HUD và không tràn mép
    _p.set(x, y, z).project(cam);
    let sx = ((_p.x + 1) / 2) * view.W, sy = ((1 - _p.y) / 2) * view.H;
    let off = _p.z > 1 || Math.abs(_p.x) > 1.15 || Math.abs(_p.y) > 1.15;
    if (ui && !off) { const hw = (el._w || (el._w = el.offsetWidth)) / 2 + 6, i = view.cur; off = sy < 44 || (sy < i.t + 30 && (sx < 250 || sx > view.W - i.r - 260)) || sy > view.H - i.b - 4 || sx < -10 || sx > view.W - i.r + 10; sx = Math.max(hw, Math.min(view.W - i.r - hw, sx)); }
    el.classList.toggle('off', off); if (!off) el.style.transform = `translate(${sx.toFixed(1)}px,${sy.toFixed(1)}px) translate(-50%,-100%)`;
  };

  function relayout(n) {
    const cols = n <= 9 ? 3 : n <= 16 ? 4 : n <= 25 ? 5 : 6, rows = Math.max(1, Math.ceil(n / cols));
    if (cols === L.cols && rows === L.rows && n === L.n) return false;
    const dimChanged = cols !== L.cols || rows !== L.rows; L = { cols, rows, n };
    if (dimChanged) {
      if (fieldMesh) { world.remove(fieldMesh); fieldMesh.geometry.dispose(); }
      fieldMesh = mesh(buildField(cols, rows)); world.add(fieldMesh);
      const hx = (cols * P) / 2 + 0.95, hz = (rows * P) / 2 + 0.95; props.expand.mesh.position.set(hx + 0.3, 0, -hz - 0.3);
      fit();
    }
    tiles.count = n;
    for (let i = 0; i < n; i++) { const [x, z] = tilePos(i); _m.makeTranslation(x, 0, z); tiles.setMatrixAt(i, _m); tiles.setColorAt(i, plotV[i].wet ? WET : DRY); const v = plotV[i]; if (v.mesh) v.mesh.position.set(x, TILE_TOP - 0.02, z); }
    tiles.instanceMatrix.needsUpdate = true; if (tiles.instanceColor) tiles.instanceColor.needsUpdate = true;
    return true;
  }
  function refresh(animate) { // đồng bộ mesh cây theo dữ liệu
    const t = Date.now() + farm.off, n = farm.plots.length; let colorDirty = false;
    for (let i = 0; i < MAXP; i++) {
      const v = plotV[i], c = i < n ? farm.plots[i] : null;
      const crop = c ? c.crop : null, st = c ? stageOf(c, t) : -1, wet = !!(c && c.watered);
      if (crop !== v.crop || st !== v.stage) {
        if (!c) { if (v.mesh) v.mesh.visible = false; }
        else {
          if (!v.mesh) { v.mesh = mesh(cropGeo(crop, st), true, false); cropLayer.add(v.mesh); }
          v.mesh.geometry = cropGeo(crop, st); v.mesh.visible = true; const [x, z] = tilePos(i); v.mesh.position.set(x, TILE_TOP - 0.02, z); v.mesh.rotation.y = (i * 1.7) % 0.5 - 0.25;
          v.h = (CROP_H[crop] || CROP_H._generic)[st];
          if (animate) { v.pop = clock; if (v.crop === crop && st === 3) spawn(8, x, TILE_TOP + v.h, z, { color: [0xffe27a, 0xffffff], speed: 0.9, up: 1.6, g: 3, size: 0.06, life: 0.7 }); }
        }
        v.crop = crop; v.stage = st; v.ready = st === 3;
      }
      if (wet !== v.wet) { v.wet = wet; if (i < tiles.count) { tiles.setColorAt(i, wet ? WET : DRY); colorDirty = true; } }
    }
    if (colorDirty && tiles.instanceColor) tiles.instanceColor.needsUpdate = true;
    labelsDirty = true;
  }
  function updateLabels() {
    labelsDirty = false; if (!labelBox) return;
    const t = Date.now() + farm.off, game = mode === 'game', dense = L.n > 16;
    const pitchPx = (P * view.H) / (2 * view.curDist * view.zoom * Math.tan(THREE.MathUtils.degToRad(cam.fov / 2))), compact = pitchPx < 50; // ô quá nhỏ: chỉ hiện đồng hồ sắp chín
    for (let i = 0; i < MAXP; i++) {
      const el = timerEls[i], c = i < farm.plots.length ? farm.plots[i] : null;
      if (!game || !c || t >= c.readyAt || (compact && c.readyAt - t > 60000 && i !== lastTap)) { if (!el.hidden) el.hidden = true; continue; }
      const txt = (c.watered ? '💧' : '') + fmt(c.readyAt - t); if (el.textContent !== txt) el.textContent = txt;
      el.hidden = false; el.classList.toggle('sm', dense); const [x, z] = tilePos(i); place(el, x, TILE_TOP + plotV[i].h + 0.32, z);
    }
    for (const [name, pr] of Object.entries(props)) {
      const el = propEls[name]; const show = game && pr.mesh.visible && !!el.textContent && (farm.view === 'own');
      el.hidden = !show; if (show) place(el, pr.mesh.position.x, pr.labelY, pr.mesh.position.z, true);
    }
  }

  /* ---------- camera ---------- */
  function fit() {
    const tanV = Math.tan(THREE.MathUtils.degToRad(cam.fov / 2)), i = view.inset;
    const uw = Math.max(120, view.W - i.l - i.r), uh = Math.max(120, view.H - i.t - i.b);
    const half = (Math.hypot(L.cols || 3, L.rows || 3) * P) / 2;
    const need = (R) => Math.max(R / (tanV * (uw / view.H)), (R * Math.sin(view.el) + 1.5) / (tanV * (uh / view.H)));
    // luôn thấy trọn ruộng; nếu còn chỗ thì lùi ra để thấy cả nhà kho, quầy hàng… nhưng không để ô đất nhỏ hơn ~54px
    const title = mode === 'title', dTile = view.H / (2 * tanV * (title ? 40 : view.W > 900 ? 50 : 54));
    view.dist = Math.max(need(half + 1.25), Math.min(need(title ? 7.4 : 8.6), dTile)) * 1.02;
    labelsDirty = true;
  }
  function placeCam() {
    const d = view.curDist * view.zoom, az = BASE_AZ + view.az, ce = Math.cos(view.el);
    cam.position.set(view.tx + d * ce * Math.sin(az), 0.35 + d * Math.sin(view.el), view.tz + d * ce * Math.cos(az));
    cam.lookAt(view.tx, 0.35, view.tz);
    const i = view.cur; cam.setViewOffset(view.W, view.H, (i.r - i.l) / 2, (i.b - i.t) / 2, view.W, view.H);
  }
  function ease(dt) { // giao diện mở/đóng thì camera trượt êm sang vị trí mới
    const k = view.curDist ? Math.min(1, dt * 7) : 1, a = view.cur, b = view.inset; let moved = false;
    for (const key of ['t', 'r', 'b', 'l']) { const d = b[key] - a[key]; if (Math.abs(d) > 0.5) { a[key] += d * k; moved = true; } else a[key] = b[key]; }
    const dd = view.dist - view.curDist; if (Math.abs(dd) > 0.01) { view.curDist += dd * k; moved = true; } else view.curDist = view.dist;
    if (moved) labelsDirty = true;
  }
  function resize() {
    const w = canvas.clientWidth || 1, h = canvas.clientHeight || 1; view.W = w; view.H = h;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, QUALITY[quality].dpr)); renderer.setSize(w, h, false);
    cam.aspect = w / h; fit(); view.curDist = 0; ease(1); placeCam();
  }
  function setQuality(q) { quality = q; sun.castShadow = QUALITY[q].shadow; renderer.shadowMap.needsUpdate = true; resize(); }

  /* ---------- chạm / kéo / thu phóng ---------- */
  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
  function pick(px, py) {
    const rc = canvas.getBoundingClientRect(); ndc.set(((px - rc.left) / rc.width) * 2 - 1, -((py - rc.top) / rc.height) * 2 + 1); ray.setFromCamera(ndc, cam);
    const o = ray.ray.origin, d = ray.ray.direction; let tile = -1, tileDist = Infinity;
    for (const h of [0.95, 0.6, 0.3, TILE_TOP]) {
      const k = (h - o.y) / d.y; if (!(k > 0)) continue;
      const x = o.x + d.x * k, z = o.z + d.z * k, c = Math.round(x / P + (L.cols - 1) / 2), rw = Math.round(z / P + (L.rows - 1) / 2);
      if (c < 0 || rw < 0 || c >= L.cols || rw >= L.rows) continue; const i = rw * L.cols + c; if (i >= L.n) continue;
      if (h > TILE_TOP && !(plotV[i].mesh && plotV[i].mesh.visible && plotV[i].h + TILE_TOP >= h)) continue;
      const [tx, tz] = tilePos(i); if (Math.abs(x - tx) > 0.56 || Math.abs(z - tz) > 0.56) continue;
      tile = i; tileDist = k; break;
    }
    const hit = mode === 'game' && farm.view === 'own' ? ray.intersectObjects(hits.filter((h) => h.parent.visible), false)[0] : null;
    if (hit && hit.distance < tileDist) return { prop: hit.object.userData.prop };
    return tile >= 0 ? { tile } : null;
  }
  function tapProp(name) { props[name].pop = clock; if (api.onProp) api.onProp(name); }
  function showCursor(i, flash) { if (i < 0 || i >= L.n) { cursor.visible = false; return; } const [x, z] = tilePos(i); cursor.position.set(x, TILE_TOP + 0.02, z); cursor.visible = true; cursor.material.opacity = 0.95; cursorFade = flash ? clock : -9; }
  const ptr = new Map(); let drag = null;
  canvas.addEventListener('pointerdown', (e) => {
    if (mode !== 'game') return;
    ptr.set(e.pointerId, { x: e.clientX, y: e.clientY }); try { canvas.setPointerCapture(e.pointerId); } catch (_) { /* bỏ qua */ }
    if (ptr.size === 1) drag = { x: e.clientX, y: e.clientY, t: performance.now(), moved: false, pan: e.button === 2 || e.shiftKey };
    else if (ptr.size === 2) { const [a, b] = [...ptr.values()]; drag = { moved: true, pinch: Math.hypot(a.x - b.x, a.y - b.y), cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2, zoom: view.zoom }; }
  });
  const panBy = (dx, dy) => {
    const u = (2 * view.curDist * view.zoom * Math.tan(THREE.MathUtils.degToRad(cam.fov / 2))) / view.H, az = BASE_AZ + view.az, lim = (Math.max(L.cols, L.rows) * P) / 2 + 1;
    view.tx = THREE.MathUtils.clamp(view.tx - (Math.cos(az) * dx + Math.sin(az) * dy / Math.sin(view.el)) * u, -lim, lim);
    view.tz = THREE.MathUtils.clamp(view.tz - (-Math.sin(az) * dx + Math.cos(az) * dy / Math.sin(view.el)) * u, -lim, lim);
  };
  canvas.addEventListener('pointermove', (e) => {
    if (mode !== 'game') return;
    const p = ptr.get(e.pointerId);
    if (!p) { if (e.pointerType === 'mouse') { const h = pick(e.clientX, e.clientY); const i = h && h.tile != null ? h.tile : -1; if (i !== hoverIdx) { hoverIdx = i; showCursor(i); } canvas.classList.toggle('hot', !!h); } return; }
    const dx = e.clientX - p.x, dy = e.clientY - p.y; p.x = e.clientX; p.y = e.clientY; if (!drag) return;
    if (ptr.size === 2 && drag.pinch) {
      const [a, b] = [...ptr.values()], dist = Math.hypot(a.x - b.x, a.y - b.y), cx = (a.x + b.x) / 2, cy = (a.y + b.y) / 2;
      view.zoom = THREE.MathUtils.clamp(drag.zoom * (drag.pinch / Math.max(20, dist)), 0.45, 1.5); panBy(cx - drag.cx, cy - drag.cy); drag.cx = cx; drag.cy = cy;
    } else if (ptr.size === 1) {
      if (!drag.moved && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 9) return;
      drag.moved = true;
      if (drag.pan) panBy(dx, dy); else { view.az = THREE.MathUtils.clamp(view.az - dx * 0.006, -0.75, 0.75); view.el = THREE.MathUtils.clamp(view.el + dy * 0.004, 0.42, 1.12); }
    }
    labelsDirty = true;
  });
  const up = (e) => {
    if (!ptr.has(e.pointerId)) return; ptr.delete(e.pointerId);
    if (drag && !drag.moved && e.type === 'pointerup' && performance.now() - drag.t < 700) {
      const h = pick(e.clientX, e.clientY);
      if (h && h.prop) tapProp(h.prop); else if (h && api.onTile) { showCursor(h.tile, e.pointerType !== 'mouse'); lastTap = h.tile; labelsDirty = true; api.onTile(h.tile); }
    }
    if (ptr.size === 0) drag = null; else if (ptr.size === 1) { const [a] = [...ptr.values()]; drag = { x: a.x, y: a.y, t: 0, moved: true }; }
  };
  canvas.addEventListener('pointerup', up); canvas.addEventListener('pointercancel', up);
  canvas.addEventListener('pointerleave', () => { if (hoverIdx >= 0) { hoverIdx = -1; cursor.visible = false; } });
  canvas.addEventListener('contextmenu', (e) => { if (mode === 'game') e.preventDefault(); });
  canvas.addEventListener('wheel', (e) => { if (mode !== 'game') return; e.preventDefault(); view.zoom = THREE.MathUtils.clamp(view.zoom * (e.deltaY > 0 ? 1.08 : 0.925), 0.45, 1.5); labelsDirty = true; }, { passive: false });

  /* ---------- vòng lặp ---------- */
  const easeBack = (k) => 1 + 2.70158 * Math.pow(k - 1, 3) + 1.70158 * Math.pow(k - 1, 2);
  let smokeT = 0;
  function update(dt) {
    const t = clock, wind = REDUCED ? 0.3 : 1;
    if (mode === 'title' && !REDUCED) { view.az = Math.sin(t * 0.12) * 0.32; view.el = 0.62 + Math.sin(t * 0.09) * 0.03; }
    ease(dt); placeCam();
    if (Date.now() - lastTick > 500) { lastTick = Date.now(); refresh(true); }
    let mk = 0; const visit = farm.view === 'visit', now = Date.now() + farm.off;
    for (let i = 0; i < L.n; i++) {
      const v = plotV[i]; if (!v.mesh || !v.mesh.visible) continue;
      const k = (t - v.pop) / 0.5; let s = k >= 1 ? 1 : 0.35 + 0.65 * easeBack(Math.max(0, k));
      if (v.ready) s *= 1 + 0.045 * Math.sin(t * 4.2 + v.ph);
      const sh = t - v.shake < 0.4 ? Math.sin((t - v.shake) * 40) * 0.12 * (1 - (t - v.shake) / 0.4) : 0;
      v.mesh.scale.set(s, s * (v.ready ? 1 + 0.04 * Math.sin(t * 4.2 + v.ph + 1) : 1), s);
      v.mesh.rotation.z = Math.sin(t * 1.7 + v.ph) * 0.045 * wind + sh; v.mesh.rotation.x = Math.cos(t * 1.3 + v.ph) * 0.03 * wind;
      const c = farm.plots[i]; const mark = mode === 'game' && c && (visit ? !c.watered && now < c.readyAt : v.ready);
      if (mark) { const [x, z] = tilePos(i); _m.compose(_v.set(x, TILE_TOP + v.h + (visit ? 0.95 : 0.42) + Math.sin(t * 3 + v.ph) * 0.07, z), _q.setFromEuler(_e.set(0, t * 2 + v.ph, 0)), _s.set(1, 1.35, 1)); markers.setMatrixAt(mk, _m); markers.setColorAt(mk, visit ? BLUE : GOLD); mk++; }
    }
    if (markers.count !== mk || mk) { markers.count = mk; markers.instanceMatrix.needsUpdate = true; markers.instanceColor.needsUpdate = true; }
    for (const m of trees) { m.rotation.z = Math.sin(t * 0.9 + m.userData.ph) * m.userData.amp * wind; m.rotation.x = Math.cos(t * 0.7 + m.userData.ph) * m.userData.amp * wind; }
    for (const m of clouds) { m.position.x += m.userData.v * dt * wind; if (m.position.x > 34) m.position.x = -38; }
    for (const m of islets) m.position.y = m.userData.y + Math.sin(t * 0.5 + m.userData.ph) * 0.25;
    water.material.emissiveIntensity = 0.25 + Math.sin(t * 1.5) * 0.06;
    for (const pr of Object.values(props)) { const k = (t - pr.pop) / 0.45; pr.mesh.scale.setScalar(k >= 1 || k < 0 ? 1 : 1 + Math.sin(k * Math.PI) * 0.12 * (1 - k)); }
    if (cursorFade > 0) { const k = (t - cursorFade) / 0.6; if (k >= 1) { cursor.visible = false; cursorFade = -9; } else cursor.material.opacity = 0.95 * (1 - k); }
    smokeT -= dt; if (smokeT <= 0) { smokeT = 0.55; spawn(1, -5.75, 2.95, -6.85, { color: 0xf4f4f4, speed: 0.12, up: 0.55, g: -0.12, size: 0.16, life: 2.6 }); }
    for (let i = tweens.length - 1; i >= 0; i--) { const tw = tweens[i], k = Math.min(1, (t - tw.t0) / tw.dur); tw.fn(k); if (k >= 1) { tweens.splice(i, 1); if (tw.done) tw.done(); } }
    pActive = 0;
    for (let i = 0; i < NP; i++) {
      const q = pp[i]; if (q.life <= 0) continue;
      q.life -= dt; q.vy -= q.g * dt; q.x += q.vx * dt; q.y += q.vy * dt; q.z += q.vz * dt;
      const s = q.life <= 0 ? 0 : q.s * Math.min(1, (q.life / q.max) * 1.6); _m.makeScale(s, s, s).setPosition(q.x, q.y, q.z); parts.setMatrixAt(i, _m); pActive++;
    }
    parts.instanceMatrix.needsUpdate = true;
    if (labelsDirty) updateLabels();
  }
  let raf = 0, last = 0, running = false, visible = true, slow = 0, frames = 0, acc = 0;
  function frame(now) {
    raf = requestAnimationFrame(frame);
    const dt = Math.min(0.1, (now - last) / 1000 || 0.016); last = now; clock += dt;
    update(dt); renderer.render(scene, cam);
    frames++; acc += dt; // tự hạ chất lượng nếu máy yếu
    if (frames >= 80) { const avg = acc / frames; frames = 0; acc = 0; if (avg > 0.03 && ++slow >= 2 && quality < QUALITY.length - 1) { slow = 0; setQuality(quality + 1); } else if (avg <= 0.03) slow = 0; }
  }
  const run = () => { const want = visible && !document.hidden && !NOLOOP; if (want && !running) { running = true; last = performance.now(); frames = 0; acc = 0; raf = requestAnimationFrame(frame); } else if (!want && running) { running = false; cancelAnimationFrame(raf); } };
  document.addEventListener('visibilitychange', run);
  if ('IntersectionObserver' in window) new IntersectionObserver((es) => { visible = es[0].isIntersecting; run(); }).observe(canvas);
  if ('ResizeObserver' in window) new ResizeObserver(resize).observe(canvas); else window.addEventListener('resize', resize);
  canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); running = false; cancelAnimationFrame(raf); });
  canvas.addEventListener('webglcontextrestored', () => { run(); });

  /* ---------- API cho game.js ---------- */
  Object.assign(api, {
    setFarm(f) { // {plots, off, view:'own'|'visit'|'title', canExpand}
      const first = !farm.plots.length || f.view !== farm.view || f.owner !== farm.owner; farm = f;
      const re = relayout(f.plots.length);
      if (first || re) for (const v of plotV) { v.crop = null; v.stage = -1; if (v.mesh) v.mesh.visible = false; }
      props.expand.mesh.visible = f.view === 'own' && !!f.canExpand;
      refresh(!first && !re);
    },
    setMode(m) { if (m === mode) return; mode = m; canvas.classList.toggle('play', m === 'game'); if (m === 'game') { view.az = 0; view.el = 0.66; } view.zoom = 1; view.tx = view.tz = 0; cursor.visible = false; fit(); labelsDirty = true; },
    setInsets(i) { Object.assign(view.inset, i); fit(); },
    setLabels(map) { for (const [k, v] of Object.entries(map)) if (propEls[k] && propEls[k].textContent !== v) { propEls[k].textContent = v; propEls[k]._w = 0; labelsDirty = true; } },
    setSilo(k) { const s = 0.25 + Math.max(0, Math.min(1, k)) * 1.0; grain.scale.set(s, s, s); },
    fx(type, i, crop) {
      if (i < 0 || i >= L.n) return; const [x, z] = tilePos(i), v = plotV[i];
      if (type === 'plant') spawn(12, x, TILE_TOP + 0.05, z, { color: [0x8a5a3a, 0xb98d5c, 0x6e4526], speed: 1.3, up: 2.2, size: 0.07, life: 0.55, spread: 0.3 });
      else if (type === 'water') { spawn(16, x, TILE_TOP + 1.3, z, { color: [0x4fc3f7, 0x9be1ff, 0x2fa8e8], speed: 0.25, up: -1.5, g: 7, size: 0.06, life: 0.5, spread: 0.6, spreadY: 0.5 }); tween(0.35, () => {}, () => spawn(10, x, TILE_TOP + 0.05, z, { color: [0x9be1ff, 0xffffff], speed: 1.1, up: 1.5, size: 0.045, life: 0.4, spread: 0.4 })); v.pop = clock - 0.3; }
      else if (type === 'harvest') {
        const g = mesh(cropGeo(crop, 3), false, false); g.position.set(x, TILE_TOP, z); world.add(g);
        tween(0.6, (k) => { const s = k < 0.3 ? 1 + k : 1.3 * (1 - (k - 0.3) / 0.7); g.scale.setScalar(Math.max(0.001, s)); g.position.y = TILE_TOP + k * 1.5; g.rotation.y = k * 5; }, () => world.remove(g));
        spawn(18, x, TILE_TOP + 0.4, z, { color: [0xffd23d, 0xfff3a0, 0xffffff, 0xffa63d], speed: 1.8, up: 3, size: 0.075, life: 0.75, spread: 0.3 });
      } else if (type === 'deny') v.shake = clock;
    },
    floatText(i, text, cls) {
      if (!labelBox) return; const d = document.createElement('div'); d.className = 'ft ' + (cls || ''); d.textContent = text; labelBox.appendChild(d);
      const [x, z] = i >= 0 && i < L.n ? tilePos(i) : [0, 0]; place(d, x, TILE_TOP + 0.9, z);
      d.addEventListener('animationend', () => d.remove()); setTimeout(() => d.remove(), 1600);
    },
    setFormat(fn) { if (typeof fn === 'function') { fmt = fn; for (const el of timerEls) el.textContent = ''; labelsDirty = true; } },
    resetView() { view.az = 0; view.el = 0.66; view.zoom = 1; view.tx = view.tz = 0; labelsDirty = true; },
    renderOnce(t) { if (t != null) clock = t; resize(); lastTick = 0; update(0.016); renderer.render(scene, cam); },
    demo() { api.setFarm({ plots: demo, off: 0, view: 'title', canExpand: false }); },
    stop() { visible = false; run(); }, start() { visible = true; run(); },
    info: () => ({ quality, calls: renderer.info.render.calls, tris: renderer.info.render.triangles, running }),
    cam: () => ({ ...view, inset: { ...view.inset } }),
  });
  // vườn mẫu cho màn hình tiêu đề
  const now = Date.now(), demo = [];
  const D = ['pumpkin:3', 'corn:3', 'tomato:3', 'wheat:3', 'carrot:3', 'wheat:2', 'corn:2', 'tomato:2', 'wheat:3', 'carrot:1', 'pumpkin:2', 'corn:1', 'tomato:3', '', 'carrot:3', 'wheat:0'];
  for (const s of D) { if (!s) { demo.push(null); continue; } const [crop, st] = s.split(':'); const k = [0.1, 0.5, 0.8, 1][+st]; demo.push(+st === 3 ? { crop, plantedAt: now - 2e9, readyAt: now - 1e9, watered: false } : { crop, plantedAt: now - k * 4e9, readyAt: now + (1 - k) * 4e9, watered: st === '2' }); }
  api.demo();
  resize(); update(0); renderer.render(scene, cam); run();
  return api;
}

const canvas = document.getElementById('scene');
let api = null;
try { api = canvas ? start(canvas, document.getElementById('labels')) : null; } catch (e) { console.warn('Farm3D:', e); api = null; }
if (api) { window.Farm3D = api; window.__farm3d = api; window.__renderOnce = (t) => api.renderOnce(t); window.dispatchEvent(new Event('farm3d:ready')); }
else { window.Farm3D = null; window.dispatchEvent(new Event('farm3d:fail')); }
