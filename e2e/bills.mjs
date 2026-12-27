// E2E: chi phí cố định hằng tháng + nâng cấp DB v1 -> v3. Chạy trên UI thật qua CDP.
import { spawn } from 'node:child_process'
import { fixClock } from './clock.mjs'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { setTimeout as sleep } from 'node:timers/promises'

const [, , chromePath, outDir, url] = process.argv
await rm(`${outDir}/profile`, { recursive: true, force: true })
await mkdir(outDir, { recursive: true })
const port = 9337
const proc = spawn(chromePath, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${outDir}/profile`, '--no-first-run', '--hide-scrollbars', 'about:blank'], { stdio: 'ignore' })
let targets = []
for (let i = 0; i < 60; i++) {
  try {
    targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()
    if (targets.some((t) => t.type === 'page')) break
  } catch {}
  await sleep(250)
}
const ws = new WebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl)
await new Promise((r) => ws.addEventListener('open', r, { once: true }))
let seq = 0
const pending = new Map()
const problems = []
ws.addEventListener('message', (e) => {
  const m = JSON.parse(e.data)
  if (m.id && pending.has(m.id)) {
    const { res, rej } = pending.get(m.id)
    pending.delete(m.id)
    m.error ? rej(new Error(JSON.stringify(m.error))) : res(m.result)
  } else if (m.method === 'Runtime.exceptionThrown') problems.push(m.params.exceptionDetails.exception?.description)
  else if (m.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(m.params.type)) problems.push(m.params.args.map((a) => a.value ?? a.description).join(' '))
})
const send = (method, params = {}) => new Promise((res, rej) => { const id = ++seq; pending.set(id, { res, rej }); ws.send(JSON.stringify({ id, method, params })) })
const ev = async (expression) => {
  const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text)
  return r.result.value
}
const shot = async (name) => {
  const { data } = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })
  await writeFile(`${outDir}/${name}.png`, Buffer.from(data, 'base64'))
}
const results = []
const check = (label, cond, detail = '') => results.push(`${cond ? 'PASS' : 'FAIL'}  ${label}${detail && !cond ? '  → ' + detail : ''}`)

const HELPERS = `
  window.confirm = () => true;
  window.$set = (sel, v) => { const el = typeof sel === 'string' ? document.querySelector(sel) : sel; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, v); el.dispatchEvent(new Event('input', { bubbles: true })) }
  window.$select = (sel, v) => { const el = document.querySelector(sel); el.value = String(v); el.dispatchEvent(new Event('change', { bubbles: true })) }
  window.$btn = (text, root = document) => { const b = [...root.querySelectorAll('button, a')].find(b => b.textContent.replace(/\\s+/g, ' ').trim() === text); if (!b) throw new Error('No button: ' + text); b.click() }
  window.$sheet = () => document.querySelector('.sheet')
  window.$text = (sel) => (document.querySelector(sel)?.innerText ?? '').replace(/\\u00a0/g, ' ')
  window.$row = (name) => [...document.querySelectorAll('.bill-row')].find(r => r.querySelector('.tx-title')?.textContent === name)
