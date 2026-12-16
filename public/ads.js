'use strict';
// Chỉ chạy khi ads-config.js có publisherId hợp lệ; nếu không thì các khung quảng cáo vẫn ẩn hoàn toàn.
(() => {
  const cfg = window.ADS_CONFIG || {}, pub = String(cfg.publisherId || '');
  if (!/^ca-pub-\d{10,20}$/.test(pub)) return;
  const slots = cfg.slots || {}, map = { belowGame: 'ad-below', inContent: 'ad-content' };
  let any = false;
  for (const [key, id] of Object.entries(map)) {
    const slot = String(slots[key] || ''), box = document.getElementById(id);
    if (!box || !/^\d{6,20}$/.test(slot)) continue;
    const label = document.createElement('small'); label.textContent = 'Quảng cáo';
    const ins = document.createElement('ins'); ins.className = 'adsbygoogle';
    ins.dataset.adClient = pub; ins.dataset.adSlot = slot; ins.dataset.adFormat = key === 'belowGame' ? 'horizontal' : 'auto'; ins.dataset.fullWidthResponsive = 'true';
    box.append(label, ins); box.hidden = false; any = true;
  }
  // Không có ô nào vẫn nạp script: để Google xác minh trang và chạy Quảng cáo tự động (Auto ads).
  if (any) document.body.classList.add('has-ads');
  const s = document.createElement('script'); s.async = true; s.crossOrigin = 'anonymous';
  s.src = 'https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=' + encodeURIComponent(pub);
  s.addEventListener('load', () => { if (any) document.querySelectorAll('ins.adsbygoogle').forEach(() => { try { (window.adsbygoogle = window.adsbygoogle || []).push({}); } catch (e) { /* bỏ qua */ } }); });
  document.head.appendChild(s);
})();
