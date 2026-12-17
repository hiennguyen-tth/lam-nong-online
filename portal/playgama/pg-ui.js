// Farm Village Online – Playgama build only (requirement 4.3.2: no emoji in place of icons). Adapted from the CozyPlay
// playgama build (tools/portal/playgama/pgui.js). Every emoji / pictographic symbol that the game puts into its HTML UI
// (dictionaries, crop symbols from the server config, 3D labels, toasts, map tiles) is drawn as an inline SVG icon:
// Lucide icons (lucide-static, ISC, vendor/lucide/LICENSE) plus three crop icons drawn for this project; the mapping is
// portal/playgama/icon-map.json (the build fills ICONS). The emoji character stays in the DOM inside a visually hidden span
// so the game code that compares textContent keeps working; what the player sees is the SVG. Emoji in placeholder /
// aria-label / title attributes and <option> text are removed (attributes cannot hold an SVG).
(function () {
  'use strict';
  var ICONS = /*ICONS*/{};
  var D = document, NS = 'http://www.w3.org/2000/svg';
  var E1 = '(?:[\\u2190-\\u21FF\\u2300-\\u23FF\\u25A0-\\u25FF\\u2600-\\u27BF\\u2B00-\\u2BFF\\u3030\\u303D\\uFF0B]|[\\uD83C-\\uD83E][\\uDC00-\\uDFFF])\\uFE0F?';
  var RE = new RegExp(E1 + '(?:\\u200D' + E1 + ')*', 'g');
  var SKIP = { SCRIPT: 1, STYLE: 1, TEXTAREA: 1, TITLE: 1, NOSCRIPT: 1, OPTION: 1, svg: 1 };
  var base = function (ch) { return ch.replace(/\uFE0F/g, ''); };
  var test = function (s) { RE.lastIndex = 0; var r = RE.test(s); RE.lastIndex = 0; return r; };
  window.__pgMissing = [];
  function icon(ch) {
    var d = ICONS[base(ch)];
    if (!d) window.__pgMissing.push(ch);
    var s = D.createElement('span');
    s.className = d ? 'pgi' : 'pgi pgi-x'; // pgi-x: no icon mapped (a plain dot) - the tests fail on any visible one
    s.setAttribute('aria-hidden', 'true');
    var svg = D.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('fill', d && d[2] ? 'currentColor' : 'none');
    svg.setAttribute('stroke', 'currentColor'); svg.setAttribute('stroke-width', '2');
    svg.setAttribute('stroke-linecap', 'round'); svg.setAttribute('stroke-linejoin', 'round');
    if (d && d[1]) svg.style.color = d[1];
    svg.innerHTML = d ? d[0] : '<circle cx="12" cy="12" r="3"/>';
    s.appendChild(svg);
    var t = D.createElement('span'); t.className = 'pgi-t'; t.textContent = ch;
    s.appendChild(t);
    return s;
  }
  function inSkip(n) {
    for (var p = n.parentNode; p && p !== D.body; p = p.parentNode) {
      if (p.nodeType !== 1) continue;
      if (SKIP[p.nodeName] || SKIP[p.localName] || (p.classList && p.classList.contains('pgi'))) return true;
    }
    return false;
  }
  function fixText(n) {
    var v = n.data;
    if (!test(v) || !n.parentNode || inSkip(n)) return;
    var f = D.createDocumentFragment(), last = 0, m;
    RE.lastIndex = 0;
    while ((m = RE.exec(v))) {
      if (m.index > last) f.appendChild(D.createTextNode(v.slice(last, m.index)));
      f.appendChild(icon(m[0]));
      last = m.index + m[0].length;
    }
    RE.lastIndex = 0;
    if (last < v.length) f.appendChild(D.createTextNode(v.slice(last)));
    n.parentNode.replaceChild(f, n);
  }
  function fixAttrs(e) {
    if (!e || e.nodeType !== 1) return;
    ['placeholder', 'aria-label', 'title'].forEach(function (a) {
      var v = e.getAttribute(a);
      if (v && test(v)) e.setAttribute(a, v.replace(RE, '').replace(/\s{2,}/g, ' ').trim());
    });
    if (e.nodeName === 'OPTION' && test(e.textContent)) e.textContent = e.textContent.replace(RE, '').trim();
  }
  function walk(root) {
    if (!root) return;
    if (root.nodeType === 3) { fixText(root); return; }
    if (root.nodeType !== 1) return;
    if (SKIP[root.nodeName] || SKIP[root.localName] || (root.classList && root.classList.contains('pgi'))) { if (root.nodeName === 'OPTION') fixAttrs(root); return; }
    fixAttrs(root);
    var w = D.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT), texts = [], els = [];
    for (var c = w.nextNode(); c; c = w.nextNode()) (c.nodeType === 3 ? texts : els).push(c);
    els.forEach(fixAttrs);
    texts.forEach(fixText);
  }
  var busy = false;
  function start() {
    busy = true; try { walk(D.body); D.title = D.title.replace(RE, '').trim(); } finally { busy = false; }
    new MutationObserver(function (ms) {
      if (busy) return;
      busy = true;
      try {
        ms.forEach(function (m) {
          if (m.type === 'characterData') { if (m.target.isConnected) walk(m.target); return; }
          if (m.type === 'attributes') { fixAttrs(m.target); return; }
          m.addedNodes.forEach(function (n) { if (n.isConnected) walk(n); });
        });
      } finally { busy = false; }
    }).observe(D.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['placeholder', 'aria-label', 'title'] });
  }
  if (D.body) start(); else D.addEventListener('DOMContentLoaded', start);
  window.__pgUI = { icons: Object.keys(ICONS).length, scan: function () { busy = true; try { walk(D.body); } finally { busy = false; } } };
})();
