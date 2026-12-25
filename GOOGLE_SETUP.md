# Cài đặt đồng bộ Google Drive (Google Sheet)

Làm 1 lần, miễn phí với Gmail cá nhân. Tên các mục trong Google Cloud Console có thể khác một chút so với hướng dẫn này.

## 1. Tạo project trên Google Cloud

1. Mở https://console.cloud.google.com/ và đăng nhập bằng Gmail của anh.
2. Tạo project mới, ví dụ "So Chi Tieu".
3. Vào **APIs & Services → Library**. Bật **Google Sheets API** và **Google Drive API**.

## 2. Màn hình xin quyền (OAuth consent screen)

1. Vào **APIs & Services → OAuth consent screen**. Bản mới có thể tên là **Google Auth Platform** (các mục Branding, Audience).
2. Chọn loại người dùng **External**. Điền tên app và email hỗ trợ là Gmail của anh.
3. Để trạng thái **Testing**. Trong mục **Test users**, thêm Gmail của anh. Muốn dùng thêm Gmail khác thì thêm cả Gmail đó.
4. Không cần khai báo scope. App chỉ xin quyền `https://www.googleapis.com/auth/drive.file`: app chỉ tạo, đọc và sửa file do chính app tạo, không xem được file khác trên Drive.

## 3. Tạo Client ID

1. Vào **APIs & Services → Credentials → Create credentials → OAuth client ID**.
2. Chọn **Application type: Web application**.
3. Trong **Authorized JavaScript origins**, thêm:
   - `http://localhost:5173` (chạy thử trên máy tính)
   - `https://<tên-site>.netlify.app` (thêm sau bước 5, khi đã có địa chỉ Netlify)
4. Không cần **Authorized redirect URIs**.
5. Bấm **Create** và copy **Client ID** (dạng `123…apps.googleusercontent.com`).

Client ID không phải mật khẩu. App không dùng client secret.

## 4. Đưa Client ID vào app

Chọn 1 trong 2 cách.

**Cách A (khuyên dùng).** Tạo file `.env.local` cạnh `package.json`:

```
VITE_GOOGLE_CLIENT_ID=123…apps.googleusercontent.com
```

Sau đó chạy lại `npm run dev` hoặc `npm run build`. File `.env.local` không được đưa vào git.

**Cách B.** Mở app → **Cài đặt → Lưu trên Google Drive (Google Sheet)** → dán Client ID. Phải dán trên từng máy.

## 5. Đưa app lên Netlify (để điện thoại dùng được)

Điện thoại phải mở app bằng `https://` thì mới đăng nhập Google được. Địa chỉ `http://192.168…` trong mạng LAN không dùng được.

1. Chạy `npm run build`.
2. Đăng nhập https://app.netlify.com/, mở https://app.netlify.com/drop và kéo thả thư mục `dist` vào.
3. Netlify cho địa chỉ dạng `https://<tên-site>.netlify.app`. Có thể đổi tên site trong **Site configuration**.
4. Quay lại bước 3, thêm địa chỉ này vào **Authorized JavaScript origins**. Google ghi chú rằng thay đổi có thể mất vài phút mới có hiệu lực.

Cập nhật app sau này: build lại, mở site trên Netlify → **Deploys** → kéo thả thư mục `dist` mới.

Nếu deploy từ Git, Netlify đọc `netlify.toml`. Khai báo Client ID trong **Site configuration → Environment variables**, tên `VITE_GOOGLE_CLIENT_ID`.

## 6. Bật đồng bộ

1. Máy tính: **Cài đặt → Lưu trên Google Drive (Google Sheet) → Đăng nhập Google & bật đồng bộ**. App tạo file "Sổ Chi Tiêu – dữ liệu" trong Google Drive.
2. Điện thoại: mở `https://<tên-site>.netlify.app`, cài vào màn hình chính, làm giống bước 1 với cùng Gmail. App tìm thấy file đó và lấy dữ liệu về.

## Lưu ý

- Ở trạng thái Testing, Google có thể hiện màn hình cảnh báo app chưa được xác minh. App do anh tự tạo, bấm **Tiếp tục**.
- Phiên đăng nhập Google trong trình duyệt có hạn (thường khoảng 1 giờ). Khi hết hạn, màn Tổng quan hiện nút **Đăng nhập** để đồng bộ tiếp. Trong lúc chờ, dữ liệu vẫn lưu trên máy và được gửi lên ở lần đăng nhập sau.
- Google Sheet chỉ để xem, lọc, in. App ghi đè mọi chỗ sửa trên Sheet. Hãy sửa trong app.
- Không xóa cột `_json` và các tab ẩn (`_xoa`, `_meta`). App đọc dữ liệu từ đó.
- Thu hồi quyền của app: https://myaccount.google.com/permissions.
