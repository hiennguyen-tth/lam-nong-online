'use strict';
// Kiểm tra phần tĩnh: thư viện 3D, nén, cache, CSP, SEO trung thực, quảng cáo tắt mặc định.
const test = require('node:test'); const assert = require('node:assert/strict');
const os = require('node:os'); const fs = require('node:fs'); const path = require('node:path');
const { createApp } = require('../src/app'); const { fileStore } = require('../src/store');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ln-s-'));
// Bản sao public/ với publisherId để trống: kiểm tra trạng thái "chưa bật quảng cáo".
function adsOffDir() {
  const dir = tmp(); fs.cpSync(path.join(__dirname, '..', 'public'), dir, { recursive: true });
  const f = path.join(dir, 'ads-config.js'); fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace(/publisherId:\s*'[^']*'/, "publisherId: ''"));
  fs.writeFileSync(path.join(dir, 'ads.txt'), '# chưa bật quảng cáo\n');
  return dir;
}
async function boot(opts = {}) {
  const app = await createApp({ store: fileStore(tmp()), env: { BASE_URL: 'https://lamnong.example', ...(opts.env || {}) }, ...(opts.publicDir ? { publicDir: opts.publicDir } : {}) });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  return { app, base: `http://127.0.0.1:${app.server.address().port}` };
}

test('three.js vendor: đúng MIME, có gzip, cache vĩnh viễn; tệp con thư mục được phục vụ', async () => {
  const { app, base } = await boot();
  const r = await fetch(base + '/vendor/three-0.160.0.module.min.js', { headers: { 'Accept-Encoding': 'gzip' } });
  assert.equal(r.status, 200); assert.match(r.headers.get('content-type'), /^text\/javascript/);
  assert.equal(r.headers.get('content-encoding'), 'gzip'); assert.match(r.headers.get('cache-control'), /immutable/); assert.match(r.headers.get('vary'), /Accept-Encoding/);
  assert.match(await r.text(), /SPDX-License-Identifier: MIT/);
  const raw = await fetch(base + '/vendor/three-0.160.0.module.min.js', { headers: { 'Accept-Encoding': 'identity' } });
  assert.equal(raw.headers.get('content-encoding'), null); assert.ok(Number(raw.headers.get('content-length')) > 500_000);
  for (const [p, type] of [['/farm3d.js', /javascript/], ['/fonts/baloo-2-vietnamese-800-normal.woff2', /font\/woff2/], ['/icons/icon-512.png', /image\/png/], ['/manifest.webmanifest', /manifest\+json/], ['/sw.js', /javascript/], ['/og.png', /image\/png/]]) {
    const x = await fetch(base + p); assert.equal(x.status, 200, p); assert.match(x.headers.get('content-type'), type, p); assert.equal(x.headers.get('x-content-type-options'), 'nosniff');
  }
  for (const p of ['/vendor/', '/vendor', '/%2e%2e/package.json', '/vendor/..%2f..%2fpackage.json', '/vendor/%2e%2e/%2e%2e/server.js', '/.gitignore']) assert.equal((await fetch(base + p)).status, 404, p);
  await app.close();
});

test('ETag → 304, HTML/JS không bị cache cứng', async () => {
  const { app, base } = await boot();
  const a = await fetch(base + '/game.js'); const tag = a.headers.get('etag'); assert.ok(tag); assert.equal(a.headers.get('cache-control'), 'no-cache');
  const b = await fetch(base + '/game.js', { headers: { 'If-None-Match': tag } }); assert.equal(b.status, 304);
  assert.equal((await fetch(base + '/')).headers.get('cache-control'), 'no-cache');
  const h = await fetch(base + '/style.css', { method: 'HEAD' }); assert.equal(h.status, 200); assert.equal(await h.text(), '');
  await app.close();
});

test('trang chủ: CSP chặt, không script/style nội tuyến, 3D nạp bằng module', async () => {
  const { app, base } = await boot({ publicDir: adsOffDir() });
  const r = await fetch(base + '/'); const html = await r.text(); const csp = r.headers.get('content-security-policy');
  assert.match(csp, /script-src 'self';/); assert.match(csp, /style-src 'self';/); assert.match(csp, /frame-ancestors 'none'/); assert.ok(!/unsafe|google/.test(csp));
  assert.equal(r.headers.get('x-frame-options'), 'DENY');
  assert.ok(!/\sstyle="/.test(html), 'không dùng style nội tuyến'); assert.ok(!/<style/.test(html)); assert.ok(!/\son[a-z]+="/.test(html), 'không dùng handler nội tuyến');
  for (const m of html.matchAll(/<script\b([^>]*)>/g)) assert.ok(/\ssrc="\/[^"]+"/.test(m[1]) || /application\/ld\+json/.test(m[1]), 'script phải có src cùng gốc: ' + m[0]);
  assert.match(html, /<script type="module" src="\/farm3d\.js(\?v=\d+)?"/); assert.match(html, /rel="modulepreload" href="\/vendor\/three-0\.160\.0\.module\.min\.js"/);
  assert.match(html, /<canvas id="scene"[^>]*aria-label=/); assert.match(html, /rel="manifest"/); assert.match(html, /name="viewport"/);
  assert.ok(!/fonts\.googleapis|googlesyndication|https?:\/\/cdn\./.test(html), 'không gọi tài nguyên bên ngoài');
  assert.match(fs.readFileSync(path.join(__dirname, '..', 'public', 'farm3d.js'), 'utf8'), /from '\.\/vendor\/three-0\.160\.0\.module\.min\.js'/);
  await app.close();
});

