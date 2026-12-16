// Farm Village Online – thế giới 3D (Three.js, mọi mô hình dựng bằng hình khối, không tải asset ngoài).
// Gồm: làng nhiều nông trại + quảng trường, nhân vật nông dân (của mình và người khác) có hoạt cảnh đi/cuốc/gieo/tưới/thu hoạch,
// điều khiển bằng joystick / WASD / chạm để đi. Logic game và mạng nằm ở game.js.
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
  side(-hx, -hz, hx, -hz, true); side(hx, -hz, hx, hz, true); side(hx, hz, -hx, hz, true); side(-hx, hz, -hx, -hz, true); // lối vào ở cả 4 phía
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

/* ---------- thế giới: hằng số & bố cục ---------- */
const U = 14;                          // 1 ô bản đồ = 14 đơn vị; nông trại ở toạ độ chẵn (cách nhau 28)
const LOT = 16;                        // mảnh đất của mỗi người 16×16
const SQUARE = [U, U];                 // quảng trường làng ở ngã tư bản đồ (1,1)
const ROAD_HALF = 2.6;                 // nửa bề rộng đường đất giữa các lô
const FIELD_OFF = [-1, 0.5];           // tâm ruộng so với tâm lô
const HOUSE_OFF = [4.6, -4.6];         // nhà kho của mỗi người
const SIGN_OFF = [6.4, 6.4];           // biển tên chủ đất
const WALK = 4.4, RUN = 7.5;           // tốc độ đi / chạy (đơn vị/giây)
const ACT = {                          // thời lượng hoạt cảnh và thời điểm "chạm" (gửi lệnh lên máy chủ)
  hoe: { dur: 1.0, hit: 0.55 }, sow: { dur: 0.85, hit: 0.42 }, water: { dur: 1.15, hit: 0.5 }, harvest: { dur: 0.95, hit: 0.5 },
  wave: { dur: 1.5, hit: 0.2 }, cheer: { dur: 1.3, hit: 0.2 },
};
const SHIRTS = [0xe8473a, 0x3f8ee0, 0x2fa65a, 0xf2a03d, 0x8e5bd6, 0xe0559b, 0x22b3b0, 0xf2d03d, 0x6b7c8f, 0xff7f50];
const HATS = [0xf3d27a, 0xe9c25a, 0xd85a3f, 0x4a90d9, 0x6fbf4a, 0xf5f0e6, 0xb07a45, 0x9b59b6];
const PANTS = [0x3e6fb8, 0x4f5d73, 0x7a5230, 0x2f7f6f];
const hashStr = (s) => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; };
const lookOf = (name) => { const h = hashStr(String(name)); return { shirt: SHIRTS[h % SHIRTS.length], hat: HATS[(h >>> 8) % HATS.length], pants: PANTS[(h >>> 16) % PANTS.length] }; };
const farmXZ = (mx, my) => [mx * U, my * U];
const lerpAngle = (a, b, k) => { let d = ((b - a + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) - Math.PI; return a + d * k; };

/* ---------- nhân vật: các bộ phận dùng chung cho mọi người (instancing) ---------- */
// Màu trắng tinh (1,1,1) trong hình = vùng được tô theo màu riêng của từng người (áo/mũ/quần); màu khác giữ nguyên.
const SKIN = 0xf2c08f, WHITE = 0xffffff, AVS = 1.3; // AVS: tỉ lệ nhân vật so với ô đất
function partLeg() { const b = new B(); b.box(WHITE, 0.17, 0.36, 0.19, 0, -0.36, 0); b.box(0x6b4426, 0.19, 0.14, 0.26, 0, -0.5, 0.03); return b.build(); }
function partArm() { const b = new B(); b.box(WHITE, 0.14, 0.34, 0.15, 0, -0.34, 0); b.ball(SKIN, 0.085, 0, -0.4, 0, 1, 1); return b.build(); }
function partBody() {
  const b = new B();
  b.box(WHITE, 0.44, 0.42, 0.27, 0, 0, 0);                              // áo
  b.box(0x3e6fb8, 0.36, 0.24, 0.29, 0, 0, 0).box(0x3e6fb8, 0.3, 0.16, 0.28, 0, 0.2, 0.005); // yếm quần
  b.box(0x2f5a99, 0.06, 0.2, 0.3, -0.12, 0.24, 0).box(0x2f5a99, 0.06, 0.2, 0.3, 0.12, 0.24, 0); // dây đeo
  b.ball(0xffd54a, 0.025, -0.12, 0.33, 0.15).ball(0xffd54a, 0.025, 0.12, 0.33, 0.15);
  b.box(0x3e6fb8, 0.44, 0.1, 0.28, 0, -0.04, 0);                       // hông
  return b.build();
}
function partHead() {
  const b = new B();
  b.ball(SKIN, 0.25, 0, 0.22, 0, 1.0, 1);                              // đầu
  b.ball(0x2b1d14, 0.035, -0.09, 0.25, 0.22).ball(0x2b1d14, 0.035, 0.09, 0.25, 0.22); // mắt
  b.ball(0xf7a07a, 0.045, -0.15, 0.17, 0.19, 0.6).ball(0xf7a07a, 0.045, 0.15, 0.17, 0.19, 0.6); // má hồng
  b.ball(0xe8a77a, 0.04, 0, 0.19, 0.25);                                // mũi
  b.box(0x5a3a22, 0.36, 0.1, 0.26, 0, 0.33, -0.08);                     // tóc lộ sau gáy
  b.cyl(WHITE, 0.52, 0.52, 0.035, 0, 0.36, 0, 14);                      // vành mũ rơm
  b.cyl(WHITE, 0.2, 0.25, 0.2, 0, 0.38, 0, 12);                         // chóp mũ
  b.cyl(0x7a4a2a, 0.255, 0.255, 0.05, 0, 0.4, 0, 12);                   // dải mũ
  return b.build();
}
function toolHoe() { const b = new B(); b.cyl(0xa0703f, 0.025, 0.025, 1.0, 0, -0.55, 0, 5); b.box(0x9aa3ad, 0.22, 0.05, 0.16, 0, -0.62, 0.08); return b.build(); }
function toolCan() { const b = new B(); b.cyl(0x4cb3e8, 0.12, 0.13, 0.22, 0, -0.06, 0.12, 9); b.add(gCyl(0.5, 1, 6), 0x3a9fd4, 0, 0.06, 0.32, Math.PI / 2.6, 0, 0, 0.03, 0.26, 0.03); b.box(0x2f8bc0, 0.03, 0.16, 0.18, 0, 0.12, 0.08); return b.build(); }
function toolBag() { const b = new B(); b.ball(0xe9d3a3, 0.13, 0, -0.1, 0.05, 1.1, 1); b.box(0xc9a46a, 0.12, 0.05, 0.12, 0, 0.04, 0.05); return b.build(); }
function toolBasket() { const b = new B(); b.cyl(0xc48a4a, 0.17, 0.13, 0.14, 0, -0.12, 0.08, 10); b.cyl(0xff8a1f, 0.14, 0.14, 0.04, 0, 0.0, 0.08, 10); return b.build(); }

/* ---------- mặt đất (canvas tự vẽ, lặp mỗi 28 đơn vị) ---------- */
function groundTexture(renderer) {
  const N = 512, c = document.createElement('canvas'); c.width = c.height = N; const g = c.getContext('2d'); const px = N / (2 * U);
  g.fillStyle = '#86cf4e'; g.fillRect(0, 0, N, N);
  const r = rng(77); for (let i = 0; i < 900; i++) { g.fillStyle = ['#7cc647', '#8fd657', '#92d95c', '#79c043'][i % 4]; const s = 2 + r() * 7; g.globalAlpha = 0.5; g.fillRect(r() * N, r() * N, s, s); }
  g.globalAlpha = 1;
  const lot = LOT * px, lo = (N - lot) / 2; g.fillStyle = '#93d65e'; g.fillRect(lo, lo, lot, lot);           // mảnh đất ở giữa ô
  g.strokeStyle = '#7cbf4a'; g.lineWidth = 3; g.setLineDash([10, 8]); g.strokeRect(lo + 2, lo + 2, lot - 4, lot - 4); g.setLineDash([]);
  const rw = ROAD_HALF * px;                                                                                   // đường đất ở mép ô
  for (const [x, y, w, h] of [[0, 0, N, rw], [0, N - rw, N, rw], [0, 0, rw, N], [N - rw, 0, rw, N]]) { g.fillStyle = '#d9c08a'; g.fillRect(x, y, w, h); }
  g.fillStyle = '#c9ad74'; for (let i = 0; i < 260; i++) { const t = r() * N, e = r() * rw; const s = 2 + r() * 4; g.fillRect(t, e, s, s); g.fillRect(t, N - e, s, s); g.fillRect(e, t, s, s); g.fillRect(N - e, t, s, s); }
  g.strokeStyle = '#b9a06a'; g.lineWidth = 2; for (const v of [rw, N - rw]) { g.beginPath(); g.moveTo(0, v); g.lineTo(N, v); g.moveTo(v, 0); g.lineTo(v, N); g.stroke(); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy()); return t;
}
// tô màu riêng từng người cho vùng trắng (xem ghi chú ở trên)
function tintableMaterial() {
  const m = new THREE.MeshLambertMaterial({ vertexColors: true });
  m.onBeforeCompile = (sh) => { sh.vertexShader = sh.vertexShader.replace('vColor.xyz *= instanceColor.xyz;', 'vColor.xyz *= mix(vec3(1.0), instanceColor.xyz, step(0.985, min(min(color.r, color.g), color.b)));'); };
  m.customProgramCacheKey = () => 'tint1';
  return m;
}

/* ---------- khởi tạo ---------- */
function start(canvas, labelBox, joyEl) {
  let renderer;
  { const probe = document.createElement('canvas'); if (!window.WebGLRenderingContext || !(probe.getContext('webgl2') || probe.getContext('webgl'))) return null; }
  try { renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance', alpha: false }); } catch (e) { return null; }
  if (!renderer.getContext()) return null;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  const QUALITY = [{ dpr: 2, shadow: true }, { dpr: 1.5, shadow: true }, { dpr: 1, shadow: true }, { dpr: 1, shadow: false }];
  let quality = (navigator.hardwareConcurrency || 4) <= 4 && Math.min(innerWidth, innerHeight) < 500 ? 1 : 0;

  const scene = new THREE.Scene();
  { const c = document.createElement('canvas'); c.width = 4; c.height = 256; const g = c.getContext('2d'); const gr = g.createLinearGradient(0, 0, 0, 256);
    gr.addColorStop(0, '#3fa9f0'); gr.addColorStop(0.5, '#8fd4fb'); gr.addColorStop(0.85, '#d9f3ff'); gr.addColorStop(1, '#eaf7ff'); g.fillStyle = gr; g.fillRect(0, 0, 4, 256);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; scene.background = t; }
  scene.fog = new THREE.Fog(0xcfeeff, 48, 105);
  const cam = new THREE.PerspectiveCamera(30, 1, 1, 300);
  scene.add(new THREE.HemisphereLight(0xdff2ff, 0x8fb565, 1.2));
  const sun = new THREE.DirectionalLight(0xfff0d0, 2.7); sun.castShadow = true; sun.shadow.mapSize.set(1024, 1024);
  Object.assign(sun.shadow.camera, { left: -24, right: 24, top: 24, bottom: -24, near: 2, far: 70 }); sun.shadow.bias = -0.0006; sun.shadow.normalBias = 0.04;
  scene.add(sun); scene.add(sun.target);

  const MAT = new THREE.MeshLambertMaterial({ vertexColors: true });
  const mesh = (g, cast = true, recv = true, mat = MAT) => { const m = new THREE.Mesh(g, mat); m.castShadow = cast; m.receiveShadow = recv; return m; };
  const world = new THREE.Group(); scene.add(world);

  // mặt đất vô tận: tấm lớn bám theo người chơi, nhảy theo bội số 28 để vân đường luôn khớp
  const GROUND_TILES = 15, gTex = groundTexture(renderer); gTex.repeat.set(GROUND_TILES, GROUND_TILES);
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(2 * U * GROUND_TILES, 2 * U * GROUND_TILES), new THREE.MeshLambertMaterial({ map: gTex }));
  ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true; world.add(ground);

  /* --- quảng trường làng --- */
  const r = rng(20261216), obstacles = [], hits = [], hitMat = new THREE.MeshBasicMaterial({ visible: false });
  const props = {};
  const addHit = (parent, name, box, data) => { const h = new THREE.Mesh(new THREE.BoxGeometry(box[0], box[1], box[2]), hitMat); h.position.y = box[1] / 2; h.userData = { prop: name, ...data }; parent.add(h); hits.push(h); return h; };
  {
    const b = new B(), [sx, sz] = SQUARE;
    b.cyl(0xcfc6b4, 6.8, 6.9, 0.06, sx, 0, sz, 18).cyl(0xbdb3a0, 5.2, 5.2, 0.065, sx, 0, sz, 18).cyl(0xd8cfbd, 1.4, 1.4, 0.07, sx, 0, sz, 12);
    for (let i = 0; i < 26; i++) { const a = (i / 26) * 6.28, R = 6.0; b.box(i % 2 ? 0xc4baa6 : 0xd4cbb8, 0.9, 0.04, 0.5, sx + Math.cos(a) * R, 0.06, sz + Math.sin(a) * R, -a); }
    // giếng làng
    b.group(sx - 3.6, 0, sz + 3.0, 0.4, 1, (g) => { g.cyl(0x9a9690, 0.75, 0.8, 0.6, 0, 0, 0, 12).cyl(0x3b8fc4, 0.6, 0.6, 0.05, 0, 0.5, 0, 12); for (const x of [-0.65, 0.65]) g.box(0x8a5a32, 0.1, 1.5, 0.1, x, 0, 0); g.prism(0xd65a3f, 1.6, 0.6, 0.45, 0, 1.45, 0); g.cyl(0x8a5a32, 0.05, 0.05, 1.3, 0, 1.25, 0, 5, 0, Math.PI / 2); });
    // ao + bèo + trâu
    b.group(sx + 3.0, 0, sz + 3.4, 0, 1, (g) => { g.cyl(0xe2cf9a, 1.75, 1.8, 0.05, 0, 0, 0, 12); for (let i = 0; i < 8; i++) { const a = i * 0.8; g.ball(i % 3 ? 0x9a9690 : 0xb4b0a8, 0.16 + r() * 0.1, Math.cos(a) * 1.75, 0.07, Math.sin(a) * 1.75, 0.7, 0); } });
    b.group(sx + 5.6, 0, sz + 1.0, 2.2, 0.7, buffalo);
    // ghế đá, đèn lồng, chậu hoa
    for (const [x, z, ry] of [[-2.2, -4.9, 0], [4.9, -1.5, Math.PI / 2], [-4.9, -0.8, Math.PI / 2]]) b.group(sx + x, 0, sz + z, ry, 1, (g) => { g.box(0x9a8f84, 1.4, 0.12, 0.45, 0, 0.38, 0); g.box(0x7f756b, 0.15, 0.38, 0.4, -0.55, 0, 0).box(0x7f756b, 0.15, 0.38, 0.4, 0.55, 0, 0); });
    for (const [x, z] of [[-1.6, 1.6], [1.6, -1.6], [1.6, 1.6], [-1.6, -1.6]]) b.group(sx + x * 3.1, 0, sz + z * 3.1, 0, 1, (g) => { g.cyl(0x4a3a2a, 0.05, 0.07, 1.6, 0, 0, 0, 6); g.box(0xffd27a, 0.26, 0.3, 0.26, 0, 1.6, 0); g.cone(0xb84a33, 0.24, 0.18, 0, 1.9, 0, 4, 0, 0, Math.PI / 4); });
    const FL = [0xff5f7a, 0xffd54a, 0xffffff, 0xff9ad1, 0xb98cff];
    for (let i = 0; i < 4; i++) { const a = i * 1.57 + 0.78; b.group(sx + Math.cos(a) * 1.0, 0, sz + Math.sin(a) * 1.0, 0, 1, (g) => { g.cyl(0xb06a42, 0.3, 0.24, 0.3, 0, 0, 0, 8); for (let j = 0; j < 5; j++) g.ball(FL[(i + j) % 5], 0.09, Math.cos(j * 1.3) * 0.15, 0.36, Math.sin(j * 1.3) * 0.15, 1, 0); }); }
    world.add(mesh(b.build()));
    const water = new THREE.Mesh(new THREE.CylinderGeometry(1.5, 1.5, 0.04, 12), new THREE.MeshLambertMaterial({ color: 0x4fc3f7, transparent: true, opacity: 0.88, emissive: 0x0b4f7a, emissiveIntensity: 0.25 }));
    water.position.set(sx + 3.0, 0.06, sz + 3.4); world.add(water); props.water = water;
    obstacles.push([sx - 3.6, sz + 3.0, 1.0], [sx + 3.0, sz + 3.4, 1.9], [sx + 5.6, sz + 1.0, 1.0]);
    const place = (name, build, x, z, ry, box, labelY, rad) => {
      const bb = new B(); build(bb); const m = mesh(bb.build()); m.position.set(x, 0, z); m.rotation.y = ry; world.add(m);
      addHit(m, name, box); props[name] = { mesh: m, labelY, pop: -9 }; obstacles.push([x, z, rad]);
    };
    place('shop', stall, sx - 2.4, sz - 3.6, 0.15, [2.6, 2.0, 1.8], 2.4, 1.5);
    place('silo', silo, sx + 3.6, sz - 3.2, -0.3, [2.2, 3.3, 2.2], 3.75, 1.25);
    const grain = mesh((() => { const g = new B(); g.cone(0xf2c744, 0.75, 0.8, 0, 0, 0, 9).cone(0xffdb5c, 0.45, 0.5, 0.15, 0.25, 0.2, 8); return g.build(); })());
    grain.position.set(sx + 2.0, 0, sz - 4.6); world.add(grain); props.grain = grain;
  }

  /* --- cây xanh hai bên đường: instancing, đặt lại khi người chơi sang ô khác --- */
  const treeKinds = [(b) => tree(b, rng(3), 1.05), (b) => pine(b, rng(5), 1.0), (b) => palm(b, rng(7), 0.95), (b) => { b.ball(0x4fb548, 0.6, 0, 0.45, 0, 0.75, 1); b.ball(0x63c653, 0.45, 0.4, 0.4, 0.2, 0.8, 1); }];
  const treeMeshes = treeKinds.map((f) => { const b = new B(); f(b); const m = new THREE.InstancedMesh(b.build(), MAT, 220); m.castShadow = true; m.receiveShadow = true; m.count = 0; world.add(m); return m; });
  let treeObstacles = [], treeKey = '';
  function placeTrees(cx, cz) {
    const ti = Math.round(cx / (2 * U)), tj = Math.round(cz / (2 * U)), key = ti + ',' + tj; if (key === treeKey) return; treeKey = key;
    const counts = treeMeshes.map(() => 0); treeObstacles = [];
    for (let i = ti - 3; i <= ti + 3; i++) for (let j = tj - 3; j <= tj + 3; j++) {
      const ox = i * 2 * U, oz = j * 2 * U, h = hashStr(i + ':' + j), rr = rng(h);
      const spots = [[9.8, 9.8], [-9.8, 9.8], [9.8, -9.8], [-9.8, -9.8], [0, 10.3], [10.3, 0], [-10.3, 4], [4, -10.3]];
      for (const [dx, dz] of spots) {
        if (rr() < 0.45) continue;
        const x = ox + dx + (rr() - 0.5) * 0.8, z = oz + dz + (rr() - 0.5) * 0.8;
        if (Math.hypot(x - SQUARE[0], z - SQUARE[1]) < 8.2) continue;
        const k = rr() < 0.42 ? 0 : rr() < 0.55 ? 1 : rr() < 0.4 ? 2 : 3, m = treeMeshes[k];
        if (counts[k] >= 220) continue;
        _m.compose(_v.set(x, 0, z), _q.setFromEuler(_e.set(0, rr() * 6.28, 0)), _s.setScalar(0.85 + rr() * 0.35)); m.setMatrixAt(counts[k]++, _m);
        if (k < 3) treeObstacles.push([x, z, 0.55]);
      }
    }
    treeMeshes.forEach((m, k) => { m.count = counts[k]; m.instanceMatrix.needsUpdate = true; m.computeBoundingSphere(); });
  }
  // mây trôi
  const clouds = [];
  for (let i = 0; i < 8; i++) { const m = mesh(buildCloud(r), false, false, new THREE.MeshLambertMaterial({ vertexColors: true, emissive: 0xffffff, emissiveIntensity: 0.28 })); m.position.set(-40 + r() * 80, 16 + r() * 8, -40 + r() * 80); m.scale.setScalar(1.4 + r() * 1.4); m.userData.v = 0.4 + r() * 0.5; world.add(m); clouds.push(m); }

  /* --- ruộng của mọi nông trại: dùng chung InstancedMesh để ít lệnh vẽ --- */
  const MAXT = 720;
  const tileTilled = new THREE.InstancedMesh(buildTile(), MAT, MAXT); tileTilled.receiveShadow = true; tileTilled.count = 0; world.add(tileTilled);
  const tileRough = new THREE.InstancedMesh((() => { const b = new B(); b.box(0xe0e0e0, 1.0, 0.12, 1.0, 0, 0.02, 0); for (let i = 0; i < 6; i++) b.cone(0x7fbf4a, 0.05, 0.14, -0.35 + (i % 3) * 0.33, 0.12, -0.25 + Math.floor(i / 3) * 0.5, 4, 0.2, 0.2); return b.build(); })(), MAT, MAXT);
  tileRough.receiveShadow = true; tileRough.count = 0; world.add(tileRough);
  const DRY = new THREE.Color(0x9a643c), WET = new THREE.Color(0x5f3b24), ROUGH = new THREE.Color(0xb39260);
  const cropKinds = Object.keys(CROPS).filter((k) => k[0] !== '_');
  const cropMeshes = new Map();
  for (const k of [...cropKinds, '_generic']) for (let st = 0; st < 4; st++) { const m = new THREE.InstancedMesh(cropGeo(k, st), MAT, 360); m.castShadow = true; m.count = 0; m.frustumCulled = false; world.add(m); cropMeshes.set(k + st, m); }
  const markers = new THREE.InstancedMesh(new THREE.OctahedronGeometry(0.13, 0), new THREE.MeshBasicMaterial({ color: 0xffffff }), 80); markers.count = 0; markers.frustumCulled = false; world.add(markers);
  markers.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(80 * 3).fill(1), 3);
  const GOLD = new THREE.Color(0xffd23d), BLUE = new THREE.Color(0x4fc3f7), TAN = new THREE.Color(0xc79a5a);
  const fieldGeoCache = new Map(); const fieldGeo = (c, rw) => { const k = c + 'x' + rw; if (!fieldGeoCache.has(k)) fieldGeoCache.set(k, buildField(c, rw)); return fieldGeoCache.get(k); };
  // mọi thứ đứng yên của một lô đất gộp vào 1 hình (dùng chung cho mọi lô): nhà, biển tên, bù nhìn, lối đi, rơm, hoa…
  const lotGeo = (() => {
    const b = new B(), rr = rng(11), FL = [0xff5f7a, 0xffd54a, 0xffffff, 0xff9ad1, 0xb98cff], H = LOT / 2 - 0.25;
    b.group(HOUSE_OFF[0], 0, HOUSE_OFF[1], 0, 1, house);
    b.group(SIGN_OFF[0], 0, SIGN_OFF[1], Math.PI / 4, 1, (g) => { g.box(0x8a5a32, 0.12, 1.1, 0.12, -0.5, 0, 0).box(0x8a5a32, 0.12, 1.1, 0.12, 0.5, 0, 0).box(0xf3d08a, 1.4, 0.5, 0.08, 0, 0.62, 0.02).box(0xc9973f, 1.5, 0.06, 0.1, 0, 1.12, 0.02); g.cyl(0x6fbf4a, 0.25, 0.3, 0.3, 0.95, 0, 0.2, 7).ball(0xff5f7a, 0.08, 0.95, 0.38, 0.2); });
    b.group(-6.3, 0, -5.6, 0.7, 1, scarecrow);
    for (const [cx, cz] of [[-H, -H], [H, -H], [-H, H], [H, H]]) { // cột mốc góc đất + hàng rào ngắn
      b.box(0xf4ead6, 0.16, 0.7, 0.16, cx, 0, cz).box(0xdccfb4, 0.2, 0.06, 0.2, cx, 0.7, cz);
      for (const [dx, dz] of [[-Math.sign(cx), 0], [0, -Math.sign(cz)]]) { for (let k = 1; k <= 2; k++) b.box(0xf4ead6, 0.12, 0.55, 0.12, cx + dx * k * 1.1, 0, cz + dz * k * 1.1); for (const y of [0.22, 0.42]) b.box(0xfff6e2, dx ? 2.3 : 0.06, 0.07, dz ? 2.3 : 0.06, cx + dx * 1.15, y, cz + dz * 1.15); }
    }
    const path = [[7.6, 1.6], [6.6, 1.2], [5.6, 0.6], [4.8, -0.2], [4.3, -1.1], [4.1, -2.0], [3.4, 0.9], [2.6, 1.4]];
    for (const [x, z] of path) b.cyl(rr() < 0.5 ? 0xe7cf9c : 0xdcc189, 0.34 + rr() * 0.08, 0.36, 0.03, x, 0.005, z, 7);
    b.add(gCyl(1, 1, 10), 0xe9c85a, -6.4, 0.42, 5.9, Math.PI / 2, 0.4, 0, 0.42, 0.7, 0.42).add(gCyl(1, 1, 10), 0xf1d572, -5.5, 0.42, 6.5, Math.PI / 2, 1.2, 0, 0.42, 0.7, 0.42);
    b.cyl(0x9a6a3a, 0.28, 0.26, 0.55, 6.7, 0, -1.6, 8).cyl(0x6e4526, 0.29, 0.29, 0.05, 6.7, 0.22, -1.6, 8).cyl(0x3b8fc4, 0.25, 0.25, 0.02, 6.7, 0.54, -1.6, 8);
    for (let i = 0; i < 7; i++) { const x = HOUSE_OFF[0] - 1.4 + i * 0.45, z = HOUSE_OFF[1] + 1.55; b.ball(0x4aa83e, 0.17, x, 0.12, z, 0.8, 0).ball(FL[i % 5], 0.07, x, 0.28, z, 1, 0); }
    for (let i = 0; i < 18; i++) { const x = (rr() - 0.5) * (LOT - 2), z = (rr() - 0.5) * (LOT - 2); if (Math.abs(x - FIELD_OFF[0]) < 4.6 && Math.abs(z - FIELD_OFF[1]) < 4.6) continue; if (Math.hypot(x - HOUSE_OFF[0], z - HOUSE_OFF[1]) < 2.4) continue; b.cyl(0x5fb83f, 0.012, 0.012, 0.16, x, 0, z, 4).ball(FL[i % 5], 0.06, x, 0.2, z, 0.8, 0); }
    return b.build();
  })();
  const expandGeo = (() => { const b = new B(); signpost(b); return b.build(); })();

  const lots = new Map();           // owner -> lô đất
  let meName = '', tilesDirty = true;
  const layoutOf = (n) => { const cols = n <= 9 ? 3 : n <= 16 ? 4 : n <= 25 ? 5 : 6; return { cols, rows: Math.max(1, Math.ceil(n / cols)) }; };
  function lotPlotXZ(L, i) { return [L.fx + ((i % L.cols) - (L.cols - 1) / 2) * P, L.fz + (Math.floor(i / L.cols) - (L.rows - 1) / 2) * P]; }
  function ensureLot(f) {
    let L = lots.get(f.name);
    const [cx, cz] = farmXZ(f.x, f.y);
    if (!L) {
      L = { name: f.name, cx, cz, fx: cx + FIELD_OFF[0], fz: cz + FIELD_OFF[1], plots: [], tilled: [], off: 0, n: 0, cols: 0, rows: 0, level: f.level || 1, canExpand: false, stages: [], pops: [], shakes: [], group: new THREE.Group(), sign: null };
      const g = L.group; world.add(g);
      const st0 = mesh(lotGeo); st0.position.set(cx, 0, cz); g.add(st0); L.static = st0;
      const house = new THREE.Group(); house.position.set(cx + HOUSE_OFF[0], 0, cz + HOUSE_OFF[1]); g.add(house); L.house = house;
      addHit(house, 'barn', [2.9, 2.7, 2.4], { owner: f.name });
      const ex = mesh(expandGeo); ex.visible = false; g.add(ex); L.expand = ex; addHit(ex, 'expand', [1.1, 1.5, 0.6], { owner: f.name });
      L.obst = [[cx + HOUSE_OFF[0], cz + HOUSE_OFF[1], 1.75], [cx - 6.3, cz - 5.6, 0.35], [cx + SIGN_OFF[0], cz + SIGN_OFF[1], 0.45]];
      lots.set(f.name, L); labelsDirty = true;
    }
    if (f.level) L.level = f.level;
    if (f.plots) setLotPlots(L, f.plots, f.tilled, f.off || 0);
    else if (!L.n) setLotPlots(L, new Array(9).fill(null), [], 0);
    return L;
  }
  function setLotPlots(L, plots, tilled, off) {
    L.plots = plots; L.tilled = tilled || []; L.off = off || 0;
    const { cols, rows } = layoutOf(plots.length);
    if (cols !== L.cols || rows !== L.rows) {
      L.cols = cols; L.rows = rows;
      if (L.field) { L.group.remove(L.field); }
      L.field = mesh(fieldGeo(cols, rows)); L.field.position.set(L.fx, 0, L.fz); L.group.add(L.field);
      const hx = (cols * P) / 2 + 0.95, hz = (rows * P) / 2 + 0.95; L.expand.position.set(L.fx + hx + 0.2, 0, L.fz - hz - 0.2);
    }
    L.n = plots.length; tilesDirty = true; labelsDirty = true;
  }
  function removeFarLots(cx, cz) { for (const [n, L] of lots) if (n !== meName && Math.hypot(L.cx - cx, L.cz - cz) > 95) { world.remove(L.group); hits.splice(0, hits.length, ...hits.filter((h) => !L.group.getObjectById(h.id))); lots.delete(n); tilesDirty = true; labelsDirty = true; } }
  function rebuildTiles() {
    tilesDirty = false; let a = 0, b = 0;
    for (const L of lots.values()) for (let i = 0; i < L.n; i++) {
      const [x, z] = lotPlotXZ(L, i), c = L.plots[i];
      _m.makeTranslation(x, 0, z);
      if (c || L.tilled[i]) { if (a >= MAXT) continue; tileTilled.setMatrixAt(a, _m); tileTilled.setColorAt(a, c && c.watered ? WET : DRY); a++; }
      else { if (b >= MAXT) continue; tileRough.setMatrixAt(b, _m); tileRough.setColorAt(b, ROUGH); b++; }
    }
    tileTilled.count = a; tileRough.count = b;
    for (const m of [tileTilled, tileRough]) { m.instanceMatrix.needsUpdate = true; if (m.instanceColor) m.instanceColor.needsUpdate = true; m.computeBoundingSphere(); }
  }
  const stageOf = (c, t) => { if (t >= c.readyAt) return 3; const k = (t - c.plantedAt) / Math.max(1, c.readyAt - c.plantedAt); return k < 0.3 ? 0 : k < 0.65 ? 1 : 2; };

  /* --- nhân vật (instancing theo bộ phận) --- */
  const MAXA = 31, TINT = tintableMaterial();
  const mkInst = (g, n, tint = true) => { const m = new THREE.InstancedMesh(g, tint ? TINT : MAT, n); m.castShadow = true; m.frustumCulled = false; m.count = 0; m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(n * 3).fill(1), 3); world.add(m); return m; };
  const iLeg = mkInst(partLeg(), MAXA * 2), iArm = mkInst(partArm(), MAXA * 2), iBody = mkInst(partBody(), MAXA), iHead = mkInst(partHead(), MAXA);
  const iTools = { hoe: mkInst(toolHoe(), MAXA, false), water: mkInst(toolCan(), MAXA, false), sow: mkInst(toolBag(), MAXA, false), harvest: mkInst(toolBasket(), MAXA, false) };
  const shadowDisc = new THREE.InstancedMesh(new THREE.CircleGeometry(0.42, 14).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.18, depthWrite: false }), MAXA); shadowDisc.count = 0; shadowDisc.frustumCulled = false; world.add(shadowDisc);
  const avatars = new Map();        // name -> avatar
  const newAvatar = (name, x, z, h) => ({ name, x, z, h: h || 0, tx: x, tz: z, th: h || 0, look: lookOf(name), phase: Math.random() * 6, act: null, k: -1, moving: 0, speed: 0, seen: 0, tag: null, bubble: null, remote: true });
  const me = newAvatar('', SQUARE[0], SQUARE[1] + 2, 0); me.remote = false; me.path = []; me.pending = null;
  const _M = new THREE.Matrix4(), _B = new THREE.Matrix4(), _L = new THREE.Matrix4(), _cc = new THREE.Color();
  const local = (x, y, z, rx = 0, ry = 0, rz = 0) => _L.compose(_v.set(x, y, z), _q.setFromEuler(_e.set(rx, ry, rz, 'XYZ')), _s.set(1, 1, 1));
  function pose(av, t) {
    // trả về góc các khớp theo trạng thái (đi / làm việc / chào…)
    const p = { bob: 0, lean: 0, legL: 0, legR: 0, armLx: 0, armRx: 0, armLz: 0.08, armRz: -0.08, head: 0, tool: null, toolRx: 0, jump: 0 };
    const sw = Math.sin(av.phase);
    if (av.moving > 0.05) { const a = av.speed > 5.5 ? 0.95 : 0.7; p.legL = sw * a; p.legR = -sw * a; p.armLx = -sw * a * 0.9; p.armRx = sw * a * 0.9; p.bob = Math.abs(Math.cos(av.phase)) * 0.06; p.lean = av.speed > 5.5 ? 0.15 : 0.05; }
    else { p.bob = Math.sin(t * 2.2 + av.phase) * 0.012; p.armLz = 0.08 + Math.sin(t * 2.2 + av.phase) * 0.03; p.armRz = -p.armLz; }
    const A = av.act; if (!A) return p;
    const k = Math.min(1, (t - A.t0) / A.dur), e = (x) => x * x * (3 - 2 * x);
    switch (A.anim) {
      case 'hoe': { const up = k < 0.45 ? e(k / 0.45) : 1 - e(Math.min(1, (k - 0.45) / 0.15)); p.armLx = p.armRx = -0.6 - up * 2.3 + (k > 0.6 ? 0.4 * (1 - k) : 0); p.armLz = 0.25; p.armRz = -0.25; p.lean = 0.12 + (1 - up) * 0.25; p.tool = 'hoe'; p.toolRx = 1.3 - up * 0.6; break; }
      case 'sow': { const th = Math.sin(Math.min(1, k / 0.6) * Math.PI); p.armRx = -0.4 - th * 1.5; p.armRz = -0.35 - th * 0.4; p.armLx = -0.5; p.tool = 'sow'; p.lean = 0.1; break; }
      case 'water': { p.armRx = -1.25; p.armLx = -0.3; p.lean = 0.12; p.tool = 'water'; p.toolRx = k > 0.25 && k < 0.9 ? 0.9 : 0.2; break; }
      case 'harvest': { const b = k < 0.5 ? e(k / 0.5) : 1 - e((k - 0.5) / 0.5); p.lean = 0.15 + b * 0.75; p.armLx = p.armRx = -0.5 - b * 0.9 - (k > 0.5 ? (1 - b) * 1.2 : 0); p.legL = p.legR = 0; p.tool = 'harvest'; break; }
      case 'wave': { p.armRx = -2.8; p.armRz = -0.3 + Math.sin(k * 30) * 0.45; p.head = Math.sin(k * 15) * 0.1; break; }
      case 'cheer': { const j = Math.abs(Math.sin(k * Math.PI * 2)); p.jump = j * 0.35; p.armLx = p.armRx = -2.9; p.armLz = 0.5; p.armRz = -0.5; break; }
      default: break;
    }
    return p;
  }
  function drawAvatars(t, list) {
    let n = 0, nl = 0, nt = { hoe: 0, water: 0, sow: 0, harvest: 0 };
    for (const av of list) {
      if (n >= MAXA) break;
      const p = pose(av, t);
      _M.compose(_v.set(av.x, (p.bob + p.jump) * AVS, av.z), _q.setFromEuler(_e.set(0, av.h, 0)), _s.set(AVS, AVS, AVS));
      _cc.set(av.look.pants);
      local(-0.11, 0.5, 0, p.legL); _B.multiplyMatrices(_M, _L); iLeg.setMatrixAt(nl, _B); iLeg.setColorAt(nl++, _cc);
      local(0.11, 0.5, 0, p.legR); _B.multiplyMatrices(_M, _L); iLeg.setMatrixAt(nl, _B); iLeg.setColorAt(nl++, _cc);
      const body = new THREE.Matrix4().multiplyMatrices(_M, local(0, 0.71, 0, p.lean));
      iBody.setMatrixAt(n, body); _cc.set(av.look.shirt); iBody.setColorAt(n, _cc);
      _B.multiplyMatrices(body, local(0, 0.2, 0, 0, p.head)); iHead.setMatrixAt(n, _B); _cc.set(av.look.hat); iHead.setColorAt(n, _cc);
      _cc.set(av.look.shirt);
      _B.multiplyMatrices(body, local(-0.29, 0.17, 0, p.armLx, 0, p.armLz)); iArm.setMatrixAt(n * 2, _B); iArm.setColorAt(n * 2, _cc);
      const armR = new THREE.Matrix4().multiplyMatrices(body, local(0.29, 0.17, 0, p.armRx, 0, p.armRz)); iArm.setMatrixAt(n * 2 + 1, armR); iArm.setColorAt(n * 2 + 1, _cc);
      if (p.tool && iTools[p.tool]) { const tm = iTools[p.tool]; _B.multiplyMatrices(armR, local(0, -0.42, 0.02, p.toolRx)); tm.setMatrixAt(nt[p.tool]++, _B); }
      _B.compose(_v.set(av.x, 0.02, av.z), _q.identity(), _s.set(AVS, 1, AVS)); shadowDisc.setMatrixAt(n, _B);
      n++;
    }
    iBody.count = iHead.count = shadowDisc.count = n; iLeg.count = iArm.count = n * 2;
    for (const m of [iBody, iHead, iLeg, iArm, shadowDisc]) { m.instanceMatrix.needsUpdate = true; if (m.instanceColor) m.instanceColor.needsUpdate = true; }
    for (const [k, m] of Object.entries(iTools)) { m.count = nt[k]; m.instanceMatrix.needsUpdate = true; }
  }

  /* --- hạt hiệu ứng --- */
  const NP = 260; const parts = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 0), new THREE.MeshBasicMaterial({ color: 0xffffff }), NP); parts.frustumCulled = false; world.add(parts);
  parts.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(NP * 3).fill(1), 3);
  const pp = []; for (let i = 0; i < NP; i++) { pp.push({ life: 0, max: 1, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, g: 0, s: 0.1 }); _m.makeScale(0, 0, 0); parts.setMatrixAt(i, _m); }
  let pNext = 0;
  const spawn = (n, x, y, z, o) => {
    for (let k = 0; k < n; k++) {
      const q = pp[pNext]; const a = Math.random() * 6.28, sp = (o.speed || 1) * (0.5 + Math.random() * 0.7);
      q.x = x + (Math.random() - 0.5) * (o.spread || 0); q.y = y + Math.random() * (o.spreadY || 0); q.z = z + (Math.random() - 0.5) * (o.spread || 0);
      q.vx = Math.cos(a) * sp + (o.vx || 0); q.vz = Math.sin(a) * sp + (o.vz || 0); q.vy = (o.up || 0) * (0.6 + Math.random() * 0.8); q.g = o.g == null ? 6 : o.g; q.s = (o.size || 0.07) * (0.7 + Math.random() * 0.6); q.max = q.life = (o.life || 0.7) * (0.7 + Math.random() * 0.6);
      _c.set(Array.isArray(o.color) ? o.color[k % o.color.length] : o.color); parts.setColorAt(pNext, _c); pNext = (pNext + 1) % NP;
    }
    parts.instanceColor.needsUpdate = true;
  };
  const tweens = []; const tween = (dur, fn, done) => tweens.push({ t0: clock, dur, fn, done });
  function actFx(av, anim, kHit) { // hiệu ứng tại lúc "chạm" + trong khi tưới
    const fx = av.x + Math.sin(av.h) * 0.95, fz = av.z + Math.cos(av.h) * 0.95;
    if (anim === 'hoe') spawn(14, fx, TILE_TOP + 0.05, fz, { color: [0x8a5a3a, 0xb98d5c, 0x6e4526], speed: 1.3, up: 2.4, size: 0.07, life: 0.55, spread: 0.35 });
    else if (anim === 'sow') spawn(12, av.x + Math.sin(av.h) * 0.4, 1.0, av.z + Math.cos(av.h) * 0.4, { color: [0xe9d3a3, 0xc9a46a, 0x8a6a3a], speed: 0.5, up: 1.2, g: 7, size: 0.04, life: 0.6, vx: Math.sin(av.h) * 1.6, vz: Math.cos(av.h) * 1.6 });
    else if (anim === 'harvest') spawn(14, fx, TILE_TOP + 0.4, fz, { color: [0xffd23d, 0xfff3a0, 0xffffff, 0xffa63d], speed: 1.6, up: 2.8, size: 0.07, life: 0.7, spread: 0.3 });
    else if (anim === 'cheer') spawn(16, av.x, 2.0, av.z, { color: [0xff5f7a, 0xffd54a, 0x4fc3f7, 0x7ed957], speed: 1.4, up: 2.6, size: 0.06, life: 0.9 });
  }

  /* --- trạng thái chung --- */
  let clock = 0, mode = 'title', labelsDirty = true, lastTick = 0;
  const api = { onTapPlot: null, onTapProp: null, onMove: null, onLot: null, onArrive: null };
  const view = { az: 0, el: 0.74, zoom: 1, W: 1, H: 1, inset: { t: 0, r: 0, b: 0, l: 0 }, cur: { t: 0, r: 0, b: 0, l: 0 }, dist: 24, curDist: 0, tx: SQUARE[0] - 6, tz: SQUARE[1] - 6, ox: 0, oz: 0 };
  let fmt = (ms) => { const s = Math.ceil(ms / 1000); return s >= 60 ? Math.floor(s / 60) + 'm' + String(s % 60).padStart(2, '0') : s + 's'; };

  /* --- nhãn HTML: đồng hồ, công trình, bảng tên, biển đất --- */
  const timerEls = [], tagEls = [], signEls = [], propEls = {};
  const mkLabel = (cls, btn) => { const d = document.createElement(btn ? 'button' : 'div'); if (btn) d.type = 'button'; d.className = cls; d.hidden = true; labelBox.appendChild(d); return d; };
  if (labelBox) {
    for (let i = 0; i < 36; i++) timerEls.push(mkLabel('tl'));
    for (let i = 0; i < MAXA; i++) tagEls.push(mkLabel('nt'));
    for (let i = 0; i < 12; i++) signEls.push(mkLabel('ls'));
    for (const name of ['shop', 'silo', 'barn', 'expand']) { const b = mkLabel('pl pl-' + name, true); b.addEventListener('click', () => tapProp(name, name === 'barn' || name === 'expand' ? meName : null)); propEls[name] = b; }
  }
  const project = (x, y, z) => { _p.set(x, y, z).project(cam); return [((_p.x + 1) / 2) * view.W, ((1 - _p.y) / 2) * view.H, _p.z <= 1 && Math.abs(_p.x) < 1.15 && Math.abs(_p.y) < 1.15]; };
  const place = (el, x, y, z, ui) => {
    let [sx, sy, ok] = project(x, y, z);
    if (ui && ok) { const hw = (el._w || (el._w = el.offsetWidth)) / 2 + 6, i = view.cur; ok = !(sy < 44 || (sy < i.t + 30 && (sx < 250 || sx > view.W - i.r - 260)) || sy > view.H - i.b - 4 || sx < -10 || sx > view.W - i.r + 10); sx = Math.max(hw, Math.min(view.W - i.r - hw, sx)); }
    el.classList.toggle('off', !ok); if (ok) el.style.transform = `translate(${sx.toFixed(1)}px,${sy.toFixed(1)}px) translate(-50%,-100%)`;
    return ok;
  };
  let curLot = null;                // lô đất nhân vật của mình đang đứng
  function lotAt(x, z) {
    if (Math.abs(x - SQUARE[0]) < 7.5 && Math.abs(z - SQUARE[1]) < 7.5) return 'square';
    for (const L of lots.values()) if (Math.abs(x - L.cx) <= LOT / 2 && Math.abs(z - L.cz) <= LOT / 2) return L.name;
    return null;
  }
  function updateLabels(t) {
    if (!labelBox) return;
    const game = mode === 'game';
    // đồng hồ: chỉ ruộng đang đứng (hoặc ruộng mình nếu đang ở ngoài)
    const L = lots.get(curLot && curLot !== 'square' ? curLot : meName);
    const tt = Date.now() + (L ? L.off : 0), pitch = (P * view.H) / (2 * view.curDist * view.zoom * Math.tan(THREE.MathUtils.degToRad(cam.fov / 2))), compact = pitch < 46;
    for (let i = 0; i < 36; i++) {
      const el = timerEls[i], c = L && i < L.n ? L.plots[i] : null;
      if (!game || !c || tt >= c.readyAt || (compact && c.readyAt - tt > 60000)) { if (!el.hidden) el.hidden = true; continue; }
      const txt = (c.watered ? '💧' : '') + fmt(c.readyAt - tt); if (el.textContent !== txt) el.textContent = txt;
      el.hidden = false; el.classList.toggle('sm', L.n > 16 || compact); const [x, z] = lotPlotXZ(L, i); const st = L.stages[i] != null ? L.stages[i] : 1;
      place(el, x, TILE_TOP + ((CROP_H[c.crop] || CROP_H._generic)[st]) + 0.32, z);
    }
    // bảng tên nhân vật
    const vis = visibleAvatars(), placedTags = [];
    for (let i = 0; i < MAXA; i++) {
      const el = tagEls[i], av = vis[i];
      if (!game || !av) { if (!el.hidden) el.hidden = true; continue; }
      if (el.textContent !== av.name) { el.textContent = av.name; el._w = 0; }
      el.classList.toggle('me', av === me); el.hidden = false;
      let [sx, sy, ok] = project(av.x, 2.45, av.z); const w = el._w || (el._w = el.offsetWidth || 60);
      for (let guard = 0; guard < 4; guard++) { const hit = placedTags.find((q) => Math.abs(q[0] - sx) < (q[2] + w) / 2 && Math.abs(q[1] - sy) < 17); if (!hit) break; sy = hit[1] - 18; } // bảng tên không chồng lên nhau
      placedTags.push([sx, sy, w]); el.classList.toggle('off', !ok); if (ok) el.style.transform = `translate(${sx.toFixed(1)}px,${sy.toFixed(1)}px) translate(-50%,-100%)`;
      if (av.bubble) { if (clock > av.bubble.until) { av.bubble.el.remove(); av.bubble = null; } else place(av.bubble.el, av.x, 2.95 + Math.min(0.3, (clock - av.bubble.t0) * 0.8), av.z); }
    }
    for (const av of avatars.values()) if (av.bubble && !vis.includes(av)) { av.bubble.el.classList.add('off'); if (clock > av.bubble.until) { av.bubble.el.remove(); av.bubble = null; } }
    // biển tên chủ đất
    let si = 0;
    for (const lt of lots.values()) {
      if (si >= signEls.length) break; const el = signEls[si];
      if (!game || Math.hypot(lt.cx - view.tx, lt.cz - view.tz) > 40) continue;
      const txt = lt.name === meName ? (api.signMine || '🏡 ' + lt.name) : '🏡 ' + lt.name; if (el.textContent !== txt) el.textContent = txt;
      el.classList.toggle('mine', lt.name === meName); el.hidden = false; place(el, lt.cx + SIGN_OFF[0], 1.55, lt.cz + SIGN_OFF[1]); si++;
    }
    for (; si < signEls.length; si++) signEls[si].hidden = true;
    // công trình chạm được
    const mineL = lots.get(meName);
    const anchors = { shop: props.shop && [props.shop.mesh.position, props.shop.labelY], silo: props.silo && [props.silo.mesh.position, props.silo.labelY], barn: mineL && [mineL.house.position, 3.1], expand: mineL && mineL.canExpand && [mineL.expand.position, 1.75] };
    for (const [name, el] of Object.entries(propEls)) {
      const a = anchors[name]; const show = game && a && !!el.textContent && Math.hypot(a[0].x - view.tx, a[0].z - view.tz) < 34;
      el.hidden = !show; if (show) place(el, a[0].x, a[1], a[0].z, true);
    }
  }
  function visibleAvatars() {
    const out = []; if (me.name || mode === 'title') out.push(me);
    const arr = [...avatars.values()].filter((a) => a.seen > clock - 6 || !a.remote).map((a) => [Math.hypot(a.x - view.tx, a.z - view.tz), a]).filter(([d]) => d < 48).sort((a, b) => a[0] - b[0]);
    for (const [, a] of arr) { if (out.length >= MAXA) break; out.push(a); }
    return out;
  }

  /* --- camera --- */
  function fit() {
    const tanV = Math.tan(THREE.MathUtils.degToRad(cam.fov / 2)), i = view.inset;
    const uw = Math.max(120, view.W - i.l - i.r), uh = Math.max(120, view.H - i.t - i.b);
    const needW = mode === 'title' ? 19 : 11.5, needH = mode === 'title' ? 15 : 9.5;
    view.dist = Math.max(needW / (2 * tanV * (uw / view.H)), needH / (2 * tanV * (uh / view.H))) * 1.0;
    labelsDirty = true;
  }
  function ease(dt) {
    const k = view.curDist ? Math.min(1, dt * 7) : 1, a = view.cur, b = view.inset;
    for (const key of ['t', 'r', 'b', 'l']) { const d = b[key] - a[key]; a[key] = Math.abs(d) > 0.5 ? a[key] + d * k : b[key]; }
    const dd = view.dist - view.curDist; view.curDist = Math.abs(dd) > 0.01 ? view.curDist + dd * k : view.dist;
  }
  function placeCam(dt) {
    if (mode === 'game') { const k = Math.min(1, dt * 6); view.tx += (me.x - view.tx) * k; view.tz += (me.z - view.tz) * k; }
    const d = view.curDist * view.zoom, az = BASE_AZ + view.az, ce = Math.cos(view.el);
    cam.position.set(view.tx + d * ce * Math.sin(az), 0.6 + d * Math.sin(view.el), view.tz + d * ce * Math.cos(az));
    cam.lookAt(view.tx, 0.6, view.tz);
    scene.fog.near = d * 0.95; scene.fog.far = d * 2.6; // sương mù theo khoảng cách camera (điện thoại dọc ở xa hơn)
    const i = view.cur; cam.setViewOffset(view.W, view.H, (i.r - i.l) / 2, (i.b - i.t) / 2, view.W, view.H); cam.updateProjectionMatrix();
    sun.position.set(view.tx - 10, 20, view.tz + 5); sun.target.position.set(view.tx, 0, view.tz);
    const gx = Math.round(view.tx / (2 * U)) * 2 * U, gz = Math.round(view.tz / (2 * U)) * 2 * U; ground.position.set(gx, 0, gz);
    placeTrees(view.tx, view.tz);
  }
  function resize() {
    const w = canvas.clientWidth || 1, h = canvas.clientHeight || 1; view.W = w; view.H = h;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, QUALITY[quality].dpr)); renderer.setSize(w, h, false);
    cam.aspect = w / h; fit(); view.curDist = 0; ease(1); placeCam(1);
  }
  function setQuality(q) { quality = q; sun.castShadow = QUALITY[q].shadow; renderer.shadowMap.needsUpdate = true; resize(); }

  /* --- di chuyển, va chạm, tìm đường đơn giản --- */
  const allObstacles = () => { const o = obstacles.concat(treeObstacles); for (const L of lots.values()) o.push(...L.obst); return o; };
  function collide(av) {
    if (av === me) for (const o of avatars.values()) { if (!o.remote) continue; const dx = me.x - o.x, dz = me.z - o.z, d = Math.hypot(dx, dz); if (d < 0.55 && d > 1e-4) { me.x = o.x + (dx / d) * 0.55; me.z = o.z + (dz / d) * 0.55; } }
    for (const [ox, oz, rr] of allObstacles()) { const dx = av.x - ox, dz = av.z - oz, d = Math.hypot(dx, dz), R = rr + 0.3; if (d < R && d > 1e-4) { av.x = ox + (dx / d) * R; av.z = oz + (dz / d) * R; } } }
  function planPath(x0, z0, x1, z1) {
    const pts = [[x1, z1]]; const obs = allObstacles();
    for (let iter = 0; iter < 3; iter++) {
      const [ax, az] = iter === 0 ? [x0, z0] : [x0, z0]; const [bx, bz] = pts[0];
      let hit = null, best = Infinity;
      for (const [ox, oz, rr] of obs) {
        const vx = bx - ax, vz = bz - az, L2 = vx * vx + vz * vz; if (L2 < 1e-6) continue;
        const t = Math.max(0, Math.min(1, ((ox - ax) * vx + (oz - az) * vz) / L2)), px = ax + vx * t, pz = az + vz * t, d = Math.hypot(ox - px, oz - pz);
        if (d < rr + 0.35 && t > 0.02 && t < 0.98 && t < best) { best = t; hit = [ox, oz, rr, vx, vz, px, pz]; }
      }
      if (!hit) break;
      const [ox, oz, rr, vx, vz, px, pz] = hit; let nx = -vz, nz = vx; const nl = Math.hypot(nx, nz) || 1; nx /= nl; nz /= nl;
      if ((px - ox) * nx + (pz - oz) * nz < 0) { nx = -nx; nz = -nz; }
      pts.unshift([ox + nx * (rr + 0.9), oz + nz * (rr + 0.9)]);
    }
    return pts;
  }
  let moveCb = null;                // promise resolve cho walkTo đang chờ
  function walkTo(x, z, opts = {}) {
    if (moveCb) { moveCb(false); moveCb = null; }
    me.path = planPath(me.x, me.z, x, z); me.faceTo = opts.face || null; me.run = opts.run || Math.hypot(x - me.x, z - me.z) > 14;
    showTarget(opts.marker === false ? null : [x, z]);
    return new Promise((res) => { moveCb = res; });
  }
  function teleport(x, z, h) {
    if (moveCb) { moveCb(true); moveCb = null; }
    spawn(14, me.x, 0.6, me.z, { color: [0xffffff, 0xfff3a0], speed: 1.2, up: 1.5, g: 2, size: 0.09, life: 0.6 });
    me.x = x; me.z = z; if (h != null) me.h = h; me.path = []; view.tx = x; view.tz = z; collide(me);
    spawn(14, x, 0.6, z, { color: [0xffffff, 0xfff3a0], speed: 1.2, up: 1.5, g: 2, size: 0.09, life: 0.6 }); emitMove(true); labelsDirty = true;
  }
  const targetRing = new THREE.Mesh(new THREE.RingGeometry(0.28, 0.4, 20).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xfff7c2, transparent: true, opacity: 0.9, depthWrite: false })); targetRing.visible = false; world.add(targetRing);
  function showTarget(p) { if (!p) { targetRing.visible = false; return; } targetRing.position.set(p[0], 0.05, p[1]); targetRing.visible = true; targetRing.userData.t0 = clock; }
  // đứng cạnh ô ruộng, quay mặt vào ô
  function standFor(L, i) {
    const [px, pz] = lotPlotXZ(L, i); let dx = me.x - px, dz = me.z - pz; const d = Math.hypot(dx, dz) || 1; dx /= d; dz /= d;
    let sx = px + dx * 0.85, sz = pz + dz * 0.85;
    for (const o of avatars.values()) if (o.remote && Math.hypot(o.x - sx, o.z - sz) < 0.6) { const ax = -dz, az = dx; sx = px + ax * 0.85; sz = pz + az * 0.85; if (Math.hypot(o.x - sx, o.z - sz) < 0.6) { sx = px - ax * 0.85; sz = pz - az * 0.85; } break; }
    return { x: sx, z: sz, face: Math.atan2(px - sx, pz - sz), plot: [px, pz] };
  }
  const propStand = (name, owner) => {
    if (name === 'shop') { const p = props.shop.mesh.position; return { x: p.x + 0.2, z: p.z + 1.9, face: Math.PI }; }
    if (name === 'silo') { const p = props.silo.mesh.position; return { x: p.x - 0.6, z: p.z + 1.9, face: Math.PI }; }
    const L = lots.get(owner || meName); if (!L) return null;
    if (name === 'barn') return { x: L.house.position.x - 0.4, z: L.house.position.z + 2.4, face: Math.PI };
    if (name === 'home') return { x: L.house.position.x - 0.4, z: L.house.position.z + 2.6, face: Math.PI };
    if (name === 'gate') return { x: L.cx + 7.2, z: L.cz + 2, face: -Math.PI / 2 };
    return null;
  };

  // gửi vị trí: game.js sẽ điều tiết tần suất
  let lastSent = { x: 0, z: 0, h: 0, a: '' }, moveSeq = 0;
  function emitMove(force) {
    if (!api.onMove || mode !== 'game') return;
    const a = me.act ? me.act.anim : me.moving > 0.05 ? (me.speed > 5.5 ? 'run' : 'walk') : 'idle';
    if (!force && a === lastSent.a && Math.hypot(me.x - lastSent.x, me.z - lastSent.z) < 0.05 && Math.abs(me.h - lastSent.h) < 0.05) return;
    lastSent = { x: me.x, z: me.z, h: me.h, a }; api.onMove({ x: +me.x.toFixed(2), z: +me.z.toFixed(2), h: +me.h.toFixed(2), a, k: me.k < 0 ? 0 : me.k, urgent: !!force });
  }
  function startAct(av, anim) {
    const A = ACT[anim]; if (!A) return null;
    let hitRes, doneRes; const hit = new Promise((r) => (hitRes = r)), done = new Promise((r) => (doneRes = r));
    av.act = { anim, t0: clock, dur: A.dur, hitAt: A.dur * A.hit, hitDone: false, hitRes, doneRes };
    return { hit, done };
  }

  /* --- điều khiển: joystick, bàn phím, chạm --- */
  const keys = new Set(); const joy = { x: 0, y: 0, on: false };
  window.addEventListener('keydown', (e) => {
    if (mode !== 'game' || e.target.closest && e.target.closest('input,textarea,select')) return;
    const k = e.key.toLowerCase(); if (['w', 'a', 's', 'd', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright', 'shift'].includes(k)) { keys.add(k); if (k.startsWith('arrow')) e.preventDefault(); }
  });
  window.addEventListener('keyup', (e) => keys.delete(e.key.toLowerCase()));
  window.addEventListener('blur', () => keys.clear());
  if (joyEl) {
    const knob = joyEl.firstElementChild; let id = null, cx = 0, cy = 0;
    const set = (x, y) => { const R = joyEl.offsetWidth / 2 || 55, dx = x - cx, dy = y - cy, d = Math.hypot(dx, dy), m = Math.min(d, R * 0.8); joy.x = d ? (dx / d) * (m / (R * 0.8)) : 0; joy.y = d ? (dy / d) * (m / (R * 0.8)) : 0; if (knob) knob.style.transform = `translate(${joy.x * R * 0.55}px,${joy.y * R * 0.55}px)`; };
    joyEl.addEventListener('pointerdown', (e) => { id = e.pointerId; joyEl.setPointerCapture(id); const rc = joyEl.getBoundingClientRect(); cx = rc.left + rc.width / 2; cy = rc.top + rc.height / 2; joy.on = true; set(e.clientX, e.clientY); e.preventDefault(); });
    joyEl.addEventListener('pointermove', (e) => { if (e.pointerId === id) set(e.clientX, e.clientY); });
    const end = (e) => { if (e.pointerId !== id) return; id = null; joy.on = false; joy.x = joy.y = 0; if (knob) knob.style.transform = ''; };
    joyEl.addEventListener('pointerup', end); joyEl.addEventListener('pointercancel', end);
  }
  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
  function pick(px, py) {
    const rc = canvas.getBoundingClientRect(); ndc.set(((px - rc.left) / rc.width) * 2 - 1, -((py - rc.top) / rc.height) * 2 + 1); ray.setFromCamera(ndc, cam);
    const o = ray.ray.origin, d = ray.ray.direction; let best = null;
    for (const h of [0.9, 0.55, TILE_TOP]) {
      const k = (h - o.y) / d.y; if (!(k > 0)) continue; const x = o.x + d.x * k, z = o.z + d.z * k;
      for (const L of lots.values()) {
        const c = Math.round((x - L.fx) / P + (L.cols - 1) / 2), rw = Math.round((z - L.fz) / P + (L.rows - 1) / 2);
        if (c < 0 || rw < 0 || c >= L.cols || rw >= L.rows) continue; const i = rw * L.cols + c; if (i >= L.n) continue;
        const [tx, tz] = lotPlotXZ(L, i); if (Math.abs(x - tx) > 0.56 || Math.abs(z - tz) > 0.56) continue;
        if (h > TILE_TOP) { const st = L.stages[i], cell = L.plots[i]; if (!cell || st == null || (CROP_H[cell.crop] || CROP_H._generic)[st] + TILE_TOP < h) continue; }
        best = { lot: L.name, plot: i, dist: k }; break;
      }
      if (best) break;
    }
    const hit = mode === 'game' ? ray.intersectObjects(hits.filter((x) => x.parent.visible), false)[0] : null;
    if (hit && (!best || hit.distance < best.dist)) return { prop: hit.object.userData.prop, owner: hit.object.userData.owner };
    if (best) return best;
    const k = -o.y / d.y; return k > 0 ? { ground: [o.x + d.x * k, o.z + d.z * k] } : null;
  }
  function tapProp(name, owner) { const pr = name === 'barn' ? null : props[name]; if (pr) pr.pop = clock; if (api.onTapProp) api.onTapProp(name, owner || null); }
  const ptr = new Map(); let drag = null;
  canvas.addEventListener('pointerdown', (e) => {
    if (mode !== 'game') return;
    ptr.set(e.pointerId, { x: e.clientX, y: e.clientY }); try { canvas.setPointerCapture(e.pointerId); } catch (_) { /* */ }
    if (ptr.size === 1) drag = { x: e.clientX, y: e.clientY, t: performance.now(), moved: false };
    else if (ptr.size === 2) { const [a, b] = [...ptr.values()]; drag = { moved: true, pinch: Math.hypot(a.x - b.x, a.y - b.y), zoom: view.zoom }; }
  });
  canvas.addEventListener('pointermove', (e) => {
    if (mode !== 'game') return; const p = ptr.get(e.pointerId);
    if (!p) { if (e.pointerType === 'mouse') { const h = pick(e.clientX, e.clientY); canvas.classList.toggle('hot', !!(h && (h.prop || h.lot))); } return; }
    const dx = e.clientX - p.x, dy = e.clientY - p.y; p.x = e.clientX; p.y = e.clientY; if (!drag) return;
    if (ptr.size === 2 && drag.pinch) { const [a, b] = [...ptr.values()]; view.zoom = THREE.MathUtils.clamp(drag.zoom * (drag.pinch / Math.max(20, Math.hypot(a.x - b.x, a.y - b.y))), 0.55, 1.6); }
    else if (ptr.size === 1) {
      if (!drag.moved && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 9) return; drag.moved = true;
      view.az = view.az - dx * 0.006; view.el = THREE.MathUtils.clamp(view.el + dy * 0.004, 0.45, 1.15);
    }
    labelsDirty = true;
  });
  const up = (e) => {
    if (!ptr.has(e.pointerId)) return; ptr.delete(e.pointerId);
    if (drag && !drag.moved && e.type === 'pointerup' && performance.now() - drag.t < 700) {
      const h = pick(e.clientX, e.clientY);
      if (h && h.prop) tapProp(h.prop, h.owner);
      else if (h && h.lot != null) { if (api.onTapPlot) api.onTapPlot(h.lot, h.plot); }
      else if (h && h.ground) { walkTo(h.ground[0], h.ground[1]).then((ok) => ok && api.onArrive && api.onArrive()); }
    }
    if (ptr.size === 0) drag = null; else if (ptr.size === 1) { const [a] = [...ptr.values()]; drag = { x: a.x, y: a.y, t: 0, moved: true }; }
  };
  canvas.addEventListener('pointerup', up); canvas.addEventListener('pointercancel', up);
  canvas.addEventListener('contextmenu', (e) => { if (mode === 'game') e.preventDefault(); });
  canvas.addEventListener('wheel', (e) => { if (mode !== 'game') return; e.preventDefault(); view.zoom = THREE.MathUtils.clamp(view.zoom * (e.deltaY > 0 ? 1.08 : 0.925), 0.55, 1.6); labelsDirty = true; }, { passive: false });

  /* --- vòng lặp --- */
  const easeBack = (k) => 1 + 2.70158 * Math.pow(k - 1, 3) + 1.70158 * Math.pow(k - 1, 2);
  let npcs = [];                    // nông dân "biểu diễn" ở màn hình tiêu đề
  function stepMe(dt) {
    let ix = 0, iz = 0;
    if (mode === 'game') {
      if (keys.has('w') || keys.has('arrowup')) iz -= 1; if (keys.has('s') || keys.has('arrowdown')) iz += 1;
      if (keys.has('a') || keys.has('arrowleft')) ix -= 1; if (keys.has('d') || keys.has('arrowright')) ix += 1;
      if (joy.on) { ix += joy.x; iz += joy.y; }
    }
    const mag = Math.min(1, Math.hypot(ix, iz));
    let vx = 0, vz = 0, speed = 0;
    if (mag > 0.08) {
      if (me.path.length || me.pending) { me.path = []; if (moveCb) { moveCb(false); moveCb = null; } showTarget(null); if (api.onCancel) api.onCancel(); }
      if (me.act && me.act.anim !== 'water') { /* hành động đang chạy: chờ xong */ }
      else {
        const az = BASE_AZ + view.az, fx = -Math.sin(az), fz = -Math.cos(az), rx = Math.cos(az), rz = -Math.sin(az); // hướng camera
        const dx = (rx * ix - fx * iz) / (Math.hypot(ix, iz) || 1), dz = (rz * ix - fz * iz) / (Math.hypot(ix, iz) || 1);
        speed = (keys.has('shift') || mag > 0.97 && joy.on ? RUN : WALK) * Math.max(0.35, mag); vx = dx * speed; vz = dz * speed;
      }
    } else if (me.path.length && !me.act) {
      const [tx, tz] = me.path[0], dx = tx - me.x, dz = tz - me.z, d = Math.hypot(dx, dz);
      speed = me.run ? RUN : WALK;
      if (d < Math.max(0.08, speed * dt)) { me.x = tx; me.z = tz; me.path.shift(); if (!me.path.length) { showTarget(null); if (me.faceTo != null) me.h = me.faceTo; if (moveCb) { const cb = moveCb; moveCb = null; cb(true); } } }
      else { vx = (dx / d) * speed; vz = (dz / d) * speed; }
    }
    if (speed > 0 && (vx || vz)) { me.x += vx * dt; me.z += vz * dt; me.h = lerpAngle(me.h, Math.atan2(vx, vz), Math.min(1, dt * 12)); collide(me); }
    me.moving = Math.hypot(vx, vz); me.speed = me.moving; if (me.moving) me.phase += dt * me.moving * 2.1;
    const lot = lotAt(me.x, me.z); if (lot !== curLot) { curLot = lot; labelsDirty = true; if (api.onLot && mode === 'game') api.onLot(lot); }
  }
  function stepRemote(av, dt) {
    const dx = av.tx - av.x, dz = av.tz - av.z, d = Math.hypot(dx, dz);
    if (d > 18) { av.x = av.tx; av.z = av.tz; }
    else if (d > 0.02) { const k = Math.min(1, dt * 8); av.x += dx * k; av.z += dz * k; }
    av.moving = d > 0.06 ? Math.min(RUN, d * 8) : 0; av.speed = av.moving; if (av.moving) { av.phase += dt * Math.max(3, av.moving) * 2.1; av.h = lerpAngle(av.h, Math.atan2(dx, dz), Math.min(1, dt * 10)); }
    else av.h = lerpAngle(av.h, av.th, Math.min(1, dt * 8));
  }
  function stepAct(av) {
    const A = av.act; if (!A) return;
    const k = clock - A.t0;
    if (A.anim === 'water' && k > A.dur * 0.25 && k < A.dur * 0.88) { const sx = av.x + Math.sin(av.h) * 0.75, sz = av.z + Math.cos(av.h) * 0.75; spawn(2, sx, 0.75, sz, { color: [0x4fc3f7, 0x9be1ff, 0x2fa8e8], speed: 0.15, up: -0.5, g: 8, size: 0.05, life: 0.35, vx: Math.sin(av.h) * 0.5, vz: Math.cos(av.h) * 0.5 }); }
    if (!A.hitDone && k >= A.hitAt) { A.hitDone = true; actFx(av, A.anim); if (A.hitRes) A.hitRes(); }
    if (k >= A.dur) { av.act = null; if (A.doneRes) A.doneRes(); if (av === me) emitMove(true); }
  }
  function update(dt) {
    const t = clock;
    if (mode === 'title') { view.az = Math.sin(t * 0.1) * 0.35 + 0.1; view.el = 0.62; for (const n of npcs) n(t, dt); }
    else { stepMe(dt); stepAct(me); }
    for (const av of avatars.values()) { if (av.remote) stepRemote(av, dt); stepAct(av); }
    ease(dt); placeCam(dt);
    if (tilesDirty) rebuildTiles();
    // cây trồng: dồn vào InstancedMesh theo (loại, giai đoạn)
    const counts = new Map(); let mk = 0; const now = Date.now(), wind = REDUCED ? 0.3 : 1;
    for (const L of lots.values()) {
      if (Math.hypot(L.cx - view.tx, L.cz - view.tz) > 60) continue;
      const tt = now + L.off, mine = L.name === meName;
      for (let i = 0; i < L.n; i++) {
        const c = L.plots[i]; if (!c) { L.stages[i] = null; continue; }
        const kind = CROPS[c.crop] ? c.crop : '_generic', st = stageOf(c, tt);
        if (L.stages[i] !== st) { if (L.stages[i] != null || L.popNew) L.pops[i] = t; L.stages[i] = st; }
        const key = kind + st, m = cropMeshes.get(key); const n = counts.get(key) || 0; if (n >= 360) continue;
        const [x, z] = lotPlotXZ(L, i), ph = i * 1.7 + L.cx;
        const kp = (t - (L.pops[i] ?? -9)) / 0.5; let s = kp >= 1 || kp < 0 ? 1 : 0.35 + 0.65 * easeBack(Math.max(0, kp));
        if (st === 3) s *= 1 + 0.045 * Math.sin(t * 4.2 + ph);
        const sh = t - (L.shakes[i] ?? -9) < 0.4 ? Math.sin((t - L.shakes[i]) * 40) * 0.12 : 0;
        _m.compose(_v.set(x, TILE_TOP - 0.02, z), _q.setFromEuler(_e.set(Math.cos(t * 1.3 + ph) * 0.03 * wind, (i * 1.7) % 0.5 - 0.25, Math.sin(t * 1.7 + ph) * 0.045 * wind + sh)), _s.set(s, s, s));
        m.setMatrixAt(n, _m); counts.set(key, n + 1);
        const visit = !mine && curLot === L.name;
        if (mode === 'game' && mk < 80 && (mine ? st === 3 : visit && (st === 3 || (!c.watered && tt < c.readyAt))) && (mine || visit)) {
          const h = (CROP_H[c.crop] || CROP_H._generic)[st];
          _m.compose(_v.set(x, TILE_TOP + h + 0.42 + Math.sin(t * 3 + ph) * 0.07, z), _q.setFromEuler(_e.set(0, t * 2 + ph, 0)), _s.set(1, 1.35, 1)); markers.setMatrixAt(mk, _m); markers.setColorAt(mk, st === 3 ? GOLD : BLUE); mk++;
        }
      }
      if (mode === 'game' && curLot === L.name && !mine) for (let i = 0; i < L.n && mk < 80; i++) if (!L.plots[i] && !L.tilled[i]) { const [x, z] = lotPlotXZ(L, i); _m.compose(_v.set(x, 0.55 + Math.sin(t * 3 + i) * 0.06, z), _q.setFromEuler(_e.set(0, t * 2 + i, 0)), _s.set(0.8, 1.1, 0.8)); markers.setMatrixAt(mk, _m); markers.setColorAt(mk, TAN); mk++; }
      L.popNew = true;
    }
    for (const [key, m] of cropMeshes) { m.count = counts.get(key) || 0; if (m.count) m.instanceMatrix.needsUpdate = true; }
    markers.count = mk; markers.instanceMatrix.needsUpdate = true; markers.instanceColor.needsUpdate = true;
    drawAvatars(t, visibleAvatars());
    const cloudsOn = cam.position.y < 15; // camera cao (điện thoại dọc) thì mây che màn hình → ẩn
    for (const m of clouds) { m.visible = cloudsOn; m.position.x += m.userData.v * dt; if (m.position.x > view.tx + 60) m.position.x = view.tx - 60; if (Math.abs(m.position.z - view.tz) > 60) m.position.z = view.tz + (Math.random() - 0.5) * 80; }
    if (props.water) props.water.material.emissiveIntensity = 0.25 + Math.sin(t * 1.5) * 0.06;
    for (const pr of Object.values(props)) if (pr.mesh) { const k = (t - pr.pop) / 0.45; pr.mesh.scale.setScalar(k >= 1 || k < 0 ? 1 : 1 + Math.sin(k * Math.PI) * 0.12 * (1 - k)); }
    if (targetRing.visible) { const k = (t - targetRing.userData.t0) % 1; targetRing.scale.setScalar(1 + k * 0.4); targetRing.material.opacity = 0.9 * (1 - k * 0.6); }
    for (let i = tweens.length - 1; i >= 0; i--) { const tw = tweens[i], k = Math.min(1, (t - tw.t0) / tw.dur); tw.fn(k); if (k >= 1) { tweens.splice(i, 1); if (tw.done) tw.done(); } }
    for (let i = 0; i < NP; i++) { const q = pp[i]; if (q.life <= 0) continue; q.life -= dt; q.vy -= q.g * dt; q.x += q.vx * dt; q.y += q.vy * dt; q.z += q.vz * dt; const s = q.life <= 0 ? 0 : q.s * Math.min(1, (q.life / q.max) * 1.6); _m.makeScale(s, s, s).setPosition(q.x, q.y, q.z); parts.setMatrixAt(i, _m); }
    parts.instanceMatrix.needsUpdate = true;
    if (mode === 'game') emitMove(false);
    updateLabels(t);
  }
  let raf = 0, last = 0, running = false, visible = true, slow = 0, frames = 0, acc = 0;
  function frame(now) {
    raf = requestAnimationFrame(frame);
    const dt = Math.min(0.1, (now - last) / 1000 || 0.016); last = now; clock += dt;
    update(dt); renderer.render(scene, cam);
    frames++; acc += dt;
    if (frames >= 80) { const avg = acc / frames; frames = 0; acc = 0; if (avg > 0.03 && ++slow >= 2 && quality < QUALITY.length - 1) { slow = 0; setQuality(quality + 1); } else if (avg <= 0.03) slow = 0; }
  }
  const run = () => { const want = visible && !document.hidden && !NOLOOP; if (want && !running) { running = true; last = performance.now(); frames = 0; acc = 0; raf = requestAnimationFrame(frame); } else if (!want && running) { running = false; cancelAnimationFrame(raf); } };
  document.addEventListener('visibilitychange', run);
  if ('IntersectionObserver' in window) new IntersectionObserver((es) => { visible = es[0].isIntersecting; run(); }).observe(canvas);
  if ('ResizeObserver' in window) new ResizeObserver(resize).observe(canvas); else window.addEventListener('resize', resize);
  canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); running = false; cancelAnimationFrame(raf); });
  canvas.addEventListener('webglcontextrestored', () => { run(); });

  /* --- màn hình tiêu đề: một góc làng mẫu với vài nông dân đang làm việc --- */
  function demo() {
    for (const n of [...lots.keys()]) { world.remove(lots.get(n).group); lots.delete(n); }
    hits.splice(0, hits.length, ...hits.filter((h) => h.userData.prop === 'shop' || h.userData.prop === 'silo'));
    avatars.clear(); tilesDirty = true; meName = '';
    const now = Date.now(), mk = (spec) => spec.map((s) => { if (!s) return null; const [crop, st] = s.split(':'); const k = [0.1, 0.5, 0.8, 1][+st]; return +st === 3 ? { crop, plantedAt: now - 2e9, readyAt: now - 1e9, watered: false } : { crop, plantedAt: now - k * 4e9, readyAt: now + (1 - k) * 4e9, watered: st === '2' }; });
    const a = ensureLot({ name: 'demo-a', x: 0, y: 0 }); setLotPlots(a, mk(['pumpkin:3', 'corn:3', 'tomato:3', 'wheat:3', 'carrot:3', 'wheat:2', 'corn:2', 'tomato:2', 'wheat:3', 'carrot:1', 'pumpkin:2', 'corn:1', 'tomato:3', '', 'carrot:3', '']), [], 0);
    a.tilled[15] = true;
    const b = ensureLot({ name: 'demo-b', x: 2, y: 0 }); setLotPlots(b, mk(['wheat:3', 'wheat:3', 'wheat:2', 'carrot:3', '', 'carrot:2', 'corn:1', 'corn:2', 'corn:3']), [], 0);
    const c = ensureLot({ name: 'demo-c', x: 0, y: 2 }); setLotPlots(c, mk(['tomato:2', 'tomato:3', '', 'pumpkin:3', 'pumpkin:1', 'carrot:3', 'wheat:1', '', 'wheat:3']), [], 0);
    ensureLot({ name: 'demo-d', x: 2, y: 2 });
    const npc = (name, lot, i, anim) => { const L = lots.get(lot), [px, pz] = lotPlotXZ(L, i), av = newAvatar(name, px + 0.7, pz + 0.1, -Math.PI / 2); av.remote = false; avatars.set(name, av); return { av, run: (t) => { if (!av.act || clock - av.act.t0 > av.act.dur + 0.8) startAct(av, anim); } }; };
    const n1 = npc('demo1', 'demo-a', 13, 'hoe'), n2 = npc('demo2', 'demo-a', 6, 'water'), n3 = npc('demo3', 'demo-b', 4, 'sow');
    const walker = newAvatar('demo4', SQUARE[0] - 6, SQUARE[1] - 1, 0); walker.remote = false; avatars.set('demo4', walker);
    const w2 = newAvatar('demo5', SQUARE[0] - 1, SQUARE[1] + 1.5, 2.4); w2.remote = false; avatars.set('demo5', w2);
    npcs = [n1.run, n2.run, n3.run, (t, dt) => { const a2 = t * 0.35; const x = SQUARE[0] + Math.cos(a2) * 4.6, z = SQUARE[1] + Math.sin(a2) * 4.6; walker.moving = WALK; walker.speed = WALK; walker.phase += dt * 9; walker.h = Math.atan2(x - walker.x, z - walker.z); walker.x = x; walker.z = z; },
      () => { if (!w2.act || clock - w2.act.t0 > 3) startAct(w2, 'wave'); }];
    me.name = ''; me.x = 1e4; view.tx = 5.2; view.tz = 6.2;
  }

  /* --- API cho game.js --- */
  Object.assign(api, {
    setMode(m) { if (m === mode) return; mode = m; canvas.classList.toggle('play', m === 'game'); if (joyEl) joyEl.hidden = m !== 'game'; view.az = 0; view.el = m === 'game' ? 0.74 : 0.62; view.zoom = 1; if (m === 'title') demo(); else { npcs = []; for (const n of [...avatars.keys()]) if (n.startsWith('demo')) avatars.delete(n); } fit(); labelsDirty = true; },
    setInsets(i) { Object.assign(view.inset, i); fit(); },
    setFormat(fn) { if (typeof fn === 'function') { fmt = fn; for (const el of timerEls) el.textContent = ''; } },
    setLabels(map) { for (const [k, v] of Object.entries(map)) { if (k === 'signMine') { api.signMine = v; continue; } if (propEls[k] && propEls[k].textContent !== v) { propEls[k].textContent = v; propEls[k]._w = 0; } } },
    setSilo(k) { const s = 0.25 + Math.max(0, Math.min(1, k)) * 1.0; if (props.grain) props.grain.scale.set(s, s, s); },
    setMe(name) {
      if (meName && meName !== name) { const L = lots.get(meName); if (L) { world.remove(L.group); lots.delete(meName); } }
      for (const n of [...lots.keys()]) if (n.startsWith('demo')) { world.remove(lots.get(n).group); lots.delete(n); }
      hits.splice(0, hits.length, ...hits.filter((h) => h.userData.prop === 'shop' || h.userData.prop === 'silo'));
      meName = name; me.name = name; me.look = lookOf(name); me.k = 0; tilesDirty = true; labelsDirty = true;
    },
    setWorld(farms, off) { for (const f of farms) ensureLot({ ...f, off }); removeFarLots(me.x, me.z); },
    setFarm(name, d) { const L = lots.get(name); if (!L) return; setLotPlots(L, d.plots, d.tilled, d.off); if (d.canExpand != null) { L.canExpand = d.canExpand; L.expand.visible = name === meName && d.canExpand; } if (d.level) L.level = d.level; },
    hasLot: (name) => lots.has(name),
    lotCenter(name) { const L = lots.get(name); return L ? [L.cx, L.cz] : null; },
    lotAt,
    near(x, z, r = 1.2) { return Math.hypot(me.x - x, me.z - z) <= r; },
    teleport, walkTo,
    async walkToPlot(owner, i, opt = {}) {
      const L = lots.get(owner); if (!L) return false; const s = standFor(L, i);
      if (Math.hypot(me.x - s.x, me.z - s.z) < 0.35) { me.h = s.face; return true; }
      if (opt.skip) { teleport(s.x, s.z, s.face); return true; }
      const ok = await walkTo(s.x, s.z, { face: s.face, marker: false }); if (ok) me.h = Math.atan2(s.plot[0] - me.x, s.plot[1] - me.z); return ok;
    },
    async walkToProp(name, owner, opt = {}) {
      const s = propStand(name, owner); if (!s) return false;
      if (Math.hypot(me.x - s.x, me.z - s.z) < 1.2) return true;
      if (opt.skip) { teleport(s.x, s.z, s.face); return true; }
      return walkTo(s.x, s.z, { face: s.face, run: true });
    },
    propStand,
    act(anim) { me.k = (me.k < 0 ? 0 : me.k) + 1; const r = startAct(me, anim); emitMove(true); return r; },
    stopWalk() { me.path = []; if (moveCb) { moveCb(false); moveCb = null; } showTarget(null); },
    setRemote(rows, full) {
      const seen = new Set();
      for (const [name, x, z, h, a, k] of rows) {
        if (name === meName) continue; seen.add(name);
        let av = avatars.get(name); if (!av) { av = newAvatar(name, x, z, h); avatars.set(name, av); }
        av.tx = x; av.tz = z; av.th = h; av.seen = clock;
        if (k !== av.k) { const first = av.k < 0; av.k = k; if (!first && ACT[a]) { startAct(av, a); if (a === 'wave' || a === 'cheer') api.bubble(name, a === 'wave' ? '👋' : '🎉'); } }
      }
      if (full) for (const [n, av] of avatars) if (av.remote && !seen.has(n)) avatars.delete(n);
    },
    remoteCount: () => [...avatars.values()].filter((a) => a.remote).length,
    emote(name, kind) { const av = name === meName || !name ? me : avatars.get(name); if (!av) return; if (av === me) { api.act(kind); } else startAct(av, kind); api.bubble(name || meName, kind === 'wave' ? '👋' : '🎉'); },
    bubble(name, text, dur = 1.8) {
      const av = name === meName ? me : avatars.get(name); if (!av || !labelBox) return;
      if (av.bubble) av.bubble.el.remove(); const el = document.createElement('div'); el.className = 'bub'; el.textContent = text; labelBox.appendChild(el);
      av.bubble = { el, t0: clock, until: clock + dur };
    },
    coop(a, b) {
      for (const n of [a, b]) { const av = n === meName ? me : avatars.get(n); if (!av) continue; spawn(14, av.x, 2.0, av.z, { color: [0xff5f9a, 0xff9ad1, 0xffd1e6, 0xffffff], speed: 0.8, up: 1.8, g: 1.2, size: 0.08, life: 1.1 }); api.bubble(n, '💞', 2.2); }
    },
    fx(type, owner, i, crop) {
      const L = lots.get(owner); if (!L || i < 0 || i >= L.n) return; const [x, z] = lotPlotXZ(L, i);
      if (type === 'plant' || type === 'till') { L.pops[i] = clock; spawn(10, x, TILE_TOP + 0.05, z, { color: [0x8a5a3a, 0xb98d5c, 0x6e4526], speed: 1.1, up: 2, size: 0.06, life: 0.5, spread: 0.3 }); }
      else if (type === 'water') { L.pops[i] = clock - 0.3; spawn(10, x, TILE_TOP + 0.05, z, { color: [0x9be1ff, 0xffffff], speed: 1.1, up: 1.5, size: 0.045, life: 0.4, spread: 0.4 }); }
      else if (type === 'harvest') {
        const g = new THREE.Mesh(cropGeo(crop, 3), MAT); g.position.set(x, TILE_TOP, z); world.add(g);
        tween(0.6, (k) => { const s = k < 0.3 ? 1 + k : 1.3 * (1 - (k - 0.3) / 0.7); g.scale.setScalar(Math.max(0.001, s)); g.position.y = TILE_TOP + k * 1.5; g.rotation.y = k * 5; }, () => world.remove(g));
      } else if (type === 'deny') L.shakes[i] = clock;
    },
    floatText(owner, i, text, cls) {
      if (!labelBox) return; const L = lots.get(owner); const d = document.createElement('div'); d.className = 'ft ' + (cls || ''); d.textContent = text; labelBox.appendChild(d);
      const [x, z] = L && i >= 0 && i < L.n ? lotPlotXZ(L, i) : [me.x, me.z]; place(d, x, TILE_TOP + 1.1, z);
      d.addEventListener('animationend', () => d.remove()); setTimeout(() => d.remove(), 1600);
    },
    floatAbove(text, cls) { if (!labelBox) return; const d = document.createElement('div'); d.className = 'ft ' + (cls || ''); d.textContent = text; labelBox.appendChild(d); place(d, me.x, 2.2, me.z); d.addEventListener('animationend', () => d.remove()); setTimeout(() => d.remove(), 1600); },
    resetView() { view.az = 0; view.el = 0.74; view.zoom = 1; labelsDirty = true; },
    demo,
    renderOnce(t) { if (t != null) { const dt = Math.max(0.001, Math.min(0.1, t - clock)); clock = t; resize(); update(dt); } else { resize(); update(0.016); } renderer.render(scene, cam); },
    stop() { visible = false; run(); }, start() { visible = true; run(); },
    info: () => ({ quality, calls: renderer.info.render.calls, tris: renderer.info.render.triangles, running, lots: lots.size, avatars: avatars.size }),
    cam: () => ({ az: view.az, el: view.el, zoom: view.zoom, W: view.W, H: view.H, inset: { ...view.inset }, dist: view.dist }),
    project: (x, y, z) => { const [sx, sy, ok] = project(x, y, z); return { x: sx, y: sy, ok }; },
    plotXZ(owner, i) { const L = lots.get(owner); return L ? lotPlotXZ(L, i) : null; },
    joyState: () => ({ ...joy }),
  });
  // Object.assign không chép getter → khai báo riêng để luôn đọc giá trị hiện tại
  Object.defineProperties(api, { pos: { get: () => ({ x: me.x, z: me.z, h: me.h }) }, curLot: { get: () => curLot }, walking: { get: () => me.path.length > 0 } });
  demo();
  resize(); update(0); renderer.render(scene, cam); run();
  return api;
}

const canvas = document.getElementById('scene');
let api = null;
try { api = canvas ? start(canvas, document.getElementById('labels'), document.getElementById('joy')) : null; } catch (e) { console.warn('Farm3D:', e); api = null; }
if (api) { window.Farm3D = api; window.__farm3d = api; window.__renderOnce = (t) => api.renderOnce(t); window.dispatchEvent(new Event('farm3d:ready')); }
else { window.Farm3D = null; window.dispatchEvent(new Event('farm3d:fail')); }
