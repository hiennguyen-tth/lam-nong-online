'use strict';
// Static Playgama-rules scan of a built package (directory or .zip). Run inside every playgama build; also by hand:
//   node scripts/pg-scan.js dist/farm-village-playgama.zip [--api-host lam-nong-online.onrender.com]
// Checks: layout (1.3.x), Bridge file = pinned unmodified 2.5.3 and first synchronous <script> in <head> (Required step 2),
// config JSON, no URL / third-party ad or analytics token / Web Storage / synthesized audio / Esc wording / <a href> in the
// shipped game files (the Bridge SDK file and third-party licence texts are excluded), dictionaries complete.
const fs = require('node:fs'); const path = require('node:path'); const os = require('node:os'); const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');

const BRIDGE = 'vendor/playgama-bridge/playgama-bridge.js';
const BRIDGE_SHA256 = '8b96f22ebdd984d57f799b1b8c3bd0f7e4d934e0796608ba9e2b3e45d6cea82a';
const TEXT = /\.(html|js|css|json|svg|webmanifest|xml)$/;
const SKIP = (f) => f === BRIDGE || f.startsWith('vendor/three-') || /(^|\/)(LICENSE|VERSION\.txt|CREDITS\.txt)$|\.txt$/.test(f);
const BAD_TOKENS = ['googlesyndication', 'adsbygoogle', 'google-analytics', 'googletagmanager', 'gtag(', 'doubleclick', 'gamemonetize', 'gamedistribution', 'crazygames', 'bridge.playgama.com', 'facebook.com', 'twitter.com', 'youtube.com'];
// pictographic / emoji-like code points (same ranges as the reviewer's scan): never allowed in CSS (list markers,
// ::before/::after content…) – pg-ui.js can only replace emoji in DOM text, not in style sheets (review F1)
const PICT = /[\u00A9\u00AE\u2122\u2139\u2190-\u21FF\u2300-\u23FF\u24C2\u25A0-\u25FF\u2600-\u27BF\u2900-\u297F\u2B00-\u2BFF\u3030\u303D\u3297\u3299\uFE0F\u200D]|[\uD83C-\uD83E][\uDC00-\uDFFF]/;
const BAD_CODE = ['localStorage', 'sessionStorage', 'indexedDB', 'document.cookie', 'createOscillator', 'createPeriodicWave', 'serviceWorker.register', 'new WebSocket'];

