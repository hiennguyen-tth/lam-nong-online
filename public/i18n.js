'use strict';
// Farm Village Online – i18n. Dictionaries live in /i18n/<code>.json (en.json is the master list of keys).
// Language choice: ?lang= → saved choice (localStorage) → browser languages → English.
(() => {
  const LANGS = [['en', 'English'], ['vi', 'Tiếng Việt'], ['es', 'Español'], ['pt-BR', 'Português (Brasil)'], ['id', 'Bahasa Indonesia'], ['fr', 'Français'],
    ['de', 'Deutsch'], ['ru', 'Русский'], ['ja', '日本語'], ['ko', '한국어'], ['zh-CN', '简体中文'], ['th', 'ไทย']];
  const CODES = LANGS.map((l) => l[0]), V = '3';
  const store = { get: (k) => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } } };
  const match = (x) => {
    if (!x) return null; x = String(x).trim().toLowerCase().replace('_', '-');
    const exact = CODES.find((c) => c.toLowerCase() === x); if (exact) return exact;
    const base = x.split('-')[0]; if (base === 'zh') return 'zh-CN'; if (base === 'in') return 'id';
    return CODES.find((c) => c.split('-')[0] === base) || null;
  };
  const detect = () => match(new URLSearchParams(location.search).get('lang')) || match(store.get('ln_lang'))
    || (navigator.languages && navigator.languages.length ? navigator.languages : [navigator.language]).map(match).find(Boolean) || 'en';
  const cache = {};
  const load = (c) => cache[c] || (cache[c] = fetch(`/i18n/${c}.json?v=${V}`).then((r) => (r.ok ? r.json() : {})).catch(() => ({})));
  let en = {}, dict = {}, cur = 'en';
  const t = (k, p) => {
    let s = dict[k]; if (s == null) s = en[k]; if (s == null) return k;
    return p ? s.replace(/\{(\w+)\}/g, (m, n) => (p[n] != null ? p[n] : m)) : s;
  };
  const params = (el) => { const p = {}; for (const [k, v] of Object.entries(el.dataset)) if (k.length > 4 && k.startsWith('i18n') && k !== 'i18nHtml' && k !== 'i18nAttr') p[k[4].toLowerCase() + k.slice(5)] = v; return p; };
  function apply(root = document) {
    root.querySelectorAll('[data-i18n]').forEach((el) => { el.textContent = t(el.dataset.i18n, params(el)); });
    root.querySelectorAll('[data-i18n-html]').forEach((el) => { el.innerHTML = t(el.dataset.i18nHtml); }); // only our own dictionaries, never user text
    root.querySelectorAll('[data-i18n-attr]').forEach((el) => { for (const pair of el.dataset.i18nAttr.split(';')) { const [a, k] = pair.split(':'); if (a && k) el.setAttribute(a.trim(), t(k.trim())); } });
    if (root === document) {
      document.documentElement.lang = cur; document.title = t('meta_title');
      const d = document.querySelector('meta[name="description"]'); if (d) d.setAttribute('content', t('meta_desc'));
      document.querySelectorAll('select.lang-sel').forEach((s) => { s.value = cur; });
    }
  }
  async function set(code, save) {
    code = match(code) || 'en';
    const [e, d] = await Promise.all([load('en'), load(code)]); en = e; dict = d; cur = code;
    if (save) {
      store.set('ln_lang', code);
      const u = new URL(location.href); if (code === 'en') u.searchParams.delete('lang'); else u.searchParams.set('lang', code);
      history.replaceState(history.state, '', u.pathname + u.search + u.hash);
    }
    document.body.dataset.lang = code; apply(); window.dispatchEvent(new CustomEvent('i18n:change', { detail: code }));
    return code;
  }
  function picker(sel) { // fill a <select class="lang-sel"> with native language names
    sel.replaceChildren(...LANGS.map(([c, n]) => { const o = document.createElement('option'); o.value = c; o.textContent = n; o.lang = c; return o; }));
    sel.value = cur; sel.addEventListener('change', () => set(sel.value, true));
  }
  const ready = set(detect(), false);
  window.I18N = { LANGS, CODES, match, t, set, apply, picker, ready, get lang() { return cur; } };
})();
