# Sổ Chi Tiêu (PWA)

App quản lý thu chi cá nhân cho điện thoại. Chạy offline, dữ liệu lưu trên máy (IndexedDB). Cài được lên màn hình chính.

## Tính năng

| Màn hình | Chức năng |
|---|---|
| Tổng quan | Tổng số dư các ví, chi phí cố định sắp đến hạn / quá hạn, thu/chi/chênh lệch theo tháng, **còn tiêu được**, cảnh báo ngân sách, giao dịch gần đây |
| Giao dịch | Danh sách theo ngày, lọc theo loại / ví. Tìm trong **mọi tháng** theo ghi chú, danh mục hoặc số tiền, không cần gõ dấu (`pho`, `45k`, `pho 45k`) |
| Thống kê | **Cá nhân:** chi/thu theo danh mục (chạm vào danh mục để xem, sửa giao dịch của nó), cố định vs linh hoạt, còn tiêu được, cột Thu–Chi 6 tháng, xem dạng bảng. **Đi chung:** chia tiền nhóm khi đi chơi (xem bên dưới) |
| Ngân sách | **Hạn mức:** hạn mức chi mỗi tháng theo danh mục, cảnh báo khi dùng ≥ 80% và khi vượt. **Cố định:** chi phí cố định hằng tháng (xem bên dưới) |
| Ví | Nhiều ví (tiền mặt, ngân hàng, thẻ, ví điện tử…), số dư từng ví, chuyển tiền giữa ví, khớp số dư với tiền thật |
| Cài đặt | Giao diện Sáng / Tối / Theo máy, quản lý danh mục, sao lưu / khôi phục JSON, xuất CSV (Excel), cài app |

Giao diện mặc định là **Sáng**. Nút 🌙/☀️ ở góc trên màn Tổng quan để đổi nhanh; lựa chọn được lưu lại trên máy.

## Ghi nhanh và khớp số dư

- **Gõ tắt số tiền** (bàn phím có chữ): `50k`, `1,5tr`, `1tr5`, `2tỷ`. App hiện ngay số đã hiểu; gõ kiểu chưa rõ (VD `1,5` không có đơn vị) thì báo và không cho lưu, không đoán.
- **Ghi lại khoản cũ:** chạm vào giao dịch → **Ghi lại** → form mới điền sẵn số tiền, danh mục, ví, ghi chú, ngày = hôm nay → **Lưu**. Khoản cũ giữ nguyên. Khoản trả chi phí cố định không có nút này (dùng **Đã trả**).
- **Lưu xong có thông báo**, ghi rõ ngày nếu không phải hôm nay. Ghi vào tháng khác tháng đang xem thì có nút **Xem**.
- **Đang nhập dở** mà chạm ra ngoài, bấm X, Esc hoặc Quay lại → app hỏi trước khi bỏ.
- **Khớp số dư ví:** chạm vào ví → sửa **Số dư hiện tại** thành số tiền thật. Chọn cách xử lý phần lệch:
  - *Ghi khoản chi / thu*: thêm giao dịch “Điều chỉnh số dư” hôm nay (tính vào thu chi). Dùng khi quên ghi.
  - *Chỉ sửa số dư*: sửa số dư ban đầu của ví, không tính vào thu chi. Dùng khi nhập sai lúc tạo ví.
- Thẻ tín dụng: đánh dấu **Đang nợ** để nhập số dư âm.

## Đi chung (chia tiền nhóm)

Thống kê → **Đi chung** → tạo chuyến đi, thêm người đi cùng. Mỗi khoản chi: ai trả, chia đều cho những ai.

- **Khoản chi:** danh sách các khoản của chuyến.
- **Thống kê:** mỗi người đã trả / phải chịu / chênh lệch (được nhận lại hoặc cần trả thêm), chi theo danh mục.
- **Công nợ:** từng người còn nợ bạn / bạn còn nợ ai; bấm **Ghi nhận** khi có người trả tiền.
- **Chia sẻ:** tạo bản tổng kết dạng văn bản để gửi Zalo/Messenger.

Cách ghi vào sổ cá nhân (tự động, không sửa tay):

| Tình huống | Sổ cá nhân |
|---|---|
| Bạn trả 1 khoản chung | Ghi chi **toàn bộ** số tiền bạn trả |
| Người khác trả lại bạn | **Cấn trừ** vào khoản bạn đã trả (cũ nhất trước) + ghi chú “X trả lại …”. Nhận vào ví khác → thêm giao dịch chuyển ví |
| Người khác trả hộ bạn | Tự cấn trừ 2 chiều với phần họ nợ bạn; phần còn lại khi bạn trả họ → ghi chi theo danh mục của khoản đó |

