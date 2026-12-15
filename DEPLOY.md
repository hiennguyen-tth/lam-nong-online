# Deploy miễn phí (Render + Upstash)

Game không có thư viện ngoài và **không cần Docker**: Render chạy thẳng `node server.js`. Cần 3 tài khoản miễn phí (không cần thẻ): GitHub, Render, Upstash.

1. **Upstash** (lưu dữ liệu bền): tạo Redis database (free) → copy `UPSTASH_REDIS_REST_URL` và `UPSTASH_REDIS_REST_TOKEN` (tab REST API).
2. Đẩy thư mục này lên một repo GitHub riêng.
3. **Render** → New → Blueprint → chọn repo (đọc `render.yaml`). Điền 3 biến: `BASE_URL` (URL Render cấp, hoặc tên miền riêng), 2 biến Upstash.
4. Mở `https://<tên>.onrender.com/healthz` phải thấy `{"ok":true,...}`.
5. **SEO**: vào Google Search Console → thêm site → gửi `https://<url>/sitemap.xml`. Nên mua tên miền riêng và đặt vào `BASE_URL`.

## Lưu ý trung thực
- Render free ngủ sau ~15 phút không có người vào, lần đầu vào lại chờ ~30–60 giây. Game có tự kết nối lại. Muốn đỡ ngủ: dùng dịch vụ ping miễn phí (vd UptimeRobot) gọi `/healthz` mỗi 10 phút (vẫn nằm trong hạn mức giờ free của Render, xem điều khoản hiện hành).
- Không đặt Upstash thì dữ liệu lưu file và **mất khi host khởi động lại**.
- Chỉ chạy **1 instance** (trạng thái game nằm trong RAM, ghi nền mỗi 5 giây và khi tắt).
- `og.svg`: Facebook/Zalo không hiển thị ảnh SVG; hãy thay bằng ảnh PNG 1200×630 và sửa `og:image`.
- Chạy local: `npm start` (cổng 3000). Test: `npm test`.
