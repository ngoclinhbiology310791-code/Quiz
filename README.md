# PDF Quiz Studio — Web App Tạo & Tùy Biến Chuẩn Đề Trắc Nghiệm Từ PDF

Ứng dụng web tĩnh 100% (HTML/CSS/JS thuần, không cần backend hay build tool), sẵn sàng triển khai trực tiếp lên **GitHub Pages**.

## Tính năng chính
1. **Đọc PDF trực tiếp trên trình duyệt (PDF.js):** Kéo thả nhiều file PDF/TXT, chọn khoảng trang cần trích xuất, tự động gắn mốc `[Trang 1]`, `[Trang 2]` để trích dẫn nguồn.
2. **Tùy biến Chuẩn Đề chi tiết & lưu Preset:**
   - Lĩnh vực chuyên biệt (Y khoa/Lâm sàng, Học thuật, THPT, Luật, Ngoại ngữ, Tổng quát).
   - Chọn số câu (1–50), số phương án (A–D, A–E hoặc Đúng/Sai), ma trận độ khó Bloom (Cân bằng, Cơ bản, Tình huống, Chuyên sâu).
   - Bật/tắt các quy chuẩn khoa học: bám sát 100% tài liệu, bắt buộc trích dẫn số trang (`source_ref`), cấm phương án nhiễu lộ đáp án, giải thích chi tiết, câu hỏi ca tình huống.
3. **3 chế độ tạo đề linh hoạt:**
   - **Tự động qua Gemini API:** Nhập API Key trực tiếp trên trình duyệt (lưu `localStorage`, không lộ trên GitHub), hỗ trợ gửi thẳng PDF gốc cho tài liệu scan/nhiều bảng biểu.
   - **Không cần API Key (Miễn phí):** 1-click sao chép Prompt chuẩn hóa kèm nội dung PDF sang Gemini Web / NotebookLM / ChatGPT rồi dán JSON trả về vào app.
   - **Tách đề có sẵn Offline:** Tự động bóc tách file PDF đề thi có sẵn dạng `Câu 1... A. B. C. D.` không cần AI.
4. **Duyệt đề, Làm bài & Xuất file:** Chỉnh sửa từng câu hỏi, luyện tập có giải thích ngay hoặc thi thử bấm giờ + làm lại riêng câu sai; lưu Kho đề offline; xuất **JSON**, **CSV (Anki/Excel)** và **Word (`.doc`)** gồm 2 phần Đề thi + Đáp án.

## Cách đưa lên GitHub Pages (3 bước)
1. Giải nén file `pdf-quiz-studio-github-pages.zip`.
2. Tạo một repository mới trên GitHub (ví dụ `pdf-quiz-studio`) và upload toàn bộ 6 tệp (`index.html`, `style.css`, `app.js`, `manifest.json`, `sample-quiz.json`, `README.md`) vào thư mục gốc nhánh `main`.
3. Vào **Settings → Pages → Source: Deploy from a branch → Branch: `main` / `(root)` → Save**. Sau 1–2 phút ứng dụng chạy trực tiếp tại `https://<username>.github.io/pdf-quiz-studio/`.

## Cập nhật v1.1
- Đổi model mặc định sang `gemini-3.5-flash-lite` và bổ sung nút **🔄 Quét model** trực tiếp từ API Key.
- Bổ sung cơ chế **tự động chia đợt sinh đề (10–12 câu/đợt)** kèm chia đều các trang PDF và tự thử lại khi gặp lỗi 429, giúp tạo 30–50 câu từ tài liệu 100 trang không bị cắt cụt JSON.

## Cập nhật v1.2
- **Chống dừng giữa chừng khi tạo nhiều câu (30–50 câu):** Chia đợt nhỏ 8 câu/đợt (<=60k ký tự/đợt), tăng `maxOutputTokens` lên `16384`, tự cứu JSON nếu AI cắt cụt, tự thử lại tối đa 3 lần kèm đếm ngược khi gặp 429/lỗi mạng, lưu dần bản nháp sau mỗi đợt, có nút **⏹ Dừng** và **▶ Tạo tiếp phần còn lại** không mất câu đã sinh.
- **Thi thử & Giải thích chi tiết sau khi kết thúc bài:** Mặc định chế độ **Thi thử** (ẩn đáp án/giải thích trong lúc làm), sau khi nộp bài hiển thị bảng đánh giá điểm yếu theo thang Bloom, bộ lọc xem lại (`Tất cả / Câu sai / Câu đúng / Cắm cờ`), hiện đủ các phương án A–D tô màu trực quan kèm hộp **💡 Giải thích kết quả**, trích dẫn trang và nút xuất báo cáo kết quả Word (`.doc`).