Thanh toán xong → tổng chi trong sổ = đúng phần bạn phải chịu. Công nợ chỉ tính giữa **bạn** và từng người (không theo dõi nợ giữa những người khác với nhau).

## Chi phí cố định hằng tháng

Ngân sách → **Cố định** → thêm các khoản trả mỗi tháng (tiền nhà, điện, nước, internet…): số tiền dự kiến, ngày đến hạn, danh mục, ví.

- Mỗi tháng app liệt kê các khoản với trạng thái: **Quá hạn** ⛔ · **Sắp đến hạn** (≤ 3 ngày) ⚠️ · chưa tới hạn · **Đã trả** ✅ · bỏ qua.
- Bấm **Đã trả** → sửa số tiền thực tế (điện/nước thay đổi theo tháng), ví, ngày → ghi 1 khoản chi bình thường (tính vào hạn mức, thống kê). Có thể dùng số này làm số dự kiến cho các tháng sau.
- **Đã ghi tay rồi** (VD đã thêm “Tiền nhà” bằng nút +)? Khi bấm Đã trả, app gợi ý các khoản chi khớp (cùng danh mục hoặc số tiền lệch ≤ 10%, từ tháng trước đến tháng sau) → bấm **Gắn** để đánh dấu đã trả mà không ghi thêm, tránh tính 2 lần.
- Mở giao dịch đã trả: **Xóa** = xóa khoản chi; **Bỏ gắn** = giữ khoản chi, chỉ bỏ đánh dấu. Cả hai đều đưa khoản về “chưa trả”. Nút **Hủy “đã trả”** trong chi tiết khoản = xóa các giao dịch trả của tháng đó.
- **Bỏ qua tháng này** khi tháng đó không phải trả; **Tạm dừng** khi không dùng nữa (giữ lịch sử).
- Ngày đến hạn 29–31 ở tháng ít ngày hơn → tính vào ngày cuối tháng. Trả trễ sang tháng sau vẫn tính cho đúng tháng của khoản.
- Nhắc hạn: thẻ **Chi phí cố định cần trả** trên Tổng quan (khoản quá hạn / sắp đến hạn tháng này + quá hạn tháng trước), cập nhật mỗi lần mở app và khi qua ngày mới (không có thông báo đẩy vì app không có server).
- **Còn tiêu được** = thu nhập tháng − cố định đã trả − cố định **chưa trả** (với tháng hiện tại: gồm cả khoản quá hạn tháng trước) − chi linh hoạt. Tháng hiện tại có thêm mức chi ≈ mỗi ngày.
- **Cố định vs linh hoạt** (Thống kê): khoản chi đã đánh dấu trả cho chi phí cố định (qua “Đã trả” hoặc “Gắn”) là cố định, còn lại là linh hoạt.

## Kết chuyển sang tháng sau (số dư đầu kỳ)

Bật riêng cho từng mục: ô **Kết chuyển sang tháng sau** trong form hạn mức / form khoản cố định, kèm **Tính từ tháng** (mặc định: tháng trước).

- **Hạn mức:** hạn mức khả dụng tháng này = hạn mức + số dư đầu kỳ. Số dư đầu kỳ = Σ (hạn mức − đã chi) các tháng từ “Tính từ tháng” đến tháng trước, cộng dồn, có thể âm.
  VD hạn mức 3tr: tháng trước chi 2,5tr → tháng này 3,5tr; tháng trước chi 3,3tr → tháng này 2,7tr. Dòng ↻ dưới mỗi hạn mức ghi rõ phần cộng/trừ. Cảnh báo 80% / vượt (Tổng quan và sau khi ghi chi) tính theo hạn mức khả dụng.
