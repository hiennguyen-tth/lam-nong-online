'use strict';
// Toàn bộ số liệu cân bằng game nằm ở đây. Client không bao giờ quyết định các giá trị này.
const CROPS = {
  carrot:  { name: 'Cà rốt',  emoji: '🥕', level: 1, seedPrice: 5,  growMs: 30_000,  sellPrice: 9,   xp: 2 },
  wheat:   { name: 'Lúa mì',  emoji: '🌾', level: 1, seedPrice: 8,  growMs: 60_000,  sellPrice: 15,  xp: 3 },
  tomato:  { name: 'Cà chua', emoji: '🍅', level: 3, seedPrice: 20, growMs: 180_000, sellPrice: 48,  xp: 8 },
  corn:    { name: 'Ngô',     emoji: '🌽', level: 5, seedPrice: 40, growMs: 360_000, sellPrice: 105,  xp: 15 },
  pumpkin: { name: 'Bí ngô',  emoji: '🎃', level: 8, seedPrice: 90, growMs: 900_000, sellPrice: 260, xp: 35 },
};

module.exports = {
  CROPS,
  START_COINS: 50,
  START_SEEDS: { carrot: 3 },
  START_PLOTS: 9,
  MAX_PLOTS: 36,
  WATER_REDUCE: 0.2,        // tưới: giảm 20% thời gian còn lại, 1 lần / ô / chu kỳ
  HELP_REDUCE: 0.2,         // người khác tưới giúp: giảm 20%, 1 lần / ô / chu kỳ
  HELP_COINS: 1,            // thưởng người giúp
  HELP_XP: 1,
  OWNER_XP: 1,              // thưởng chủ vườn khi được giúp
  HELP_DAILY_CAP: 30,       // trần thưởng mỗi ngày (UTC) cho người giúp, và riêng cho chủ vườn
  REGISTER_PER_IP_DAY: 5,
  // Tài khoản khách (/api/guest, bản build Playgama). Đổi bằng biến môi trường cùng tên.
  GUEST_PER_IP_DAY: 30,        // mỗi IPv4 / mỗi IPv6 /64
  GUEST_PER_NET_DAY: 100,      // mỗi IPv4 /24 / mỗi IPv6 /48
  GUEST_GLOBAL_PER_MIN: 30,    // toàn máy chủ mỗi phút
  GUEST_GLOBAL_PER_DAY: 1500,  // toàn máy chủ mỗi ngày
  GUEST_PRUNE_DAYS: 7,         // xoá tài khoản khách chưa từng có XP, không vào game quá 7 ngày (chạy lúc khởi động + mỗi 6 giờ)
  GUEST_PRUNE_FULL_HOURS: 1,   // khi máy chủ đầy (MAX_PLAYERS): xoá khách chưa có XP, không vào game quá 1 giờ
  HELP_MIN_AGE_MS: 3600_000,   // chống nick ảo: người giúp phải có tài khoản >1h và đã tự kiếm >=20 xu mới được thưởng
  HELP_MIN_EARNED: 20,
  MAX_QTY: 99,
  CHAT_MAX: 140,
  CHAT_HISTORY: 50,
  TOKEN_TTL_MS: 30 * 24 * 3600 * 1000,
  TICKET_TTL_MS: 60_000,
  MAX_PLAYERS: 5000,
  SILO_GOAL_START: 300,      // điểm kho thóc (= tổng giá bán nông sản đã góp)
  SILO_GOAL_GROWTH: 1.3,
  SILO_BUFF_MS: 20 * 60_000,
  SILO_BUFF_MULT: 0.8,       // cây gieo trong lúc buff chín nhanh hơn 20%
  SILO_DONATE_XP: 1,         // XP mỗi đơn vị góp
  WORLD_RADIUS_X: 5, WORLD_RADIUS_Y: 4, WORLD_SPACING: 2,
  // Thế giới 3D: 1 ô bản đồ = 14 đơn vị; nông trại ở toạ độ chẵn → cách nhau 28; quảng trường làng ở ngã tư (14,14)
  WORLD_UNIT: 14,
  TILL_MULT: 0.9,            // ô đã cuốc đất: cây chín nhanh hơn 10% (không bắt buộc – client cũ vẫn gieo thẳng được)
  COOP_WINDOW_MS: 10_000,    // 2 người cùng làm trên 1 nông trại trong 10 giây → "làm chung"
  COOP_XP: 2, COOP_DAILY_CAP: 20, COOP_PAIR_COOLDOWN_MS: 60_000,
  AOI_RADIUS: 70,            // chỉ gửi vị trí người chơi trong bán kính này (đơn vị thế giới)
  AOI_MAX: 30,               // tối đa 30 người gần nhất mỗi lần gửi
  PRESENCE_STALE_MS: 30_000,
  AD_REWARD_COINS: 20,       // xem hết 1 quảng cáo có thưởng (chỉ bản trên cổng game) → +20 xu
  AD_REWARD_DAILY: 5,        // tối đa 5 lần / ngày (UTC) / người
  AD_REWARD_GAP_MS: 20_000,  // 2 lần nhận cách nhau ≥ 20 giây (một quảng cáo không ngắn hơn thế)
  // level n cần XP tích lũy = 10 * n * (n-1)  → lv2=20, lv3=60, lv5=200, lv8=560
  xpForLevel: (n) => 10 * n * (n - 1),
  // phí mở thêm ô: ô thứ k (k>=START_PLOTS+1) giá 40*(k-START_PLOTS)
  plotPrice: (nextCount, start = 9) => 40 * (nextCount - start),
};
