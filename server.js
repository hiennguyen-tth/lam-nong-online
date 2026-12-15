'use strict';
const { createApp } = require('./src/app');
const { makeStore } = require('./src/store');
(async () => {
  const store = makeStore();
  if (process.env.NODE_ENV === 'production' && store.kind === 'file') console.warn('⚠ Đang lưu bằng file: dữ liệu sẽ MẤT khi host khởi động lại. Đặt UPSTASH_REDIS_REST_URL/TOKEN để lưu bền.');
  const app = await createApp({ store });
  const port = Number(process.env.PORT) || 3000;
  app.server.listen(port, '0.0.0.0', () => console.log(`Làng Nông Online chạy ở cổng ${port} (store: ${store.kind})`));
  const stop = async () => { await app.close(); process.exit(0); };
  process.on('SIGTERM', stop); process.on('SIGINT', stop);
})();