- **Khoản cố định:** phải trả đủ. Hết tháng còn thiếu → cộng vào khoản tháng sau (“gồm 500.000 ₫ còn thiếu T11”), tháng cũ ghi **↪ Chuyển … sang T12**. Trả dư → trừ vào tháng sau. Trả nhiều lần trong tháng được (lần sau điền sẵn phần còn thiếu).
- Khoản **không** bật kết chuyển giữ cách cũ: trả bao nhiêu cũng tính là đã trả. Nên tắt kết chuyển với khoản thay đổi theo tháng (điện, nước), bật với khoản cố định số tiền (trả góp, tiền nhà).
- **Còn tiêu được:** Thống kê → thẻ *Còn tiêu được* → **Kết chuyển: Tắt/Bật** (bật cho cả app, kèm “Tính từ tháng”).
  Số dư đầu kỳ = Σ (thu − chi − cố định chưa trả của chính tháng đó) từ “Tính từ tháng” đến tháng trước, dư thì cộng, vượt thì trừ.
  Khoản cố định quá hạn tháng trước đã trừ trong số dư đầu kỳ nên tháng này không trừ lại; trả muộn sang tháng này thì số còn tiêu được không đổi.
  Nên chọn tháng đã ghi đủ thu nhập, nếu không số dư đầu kỳ sẽ âm.
- **Đổi số tiền / hạn mức:** khi sửa, ô **Số tiền mới áp dụng từ** cho chọn tháng bắt đầu; các tháng trước giữ số cũ nên số dư đầu kỳ không bị tính lại. Mặc định: tháng này (khoản cố định đã trả tháng này thì là tháng sau).
  Chọn “Mọi tháng” chỉ khi số cũ nhập sai. Đã lỡ đổi bằng bản app trước 0.2.1: sửa về số cũ với “Mọi tháng”, lưu, rồi sửa sang số mới và chọn đúng tháng bắt đầu.
- Kết chuyển chỉ tính lại từ dữ liệu, không ghi thêm giao dịch nào; tắt đi là về như cũ. Cài đặt kết chuyển có trong file sao lưu.

## Chạy

```bash
npm install
npm run dev          # http://localhost:5173 (không có service worker)
npm run dev:phone    # mở cho điện thoại cùng Wi-Fi truy cập qua IP máy tính
npm test             # unit test
npm run build        # build production vào dist/
npm run preview      # chạy bản build (có service worker) tại http://localhost:4173
npm run icons        # tạo lại icon PWA từ public/logo.svg
```

## Cài lên điện thoại

Service worker và chức năng "Cài đặt app" chỉ chạy trên **HTTPS** (hoặc `localhost`).
Khi mở qua `http://192.168.x.x` (lệnh `dev:phone`), app vẫn dùng được nhưng **không cài được**.

Để cài: deploy thư mục `dist/` lên một static host có HTTPS (Netlify, Vercel, Cloudflare Pages, GitHub Pages…), rồi:

- **Android (Chrome):** mở link → nút “Cài đặt” trong app, hoặc menu ⋮ → “Cài đặt ứng dụng”.
- **iPhone (Safari):** mở link → nút Chia sẻ → “Thêm vào MH chính”.

> GitHub Pages phục vụ ở đường dẫn con (`/ten-repo/`): cần đặt `base`, `start_url`, `scope` trong `vite.config.ts` tương ứng.

## Dữ liệu

- Lưu trong IndexedDB của trình duyệt, trên từng thiết bị. Không có server riêng. Đồng bộ giữa các máy: tự động qua Google Sheet (cần đăng nhập Gmail) hoặc thủ công bằng file (xem dưới).
- Xóa dữ liệu trình duyệt / gỡ app = mất dữ liệu → dùng **Cài đặt → Xuất sao lưu** định kỳ (điện thoại mở bảng chia sẻ, máy tính tải file về).
- **Nhắc sao lưu:** thanh nhắc ở Tổng quan khi đã quá hạn (mặc định 7 ngày; chọn Mỗi tuần / Mỗi tháng / Tắt trong Cài đặt → Dữ liệu) **và** có thay đổi chưa sao lưu. **Để sau** = nhắc lại sau 3 ngày. Không nhắc khi đang bật đồng bộ Google Sheet. Chỉ nhắc khi mở app (không có thông báo đẩy).
  Tính là đã sao lưu: xuất file sao lưu, **Gửi dữ liệu sang máy khác**, khôi phục từ file. App chỉ biết file đã được tải về / chia sẻ, không biết file còn được giữ hay không. Lần sao lưu nhớ riêng trên từng máy (`localStorage`).
- iOS Safari có thể xóa dữ liệu của web **chưa cài** sau một thời gian không dùng; cài vào màn hình chính để giảm rủi ro này.
- Số tiền lưu dạng số nguyên (đồng). Ngày lưu dạng `YYYY-MM-DD` theo giờ địa phương.

