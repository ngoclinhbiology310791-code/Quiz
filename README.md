# PDF Quiz Studio v1.4.1 — Tạo Đề Từ PDF, Ngân Hàng Câu Hỏi & Phòng Thi Online (Firebase)

Ứng dụng web tĩnh 100% (HTML/CSS/JS thuần, không cần server backend hay build tool), chạy trực tiếp trên **GitHub Pages**, hỗ trợ trích xuất PDF, tùy biến chuẩn đề, quản lý Ngân hàng câu hỏi, xuất **link thi online 1-click qua Firebase** và tự động thu **Bảng điểm + Phân tích câu hay sai**.

## Tính năng mới nổi bật ở v1.3
1. **Tab 5 · 🏦 Ngân hàng câu hỏi & Xuất link thi 1-click:**
   - Gộp toàn bộ câu hỏi từ Kho đề, lọc theo bộ đề gốc / mức độ tư duy Bloom / từ khóa.
   - Tick chọn thủ công từng câu hoặc **🎲 Rút ngẫu nhiên theo ma trận** (Dễ / Vận dụng / Phân tích).
   - Bấm **🚀 Xuất bản Firebase & Tạo link 1-click** để nhận ngay mã phòng 6 ký tự, đường link gửi Zalo/Messenger và **Mã QR** quét trực tiếp trên điện thoại.
2. **Chế độ Phòng thi Thí sinh (`?exam=MÃ_ĐỀ`):**
   - Tự động ẩn toàn bộ thanh quản trị/cài đặt khi thí sinh mở link.
   - Thí sinh nhập Họ tên (+ Mã học viên/Đơn vị & Mã phòng nếu có), làm bài có đồng hồ đếm ngược, ẩn hoàn toàn đáp án trong lúc thi.
   - Nộp bài xong tự động gửi điểm về Firebase và hiển thị đầy đủ **điểm số, đáp án đúng/sai, giải thích chi tiết từng câu và trích dẫn trang PDF**.
3. **Tab 6 · 📊 Bảng điểm Online & Item Analysis:**
   - Tự động thu danh sách bài nộp theo thời gian thực (điểm hệ 10, số câu đúng, thời gian làm, nút **👁️ Xem bài làm chi tiết** của từng thí sinh).
   - **Phân tích câu hay sai nhất** giúp nhận biết ngay câu hỏi nào lớp hay nhầm.
   - Hỗ trợ **🔒 Đóng / Mở phòng thi** và **⬇ Xuất bảng điểm Excel (.csv)**.

## Hướng dẫn nối Firebase Realtime Database miễn phí (2 phút)
1. Vào [Firebase Console](https://console.firebase.google.com/) → chọn project có sẵn (hoặc tạo project mới miễn phí).
2. Chọn **Build → Realtime Database → Create Database** (chọn máy chủ Singapore `asia-southeast1`).
3. Chuyển sang tab **Rules**, dán đoạn quy tắc sau rồi bấm **Publish** *(không bị hết hạn 30 ngày như Test Mode)*:
```json
{
  "rules": {
    "exams": {
      ".read": true,
      "$examId": { ".write": true }
    },
    "submissions": {
      "$examId": {
        ".read": true,
        ".write": true
      }
    }
  }
}
```
4. Copy **Database URL** (dạng `https://ten-du-an-default-rtdb.asia-southeast1.firebasedatabase.app`):
   - **Cách nhanh:** Dán vào **⚙️ Cài đặt** ngay trên web app và bấm **🔌 Kiểm tra** → **💾 Lưu cài đặt**.
   - **Để link siêu ngắn (`?exam=K8M4P2` không cần `&db=...`):** Dán thêm URL đó vào biến `firebaseDbUrl` trong file `config.js` trên repo GitHub của bạn.

## Cập nhật mới ở v1.4
- **🔒 Giới hạn 1 lượt thi / thí sinh (`limitOneAttempt`):**
  - Kiểm tra đồng thời theo **mã thiết bị (`deviceId`)** và **Họ tên + Mã học viên (`candidateKey`)** trực tiếp trên Firebase trước khi cho vào làm bài.
  - Nếu thí sinh gặp sự cố cần thi lại, chủ phòng chỉ cần bấm nút **🗑️** ở dòng của thí sinh đó trong **Tab 6 · Bảng điểm Online** — khi thí sinh tải lại link, khóa cục bộ tự động gỡ bỏ để làm lại 1 lượt mới.
- **🛡️ Chống chuyển tab & chống sao chép (`antiCheat`):**
  - Phát hiện chuyển tab / ẩn trình duyệt (`visibilitychange`) và rời cửa sổ sang app khác (`window.blur` có độ trễ 1,2 giây chống báo nhầm thông báo hệ thống; chống đếm trùng 2,5 giây).
  - Tắt bôi đen văn bản, chuột phải, `Ctrl+C` / `Ctrl+P` trong khung đề thi.
  - Tùy chọn ngưỡng tự động nộp bài (2, 3, 5 lần hoặc chỉ ghi nhận không tự nộp); hiện thanh đếm vi phạm trực tiếp và lưu nhật ký giờ vi phạm vào Bảng điểm + file Excel `.csv`.

## Cập nhật v1.4.1
- **Chuẩn hóa văn phong câu hỏi chuyên nghiệp:** Bổ sung ô **Hội / Tổ chức / Sách chuẩn trích dẫn** và quy chuẩn mặc định cấm AI nhắc số bảng/hình/mục/trang (như *"Theo Bảng 5..."*) trong thân câu hỏi; chỉ nêu tên chính thức của Hội/Tổ chức/Tài liệu trong câu hỏi, còn vị trí trang/bảng cụ thể đưa gọn vào phần giải thích (`source_ref`) sau khi nộp bài.
