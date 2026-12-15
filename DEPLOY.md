# Deploy miễn phí (Render + Upstash)

Game không có thư viện ngoài và **không cần Docker**: Render chạy thẳng `node server.js`. Cần 3 tài khoản miễn phí (không cần thẻ): GitHub, Render, Upstash.

1. **Upstash** (lưu dữ liệu bền): tạo Redis database (free) → copy `UPSTASH_REDIS_REST_URL` và `UPSTASH_REDIS_REST_TOKEN` (tab REST API).
2. Đẩy thư mục này lên một repo GitHub riêng.
3. **Render** → New → Blueprint → chọn repo (đọc `render.yaml`). Điền 3 biến: `BASE_URL` (URL Render cấp, hoặc tên miền riêng), 2 biến Upstash.
4. Mở `https://<tên>.onrender.com/healthz` phải thấy `{"ok":true,...}`.
5. **SEO**: vào Google Search Console → thêm site → gửi `https://<url>/sitemap.xml`. Nên mua tên miền riêng và đặt vào `BASE_URL`.

## Giữ máy chủ không ngủ (keep-alive)
- `.github/workflows/keepalive.yml` gọi `https://lam-nong-online.onrender.com/healthz` mỗi 10 phút (có thử lại, không cần secret). Chỉ cần đẩy repo lên GitHub là chạy; xem/bấm chạy tay ở tab **Actions → keepalive → Run workflow**. Đổi tên miền thì sửa URL trong file này.
- Lịch của GitHub Actions có thể trễ 5–20 phút lúc cao điểm, nên thỉnh thoảng máy chủ vẫn ngủ; muốn chắc hơn thì thêm một dịch vụ ping miễn phí (vd UptimeRobot, 5 phút/lần) vào cùng URL. GitHub tự tắt lịch nếu repo công khai không có hoạt động trong 60 ngày – khi đó vào tab Actions bật lại.
- **Hạn mức Render Free: 750 giờ chạy/tháng cho cả workspace.** Một dịch vụ thức 24/7 dùng ~744 giờ. Nếu giữ thức **hai** game cùng lúc trong một workspace thì sẽ hết giờ vào khoảng giữa tháng và Render tạm ngưng mọi dịch vụ Free đến đầu tháng sau. Hãy chỉ giữ thức một game, đặt mỗi game ở một workspace riêng, hoặc nâng gói.

## Giao diện 3D
- Cảnh 3D ở `public/farm3d.js` (ES module, không cần build), dùng Three.js r160 đặt sẵn tại `public/vendor/three-0.160.0.module.min.js` (giấy phép MIT kèm theo). Phông tiêu đề Baloo 2 (OFL) ở `public/fonts/`. Không gọi CDN hay Google Fonts.
- Máy không có WebGL sẽ tự dùng lưới 2D. Gỡ lỗi/chụp ảnh: mở `/?noloop=1` rồi gọi `window.__renderOnce(t)` để vẽ từng khung hình.
- Nâng cấp Three.js: `npm pack three@<phiên bản>` ở thư mục tạm, chép `build/three.module.min.js` vào `public/vendor/` với tên có số phiên bản, sửa đường dẫn trong `farm3d.js`, `index.html` (modulepreload) và `test/static.test.js`.

## Đa ngôn ngữ (12 ngôn ngữ)
- Tên quốc tế: **Farm Village Online**; giao diện tiếng Việt vẫn hiện "Làng Nông Online". Ngôn ngữ: en (mặc định), vi, es, pt-BR, id, fr, de, ru, ja, ko, zh-CN, th.
- Từ điển: `public/i18n/<mã>.json` (`en.json` là danh sách khóa gốc; test bắt buộc mọi file có đủ khóa và đúng tham số `{...}`). Thêm ngôn ngữ: tạo file mới, thêm vào `LANGS` trong `public/i18n.js`, thêm `hreflang` trong `index.html` và `sitemap.xml`.
- Chọn ngôn ngữ: `?lang=` → lựa chọn đã lưu → ngôn ngữ trình duyệt → tiếng Anh. Nút 🌐 ở màn hình đầu và trên HUD.
- Máy chủ dựng sẵn trang chủ theo `?lang=` (title, mô tả, nội dung, FAQ JSON-LD) để Google lập chỉ mục từng ngôn ngữ; trang gốc `/` là tiếng Anh.

