// Cố định "hôm nay" trong trình duyệt test (đồng hồ vẫn chạy) để kết quả không phụ thuộc ngày chạy test.
export const TODAY = '2026-12-24T10:00:00'

/** Gọi trước Page.navigate */
export const fixClock = (send) =>
  send('Page.addScriptToEvaluateOnNewDocument', {
    source: `(() => {
      const Real = Date
      // Lưu mốc bắt đầu để tải lại trang thì giờ vẫn đi tiếp, không quay ngược
      const offset = new Real('${TODAY}').getTime() - ${Date.now()}
      const now = () => Real.now() + offset
      globalThis.Date = class extends Real {
        constructor(...a) { a.length ? super(...a) : super(now()) }
        static now() { return now() }
      }
    })()`,
  })