## Lưu trên Google Drive (Google Sheet)

Cài đặt → **Lưu trên Google Drive (Google Sheet)**. Cài đặt 1 lần (Google Cloud Client ID + đưa app lên Netlify): xem [GOOGLE_SETUP.md](GOOGLE_SETUP.md).

- Đăng nhập Gmail → app tạo 1 file Google Sheet "Sổ Chi Tiêu – dữ liệu" trong Drive. Máy khác đăng nhập cùng Gmail sẽ tìm thấy file đó (qua `appProperties` của Drive) và lấy dữ liệu về.
- Tự đồng bộ: khi mở app, khi có mạng lại, khi quay lại app sau hơn 1 phút, 4 giây sau mỗi lần sửa, khi chuyển sang app khác mà còn thay đổi chưa gửi. Có nút **Đồng bộ ngay**.
- Mỗi lượt: đọc Sheet → gộp vào máy (cùng quy tắc với đồng bộ bằng file, xem dưới) → nếu kết quả khác Sheet thì ghi lại toàn bộ Sheet trong **đúng 1 request** (Google áp dụng trọn vẹn hoặc không áp dụng gì, nên mất mạng giữa chừng không làm Sheet bị trống). Tab `_meta` có số `revision`; nếu máy khác vừa ghi trong lúc đang gộp thì đọc lại và gộp lại (tối đa 3 lần).
- Quyền: chỉ `drive.file` (app chỉ thấy file do app tạo). Đăng nhập bằng Google Identity Services trong trình duyệt, không có server, không có client secret. Token lưu trong `localStorage`, hết hạn thì app hiện nút **Đăng nhập** (không tự gia hạn được khi không có thao tác bấm).
- Sheet chỉ để xem: mỗi bảng 1 tab với cột dễ đọc (chi âm, thu dương, tên ví/danh mục) + cột `_json` (ẩn) là dữ liệu gốc. App chỉ đọc `_json`; sửa tay trên Sheet bị bỏ qua và bị ghi đè ở lần ghi sau. `_json` bị sửa hỏng → app báo lỗi, không ghi đè Sheet, không đụng dữ liệu máy.
- Hai máy chạy hai phiên bản app: tab `_meta` ghi số phiên bản dữ liệu (`SHEET_FORMAT`). Gặp Sheet do bản mới hơn ghi thì app cũ ngừng đồng bộ và nhắc cập nhật, không ghi đè. **Khi thêm/bớt/đổi nghĩa trường dữ liệu phải tăng `SHEET_FORMAT`** (có test nhắc).
- Client ID: biến `VITE_GOOGLE_CLIENT_ID` lúc build (`.env.local`, xem `.env.example`) hoặc dán trong app.
- **Xóa toàn bộ dữ liệu** khi đang đồng bộ → máy đó tắt đồng bộ (Sheet giữ nguyên). **Khôi phục từ sao lưu** khi đang đồng bộ → sau đó dữ liệu Sheet được gộp lại vào máy.

## Đồng bộ giữa điện thoại và máy tính (bằng file)

Cài đặt → **Đồng bộ bằng file**. Không cần server hay tài khoản.

1. Máy có dữ liệu mới: **Gửi dữ liệu sang máy khác**. Trên điện thoại sẽ mở bảng chia sẻ (Zalo, Messenger, Drive…), còn trên máy tính thì tải file về.
2. Máy kia: **Nhận & gộp dữ liệu từ máy khác** → chọn file. App hiện trước số khoản sẽ thêm/sửa/xóa rồi mới gộp.
3. Làm ngược lại một lần để 2 máy giống nhau.

Quy tắc gộp:
- Mỗi bản ghi có `uid` chung giữa các máy (id số chỉ có nghĩa trên từng máy) và `updatedAt`. Cùng 1 khoản sửa ở cả 2 máy thì giữ bản sửa sau cùng (theo giờ của máy).
- Xóa giao dịch: thông báo có nút **Hoàn tác** trong 8 giây (chỉ cho lần xóa gần nhất). Hoàn tác được cả khi lệnh xóa đã đồng bộ sang Sheet.
- Xóa để lại “dấu xóa” → khoản đã xóa ở máy này không quay lại từ máy kia. Ngoại lệ: thứ còn được dùng (VD ví còn giao dịch) thì giữ lại.
- Danh mục / ví tạo riêng ở 2 máy nhưng trùng tên → gộp làm một. Danh mục và ví mặc định không bị nhân đôi.
- Giao dịch tự động của “Đi chung” được dựng lại từ dữ liệu chuyến đi trên mỗi máy.
- Khác với **Khôi phục từ sao lưu** (thay thế toàn bộ), gộp không làm mất dữ liệu chỉ có ở máy này.
- Dữ liệu tạo trước khi có tính năng này được gán uid suy ra từ id + thời điểm tạo, nên 2 máy từng khôi phục từ cùng 1 bản sao lưu vẫn khớp nhau. Khoản đã xóa **trước** khi cập nhật thì không có dấu xóa, nên có thể quay lại ở lần gộp đầu.

