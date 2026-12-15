# Làng Nông Online — Kế hoạch

Game làm nông multiplayer chạy trên trình duyệt. Nhiều người ở xa cùng trồng cây, thăm vườn nhau, tưới giúp, chat chung.

## 1. Mục tiêu & phạm vi (MVP)
- Đăng ký / đăng nhập (tên + mật khẩu), mỗi người 1 nông trại 6x6 ô.
- Trồng – tưới – thu hoạch – bán nông sản – mua hạt giống. Có XP/level mở khóa cây mới.
- Multiplayer realtime (WebSocket): danh sách người đang online, **thăm vườn người khác và tưới giúp** (cả hai cùng nhận thưởng), chat chung, bảng xếp hạng.
- Trang landing tĩnh tối ưu SEO (meta, Open Graph, JSON-LD, sitemap, robots, nội dung tiếng Việt).
- Deploy miễn phí, public URL.

Ngoài phạm vi MVP: giao dịch giữa người chơi, vật nuôi, mobile app, thanh toán.

## 2. Kiến trúc
```
Browser (HTML/CSS/JS thuần, canvas-free DOM grid)
   │  HTTPS: /api/register /api/login /api/leaderboard
   │  WSS  : /ws?token=...  (mọi hành động game)
Node 20 + Express + ws  ── server là nguồn sự thật duy nhất (server-authoritative)
   │
Store adapter: file JSON (mặc định, ghi atomic) | Postgres (nếu có DATABASE_URL, vd Neon free)
```
- Toàn bộ logic game (thời gian lớn lên, giá, XP) nằm ở `src/game/`; client chỉ gửi **ý định** (plant plot 3 carrot), server kiểm tra & tính.
- Thời gian dùng đồng hồ server (`Date.now()` phía server), client chỉ hiển thị đếm ngược.

## 3. Chống gian lận (yêu cầu bắt buộc)
| Rủi ro | Biện pháp |
|---|---|
| Sửa coin/inventory từ client | Client không bao giờ gửi giá trị; server tính hết |
| Tua thời gian | Chỉ dùng giờ server |
| Spam hành động / bot | Rate limit theo kết nối + theo IP cho login/register; giới hạn độ dài chat |
| Tưới giúp tự farm (alt account) | Mỗi ô chỉ được tưới 1 lần / chu kỳ cây; thưởng người giúp có trần theo ngày (`HELP_DAILY_CAP`) |
| Brute-force mật khẩu | scrypt + salt, rate limit, so sánh timingSafeEqual |
| Token bị lộ | Token ngẫu nhiên 32 byte, lưu hash, hết hạn 30 ngày |
| XSS qua tên/chat | Tên chỉ `[a-zA-Z0-9_]{3,16}`; client render bằng `textContent`; CSP header |
| Payload độc | Giới hạn kích thước message, validate schema từng loại message |
| Race condition | Mọi thao tác trên 1 người chơi chạy đồng bộ trong 1 tiến trình Node (single-thread), không `await` giữa kiểm tra và ghi |

## 4. Cân bằng game (dữ liệu trong `src/game/config.js`)
| Cây | Level | Giá hạt | Thời gian | Bán | XP |
|---|---|---|---|---|---|
| Cà rốt | 1 | 5 | 30s | 9 | 2 |
| Lúa mì | 1 | 8 | 60s | 15 | 3 |
| Cà chua | 3 | 20 | 3 phút | 48 | 8 |
| Ngô | 5 | 40 | 6 phút | 105 | 15 |
| Bí ngô | 8 | 90 | 15 phút | 260 | 35 |
Tưới: giảm 20% thời gian còn lại, mỗi ô 1 lần/chu kỳ. Người mới có 50 xu + hạt cà rốt. Mọi cây đều có lãi dương (kiểm tra bằng test).

## 5. Giao thức WebSocket (JSON)
Client→Server: `plant{plot,crop}`, `water{plot}`, `harvest{plot}`, `sell{item,qty}`, `buy{crop,qty}`, `visit{user}`, `waterOther{user,plot}`, `chat{text}`, `ping`.
Server→Client: `state`, `farm` (khi thăm), `online`, `chat`, `error{code}`, `event`.

