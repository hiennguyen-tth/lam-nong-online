'use strict';
const crypto = require('node:crypto');
const { promisify } = require('node:util');
const scrypt = promisify(crypto.scrypt);
const NAME_RE = /^[a-zA-Z0-9_]{3,16}$/;
const RESERVED = new Set(['admin', 'system', 'server', 'root', 'moderator', '__proto__', '__meta', 'constructor', 'prototype', 'tostring', 'valueof', 'hasownproperty', 'null', 'undefined']);

const validName = (n) => typeof n === 'string' && NAME_RE.test(n) && !RESERVED.has(n.toLowerCase()) && !(n in Object.prototype) && !n.startsWith('__');
const validPassword = (p) => typeof p === 'string' && p.length >= 8 && p.length <= 128;

async function hashPassword(pw, saltHex) {
  const salt = saltHex ? Buffer.from(saltHex, 'hex') : crypto.randomBytes(16);
  const hash = await scrypt(pw, salt, 64, { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
  return { salt: salt.toString('hex'), hash: hash.toString('hex') };
}
async function verifyPassword(pw, salt, hashHex) {
  const { hash } = await hashPassword(pw, salt);
  const a = Buffer.from(hash, 'hex'), b = Buffer.from(hashHex, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
const newToken = () => crypto.randomBytes(32).toString('base64url');
const sha = (t) => crypto.createHash('sha256').update(String(t)).digest('hex');

// Token bucket: cap lần/giây
class Bucket {
  constructor(rate, burst) { this.rate = rate; this.burst = burst; this.t = burst; this.last = Date.now(); }
  take(now = Date.now()) {
    this.t = Math.min(this.burst, this.t + ((now - this.last) / 1000) * this.rate);
    this.last = now;
    if (this.t < 1) return false;
    this.t -= 1; return true;
  }
}
// Cửa sổ trượt đơn giản theo khoá (IP)
class WindowLimiter {
  constructor(max, windowMs) { this.max = max; this.w = windowMs; this.m = new Map(); }
  hit(key, now = Date.now()) {
    const arr = (this.m.get(key) || []).filter((t) => now - t < this.w);
    if (arr.length >= this.max) { this.m.set(key, arr); return false; }
    arr.push(now); this.m.set(key, arr);
    if (this.m.size > 20000) { // dọn mục hết hạn; nếu vẫn đầy thì từ chối (fail closed), KHÔNG xoá toàn bộ
      for (const [k, a] of this.m) if (!a.length || now - a[a.length - 1] >= this.w) this.m.delete(k);
      if (this.m.size > 20000) return false;
    }
    return true;
  }
  full(key, now = Date.now()) { return (this.m.get(key) || []).filter((t) => now - t < this.w).length >= this.max; }
}
// IPv6: gom theo /64 để không né giới hạn bằng cách đổi địa chỉ
const ipKey = (ip) => (ip.includes(':') && !ip.includes('.') ? ip.split(':').slice(0, 4).join(':') : ip);
module.exports = { ipKey, validName, validPassword, hashPassword, verifyPassword, newToken, sha, Bucket, WindowLimiter };
