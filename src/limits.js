'use strict';
const { ipKey } = require('./auth');
// Giới hạn tạo tài khoản khách (/api/guest) – cửa sổ cố định, kiểm tra TRONG RAM TRƯỚC (review R1).
// * Mọi luật được xét trong RAM trước; yêu cầu bị từ chối KHÔNG gửi lệnh nào tới Redis.
// * Chỉ những luật có `persist: true` (ở đây: tổng số khách mỗi ngày của cả máy chủ) được đếm thêm trên Redis (Upstash),
//   và chỉ khi mọi luật trong RAM còn dưới mức: 1 lệnh INCR cho mỗi khách được tạo (+1 PEXPIRE cho lần đầu mỗi ngày).
//   Nhờ vậy giới hạn tổng/ngày vẫn giữ sau khi máy chủ khởi động lại. Nếu Redis báo đã vượt, số đó được ghi vào RAM nên
//   các yêu cầu sau bị từ chối mà không tốn lệnh Redis nào. Redis lỗi → chỉ dùng bộ đếm RAM.
// * Các luật theo IP / mạng / phút chỉ ở RAM (mất khi khởi động lại; tổng/ngày trên Redis vẫn chặn trên).
class Counters {
  constructor({ store, now = () => Date.now() } = {}) { this.store = store; this.now = now; this.mem = new Map(); this.redisCmds = 0; }
  slot(r) { const t = this.now(), s = Math.floor(t / r.windowMs); return { key: `lim:${r.name}:${r.windowMs}:${s}`, exp: (s + 1) * r.windowMs, t }; }
  get(r) { const { key, t } = this.slot(r); const e = this.mem.get(key); return e && e.exp > t ? e.n : 0; }
  set(r, n) {
    const { key, exp, t } = this.slot(r); this.mem.set(key, { n, exp });
    if (this.mem.size > 50000) for (const [k, v] of this.mem) if (v.exp <= t) this.mem.delete(k);
  }
  // rules: [{name, windowMs, max, code, persist?}] → rule bị vượt, hoặc null (khi đó mọi bộ đếm đã +1)
  // Review N1: RAM counters are reserved SYNCHRONOUSLY (before any await), so concurrent requests cannot all pass the
  // checks while one of them waits for Redis; on refusal by Redis the reservation is released.
  async take(rules) {
    for (const r of rules) if (this.get(r) >= r.max) return r;                 // 0 lệnh Redis khi bị từ chối
    const held = rules.map((r) => { const s = this.slot(r); this.set(r, this.get(r) + 1); return s.key; });
    const release = () => rules.forEach((r, i) => { const e = this.mem.get(held[i]); if (e && e.n > 0) e.n--; });
    for (const r of rules) {
      if (!r.persist || !this.store || typeof this.store.incr !== 'function') continue;
      const { key, exp, t } = this.slot(r);
      let remote = 0;
      try { this.redisCmds++; remote = Number(await this.store.incr(key, exp - t + 1000)) || 0; } catch { remote = 0; }
      if (remote > r.max) { release(); this.set(r, Math.max(this.get(r), remote)); return r; }
      if (remote > this.get(r)) this.set(r, remote);                          // bắt kịp số đếm trước khi khởi động lại
    }
    return null;
  }
}
// Nhóm mạng cho giới hạn rộng hơn: IPv6 → /48 (dạng đầy đủ), IPv4 → /24
function netKey(ip) {
  const k = ipKey(ip); // IPv4 (also IPv4-mapped IPv6) or expanded IPv6 /64
  if (k.endsWith('::/64')) return k.split(':').slice(0, 3).join(':') + '::/48';
  const m = /^(\d+\.\d+\.\d+)\.\d+$/.exec(k); return m ? m[1] + '.0/24' : k;
}
module.exports = { Counters, netKey };