test('SEO trung thực: JSON-LD hợp lệ, không có đánh giá giả, FAQ khớp nội dung hiển thị', async () => {
  const { app, base } = await boot();
  const html = await (await fetch(base + '/')).text();
  const ld = JSON.parse(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(html)[1]);
  const types = ld['@graph'].flatMap((n) => [].concat(n['@type']));
  for (const t of ['WebSite', 'VideoGame', 'WebApplication', 'FAQPage']) assert.ok(types.includes(t), t);
  assert.ok(!/aggregateRating|"review"|ratingValue|reviewCount/i.test(JSON.stringify(ld)), 'không được có dữ liệu đánh giá');
  const game = ld['@graph'].find((n) => [].concat(n['@type']).includes('VideoGame'));
  assert.equal(game.url, 'https://lamnong.example/'); assert.equal(game.image, 'https://lamnong.example/og.png'); assert.equal(game.offers.price, '0');
  const faq = ld['@graph'].find((n) => n['@type'] === 'FAQPage'); assert.ok(faq.mainEntity.length >= 4);
  const esc = (t) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  for (const q of faq.mainEntity) { assert.match(html, new RegExp(`<h3[^>]*>${esc(q.name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}</h3>`), 'câu hỏi phải hiển thị trên trang: ' + q.name); assert.match(html, new RegExp(`<p[^>]*>${esc(q.acceptedAnswer.text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}</p>`), 'câu trả lời phải hiển thị: ' + q.name); }
  assert.equal((html.match(/<h1>/g) || []).length, 1); assert.match(html, /property="og:image" content="https:\/\/lamnong\.example\/og\.png"/); assert.match(html, /name="twitter:card" content="summary_large_image"/);
  const png = Buffer.from(await (await fetch(base + '/og.png')).arrayBuffer()); assert.equal(png.readUInt32BE(16), 1200); assert.equal(png.readUInt32BE(20), 630);
  const man = await (await fetch(base + '/manifest.webmanifest')).json(); assert.equal(man.lang, 'en'); assert.equal(man.display, 'standalone');
  for (const ic of man.icons) assert.equal((await fetch(base + ic.src)).status, 200, ic.src);
  const sm = await (await fetch(base + '/sitemap.xml')).text(); assert.match(sm, /<loc>https:\/\/lamnong\.example\/<\/loc>/); assert.ok(!sm.includes('%BASE_URL%'));
  for (const p of ['/chinh-sach.html', '/chinh-sach', '/lien-he.html']) { const t = await (await fetch(base + p)).text(); assert.match(t, /<html lang="en"/); assert.match(t, /<section lang="vi"/); assert.match(t, /<h1>/); }
  assert.match(await (await fetch(base + '/chinh-sach.html')).text(), /quảng cáo/i);
  await app.close();
});

test('quảng cáo: tắt mặc định; chỉ nới CSP và phục vụ ads.txt khi có publisherId', async () => {
  const off = await boot({ publicDir: adsOffDir() });
  const cfg = fs.readFileSync(path.join(__dirname, '..', 'public', 'ads-config.js'), 'utf8'); assert.match(cfg, /publisherId:\s*'(ca-pub-\d{10,20})?'/, 'publisherId phải trống hoặc đúng dạng ca-pub-…');
  const adsTxt = await (await fetch(off.base + '/ads.txt')).text(); assert.ok(adsTxt.split('\n').every((l) => !l.trim() || l.startsWith('#')), 'ads.txt mặc định chỉ có chú thích');
  const html = await (await fetch(off.base + '/')).text();
  assert.equal((html.match(/class="ad-slot" hidden/g) || []).length, 2, 'hai khung quảng cáo ẩn sẵn'); assert.ok(!html.includes('adsbygoogle'));
  await off.app.close();
  const dir = tmp(); fs.writeFileSync(path.join(dir, 'index.html'), '<!DOCTYPE html><title>x</title>');
  fs.writeFileSync(path.join(dir, 'ads-config.js'), "window.ADS_CONFIG = { publisherId: 'ca-pub-1234567890123456', slots: { belowGame: '1111111111', inContent: '' } };");
  const on = await boot({ publicDir: dir }); const r = await fetch(on.base + '/'); const csp = r.headers.get('content-security-policy');
  assert.match(csp, /script-src 'self' https:\/\/pagead2\.googlesyndication\.com/); assert.match(csp, /frame-src /); assert.match(csp, /frame-ancestors 'none'/);
  assert.equal(await (await fetch(on.base + '/ads.txt')).text(), 'google.com, pub-1234567890123456, DIRECT, f08c47fec0942fa0\n');
  await on.app.close();
  const env = await boot({ env: { ADSENSE_PUB: 'pub-9999999999999999' } }); assert.match(await (await fetch(env.base + '/ads.txt')).text(), /^google\.com, pub-9999999999999999, DIRECT/); await env.app.close();
});

