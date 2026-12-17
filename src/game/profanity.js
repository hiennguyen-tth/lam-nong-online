'use strict';
// Bộ lọc từ tục cơ bản cho chat (nhiều ngôn ngữ). Không hoàn hảo – chỉ che những từ phổ biến nhất bằng ***.
// Chữ Latin/Cyrillic: khớp nguyên từ (không nằm giữa chữ khác) hoặc gốc từ (đánh dấu *). Chữ Hán/Hàn/Thái/Nhật: khớp chuỗi con.
const WORDS = [
  // en
  'fuck*', 'shit', 'shits', 'shitty', 'bullshit', 'bitch*', 'cunt*', 'nigger*', 'nigga*', 'asshole*', 'motherfuck*', 'dick', 'pussy', 'whore*', 'slut*', 'faggot*', 'retard*',
  // vi
  'địt', 'đụ', 'lồn', 'cặc', 'đéo', 'buồi', 'dm', 'đm', 'đmm', 'dmm', 'vcl', 'vkl', 'clm', 'cmm', 'đĩ', 'dit me', 'du ma',
  // es / pt
  'puta*', 'puto', 'mierda', 'coño', 'pendejo*', 'cabrón', 'cabron', 'gilipollas', 'porra', 'caralho', 'buceta', 'merda', 'viado', 'filho da puta',
  // fr
  'merde', 'putain', 'salope*', 'connard*', 'enculé*', 'encule*', 'pute',
  // de
  'scheiße', 'scheisse', 'fotze', 'arschloch', 'hurensohn', 'wichser', 'fick*',
  // ru
  'хуй*', 'хуе*', 'нахуй', 'похуй', 'пизд*', 'бля*', 'ебат*', 'ёб*', 'сука', 'суки', 'мудак*', 'пидор*',
  // id
  'anjing', 'bangsat', 'kontol', 'memek', 'ngentot', 'goblok', 'bajingan',
];
const SUB = ['死ね', 'くそったれ', '씨발', '시발', '병신', '좆', '傻逼', '操你', '他妈的', '肏', 'ควย', 'เหี้ย', 'เย็ด', 'สัส'];
const esc = (w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const parts = WORDS.map((w) => (w.endsWith('*') ? esc(w.slice(0, -1)) + '\\p{L}*' : esc(w)));
const RE_WORD = new RegExp(`(?<![\\p{L}\\p{N}])(?:${parts.join('|')})(?![\\p{L}\\p{N}])`, 'giu');
const RE_SUB = new RegExp(SUB.map(esc).join('|'), 'gu');
const mask = (m) => '*'.repeat(Math.min(6, [...m].length));
function clean(text) { return String(text).normalize('NFC').replace(RE_WORD, mask).replace(RE_SUB, mask); }
module.exports = { clean };
