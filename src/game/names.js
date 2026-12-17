'use strict';
// Tên khách (guest) an toàn: Tính từ + Danh từ + 2–4 chữ số, chỉ ghép từ hai danh sách cố định dưới đây (không có chữ do
// người chơi tự gõ). Dùng chung cho máy chủ (/api/guest) và bản build Playgama (tạo tên khi máy chủ cũ chưa có /api/guest,
// và nhận biết tên an toàn để hiển thị; tên khác được che thành "Nông dân #xxxx").
// Mọi tổ hợp được test/names.test.js kiểm tra: khớp [a-zA-Z0-9_]{3,16} và không chứa chuỗi con nhạy cảm.
const ADJ = ['Sunny', 'Happy', 'Lucky', 'Merry', 'Jolly', 'Brave', 'Kind', 'Calm', 'Busy', 'Swift', 'Cozy', 'Bright',
  'Gentle', 'Golden', 'Green', 'Rosy', 'Sweet', 'Quiet', 'Clever', 'Cheery', 'Breezy', 'Mellow', 'Rainy', 'Snowy'];
const NOUN = ['Carrot', 'Tomato', 'Melon', 'Pepper', 'Bean', 'Corn', 'Wheat', 'Apple', 'Berry', 'Plum', 'Pear', 'Radish',
  'Farmer', 'Bunny', 'Duck', 'Goose', 'Lamb', 'Pony', 'Robin', 'Otter', 'Owl', 'Panda', 'Kitten', 'Puppy'];
const SAFE_RE = new RegExp(`^(${ADJ.join('|')})(${NOUN.join('|')})\\d{2,4}$`);

const isSafeName = (n) => typeof n === 'string' && SAFE_RE.test(n);
// rnd(): số ngẫu nhiên trong [0,1) – máy chủ truyền crypto.randomInt, trình duyệt truyền crypto.getRandomValues
function guestName(rnd) {
  const a = ADJ[Math.floor(rnd() * ADJ.length)], b = NOUN[Math.floor(rnd() * NOUN.length)];
  const room = 16 - a.length - b.length; const digits = Math.max(2, Math.min(4, room));
  let d = ''; for (let i = 0; i < digits; i++) d += Math.floor(rnd() * 10);
  return a + b + d;
}
module.exports = { ADJ, NOUN, SAFE_RE, isSafeName, guestName };