test('FRAME_ANCESTORS: mặc định cấm nhúng; chỉ cho phép đúng các gốc https được khai báo', async () => {
  const a = await boot({ env: { FRAME_ANCESTORS: 'https://itch.io https://*.crazygames.com javascript:alert(1) http://evil.example *' } });
  const r = await fetch(a.base + '/'); const csp = r.headers.get('content-security-policy');
  assert.match(csp, /frame-ancestors 'self' https:\/\/itch\.io https:\/\/\*\.crazygames\.com;/); assert.equal(r.headers.get('x-frame-options'), null);
  assert.match((await fetch(a.base + '/healthz')).headers.get('content-security-policy'), /frame-ancestors 'self' https:\/\/itch\.io/);
  await a.app.close();
});

test('keep-alive: workflow gọi /healthz mỗi 10 phút, không dùng secret', () => {
  const y = fs.readFileSync(path.join(__dirname, '..', '.github', 'workflows', 'keepalive.yml'), 'utf8');
  assert.match(y, /cron: "\*\/10 \* \* \* \*"/); assert.match(y, /workflow_dispatch/); assert.match(y, /https:\/\/lam-nong-online\.onrender\.com\/healthz/); assert.match(y, /--retry \d/); assert.ok(!/secrets\./.test(y));
});