`
const step = async (code, wait = 450) => { await ev(code); await sleep(wait) }
const reloadHelpers = () => ev(HELPERS)

// DB "cũ" ở schema v1 (Dexie version(1) = IndexedDB version 10)
const SEED_V1 = `new Promise((resolve, reject) => {
  const today = new Date(); const p = (n) => String(n).padStart(2, '0')
  const m = today.getFullYear() + '-' + p(today.getMonth() + 1)
  const req = indexedDB.open('so-chi-tieu', 10)
  req.onupgradeneeded = () => {
    const db = req.result
    db.createObjectStore('wallets', { keyPath: 'id', autoIncrement: true })
    const c = db.createObjectStore('categories', { keyPath: 'id', autoIncrement: true }); c.createIndex('kind', 'kind')
    const t = db.createObjectStore('transactions', { keyPath: 'id', autoIncrement: true })
    for (const k of ['date', 'walletId', 'toWalletId', 'categoryId', 'kind']) t.createIndex(k, k)
    db.createObjectStore('budgets', { keyPath: 'categoryId' })
  }
  req.onsuccess = () => {
    const db = req.result
    const tx = db.transaction(['wallets', 'categories', 'transactions', 'budgets'], 'readwrite')
    tx.objectStore('wallets').add({ id: 1, name: 'Tiền mặt', type: 'cash', icon: '💵', initialBalance: 30000000, archived: false, createdAt: 1 })
    const cats = [[1,'Ăn uống','expense','🍜'],[2,'Đi lại','expense','🛵'],[4,'Hóa đơn','expense','🧾'],[5,'Nhà ở','expense','🏠'],[10,'Khác','expense','📦'],[11,'Lương','income','💰']]
    for (const [id, name, kind, icon] of cats) tx.objectStore('categories').add({ id, name, kind, icon, archived: false })
    tx.objectStore('transactions').add({ kind: 'income', amount: 20000000, walletId: 1, categoryId: 11, date: m + '-01', note: 'Lương', createdAt: 1 })
    tx.objectStore('transactions').add({ kind: 'expense', amount: 3000000, walletId: 1, categoryId: 1, date: m + '-10', note: 'Ăn uống cả tháng', createdAt: 2 })
    tx.objectStore('transactions').add({ kind: 'expense', amount: 5000000, walletId: 1, categoryId: 5, date: m + '-03', note: 'Trả tiền nhà', createdAt: 3 })
    tx.oncomplete = () => { db.close(); resolve(m) }
    tx.onerror = () => reject(tx.error)
  }
  req.onerror = () => reject(req.error)
})`

// iPhone: ô ngày/tháng còn kiểu gốc của hệ điều hành thì bề rộng bị cộng thêm phần đệm + viền (như box-sizing: content-box).
// Giả lập điều đó rồi kiểm tra bảng không kéo ngang được.
// coNgay: bảng này có ô ngày kiểu gốc (form khoản cố định thì chỉ còn danh sách chọn)
async function checkNoSideScroll(label, coNgay = true) {
  const r = await ev(`(() => {
    const dates = [...$sheet().querySelectorAll('input[type=date], input[type=month]')]
    for (const el of dates) if (getComputedStyle(el).appearance !== 'none') el.style.boxSizing = 'content-box'
    const b = $sheet().querySelector('.sheet-body')
    const res = { dates: dates.length, thua: b.scrollWidth - b.clientWidth, keoNgang: getComputedStyle(b).overflowX !== 'hidden' }
    for (const el of dates) el.style.boxSizing = ''
    return res
  })()`)
  check(`iPhone: ${label} không bị kéo ngang`, r.dates > 0 === coNgay && r.thua <= 0 && !r.keoNgang, JSON.stringify(r))
}

try {
  await send('Page.enable'); await send('Runtime.enable')
  await fixClock(send)
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1.5, mobile: true })

  // 0. Tạo DB v1 trên cùng origin (trang không chạy app), rồi mở app -> Dexie nâng cấp lên v3
  await send('Page.navigate', { url: new URL('/favicon.ico', url).href })
  await sleep(800)
  const month = await ev(SEED_V1)
  await send('Page.navigate', { url })
  await sleep(2500)
  await reloadHelpers()
  const kpi = await ev(`$text('main')`)
  check('Nâng cấp v1 → v3: dữ liệu cũ còn (Thu 20.000.000, Chi 8.000.000)', kpi.includes('20.000.000') && kpi.includes('8.000.000'), kpi.slice(0, 200))
  const idb = await ev(`new Promise(r => { const q = indexedDB.open('so-chi-tieu'); q.onsuccess = () => { const d = q.result; r({ v: d.version, stores: [...d.objectStoreNames], txIdx: [...d.transaction('transactions').objectStore('transactions').indexNames] }); d.close() } })`)
  check('DB lên version 50, có bảng bills, prefs, tombstones + index billId, tripId', idb.v === 50 && idb.stores.includes('bills') && idb.stores.includes('prefs') && idb.stores.includes('tombstones') && idb.stores.includes('trips') && idb.txIdx.includes('billId') && idb.txIdx.includes('tripId'), JSON.stringify(idb))
  const old = await ev(`new Promise(r => { const q = indexedDB.open('so-chi-tieu'); q.onsuccess = () => { const d = q.result; const t = d.transaction(['transactions','categories','wallets']); const out = {}; let n = 0; for (const s of ['transactions','categories','wallets']) { const g = t.objectStore(s).getAll(); g.onsuccess = () => { out[s] = g.result; if (++n === 3) { r(out); d.close() } } } } })`)
  check('Nâng cấp: dữ liệu cũ được gán uid (suy ra từ id/createdAt) + updatedAt = 0', old.transactions.every((t) => t.uid === 'legacy:transactions:' + t.id + ':' + t.createdAt && t.updatedAt === 0) && old.categories.find((c) => c.id === 1).uid === 'default:categories:1' && old.wallets[0].uid === 'default:wallets:1', JSON.stringify(old.transactions[0]) + JSON.stringify(old.wallets[0]))
  check('Chưa có khoản cố định -> Tổng quan không hiện "Còn tiêu được"', !kpi.includes('Còn tiêu được'))

  // 1. Ngân sách -> tab Cố định
  await step(`location.hash = '#/ngan-sach'`)
  check('Ngân sách có 2 tab Hạn mức / Cố định', (await ev(`$text('main .segmented')`)).replace(/\s+/g, ' ').trim() === 'Hạn mức Cố định')
  await step(`$btn('Cố định', document.querySelector('main .segmented'))`)
  check('Bấm "Cố định" -> #/co-dinh, thanh điều hướng vẫn sáng "Ngân sách"', await ev(`location.hash === '#/co-dinh' && document.querySelector('.nav-item[aria-current=page]').textContent.includes('Ngân sách')`))
  check('Trạng thái rỗng', (await ev(`$text('main')`)).includes('Chưa có chi phí cố định'))
  check('FAB riêng "Thêm chi phí cố định" (không có FAB giao dịch)', await ev(`document.querySelectorAll('.fab').length === 1 && document.querySelector('.fab').getAttribute('aria-label') === 'Thêm chi phí cố định'`))
  await shot('b01-fixed-empty')

  // 2. Thêm 3 khoản
  const addBill = async (suggest, name, amount, due) => {
    await step(`document.querySelector('.fab').click()`)
    if (suggest) await step(`$btn('${suggest}', $sheet())`, 200)
    else await step(`$set('#bill-name', '${name}')`, 150)
    await step(`$set('#bill-amount', '${amount}'); $select('#bill-due', ${due})`, 200)
  }
  const day = Number(await ev(`new Date().getDate()`))
  const dim = Number(await ev(`new Date(new Date().getFullYear(), new Date().getMonth() + 1, 0).getDate()`))
  const mm = month.slice(5, 7)
  const dueElec = day + 2, dueNet = day + 6
  if (day <= 5 || dueNet > dim) throw new Error('Kịch bản cần ngày 6..' + (dim - 6) + ', hôm nay ' + day)
  await addBill('Tiền nhà', null, '5000000', 5)
  check('Gợi ý "Tiền nhà" chọn sẵn danh mục Nhà ở', (await ev(`$sheet().querySelector('.cat-btn[aria-checked=true]')?.textContent`))?.includes('Nhà ở'))
  await checkNoSideScroll('form chi phí cố định', false)
  await shot('b02-bill-form')
  await step(`$btn('Lưu', $sheet())`, 600)
  await addBill('Tiền điện', null, '500000', dueElec)
  check('Gợi ý "Tiền điện" -> danh mục Hóa đơn', (await ev(`$sheet().querySelector('.cat-btn[aria-checked=true]')?.textContent`))?.includes('Hóa đơn'))
  await step(`$btn('Lưu', $sheet())`, 600)
  await addBill(null, 'Netflix', '260000', dueNet)
  await step(`$btn('Lưu', $sheet())`, 700)

  const list = await ev(`[...document.querySelectorAll('.bill-row')].map(r => r.querySelector('.tx-main').parentElement.parentElement.innerText.replace(/\\s+/g, ' ').replace(/^\\S+ /, '').trim())`)
  check('3 khoản trong danh sách', list.length === 3, JSON.stringify(list))
  check(`Tiền nhà: "Quá hạn ${day - 5} ngày" + nút Đã trả`, list[0].startsWith(`Tiền nhà Quá hạn ${day - 5} ngày 5.000.000`) && list[0].endsWith('Đã trả'), list[0])
  check('Tiền điện: "Còn 2 ngày"', list[1].startsWith('Tiền điện Còn 2 ngày 500.000'), list[1])
  check(`Netflix: "Hạn ${dueNet}/${mm}" (chưa tới hạn)`, list[2].startsWith(`Netflix Hạn ${dueNet}/${mm} 260.000`), list[2])
  const sum1 = await ev(`$text('main section[aria-label="Tổng chi phí cố định"]')`)
  check('Tổng: 0 / 5.760.000, Đã trả 0/3, còn phải trả 5.760.000, 1 khoản quá hạn', /0 ₫ \/ 5\.760\.000 ₫/.test(sum1) && sum1.includes('Đã trả 0/3') && /Còn phải trả\s*5\.760\.000/.test(sum1) && sum1.includes('1 khoản quá hạn'), sum1)
  await shot('b03-fixed-list')

  // 3. Tổng quan: thẻ cần trả + Còn tiêu được
  await step(`location.hash = '#/'`, 600)
  let ov = await ev(`$text('main')`)
  {
    const dueCard = await ev(`$text('section[aria-labelledby=due-title]')`)
    check('Tổng quan: thẻ "Chi phí cố định cần trả" có Tiền nhà + Tiền điện, không có Netflix', dueCard.includes('Tiền nhà') && dueCard.includes('Tiền điện') && !dueCard.includes('Netflix'), dueCard)
  }
  // Chưa gắn: 20tr − 0 − 5.760.000 chưa trả − 8tr linh hoạt (gồm tiền nhà ghi tay) = 6.240.000 → đúng là đang tính trùng
  check('Tổng quan (chưa gắn): Còn tiêu được 6.240.000', /Còn tiêu được\s*6\.240\.000/.test(ov) && ov.includes('gồm 5.760.000 ₫ chưa trả'), ov.slice(0, 600))
  await shot('b04-overview-due')

  // 4. Trả Tiền nhà ngay trên Tổng quan
  await step(`$row('Tiền nhà').querySelector('.bill-side button').click()`)
  const linkBox = await ev(`$text('.link-box')`)
  check('Gợi ý gắn: có "Trả tiền nhà" 03/'+mm+', không có Ăn uống', linkBox.includes('Trả tiền nhà') && linkBox.includes('03/' + mm) && !linkBox.includes('Ăn uống cả tháng'), linkBox)
  check('Sheet "Trả: Tiền nhà" điền sẵn 5.000.000 + ghi chú', (await ev(`$sheet().querySelector('h2').textContent`)) === 'Trả: Tiền nhà' && (await ev(`document.querySelector('#pay-amount').value`)) === '5.000.000' && (await ev(`document.querySelector('#pay-note').value`)).startsWith('Tiền nhà – tháng'))
  await checkNoSideScroll('bảng "Đã trả"')
  await shot('b05-pay-sheet')
  await step(`[...document.querySelectorAll('.link-row')].find(r => r.textContent.includes('Trả tiền nhà')).querySelector('button').click()`, 700)
  check('Toast "Đã gắn"', (await ev(`$text('.toast')`)).includes('Đã gắn khoản 5.000.000'), await ev(`$text('.toast')`))
  ov = await ev(`$text('main')`)
  check('Sau khi gắn: Chi vẫn 8.000.000 (không ghi thêm), Còn tiêu được 11.240.000', /Chi\s*−8\.000\.000/.test(ov) && /Còn tiêu được\s*11\.240\.000/.test(ov), ov.slice(0, 700))
  check('Thẻ cần trả chỉ còn Tiền điện', !(await ev(`$text('section[aria-labelledby=due-title]')`)).includes('Tiền nhà'))

  // 5. Trả Tiền điện với số thực tế 520.000 + cập nhật số dự kiến
  await step(`location.hash = '#/co-dinh'`, 600)
  await step(`$row('Tiền điện').querySelector('.bill-side button').click()`)
  check('Tiền điện: không có gợi ý gắn (không có giao dịch khớp)', await ev(`!document.querySelector('.link-box')`))
  await step(`$set('#pay-amount', '520000')`, 200)
  check('Hiện ô "Dùng số này làm số dự kiến"', await ev(`!!$sheet().querySelector('.check-row input')`))
  await step(`$sheet().querySelector('.check-row input').click()`, 150)
  await step(`$btn('Xác nhận đã trả', $sheet())`, 700)

  // 6. Netflix: mở chi tiết -> Bỏ qua tháng này
  await step(`$row('Netflix').querySelector('.bill-main').click()`)
  check('Sheet chi tiết có thông tin + nút Đã trả / Bỏ qua / Sửa', await ev(`['Dự kiến mỗi tháng','Ngày ${dueNet} hằng tháng','Đã trả','Bỏ qua tháng này','Sửa khoản'].every(t => $sheet().innerText.includes(t))`))
  await shot('b06-detail')
  await step(`$btn('Bỏ qua tháng này', $sheet())`, 600)
  check('Netflix -> "Bỏ qua tháng này"', (await ev(`$row('Netflix').innerText`)).includes('Bỏ qua tháng này'))
  await step(`document.querySelector('.sheet-header .icon-btn')?.click()`, 300)

  const sum2 = await ev(`$text('main section[aria-label="Tổng chi phí cố định"]')`)
  check('Tổng sau khi trả: 5.520.000 / 5.520.000, Đã trả 2/2, còn phải trả 0', /5\.520\.000 ₫ \/ 5\.520\.000 ₫/.test(sum2) && sum2.includes('Đã trả 2/2') && /Còn phải trả\s*0 ₫/.test(sum2) && !sum2.includes('quá hạn'), sum2)
  const order = await ev(`[...document.querySelectorAll('.bill-row .tx-title')].map(e => e.textContent).join(',')`)
  check('Thứ tự: đã trả (theo hạn) trước, bỏ qua cuối', order === 'Tiền nhà,Tiền điện,Netflix', order)
  const billsDb = await ev(`new Promise(r => { const q = indexedDB.open('so-chi-tieu'); q.onsuccess = () => { const d = q.result; const g = d.transaction('bills').objectStore('bills').getAll(); g.onsuccess = () => { r(g.result); d.close() } } })`)
  check('Số dự kiến Tiền điện cập nhật thành 520.000', billsDb.find((b) => b.name === 'Tiền điện')?.amount === 520000)
  check('Netflix lưu skippedMonths = tháng này', JSON.stringify(billsDb.find((b) => b.name === 'Netflix')?.skippedMonths) === JSON.stringify([month]))
  await shot('b07-fixed-after')

  // 7. Tổng quan: hết thẻ cần trả; còn tiêu được = 20tr − 5.52tr − 3tr = 11.480.000
  await step(`location.hash = '#/'`, 600)
  ov = await ev(`$text('main')`)
  check('Tổng quan: không còn thẻ "cần trả"', !ov.includes('Chi phí cố định cần trả'))
  check('Tổng quan: Còn tiêu được 11.480.000', /Còn tiêu được\s*11\.480\.000/.test(ov), ov.slice(0, 600))

  // 8. Thống kê: cố định vs linh hoạt
  await step(`location.hash = '#/thong-ke'`, 700)
  const ff = await ev(`$text('section[aria-labelledby=ff-title]')`)
  check('Thống kê: Cố định 5.520.000 (65%) / Linh hoạt 3.000.000 (35%)', /Cố định\s*5\.520\.000 ₫\s*65%/.test(ff) && /Linh hoạt\s*3\.000\.000 ₫\s*35%/.test(ff), ff)
  const lt = await ev(`$text('section[aria-labelledby=left-title]')`)
  check('Thống kê: bảng Còn tiêu được = 11.480.000', /Còn tiêu được\s*11\.480\.000/.test(lt.split('\n').slice(1).join('\n')) && lt.includes('+20.000.000') && lt.includes('−5.520.000') && lt.includes('−3.000.000'), lt)
  await ev(`document.querySelector('section[aria-labelledby=ff-title]').scrollIntoView({ block: 'start' }); window.scrollBy(0, -70)`)
  await sleep(300)
  await shot('b08-stats')

  // 9. Giao dịch: mở khoản trả Tiền nhà -> form có ghi chú khoản cố định; xóa -> về "chưa trả"
  await step(`location.hash = '#/giao-dich'`, 700)
  await step(`[...document.querySelectorAll('.tx-row')].find(r => r.textContent.includes('Trả tiền nhà')).click()`)
  const form = await ev(`$sheet().innerText`)
  check('Form giao dịch (khoản đã gắn): ghi "Trả chi phí cố định: Tiền nhà", ẩn chọn loại, có Bỏ gắn', form.includes('Trả chi phí cố định: Tiền nhà') && form.includes('Bỏ gắn') && !(await ev(`!!$sheet().querySelector('.segmented')`)))
  await checkNoSideScroll('form giao dịch')
  await shot('b09-tx-form')
  await step(`$btn('Bỏ gắn', $sheet())`, 700)
  check('Toast bỏ gắn -> "chưa trả"', (await ev(`$text('.toast')`)).includes('chưa trả'), await ev(`$text('.toast')`))
  check('Bỏ gắn vẫn giữ khoản chi "Trả tiền nhà"', (await ev(`$text('main')`)).includes('Trả tiền nhà'))
  await step(`[...document.querySelectorAll('.tx-row')].find(r => r.textContent.includes('Tiền điện – tháng')).click()`)
  await step(`$btn('Xóa', $sheet())`, 700)
  check('Xóa khoản trả điện -> toast "chưa trả"', (await ev(`$text('.toast')`)).includes('chưa trả'), await ev(`$text('.toast')`))
  await step(`location.hash = '#/co-dinh'`, 700)
  check('Tiền nhà + Tiền điện quay lại chưa trả', await ev(`!!$row('Tiền nhà').querySelector('.bill-side button') && !!$row('Tiền điện').querySelector('.bill-side button')`))

  // 10. Sửa khoản -> Tạm dừng
  await step(`$row('Netflix').querySelector('.bill-main').click()`)
  await step(`$btn('Sửa khoản', $sheet())`)
  check('Form sửa điền sẵn', (await ev(`document.querySelector('#bill-name').value`)) === 'Netflix' && (await ev(`document.querySelector('#bill-due').value`)) === String(dueNet))
  await step(`[...$sheet().querySelectorAll('.check-row')].find(r => r.textContent.includes('Tạm dừng')).querySelector('input').click()`, 150)
  await step(`$btn('Lưu', $sheet())`, 700)
  const other = await ev(`$text('section[aria-labelledby=fixed-other-title]')`)
  check('Netflix chuyển sang "Tạm dừng / chưa bắt đầu"', other.includes('Netflix') && other.includes('Tạm dừng'), other)

  // 11. Không xóa được danh mục đang dùng cho khoản cố định
  await step(`location.hash = '#/cai-dat'`, 600)
  await step(`[...document.querySelectorAll('main .cat-btn')].find(r => r.textContent.includes('Hóa đơn')).click()`, 600)
  check('Danh mục Hóa đơn (dùng cho Tiền điện) không xóa được', (await ev(`$sheet().innerText`)).includes('khoản cố định') && (await ev(`[...$sheet().querySelectorAll('button')].find(b => b.textContent === 'Xóa')?.disabled`)) === true)
  await step(`document.querySelector('.sheet-header .icon-btn').click()`, 300)

  // 12. Qua tháng mới khi app vẫn mở (giả lập: đổi đồng hồ + sự kiện mở lại app)
  await step(`location.hash = '#/'`, 600)
  const shiftDays = dim - day + 1
  await step(`(() => { const R = Date, off = ${shiftDays} * 86400000; class F extends R { constructor(...a) { a.length ? super(...a) : super(R.now() + off) } static now() { return R.now() + off } } window.Date = F; document.dispatchEvent(new Event('visibilitychange')) })()`, 800)
  const nextLabel = await ev(`$text('.month-label')`)
  check('Sang tháng mới: tháng đang xem tự chuyển (không cần tải lại)', /^Tháng (1\/2027|\d+\/\d+)/.test(nextLabel) && !nextLabel.startsWith('Tháng ' + Number(mm) + '/'), nextLabel)
  const due2 = await ev(`$text('section[aria-labelledby=due-title]')`)
  check('Thẻ cần trả hiện khoản quá hạn của tháng trước (kèm tên tháng)', due2.includes('Tiền nhà') && due2.includes('Tiền điện') && due2.includes('Tháng ' + Number(mm) + '/'), due2)
  const ov2 = await ev(`$text('main')`)
  check('Tháng mới: Còn tiêu được trừ cả khoản quá hạn tháng trước (−11.040.000)', /Còn tiêu được\s*−11\.040\.000/.test(ov2), ov2.slice(0, 900))
  await shot('b10-next-month-overview')

  // 13. Chế độ tối
  await step(`localStorage.setItem('sct:theme','dark'); document.documentElement.dataset.theme='dark'; location.hash = '#/co-dinh'`, 700)
  await shot('b11-fixed-dark')
  await step(`location.hash = '#/thong-ke'`, 700)
  await ev(`document.querySelector('section[aria-labelledby=ff-title]').scrollIntoView({ block: 'start' }); window.scrollBy(0, -70)`)
  await sleep(300)
  await shot('b12-stats-dark')
} catch (err) {
  results.push('ERROR  ' + err.message)
} finally {
  console.log(results.join('\n'))
  console.log(problems.length ? 'PROBLEMS:\n' + problems.join('\n') : 'No console errors/warnings')
  ws.close(); proc.kill()
}
