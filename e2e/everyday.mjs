// E2E: tiện ích dùng hằng ngày — tìm kiếm, giữ nội dung đang nhập, báo khi lưu, khớp số dư ví, gõ tắt số tiền.
import { spawn } from 'node:child_process'
import { fixClock } from './clock.mjs'
import { mkdir, writeFile } from 'node:fs/promises'
import { setTimeout as sleep } from 'node:timers/promises'

const [, , chromePath, outDir, url] = process.argv
await mkdir(outDir, { recursive: true })
const port = 9353
const proc = spawn(chromePath, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${outDir}/profile`, '--no-first-run', '--hide-scrollbars', 'about:blank'], { stdio: 'ignore' })
let targets = []
for (let i = 0; i < 60 && !targets.some((t) => t.type === 'page'); i++) {
  await sleep(250)
  try {
    targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()
  } catch {}
}
const ws = new WebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl)
await new Promise((r) => ws.addEventListener('open', r, { once: true }))
let seq = 0
const pending = new Map()
const problems = []
/** Câu hỏi của window.confirm và cách trả lời */
const dialogs = []
let acceptDialog = true
ws.addEventListener('message', (e) => {
  const m = JSON.parse(e.data)
  if (pending.has(m.id)) {
    const { res, rej } = pending.get(m.id)
    pending.delete(m.id)
    m.error ? rej(new Error(JSON.stringify(m.error))) : res(m.result)
  } else if (m.method === 'Page.javascriptDialogOpening') {
    dialogs.push(m.params.message)
    void send('Page.handleJavaScriptDialog', { accept: acceptDialog })
  } else if (m.method === 'Runtime.exceptionThrown') problems.push(m.params.exceptionDetails.exception?.description)
  else if (m.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(m.params.type)) problems.push(m.params.args.map((a) => a.value ?? a.description).join(' '))
})
const send = (method, params = {}) => new Promise((res, rej) => { const id = ++seq; pending.set(id, { res, rej }); ws.send(JSON.stringify({ id, method, params })) })
const ev = async (expression) => {
  const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text)
  return r.result.value
}
const step = async (code, wait = 300) => { await ev(code); await sleep(wait) }
const shot = async (name) => writeFile(`${outDir}/${name}.png`, Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).data, 'base64'))
const results = []
const check = (label, cond, detail = '') => results.push(`${cond ? 'PASS' : 'FAIL'}  ${label}${detail && !cond ? '  → ' + detail : ''}`)

const HELPERS = `
  window.$text = (sel) => (document.querySelector(sel)?.innerText ?? '').replace(/\\u00a0/g, ' ').replace(/\\s+/g, ' ').trim()
  window.$rect = (sel) => { const r = document.querySelector(sel).getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right } }
  window.$btn = (text) => { const b = [...document.querySelectorAll('.sheet button')].find(b => b.textContent.trim() === text); if (!b) throw new Error('No button: ' + text); return b }
  window.$db = (fn) => new Promise((res, rej) => { const o = indexedDB.open('so-chi-tieu'); o.onsuccess = () => { const d = o.result, tx = d.transaction([...d.objectStoreNames], 'readwrite'); fn((n) => tx.objectStore(n)); tx.oncomplete = () => { d.close(); res() }; tx.onerror = () => rej(tx.error) } })