## Bật quảng cáo (mặc định TẮT)
1. Đăng ký Google AdSense, thêm site và chờ duyệt. Tạo 2 đơn vị quảng cáo hiển thị (display) và lấy mã `data-ad-slot` của từng cái.
2. Sửa `public/ads-config.js`: điền `publisherId: 'ca-pub-…'`, `slots.belowGame` (băng dưới khung game) và `slots.inContent` (trong phần hướng dẫn). Ô nào để trống thì ô đó không hiện.
3. Deploy lại. Khi có `publisherId`, máy chủ tự (a) nới Content-Security-Policy cho các tên miền quảng cáo của Google và (b) trả `/ads.txt` đúng dòng `google.com, pub-…, DIRECT, f08c47fec0942fa0`. (Có thể dùng biến môi trường `ADSENSE_PUB=pub-…` thay cho bước ads.txt.)
4. Mở trang, bật DevTools → Console: nếu thấy lỗi "Refused to load … Content Security Policy" thì thêm tên miền bị chặn vào `buildSecurityHeaders` trong `src/app.js`. Phần CSP cho quảng cáo chưa thử được với tài khoản thật.
5. Cập nhật `public/chinh-sach.html` (mục Quảng cáo) trước khi bật; người dùng ở EU/UK cần thêm hộp xin đồng ý cookie (CMP) theo yêu cầu của Google.

## Bản build cho cổng game (zip tự chứa, có SDK quảng cáo)
- `scripts/build-portal.sh all` (hoặc một trong `gamemonetize`, `gamedistribution`, `playgama`, `crazygames`, `generic`) → `dist/farm-village-<cổng>.zip` (index.html ở gốc zip, ~30 tệp, ~400 KB). Thư mục `dist/` không đưa lên git.
- Bản zip gọi API ở `https://lam-nong-online.onrender.com` (đổi bằng biến `API_BASE=...`). Máy chủ đã bật CORS cho `/api/*` (xác thực bằng Bearer token, không cookie). Tài khoản lưu theo tên miền: người chơi trên cổng game có tài khoản riêng nhưng dùng chung làng, chat, bảng xếp hạng với website.
- Quảng cáo: `portal/portal-ads.js` (chỉ có trong zip, website không tải SDK nào). Game ID: GameMonetize `wzz4f35waez79heqpa60adghn35p44wo`, GameDistribution `ff07c1f17fe6451dbb769dac85e3f01f` (trong `scripts/build-portal.js`). Quảng cáo xen kẽ chỉ ở điểm nghỉ: lên cấp, mỗi lần bán thứ 3, khi rời vườn bạn về nhà; không trong 60 giây đầu, tối đa 1 lần/3 phút; khi quảng cáo chạy game tắt tiếng và dừng vẽ 3D.
- Bản zip bỏ: phần hướng dẫn/SEO, service worker, AdSense, trang liên hệ, mọi link ra ngoài (giữ trang chính sách quyền riêng tư).
- Chưa thử được với SDK thật (môi trường build chặn các tên miền SDK); hãy dùng công cụ test/QA của từng cổng sau khi tải zip lên.

## Đăng lên cổng game (itch.io, CrazyGames…)
- Mặc định trang **cấm nhúng iframe** (chống clickjacking). Để cổng game nhúng được, đặt biến môi trường `FRAME_ANCESTORS` trên Render bằng danh sách gốc https cách nhau bởi dấu cách, vd `https://itch.io https://*.itch.io https://html-classic.itch.zone https://*.crazygames.com` (kiểm tra đúng tên miền mà cổng dùng để nhúng).
- itch.io: tạo project loại HTML, dùng một trang `index.html` nhỏ chứa iframe trỏ về URL game (hoặc chọn "external link"). itch.io không trả tiền quảng cáo; thu nhập đến từ ủng hộ/bán hàng.
- CrazyGames, GameDistribution, Poki… chia doanh thu quảng cáo nhưng **phải tích hợp SDK riêng của họ và qua duyệt**; AdSense thường không được dùng trong bản đăng trên các cổng này. Bản hiện tại chưa tích hợp SDK cổng nào.

## Lưu ý trung thực
- Render free ngủ sau ~15 phút không có người vào, lần đầu vào lại chờ ~30–60 giây. Game có tự kết nối lại. Xem mục keep-alive ở trên.
- Không đặt Upstash thì dữ liệu lưu file và **mất khi host khởi động lại**.
- Chỉ chạy **1 instance** (trạng thái game nằm trong RAM, ghi nền mỗi 5 giây và khi tắt).
- `public/og.png` (1200×630) là ảnh chụp cảnh 3D thật; sau khi deploy có thể kiểm tra ở Facebook Sharing Debugger.
- Chạy local: `npm start` (cổng 3000). Test: `npm test`.