function list(dir, pre = '') {
  let out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const rel = pre + e.name;
    if (e.isDirectory()) out = out.concat(list(path.join(dir, e.name), rel + '/')); else out.push(rel);
  }
  return out;
}
function scanDir(dir, { apiHost } = {}) {
  const errors = [], info = {};
  const files = list(dir); info.files = files.length;
  const size = files.reduce((n, f) => n + fs.statSync(path.join(dir, f)).size, 0); info.bytes = size;
  if (!files.includes('index.html')) errors.push('index.html not at the archive root');
  if (size > 300 * 1024 * 1024) errors.push('larger than 300 MB');
  for (const f of files) if (!/^[A-Za-z0-9._\-/]+$/.test(f)) errors.push('non-Latin file name: ' + f);
  try { JSON.parse(fs.readFileSync(path.join(dir, 'playgama-bridge-config.json'), 'utf8')); } catch (e) { errors.push('playgama-bridge-config.json missing or invalid'); }
  if (!files.includes(BRIDGE)) errors.push('Bridge SDK not in the archive');
  else if (crypto.createHash('sha256').update(fs.readFileSync(path.join(dir, BRIDGE))).digest('hex') !== BRIDGE_SHA256) errors.push('Bridge SDK file is not the unmodified 2.5.3 file');
  const html = files.includes('index.html') ? fs.readFileSync(path.join(dir, 'index.html'), 'utf8') : '';
  const head = (/<head>([\s\S]*?)<\/head>/.exec(html) || [])[1] || '';
  const first = /<script\b[^>]*>/.exec(head);
  if (!first || !first[0].includes(`src="${BRIDGE}"`) || /\b(async|defer|type="module")/.test(first[0])) errors.push('Bridge <script> is not the first synchronous script in <head>');
  if (/<link[^>]+(stylesheet|preload|modulepreload)/.test(head)) errors.push('<head> loads CSS/fonts/modules before bridge.initialize()');
  if (/<a\s[^>]*href=/i.test(html)) errors.push('index.html contains a link (<a href>)');
  if (/target="_blank"/.test(html)) errors.push('index.html opens a new window');
  const urls = new Set();
  for (const f of files) {
    if (!TEXT.test(f) || SKIP(f)) continue;
    const s = fs.readFileSync(path.join(dir, f), 'utf8');
    for (const m of s.matchAll(/(?:https?:)?\/\/([a-z0-9-]+(?:\.[a-z0-9-]+)+)(?=[/"'\s)`:]|$)/gi)) {
      const host = m[1].toLowerCase();
      if (host === apiHost || host === 'www.w3.org') continue;
      if (/^\/\//.test(m[0]) && !/\.(com|org|net|io|app|dev|games?)$/.test(host)) continue; // "//" comment text, not a URL
      urls.add(`${f}: ${m[0]}`);
    }
    for (const t of BAD_TOKENS) if (s.includes(t)) errors.push(`${f}: forbidden token ${t}`);
    for (const t of BAD_CODE) if (s.includes(t)) errors.push(`${f}: forbidden code ${t}`);
    const css = ( /\.css$/.test(f) ? s : f === 'index.html' ? (s.match(/<style\b[\s\S]*?<\/style>|\sstyle="[^"]*"/g) || []).join('\n') : '').replace(/\/\*[\s\S]*?\*\//g, ''); // comments are not rendered
    for (const line of css.split('\n')) { const m = PICT.exec(line); if (m) errors.push(`${f}: emoji / symbol in CSS (U+${m[0].codePointAt(0).toString(16).toUpperCase()}): ${line.trim().slice(0, 80)}`); }
    if (/\.js$/.test(f)) for (const m of s.matchAll(/(list-?style[\w-]*|content|\.textContent\s*=\s*['"]\s*$)\s*[:=]\s*(['"`])([^'"`\n]*)\2/gi)) if (/list|content/i.test(m[1]) && PICT.test(m[3]) && /list/i.test(m[1])) errors.push(`${f}: emoji in a list-style set from JS: ${m[0].slice(0, 60)}`);
    const shown = f === 'index.html' ? s.replace(/<script\b[\s\S]*?<\/script>/g, '') : /^i18n\//.test(f) ? s : '';
    if (/\bEsc(ape)?\b/.test(shown)) errors.push(`${f}: mentions Esc in player-visible text`);
  }
  for (const u of urls) errors.push('URL outside the archive: ' + u);
  // dictionaries complete and with the playgama strings
  const langs = files.filter((f) => /^i18n\/[A-Za-z-]+\.json$/.test(f));
  const en = JSON.parse(fs.readFileSync(path.join(dir, 'i18n/en.json'), 'utf8'));
  for (const f of langs) {
    const d = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    const miss = Object.keys(en).filter((k) => d[k] == null); if (miss.length) errors.push(`${f}: missing ${miss.slice(0, 5).join(', ')}`);
    for (const k of ['pg_play', 'pg_hint_move_touch', 'pg_p1', 'pg_privacy_text']) if (!d[k]) errors.push(`${f}: missing ${k}`);
  }
  info.languages = langs.length;
  for (const id of ['click', 'land_grass', 'bubbles', 'pop', 'coin', 'coin_drop', 'error', 'lvl_mallet', 'm_quiet_village_1', 'm_poor_but_happy']) for (const ext of ['.ogg', '.mp3']) if (!files.includes('audio/' + id + ext)) errors.push('missing audio/' + id + ext);
  return { errors, info };
}
function scanZip(zip, opt) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pgscan-'));
  execFileSync('unzip', ['-q', zip, '-d', tmp]);
  try { return scanDir(tmp, opt); } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}
module.exports = { scanDir, scanZip };
if (require.main === module) {
  const a = process.argv.slice(2); const i = a.indexOf('--api-host'); const apiHost = i >= 0 ? a.splice(i, 2)[1] : 'lam-nong-online.onrender.com';
  let bad = 0;
  for (const p of a) {
    const r = p.endsWith('.zip') ? scanZip(p, { apiHost }) : scanDir(p, { apiHost });
    console.log(JSON.stringify({ package: p, ok: !r.errors.length, ...r.info, errors: r.errors }, null, 1));
    if (r.errors.length) bad++;
  }
  process.exit(bad ? 1 : 0);
}
