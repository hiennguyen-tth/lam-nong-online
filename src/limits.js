'use strict';
// Bộ đếm giới hạn theo cửa sổ cố định (fixed window), dùng cho việc tạo tài khoản khách (/api/guest).
// Luôn đếm trong RAM; nếu store có incr() (Upstash Redis) thì đếm cả trên Redis và lấy số lớn hơn, nên giới hạn vẫn giữ
// sau khi máy chủ khởi động lại (Render free khởi động lại thường xuyên). Redis lỗi → chỉ dùng bộ đếm RAM.
class Counters {
  constructor({ store, now = () => Date.now() } = {}) { this.store = store; this.now = now; this.mem = new Map(); }
  async hit(name, windowMs) {
    const t = this.now(), slot = Math.floor(t / windowMs), key = `lim:${name}:${windowMs}:${slot}`;
    const e = this.mem.get(key); const local = (e ? e.n : 0) + 1;
    this.mem.set(key, { n: local, exp: (slot + 1) * windowMs });
    if (this.mem.size > 50000) for (const [k, v] of this.mem) if (v.exp <= t) this.mem.delete(k);
    let remote = 0;
    if (this.store && typeof this.store.incr === 'function') {
      try { remote = Number(await this.store.incr(key, (slot + 1) * windowMs - t + 1000)) || 0; } catch { remote = 0; }
    }
    return Math.max(local, remote);
  }
  // rules: [{name, windowMs, max, code}] → trả về rule đầu tiên bị vượt, hoặc null
  async take(rules) {
    for (const r of rules) if ((await this.hit(r.name, r.windowMs)) > r.max) return r;
    return null;
  }
}
// Nhóm mạng cho giới hạn rộng hơn: IPv6 → /48, IPv4 → /24
function netKey(ip) {
  if (ip.includes(':') && !ip.includes('.')) return ip.split(':').slice(0, 3).join(':') + '::/48';
  const m = /(\d+\.\d+\.\d+)\.\d+$/.exec(ip); return m ? m[1] + '.0/24' : ip;
}
module.exports = { Counters, netKey };