test('i18n: mọi từ điển có đủ khóa và đúng tham số như en.json', () => {
  const dir = path.join(__dirname, '..', 'public', 'i18n');
  const en = JSON.parse(fs.readFileSync(path.join(dir, 'en.json'), 'utf8'));
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.json'));
  for (const code of ['en', 'vi', 'es', 'pt-BR', 'id', 'fr', 'de', 'ru', 'ja', 'ko', 'zh-CN', 'th']) assert.ok(files.includes(code + '.json'), 'thiếu ngôn ngữ ' + code);
  const ph = (v) => [...v.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');
  for (const f of files) {
    const d = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    for (const k of Object.keys(en)) { assert.equal(typeof d[k], 'string', `${f} thiếu khóa ${k}`); assert.ok(d[k].trim(), `${f}: ${k} rỗng`); assert.equal(ph(d[k]), ph(en[k]), `${f}: tham số của ${k} khác en`); }
    for (const k of Object.keys(d)) assert.ok(k in en, `${f} có khóa thừa ${k}`);
    for (const k of Object.keys(d).filter((x) => x.endsWith('_html'))) assert.ok(!/<(script|iframe|img|a)\b|\son\w+=/i.test(d[k]), `${f}: ${k} chỉ được dùng thẻ định dạng đơn giản`);
  }
  const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
  for (const m of html.matchAll(/data-i18n(?:-html)?="(\w+)"/g)) assert.ok(m[1] in en, 'index.html dùng khóa không có: ' + m[1]);
  for (const m of html.matchAll(/data-i18n-attr="([^"]+)"/g)) for (const pair of m[1].split(';')) assert.ok(pair.split(':')[1] in en, 'index.html dùng khóa không có: ' + pair);
  for (const m of fs.readFileSync(path.join(__dirname, '..', 'public', 'game.js'), 'utf8').matchAll(/\bT\('(\w+)'[,)]/g)) assert.ok(m[1] in en, 'game.js dùng khóa không có: ' + m[1]);
});

test('i18n: trang chủ mặc định tiếng Anh, ?lang= dựng sẵn đúng ngôn ngữ, có hreflang', async () => {
  const { app, base } = await boot();
  const en = await (await fetch(base + '/')).text();
  assert.match(en, /<html lang="en">/); assert.match(en, /<title>Farm Village Online/); assert.match(en, /rel="canonical" href="https:\/\/lamnong\.example\/"/);
  assert.match(en, /hreflang="x-default" href="https:\/\/lamnong\.example\/"/); assert.match(en, /hreflang="vi" href="https:\/\/lamnong\.example\/\?lang=vi"/); assert.match(en, /hreflang="zh-CN"/);
  assert.ok(!/%T:|%CANONICAL%|%FAQ_LD%/.test(en));
  const vi = await (await fetch(base + '/?lang=vi')).text();
  assert.match(vi, /<html lang="vi">/); assert.match(vi, /<title>Làng Nông Online/); assert.match(vi, /rel="canonical" href="https:\/\/lamnong\.example\/\?lang=vi"/);
  assert.match(vi, /<h3 data-i18n="faq_q1">Làng Nông Online có miễn phí không\?<\/h3>/); assert.match(vi, /placeholder="vd: nongdan_vui"/);
  const ld = JSON.parse(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(vi)[1]);
  assert.equal(ld['@graph'].find((n) => n['@type'] === 'FAQPage').mainEntity[0].name, 'Làng Nông Online có miễn phí không?');
  const ja = await (await fetch(base + '/?lang=JA')).text(); assert.match(ja, /<html lang="ja">/);
  assert.match(await (await fetch(base + '/?lang=zh')).text(), /<html lang="zh-CN">/);
  assert.match(await (await fetch(base + '/?lang=xx%22%3E%3Cscript%3E')).text(), /<html lang="en">/);
  const a = await fetch(base + '/'), b = await fetch(base + '/?lang=de'); assert.notEqual(a.headers.get('etag'), b.headers.get('etag'));
  const sm = await (await fetch(base + '/sitemap.xml')).text(); assert.match(sm, /hreflang="th" href="https:\/\/lamnong\.example\/\?lang=th"/);
  const man = await (await fetch(base + '/manifest.webmanifest')).json(); assert.match(man.name, /Farm Village Online/);
  await app.close();
});

test('CORS cho API (bản build cổng game gọi từ tên miền khác); trang tĩnh không mở CORS', async () => {
  const { app, base } = await boot();
  const pre = await fetch(base + '/api/action', { method: 'OPTIONS', headers: { Origin: 'https://html5.gamemonetize.co', 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'authorization,content-type' } });
  assert.equal(pre.status, 204); assert.equal(pre.headers.get('access-control-allow-origin'), '*'); assert.match(pre.headers.get('access-control-allow-headers'), /Authorization/);
  const cfg = await fetch(base + '/api/config', { headers: { Origin: 'https://example.org' } }); assert.equal(cfg.headers.get('access-control-allow-origin'), '*');
  assert.equal((await fetch(base + '/api/me')).headers.get('access-control-allow-origin'), '*');
  assert.equal((await fetch(base + '/')).headers.get('access-control-allow-origin'), null);
  assert.equal((await fetch(base + '/healthz', { method: 'OPTIONS' })).status, 204);
  await app.close();
});

test('website không tải SDK cổng game; bản build cổng game tự chứa, đường dẫn tương đối', async () => {
  const pub = path.join(__dirname, '..', 'public');
  assert.ok(!fs.existsSync(path.join(pub, 'portal-ads.js')) && !fs.existsSync(path.join(pub, 'game-config.js')));
  const { app, base } = await boot(); const html = await (await fetch(base + '/')).text(); await app.close();
  assert.ok(!/portal-ads|game-config|gamemonetize|playgama|crazygames/i.test(html));
  const { execFileSync } = require('node:child_process');
  const outDir = path.join(tmp(), 'generic');
  execFileSync(process.execPath, [path.join(__dirname, '..', 'scripts', 'build-portal.js'), 'generic'], { env: { ...process.env, API_BASE: 'https://api.example.org', PORTAL_OUT: outDir }, stdio: 'pipe' });
  const dist = outDir, idx = fs.readFileSync(path.join(dist, 'index.html'), 'utf8');
  assert.match(fs.readFileSync(path.join(dist, 'game-config.js'), 'utf8'), /"apiBase":"https:\/\/api\.example\.org","portal":"generic"/);
  assert.ok(!/(src|href)="\/(?!\/)/.test(idx), 'không còn đường dẫn tuyệt đối'); assert.ok(!/%[A-Z_:]+%/.test(idx)); assert.ok(!/hreflang|application\/ld\+json|"ads\.js|id="guide"/.test(idx));
  assert.ok(idx.indexOf('game-config.js') < idx.indexOf('game.js'));
  for (const f of ['sw.js', 'sitemap.xml', 'ads.txt', 'lien-he.html']) assert.ok(!fs.existsSync(path.join(dist, f)), f);
  for (const f of ['portal-ads.js', 'farm3d.js', 'vendor/three-0.160.0.module.min.js', 'i18n/en.json', 'fonts/baloo-2-latin-800-normal.woff2']) assert.ok(fs.existsSync(path.join(dist, f)), f);
});