## 6. Cấu trúc thư mục
```
server.js            entrypoint
src/game/config.js   dữ liệu cây, hằng số
src/game/engine.js   logic thuần (không I/O) – dễ test
src/auth.js          hash, token, validate
src/store.js         file / postgres adapter
src/ws.js            xử lý kết nối, rate limit, broadcast
public/              index.html (landing+game), game.js, style.css, robots.txt, sitemap.xml, og.svg
test/                unit (engine, auth) + integration (HTTP+WS)
render.yaml, DEPLOY.md
```

## 7. SEO
Landing page `/` có H1/H2 tiếng Việt, mô tả, từ khóa (game làm nông online, game nông trại, chơi cùng bạn bè), `<title>`, meta description, canonical, Open Graph/Twitter card, JSON-LD `VideoGame`, `sitemap.xml`, `robots.txt`, trang tải nhanh (không framework, <60KB), `lang="vi"`, thẻ semantic, alt text. Game chạy ngay trên cùng trang sau khi đăng nhập.
Lưu ý trung thực: SEO cần thời gian index; sau deploy phải submit sitemap lên Google Search Console (việc của chủ site).

## 8. Hosting miễn phí
Ưu tiên **Render free web service** (hỗ trợ WebSocket, deploy từ GitHub/Docker, không cần thẻ) + **Neon Postgres free** cho dữ liệu bền (vì đĩa Render free là tạm thời, ngủ sau 15 phút không dùng). Phương án phụ: Fly.io (`fly.toml`, thường cần thẻ), Koyeb. Không có DATABASE_URL thì lưu file → dữ liệu mất khi redeploy (ghi rõ trong DEPLOY.md).

## 9. Quy trình & cổng chất lượng
1. Plan (file này) → 2. Advisor duyệt → 3. Dev: engine + test trước → 4. Dev: server, client → 5. Tester: unit + integration + chạy thật bằng 2 client → 6. QC/Security review độc lập → 7. Sửa lỗi → 8. Deploy config + hướng dẫn; deploy thật nếu có tài khoản/đăng nhập.
Cổng: `npm test` xanh, server chạy thật + 2 client WS smoke test, không có lỗ hổng mức cao từ review.

## 10. Thay đổi so với kế hoạch (ghi nhận khi thực thi)
- `npm install express ws pg` bị registry trả **403 (chính sách bảo mật)**. Không lách. → **Zero dependency**: dùng `node:http`, `node:crypto`, `node:test`.
- Realtime: **SSE** (server→client) + `POST /api/action` (client→server) thay cho WebSocket. Chạy được trên mọi host free, qua proxy dễ hơn. EventSource không gửi được header nên dùng *stream ticket* dùng-một-lần (60s) thay vì để token trên URL.
- Lưu trữ bền: file JSON (mặc định) hoặc **Upstash Redis REST** (free, không cần thẻ, gọi bằng `fetch`) thay Postgres.
- Mở rộng ô đất bằng xu (bắt đầu 9 ô, tối đa 36) làm "coin sink".
- Giá cây cấp cao tăng 10–20% theo góp ý của reviewer (cà chua 48, ngô 105, bí ngô 260) để đáng mở khóa.
- Tưới: **một cờ `watered` dùng chung** cho chủ vườn và người giúp (chống xếp chồng). Thưởng giúp đỡ: mỗi cặp 1 lần/ngày, trần/ngày cho cả hai phía, người giúp phải có tài khoản >1h và đã tự kiếm ≥20 xu.
- Bỏ `fly.toml` và **không dùng Docker** (không có dependency nên Render chạy Node trực tiếp). Chỉ có Render + Upstash.
- **Mới theo yêu cầu "kết nối mọi người"**: Bản đồ Làng chung (mọi nông trại là 1 ô, xoắn ốc, hàng xóm kề nhau) và Kho thóc làng (góp nông sản chung → buff cây chín nhanh 20% cho cả làng 20 phút).
- Ý tưởng tiếp theo (chưa làm): tặng hạt giống cho bạn, nhà kho hàng xóm trao đổi, sự kiện mùa theo mùa thực, gói "đội nhóm" xây công trình chung, thư gửi trong chai trôi giữa các làng.
- Chỉ dùng agent chung của Claude Code (không dùng skill/agent harness) theo yêu cầu người dùng.
