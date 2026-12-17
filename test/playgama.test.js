'use strict';
// Bản build Playgama (scripts/build-playgama.js): kiểm tra tĩnh nhanh, không cần trình duyệt.
// Kiểm tra bằng trình duyệt thật (Playwright): tests/playgama/run_all.sh.
const test = require('node:test'); const assert = require('node:assert/strict');
const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path'); const vm = require('node:vm');
const { execFileSync } = require('node:child_process');
const { scanDir } = require('../scripts/pg-scan');
const N = require('../src/game/names'); const E = require('../src/game/engine');

const ROOT = path.join(__dirname, '..');
let out = null;
function build() {
  if (out) return out;
  out = fs.mkdtempSync(path.join(os.tmpdir(), 'ln-pg-'));
  execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'build-portal.js'), 'playgama'], { env: { ...process.env, API_BASE: 'https://api.example.org', PORTAL_OUT: out }, stdio: 'pipe' });
  return out;
}

test('playgama: build passes the static Playgama scan', () => {
  const d = build(); const r = scanDir(d, { apiHost: 'api.example.org' });
  assert.deepEqual(r.errors, []); assert.equal(r.info.languages, 12);
  assert.ok(fs.existsSync(path.join(d, 'playgama-bridge-config.json')));
  assert.ok(!fs.existsSync(path.join(d, 'portal-ads.js')), 'CDN adapter not shipped');
});

test('playgama: Bridge first in <head>, nothing else loaded before initialize, no sign-in form, no free-text chat', () => {
  const html = fs.readFileSync(path.join(build(), 'index.html'), 'utf8');
  assert.match(html, /<meta charset="utf-8">\n<script src="vendor\/playgama-bridge\/playgama-bridge\.js"><\/script>\n<script>/);
  const head = /<head>([\s\S]*?)<\/head>/.exec(html)[1];
  assert.ok(!/<link[^>]+(stylesheet|preload)/.test(head));
  assert.ok(!/id="f-pass"|type="password"|id="f-name"|id="chatin"|btn-logout/.test(html));
  assert.match(html, /id="pg-play"/); assert.match(html, /id="pg-phrases"/);
  assert.ok(html.indexOf("window.__pgBoot.then") > html.indexOf('</main>') || html.indexOf("window.__pgBoot.then") > html.indexOf('id="pg-privacy"'));
});

test('playgama: game code patched (no Web Storage, no synth, no Esc, no own ad cooldown, all API via PGNet)', () => {
  const g = fs.readFileSync(path.join(build(), 'game.js'), 'utf8');
  for (const bad of ['localStorage', 'createOscillator', 'AudioContext', "'Escape'", 'fetch(', 'PA.save', 'PA.load']) assert.ok(!g.includes(bad), bad);
  // own cooldown only for portals that do not throttle themselves; the playgama adapter declares selfThrottle
  assert.match(g, /!PA\.selfThrottle && \(now - T0 < 60000/); assert.match(fs.readFileSync(path.join(build(), 'pg-ads.js'), 'utf8'), /selfThrottle: true/);
  assert.match(g, /window\.PGNet\.api\(path, body, method\)/);
  const i = fs.readFileSync(path.join(build(), 'i18n.js'), 'utf8');
  assert.ok(!/navigator\.language|localStorage|location\.search/.test(i)); assert.match(i, /window\.__pgLang/);
  // the website files themselves are untouched
  assert.match(fs.readFileSync(path.join(ROOT, 'public', 'game.js'), 'utf8'), /createOscillator/);
});

test('playgama: offline engine bundle = the server rules (same results as src/game/engine.js)', () => {
  const ctx = { window: {} }; vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(build(), 'fvo-engine.js'), 'utf8'), ctx);
  const B = ctx.window.FVOEngine; assert.ok(B && B.E && B.C && B.N);
  const t = 1_700_000_000_000; const a = B.E.newPlayer('SunnyBean12', t), b = E.newPlayer('SunnyBean12', t);
  for (const step of [['till', { plot: 0 }], ['plant', { plot: 0, crop: 'carrot' }, 1], ['water', { plot: 0 }], ['buy', { crop: 'wheat', qty: 2 }]]) {
    const [fn, arg, mult] = step; const ra = B.E[fn](a, arg, t, mult), rb = E[fn](b, arg, t, mult);
    assert.deepEqual(JSON.parse(JSON.stringify(ra)), JSON.parse(JSON.stringify(rb)), fn);
  }
  assert.deepEqual(JSON.parse(JSON.stringify(B.E.view(a, t + 40_000))), JSON.parse(JSON.stringify(E.view(b, t + 40_000))));
  assert.equal(B.N.isSafeName('SunnyBean12'), N.isSafeName('SunnyBean12')); assert.equal(B.N.isSafeName('Rude_Name'), false);
});

test('playgama: every playgama string exists in all 12 languages; English default; Vietnamese title = publication title', () => {
  const d = build(); const en = JSON.parse(fs.readFileSync(path.join(d, 'i18n', 'en.json'), 'utf8'));
  const vi = JSON.parse(fs.readFileSync(path.join(d, 'i18n', 'vi.json'), 'utf8'));
  assert.equal(vi.logo_a, 'Farm Village'); assert.equal(vi.meta_title, 'Farm Village Online');
  for (const f of fs.readdirSync(path.join(d, 'i18n'))) {
    const x = JSON.parse(fs.readFileSync(path.join(d, 'i18n', f), 'utf8'));
    for (const k of Object.keys(en)) {
      assert.ok(x[k] != null, `${f}: ${k}`);
      const pa = (en[k].match(/\{\w+\}/g) || []).sort().join(), pb = (x[k].match(/\{\w+\}/g) || []).sort().join();
      assert.equal(pb, pa, `${f}: ${k} placeholders`);
    }
    assert.match(x.pg_privacy_text, /api\.example\.org/);
  }
});

test('playgama (review F1/F3): no emoji in shipped CSS (list marker patched), scan catches CSS emoji, no WebGL notice', () => {
  const d = build();
  const css = fs.readFileSync(path.join(d, 'style.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.ok(!/[\u2600-\u27BF]|[\uD83C-\uD83E][\uDC00-\uDFFF]/.test(css)); assert.match(css, /ul\.list\{list-style:none/);
  assert.match(fs.readFileSync(path.join(d, 'pg.css'), 'utf8'), /#online li::before\{content:""/);
  const neg = fs.mkdtempSync(path.join(os.tmpdir(), 'ln-pgneg-')); fs.cpSync(d, neg, { recursive: true });
  fs.appendFileSync(path.join(neg, 'pg.css'), '\n.x::after{content:"⭐"}\n');
  assert.ok(scanDir(neg, { apiHost: 'api.example.org' }).errors.some((e) => /emoji \/ symbol in CSS/.test(e)), 'scan must fail on CSS emoji');
  const g = fs.readFileSync(path.join(d, 'game.js'), 'utf8');
  assert.ok(!g.includes("T('no3d')")); assert.match(g, /l\.hidden = true; if \(st\) renderFarm2d\(\);/);
});
