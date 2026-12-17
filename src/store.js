'use strict';
// Bộ nhớ là nguồn sự thật; store chỉ lưu "write-behind". Tất cả player lưu dạng {name: json}.
const fs = require('node:fs');
const path = require('node:path');

function fileStore(dir) {
  const file = path.join(dir, 'players.json');
  return {
    kind: 'file',
    async load() {
      try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return {}; }
    },
    async save(all, dirtyNames) { // ghi atomic toàn bộ
      fs.mkdirSync(dir, { recursive: true });
      const tmp = file + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(all), { mode: 0o600 });
      fs.renameSync(tmp, file);
    },
  };
}

// Upstash Redis REST: https://upstash.com/docs/redis/features/restapi
function upstashStore(url, token) {
  const call = async (cmd) => {
    const r = await fetch(url, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: JSON.stringify(cmd), signal: AbortSignal.timeout(10000) });
    if (!r.ok) throw new Error('upstash ' + r.status);
    return (await r.json()).result;
  };
  return {
    kind: 'upstash',
    async load() {
      const arr = await call(['HGETALL', 'players']);
      const out = {};
      for (let i = 0; i < (arr || []).length; i += 2) out[arr[i]] = JSON.parse(arr[i + 1]);
      return out;
    },
    // bộ đếm giới hạn dùng chung qua các lần khởi động lại (src/limits.js)
    async incr(key, ttlMs) {
      const n = await call(['INCR', key]);
      if (Number(n) === 1) await call(['PEXPIRE', key, String(Math.max(1000, Math.round(ttlMs)))]);
      return Number(n);
    },
    async remove(names) { for (let i = 0; i < names.length; i += 50) await call(['HDEL', 'players', ...names.slice(i, i + 50)]); },
    async save(all, dirtyNames) {
      for (let i = 0; i < dirtyNames.length; i += 50) {
        const cmd = ['HSET', 'players'];
        for (const n of dirtyNames.slice(i, i + 50)) cmd.push(n, JSON.stringify(all[n]));
        await call(cmd);
      }
    },
  };
}

function makeStore(env = process.env) {
  if (env.UPSTASH_REDIS_REST_URL && env.UPSTASH_REDIS_REST_TOKEN) return upstashStore(env.UPSTASH_REDIS_REST_URL, env.UPSTASH_REDIS_REST_TOKEN);
  return fileStore(env.DATA_DIR || path.join(__dirname, '..', 'data'));
}
module.exports = { makeStore, fileStore, upstashStore };