`
const size = (width, height = 844) => send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile: true })
/** Ghi thẳng vào DB rồi tải lại trang */
const seed = async (code) => { await ev(`$db((S) => { const m = { updatedAt: 1 }, uid = () => crypto.randomUUID(); ${code} })`); await send('Page.reload'); await sleep(1300); await ev(HELPERS) }
const TX = `let k = Date.now(); const T = (date, kind, amount, categoryId, walletId, note, extra = {}) => S('transactions').add({ date, kind, amount, categoryId, walletId, note, createdAt: ++k, uid: uid(), ...m, ...extra });`

try {
  await send('Page.enable'); await send('Runtime.enable')
  await fixClock(send) // hôm nay = 24/12/2026, còn 8 ngày kể cả hôm nay
  await size(390)
  await send('Page.navigate', { url })
  await sleep(2000)
  await ev(HELPERS)

  const type = (sel, v) => step(`(() => { const el = document.querySelector('${sel}'); el.focus(); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, '${v}'); el.dispatchEvent(new Event('input', { bubbles: true })) })()`, 200)
  /** Gõ từng phím như người dùng */
  const keys = async (sel, text) => { await step(`(() => { const el = document.querySelector('${sel}'); el.focus(); el.select() })()`, 50); for (const c of text) await send('Input.insertText', { text: c }); await sleep(150) }
  const value = (sel) => ev(`document.querySelector('${sel}').value`)
  const toast = () => ev(`$text('.toast')`), sheet = () => ev(`!!document.querySelector('.sheet')`)
  const rows = () => ev(`[...document.querySelectorAll('main .tx-row')].map(r => r.querySelector('.tx-title').textContent)`)
  const add = () => step(`document.querySelector('.fab').click()`, 450)
  const chip = (t) => step(`[...document.querySelectorAll('.sheet .chip')].find(b => b.textContent === '${t}').click()`, 120)
  const cat = (t) => step(`[...document.querySelectorAll('.sheet button')].find(b => b.textContent.includes('${t}')).click()`, 120)
  const save = () => step(`$btn('Lưu').click()`, 450)
  const backdrop = () => step(`document.querySelector('.sheet-backdrop').click()`, 350)
  const all = (table) => ev(`new Promise((res) => { const o = indexedDB.open('so-chi-tieu'); o.onsuccess = () => { const q = o.result.transaction('${table}').objectStore('${table}').getAll(); q.onsuccess = () => { o.result.close(); res(q.result) } } })`)

  await seed(`${TX} T('2026-12-24', 'expense', 45000, 1, 1, 'Phở bò'); T('2026-12-20', 'expense', 35000, 1, 1, 'Cà phê với khách'); T('2026-11-15', 'expense', 900000, 3, 1, 'Giày chạy bộ');
    T('2025-12-24', 'expense', 450000, 9, 1, 'Quà Giáng sinh'); T('2026-12-01', 'income', 19500000, 11, 1, 'Lương'); S('budgets').put({ categoryId: 1, amount: 500000, uid: 'default:categories:1', ...m })`)
  await step(`location.hash = '#/giao-dich'`)

  // 1. Tìm kiếm
  await step(`document.querySelector('[aria-label="Tìm và lọc theo ví"]').click()`)
  const top = await ev(`$rect('input[type=search]').top`)
  const found = {}
  for (const q of ['pho', 'Phở', 'khach ca phe', '45000', '45.000', '45k', 'giay', 'an uong', 'pho 45k', 'xyz']) { await type('input[type=search]', q); found[q] = (await rows()).join(',') }
  check('Tìm không dấu, không cần đúng thứ tự từ', found.pho === 'Phở bò' && found['Phở'] === 'Phở bò' && found['khach ca phe'] === 'Cà phê với khách' && found['an uong'] === 'Phở bò,Cà phê với khách', JSON.stringify(found))
  check('Tìm theo số tiền: 45000 = 45.000 = 45k, không lẫn 450.000', ['45000', '45.000', '45k', 'pho 45k'].every((q) => found[q] === 'Phở bò') && found.xyz === '', JSON.stringify(found))
  check('Tìm ra khoản của tháng trước khi đang xem tháng 12', found.giay === 'Giày chạy bộ', found.giay)
  await type('input[type=search]', 'giang sinh')
  check('Kết quả năm khác có ghi năm; có chữ "Kết quả trong mọi tháng"; ô tìm không nhảy chỗ', (await ev(`$text('main .day-group header')`)).includes('24/12/2025') && (await ev(`$text('.search-scope')`)) === 'Kết quả trong mọi tháng' && (await ev(`$rect('input[type=search]').top`)) === top, await ev(`$text('main')`))
  await shot('e01-tim')
  await type('input[type=search]', '')
  check('Xóa chữ tìm: về lại tháng đang xem', (await rows()).length === 3 && (await ev(`!!document.querySelector('.month-picker')`)), (await rows()).join())
  await step(`document.querySelector('[aria-label="Tìm và lọc theo ví"]').click()`)

  // 2. Lưu xong có báo
  await add(); await chip('+50k'); await cat('Ăn uống'); await save()
  check('Ghi hôm nay: báo "Đã ghi chi 50.000 ₫", không có nút Xem', (await toast()) === 'Đã ghi chi 50.000 ₫' && !(await ev(`!!document.querySelector('.toast-action')`)), await toast())
  await add(); await chip('+20k'); await cat('Mua sắm'); await type('#tx-date', '2026-11-20'); await save()
  check('Ghi cho tháng trước: báo rõ ngày và có nút Xem', (await toast()) === 'Đã ghi chi 20.000 ₫ ngày 20/11 Xem', await toast())
  await shot('e02-bao-luu')
  await step(`document.querySelector('.toast-action').click()`, 400)
  check('Bấm Xem: mở đúng tháng 11 và thấy khoản vừa ghi', (await ev(`$text('main .month-label')`)).startsWith('Tháng 11/2026') && (await rows()).join() === 'Mua sắm,Giày chạy bộ', (await rows()).join())
  await step(`document.querySelector('main .month-label').click()`)
  await add(); await keys('#tx-amount', '300k'); await cat('Ăn uống'); await save()
  check('Ghi làm chạm hạn mức: vừa báo đã ghi vừa cảnh báo', /^Đã ghi chi 300\.000 ₫ ⚠️ Ăn uống: đã dùng 86%/.test(await toast()), await toast())

  // 3. Giữ nội dung đang nhập
  dialogs.length = 0
  await add(); await backdrop()
  check('Form trống: chạm ra ngoài là đóng, không hỏi', !(await sheet()) && !dialogs.length, dialogs.join())
  acceptDialog = false
  await add(); await chip('+500k'); await type('#tx-note', 'ghi dở'); await backdrop()
  check('Đang nhập dở: chạm ra ngoài thì hỏi; chọn ở lại thì còn nguyên', (await sheet()) && dialogs.length === 1 && dialogs[0].includes('chưa được lưu') && (await value('#tx-amount')) === '500.000' && (await value('#tx-note')) === 'ghi dở', JSON.stringify(dialogs))
  await step(`document.querySelector('.sheet-header .icon-btn').click()`)
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }); await sleep(250)
  check('Nút X và phím Esc cũng hỏi', (await sheet()) && dialogs.length === 3, String(dialogs.length))
  await step(`history.back()`, 500)
  check('Nút Quay lại của máy: hỏi, ở lại thì giữ form và giữ trang', (await sheet()) && dialogs.length === 4 && (await ev(`location.hash`)) === '#/giao-dich' && (await ev(`$text('.topbar h1')`)) === 'Giao dịch' && (await value('#tx-note')) === 'ghi dở', dialogs.length + ' ' + (await ev(`location.hash`)))
  acceptDialog = true
  await step(`history.back()`, 500)
  check('Quay lại và đồng ý bỏ: form đóng, sang trang trước', !(await sheet()) && dialogs.length === 5 && (await ev(`location.hash`)) !== '#/giao-dich' && (await ev(`document.body.style.overflow`)) === '', dialogs.length + ' ' + (await ev(`location.hash`)))
  await step(`location.hash = '#/giao-dich'`)
  await step(`[...document.querySelectorAll('main .tx-row')].find(r => r.textContent.includes('Phở bò')).click()`, 450)
  await backdrop()
  check('Mở khoản cũ, không sửa gì: đóng không hỏi', !(await sheet()) && dialogs.length === 5, String(dialogs.length))
  await add(); await chip('+10k'); await cat('Đi lại'); await save()
  check('Lưu bình thường: không hỏi', !(await sheet()) && dialogs.length === 5, String(dialogs.length))
  // Tạo chuyến đi: lưu xong app tự đổi trang, không được hỏi
  await step(`location.hash = '#/di-chung'`); await step(`document.querySelector('.fab').click()`, 450)
  await type('#trip-name', 'Đà Lạt'); await keys('.sheet input[placeholder*="ên"]:not(#trip-name)', 'Bình'); await step(`$btn('Thêm').click()`)
  await step(`$btn('Tạo chuyến đi').click()`, 700)
  check('Tạo chuyến đi: tự mở chuyến, không hỏi bỏ nội dung', (await ev(`location.hash`)).startsWith('#/chuyen-di/') && !(await sheet()) && dialogs.length === 5, (await ev(`location.hash + ' ' + $text('.sheet')`)) + dialogs.length)

  // 4. Gõ tắt số tiền
  await step(`location.hash = '#/giao-dich'`); await add()
  const read = () => ev(`$text('.amount-read')`)
  await keys('#tx-amount', '50k'); check('Gõ 50k: hiện "= 50.000 ₫"', (await value('#tx-amount')) === '50k' && (await read()) === '= 50.000 ₫', (await value('#tx-amount')) + ' ' + (await read()))
  await shot('e03-go-tat')
  await step(`document.querySelector('#tx-note').focus()`, 200); check('Rời ô: đổi thành 50.000', (await value('#tx-amount')) === '50.000' && !(await read()), await value('#tx-amount'))
  const typed = {}
  for (const t of ['1,5tr', '1.5tr', '1tr5', '2tỷ', '1250000', '50.000', '1.250.000', '45000+30000']) { await keys('#tx-amount', t); await step(`document.querySelector('#tx-note').focus()`, 120); typed[t] = await value('#tx-amount') }
  check('Gõ từng phím: 1,5tr / 1.5tr / 1tr5 / 2tỷ / số thường đều đúng', typed['1,5tr'] === '1.500.000' && typed['1.5tr'] === '1.500.000' && typed['1tr5'] === '1.500.000' && typed['2tỷ'] === '2.000.000.000' && typed['1250000'] === '1.250.000' && typed['50.000'] === '50.000' && typed['1.250.000'] === '1.250.000', JSON.stringify(typed))
  check('Không hiểu thì báo, không đoán', typed['45000+30000'] === '45.000+30000' && (await read()).startsWith('Chưa rõ số tiền'), typed['45000+30000'] + ' ' + (await read()))
  await cat('Ăn uống'); await save()
  check('Số tiền chưa rõ thì không lưu được', (await ev(`$text('.sheet .form-error')`)).includes('Nhập số tiền lớn hơn 0'))
  await chip('+50k'); check('Bấm +50k thay chữ chưa rõ', (await value('#tx-amount')) === '50.000', await value('#tx-amount'))
  await keys('#tx-amount', '1250000')
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 }); await sleep(150)
  check('Xóa lùi 1 số: 1.250.000 → 125.000', (await value('#tx-amount')) === '125.000', await value('#tx-amount'))
  await step(`document.querySelector('.sheet-header .icon-btn').click()`)

  // 5. Khớp số dư ví. Tiền mặt: 19.500.000 − 45.000 − 35.000 − 900.000 − 450.000 − 50.000 − 20.000 − 300.000 − 10.000 = 17.690.000
  await step(`location.hash = '#/vi'`)
  const balance = () => ev(`$text('main .tx-row .tx-amount')`)
  const openWallet = () => step(`document.querySelector('main .tx-row').click()`, 450)
  check('Số dư trước khi khớp: 17.690.000', (await balance()) === '17.690.000 ₫', await balance())
  await openWallet()
  check('Form ví hiện số dư hiện tại, chưa hỏi gì thêm', (await value('#w-balance')) === '17.690.000' && !(await ev(`!!document.querySelector('#w-fix')`)), await value('#w-balance'))
  await keys('#w-balance', '17,5tr'); await step(`document.querySelector('#w-name').focus()`, 200)
  check('Nhập số thật 17,5tr: báo lệch −190.000, chọn sẵn ghi khoản chi danh mục Khác', (await ev(`$text('#w-fix')`)).startsWith('Lệch −190.000 ₫ so với app (17.690.000 ₫).') && (await ev(`document.querySelector('#w-fix select').selectedOptions[0].text`)).includes('Khác'), await ev(`$text('#w-fix')`))
  await ev(`document.querySelector('#w-fix').scrollIntoView()`); await shot('e04-khop-vi'); await save()
  const fix = (await all('transactions')).at(-1), w1 = (await all('wallets'))[0]
  check('Ghi khoản chi: ví đúng 17.500.000, có giao dịch "Điều chỉnh số dư" hôm nay', (await balance()) === '17.500.000 ₫' && fix.kind === 'expense' && fix.amount === 190000 && fix.note === 'Điều chỉnh số dư' && fix.date === '2026-12-24' && w1.initialBalance === 0 && !!fix.uid, JSON.stringify(fix))
  check('Báo kết quả', (await toast()) === 'Đã ghi chi 190.000 ₫. Số dư Tiền mặt: 17.500.000 ₫', await toast())
  const count = (await all('transactions')).length
  await openWallet(); await keys('#w-balance', '18000000'); await step(`$btn('Chỉ sửa số dư').click()`); await save()
  const w2 = (await all('wallets'))[0]
  check('Chỉ sửa số dư: ví 18.000.000, không thêm giao dịch, đánh dấu để đồng bộ', (await balance()) === '18.000.000 ₫' && w2.initialBalance === 500000 && (await all('transactions')).length === count && w2.updatedAt > w1.updatedAt, JSON.stringify(w2))
  await openWallet(); await type('#w-name', 'Tiền túi'); await save()
  check('Chỉ đổi tên: số dư giữ nguyên', (await balance()) === '18.000.000 ₫' && (await all('transactions')).length === count, await balance())
  await openWallet(); await keys('#w-balance', '1,5'); await save()
  check('Số dư chưa rõ ("1,5"): không cho lưu', (await ev(`$text('.sheet .form-error')`)).includes('Chưa rõ số dư') && (await balance()) === '18.000.000 ₫', await ev(`$text('.sheet .form-error')`))
  await step(`document.querySelector('.sheet-header .icon-btn').click()`)
  // Thẻ tín dụng: số dư âm
  await step(`[...document.querySelectorAll('main .btn')].find(b => b.textContent.includes('Thêm ví')).click()`, 450)
  await type('#w-name', 'Thẻ VIB'); await step(`(() => { const e = document.querySelector('#w-type'); e.value = 'card'; e.dispatchEvent(new Event('change', { bubbles: true })) })()`)
  await keys('#w-balance', '2tr'); await step(`document.querySelector('.sheet input[type=checkbox]').click()`); await save()
  check('Thêm thẻ tín dụng đang nợ 2tr: số dư −2.000.000', (await ev(`$text('main .tx-list')`)).includes('Thẻ VIB Thẻ tín dụng −2.000.000 ₫') && (await all('wallets'))[1].initialBalance === -2000000, await ev(`$text('main .tx-list')`))

  // 6. Màn hẹp + màn tối
  await size(320); await step(`document.querySelector('main .tx-row').click()`, 450); await keys('#w-balance', '17tr')
  check('Rộng 320px: form khớp số dư không tràn ngang', await ev(`(() => { const b = document.querySelector('.sheet-body'); return b.scrollWidth <= b.clientWidth })()`))
  await ev(`document.querySelector('#w-fix').scrollIntoView()`); await shot('e05-khop-vi-320')
  await step(`document.querySelector('.sheet-header .icon-btn').click()`); await step(`location.hash = '#/giao-dich'`)
  await step(`document.querySelector('[aria-label="Tìm và lọc theo ví"]').click()`); await type('input[type=search]', 'an uong')
  check('Rộng 320px: màn tìm kiếm không tràn ngang', (await ev(`document.documentElement.scrollWidth - innerWidth`)) <= 0)
  await shot('e06-tim-320')

  // 7. Ghi lại khoản cũ. Khoản cố định và danh mục đã ẩn là 2 trường hợp riêng
  await seed(`${TX} S('bills').put({ id: 1, name: 'Tiền nhà', amount: 4500000, categoryId: 5, walletId: 1, dueDay: 5, startMonth: '2026-12', active: true, skippedMonths: [], createdAt: 1, uid: uid(), ...m });
    T('2026-12-05', 'expense', 4500000, 5, 1, 'Trả tiền nhà', { billId: 1, billMonth: '2026-12' }); T('2026-12-19', 'transfer', 700000, undefined, 1, 'Trả bớt nợ thẻ', { toWalletId: 2 }); T('2026-12-18', 'expense', 88000, 8, 1, 'Mua sách');
    S('categories').get(8).onsuccess = (e) => S('categories').put({ ...e.target.result, archived: true })`)
  const open = (t) => step(`[...document.querySelectorAll('main .tx-row')].find(r => r.textContent.includes('${t}')).click()`, 450)
  const repeat = () => step(`$btn('Ghi lại').click()`, 450)
  const form = () => ev(`({ ten: $text('.sheet h2'), tien: document.querySelector('#tx-amount').value, ghi: document.querySelector('#tx-note').value, dm: $text('.sheet [aria-checked=true]'), vi: document.querySelector('#tx-wallet').value, ngay: document.querySelector('#tx-date').value, goiY: $text('.copy-hint') })`)
  const same = (t, skip) => { const pick = ({ kind, amount, categoryId, walletId, toWalletId, note }) => JSON.stringify([kind, amount, categoryId, walletId, toWalletId, note]); return pick(t) === pick(skip) }
  const old = (await all('transactions')).find((t) => t.note === 'Cà phê với khách'), n0 = (await all('transactions')).length
  dialogs.length = 0
  await open('Cà phê với khách')
  const bar = await ev(`(() => { const b = [...document.querySelectorAll('.sheet .form-actions button')].map(b => b.getBoundingClientRect()); return { cao: Math.min(...b.map(r => r.height)), motDong: new Set(b.map(r => r.top)).size === 1, vua: b.every(r => r.left >= 0 && r.right <= innerWidth), so: b.length } })()`)
  check('Rộng 320px: Xóa, Ghi lại, Lưu nằm trên 1 dòng, cao ≥ 44px', bar.so === 3 && bar.motDong && bar.vua && bar.cao >= 44, JSON.stringify(bar))
  await shot('e07-nut-ghi-lai-320'); await size(390); await repeat()
  const f1 = await form()
  check('Ghi lại: form mới điền sẵn, ngày hôm nay, nói rõ chép từ ngày nào', f1.ten === 'Ghi lại giao dịch' && f1.tien === '35.000' && f1.ghi === 'Cà phê với khách' && f1.dm.includes('Ăn uống') && f1.vi === '1' && f1.ngay === '2026-12-24' && f1.goiY.startsWith('Chép từ khoản ngày 20/12.'), JSON.stringify(f1))
  await shot('e08-ghi-lai'); await save()
  let list = await all('transactions'), last = list.at(-1)
  check('Lưu: thêm 1 khoản hôm nay giống khoản cũ, uid riêng; khoản cũ giữ nguyên', list.length === n0 + 1 && same(last, old) && last.date === '2026-12-24' && last.uid !== old.uid && JSON.stringify(list.find((t) => t.id === old.id)) === JSON.stringify(old), JSON.stringify(last))
  check('Có báo đã ghi, không hỏi gì thêm', (await toast()).startsWith('Đã ghi chi 35.000 ₫') && !dialogs.length, await toast())
  await open('Phở bò'); await repeat(); await backdrop()
  check('Ghi lại rồi đổi ý: đóng luôn, không hỏi, không thêm khoản nào', !(await sheet()) && !dialogs.length && (await all('transactions')).length === n0 + 1, String(dialogs.length))
  await open('Phở bò'); await keys('#tx-amount', '55k'); await repeat()
  check('Sửa số tiền rồi bấm Ghi lại: khoản mới lấy số vừa sửa', (await form()).tien === '55.000', JSON.stringify(await form())); await save()
  list = await all('transactions')
  check('… và khoản cũ vẫn là 45.000', list.length === n0 + 2 && list.at(-1).amount === 55000 && list.find((t) => t.note === 'Phở bò').amount === 45000 && !dialogs.length, JSON.stringify(list.at(-1)))
  await open('Trả bớt nợ thẻ'); await repeat(); await save()
  last = (await all('transactions')).at(-1)
  check('Ghi lại khoản chuyển ví: đủ ví đi, ví đến', last.kind === 'transfer' && last.walletId === 1 && last.toWalletId === 2 && last.amount === 700000 && last.date === '2026-12-24' && last.categoryId === undefined, JSON.stringify(last))
  await open('Mua sách'); await repeat(); const n1 = (await all('transactions')).length; await save()
  check('Danh mục cũ đã ẩn: để trống và yêu cầu chọn lại', (await ev(`$text('.sheet .form-error')`)) === 'Chọn danh mục' && (await all('transactions')).length === n1, await ev(`$text('.sheet .form-error')`))
  await cat('Giải trí'); await save(); check('Chọn danh mục khác thì lưu được', (await all('transactions')).at(-1).categoryId === 6)
  await open('Trả tiền nhà')
  check('Khoản trả chi phí cố định: không có nút Ghi lại', await ev(`![...document.querySelectorAll('.sheet button')].some(b => b.textContent.trim() === 'Ghi lại') && $text('.sheet').includes('Trả chi phí cố định')`))
  await step(`document.querySelector('.sheet-header .icon-btn').click()`)
  // Khoản tháng trước, mở từ bảng danh mục ở Thống kê
  await step(`document.querySelector('main [aria-label="Tháng trước"]').click()`); await open('Giày chạy bộ'); await repeat(); await save()
  check('Ghi lại khoản tháng trước: báo có nút Xem để mở tháng này', (await toast()) === 'Đã ghi chi 900.000 ₫ Xem', await toast())
  await step(`location.hash = '#/thong-ke'`); await step(`[...document.querySelectorAll('main .rank-btn')].find(b => b.textContent.includes('Mua sắm')).click()`, 450)
  await step(`[...document.querySelectorAll('.sheet .tx-row')].find(r => r.textContent.includes('Giày')).click()`, 450)
  await step(`[...document.querySelectorAll('.sheet button')].find(b => b.textContent.trim() === 'Ghi lại').click()`, 450)
  check('Mở từ bảng danh mục: vẫn đúng 2 lớp bảng, form trên cùng là Ghi lại', (await ev(`[...document.querySelectorAll('.sheet h2')].map(h => h.innerText).join('|')`)).endsWith('|Ghi lại giao dịch') && (await ev(`document.querySelectorAll('.sheet').length`)) === 2, await ev(`[...document.querySelectorAll('.sheet h2')].map(h => h.innerText).join('|')`))
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }); await sleep(300)
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }); await sleep(300)
  check('Đóng 2 lớp: trang cuộn lại được', !(await sheet()) && (await ev(`document.body.style.overflow`)) === '')
} catch (err) {
  results.push('ERROR  ' + err.message)
} finally {
  console.log(results.join('\n'))
  console.log(problems.length ? 'PROBLEMS:\n' + problems.join('\n') : 'No console errors/warnings')
  ws.close(); proc.kill()
}