## Cấu trúc

```
src/
  db.ts                 Schema Dexie v5 (wallets, categories, transactions, budgets, trips…, bills, prefs, tombstones) + dữ liệu mặc định + hook đồng bộ (uid/updatedAt/dấu xóa)
  hooks.ts              Hook truy vấn reactive (useLiveQuery)
  ui.ts                 Context mở form giao dịch / toast
  App.tsx               Hash router + bottom nav + FAB
  lib/
    finance.ts          Tính số dư, tổng, ngân sách, chuỗi tháng (thuần, có test)
    amounts.ts          Số tiền theo tháng của khoản cố định / hạn mức khi đổi giữa chừng (thuần, có test)
    split.ts            Đi chung: chia đều, ai trả/chịu, cấn trừ, suy ra giao dịch sổ cá nhân (thuần, có test)
    tripStore.ts        Ghi dữ liệu chuyến đi + dựng lại giao dịch tự động (1 transaction)
    bills.ts            Chi phí cố định: hạn, trạng thái, đã trả/còn phải trả, cố định vs linh hoạt, còn tiêu được (thuần, có test)
    search.ts           So khớp từ khóa: không dấu, nhiều từ, số tiền (thuần, có test)
    undo.ts             Xóa giao dịch có hoàn tác (giữ uid, thắng dấu xóa khi đã đồng bộ)
    budgetAlert.ts      Thông báo chạm/vượt hạn mức sau khi ghi khoản chi
    backupReminder.ts   Nhắc sao lưu: lần gần nhất, còn gì chưa sao lưu, khi nào nhắc (phần tính toán thuần, có test)
    theme.ts            Giao diện Sáng / Tối / Theo máy
    format.ts           Định dạng VND, đọc số tiền gõ tắt, bỏ dấu, ngày tháng (có test)
    backup.ts           Sao lưu / khôi phục JSON v5 (nhận cả v1–v4; có kiểm tra dữ liệu), xuất CSV (có test)
    sync.ts             Gộp dữ liệu 2 máy: khớp uid, bản mới hơn thắng, dấu xóa, toàn vẹn tham chiếu (thuần, có test)
    sheetFormat.ts      Dữ liệu <-> nội dung các tab Google Sheet (thuần, có test)
    sheetSync.ts        1 lượt đồng bộ Sheet: đọc → gộp → ghi, kiểm tra revision (thuần, có test với Sheet giả)
    google.ts           Đăng nhập Google (GIS token) + gọi Drive/Sheets REST API
    sheetController.ts  Tự đồng bộ: hẹn giờ, online, mở lại app, trạng thái (useSheetSync)
    install.ts          Bắt sự kiện cài PWA
  components/           Sheet, Controls, TxList, TransactionForm, Charts, Icon, CategorySheet (giao dịch của 1 danh mục), Bills (dòng, chi tiết, đã trả, form), SyncCard (gửi / nhận & gộp file), SheetSync (thẻ Google Sheet, thanh nhắc đăng nhập)
  screens/              Overview, Transactions, Stats, Budgets, Wallets, Settings, Group (danh sách chuyến), Trip (chi tiết chuyến)
```

## Kiểm tra

```bash
npm test                          # unit test
npm run test:e2e                  # chạy app trên Chrome thật (ẩn), khoảng 2 phút
npm run test:e2e -- google-sheet  # chỉ 1 bài: trip, bills, carry, iphone, layout, undo, category, everyday, backup, file-sync, google-sheet
```

Bài `google-sheet` dùng Google giả chạy trên máy, không gọi Google thật. Chrome ở chỗ khác thì đặt biến `CHROME_PATH`.

## Stack

Vite · React · TypeScript · Dexie (IndexedDB) · vite-plugin-pwa (Workbox) · Vitest
