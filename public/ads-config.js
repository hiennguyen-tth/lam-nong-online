// Cấu hình quảng cáo. ĐỂ TRỐNG = không tải bất kỳ mã quảng cáo nào và không hiện khung trống.
// Khi đã có tài khoản Google AdSense được duyệt:
//   1) điền publisherId (dạng "ca-pub-1234567890123456")
//   2) điền mã ô quảng cáo (data-ad-slot, dãy số) cho từng vị trí
//   3) deploy lại (máy chủ sẽ tự nới Content-Security-Policy và tự phục vụ /ads.txt)
window.ADS_CONFIG = {
  publisherId: 'ca-pub-2330743593269954',
  slots: {
    belowGame: '',   // băng ngang ngay dưới khung game
    inContent: '',   // trong phần hướng dẫn bên dưới
  },
};
