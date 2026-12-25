// E2E: chạm vào danh mục ở Thống kê để xem, sửa, xóa giao dịch của danh mục đó.
import { spawn } from 'node:child_process'
import { fixClock } from './clock.mjs'
import { mkdir, writeFile } from 'node:fs/promises'
import { setTimeout as sleep } from 'node:timers/promises'

const [, , chromePath, outDir, url] = process.argv
await mkdir(outDir, { recursive: true })
const port = 9348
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
ws.addEventListener('message', (e) => {
  const m = JSON.parse(e.data)
  if (pending.has(m.id)) {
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
const step = async (code, wait = 300) => { await ev(code); await sleep(wait) }
const shot = async (name) => writeFile(`${outDir}/${name}.png`, Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).data, 'base64'))
const results = []
const check = (label, cond, detail = '') => results.push(`${cond ? 'PASS' : 'FAIL'}  ${label}${detail && !cond ? '  → ' + detail : ''}`)

const HELPERS = `
  window.confirm = () => true
  window.$t = (el) => (el?.innerText ?? '').replace(/\\u00a0/g, ' ').replace(/\\s+/g, ' ').trim()
  window.$text = (sel) => $t(document.querySelector(sel))
  window.$top = () => [...document.querySelectorAll('.sheet')].at(-1)
  window.$btn = (text) => { const b = [...$top().querySelectorAll('button')].find(b => b.textContent.trim() === text); if (!b) throw new Error('No button: ' + text); return b }
  window.$set = (sel, v) => { const el = document.querySelector(sel); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, v); el.dispatchEvent(new Event('input', { bubbles: true })) }
  window.$cat = (name) => [...document.querySelectorAll('section[aria-labelledby=cat-title] .rank-btn')].find(r => r.textContent.includes(name))
  window.$rows = () => [...document.querySelector('.sheet').querySelectorAll('.tx-row')].map(r => $t(r.querySelector('.tx-title')) + '|' + $t(r.querySelector('.tx-sub')) + '|' + $t(r.querySelector('.tx-amount')))
  window.$db = (fn) => new Promise((res, rej) => { const o = indexedDB.open('so-chi-tieu'); o.onsuccess = () => { const d = o.result, tx = d.transaction([...d.objectStoreNames], 'readwrite'); fn((n) => tx.objectStore(n)); tx.oncomplete = () => { d.close(); res() }; tx.onerror = () => rej(tx.error) } })
`
const sheets = () => ev(`document.querySelectorAll('.sheet').length`)
const rows = () => ev(`$rows()`)
const sum = () => ev(`$text('.sheet .cat-sheet-sum')`)
const esc = () => step(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))`, 300)
const row = (note) => `[...$top().querySelectorAll('.tx-row')].find(r => r.textContent.includes('${note}')).click()`

try {
  await send('Page.enable'); await send('Runtime.enable')
  await fixClock(send)
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true })
  await send('Page.navigate', { url })
  await sleep(2000)
  await ev(HELPERS)
  await ev(`$db((S) => {
    let k = Date.now(); const m = () => ({ createdAt: ++k, uid: crypto.randomUUID(), updatedAt: 1 })
    S('trips').add({ id: 1, name: 'Đà Lạt', closed: false, ...m() })
    S('tripMembers').add({ id: 1, tripId: 1, name: 'Tôi', isMe: true, ...m() })
    S('tripMembers').add({ id: 2, tripId: 1, name: 'Lan', isMe: false, ...m() })
    S('tripExpenses').add({ id: 1, tripId: 1, desc: 'Lẩu', amount: 400000, paidBy: 1, participantIds: [1, 2], categoryId: 1, walletId: 1, date: '2026-12-21', ...m() })
    const T = (date, kind, amount, categoryId, note, x = {}) => S('transactions').add({ date, kind, amount, walletId: 1, categoryId, note, ...m(), ...x })
    T('2026-12-01', 'income', 20000000, 11, 'Lương tháng 12')
    T('2026-11-30', 'expense', 90000, 1, 'Bún tháng 11')
    T('2026-12-24', 'expense', 45000, 1, 'Phở')
    T('2026-12-24', 'expense', 30000, 1, '')
    T('2026-12-10', 'expense', 125000, 1, 'Ăn trưa')
    T('2026-12-21', 'expense', 400000, 1, 'Đà Lạt: Lẩu', { tripId: 1 })
    T('2026-12-12', 'expense', 300000, 3, 'Áo')
    T('2026-12-13', 'transfer', 50000, undefined, 'Rút', { toWalletId: 1 })
  })`)
  await send('Page.reload'); await sleep(1300); await ev(HELPERS)

  // 1. Mở danh mục
  await step(`location.hash = '#/thong-ke'`, 600)
  const bar = await ev(`$t($cat('Ăn uống'))`)
  check('Dòng danh mục là nút, cao ≥ 44px', bar.includes('600.000 ₫ · 67%') && (await ev(`[...document.querySelectorAll('.rank-btn')].every(b => b.getBoundingClientRect().height >= 44)`)), bar)
  await shot('c01-thong-ke')
  await step(`window.scrollTo(0, 60); $cat('Ăn uống').click()`, 500)
  check('Bảng mở đúng danh mục, đúng tháng, tổng bằng số trên thanh', (await ev(`$text('.sheet h2')`)) === '🍜 Ăn uống' && (await sum()) === 'Tháng 12/2026 · 4 giao dịch 600.000 ₫', await sum())
  let r = await rows()
  check('Chỉ có giao dịch của danh mục trong tháng, mới nhất trước, ghi chú là dòng chính', JSON.stringify(r) === JSON.stringify(['Ăn uống|Tiền mặt|−30.000 ₫', 'Phở|Tiền mặt|−45.000 ₫', 'Đà Lạt: Lẩu|Tiền mặt|−400.000 ₫', 'Ăn trưa|Tiền mặt|−125.000 ₫']), JSON.stringify(r))
  await shot('c02-danh-muc')

  // 2. Sửa 1 giao dịch rồi quay lại danh sách
  await step(row('Phở'), 400)
  check('Chạm giao dịch: form sửa mở trên danh sách', (await sheets()) === 2 && (await ev(`$t($top().querySelector('h2'))`)) === 'Sửa giao dịch')
  await esc()
  check('Esc chỉ đóng form, danh sách còn mở, trang sau vẫn đứng yên', (await sheets()) === 1 && (await ev(`document.body.style.overflow`)) === 'hidden')
  await step(row('Phở'), 400)
  await step(`$set('#tx-amount', '65000')`, 150)
  await step(`$btn('Lưu').click()`, 500)
  check('Lưu xong: về danh sách, tổng mới 620.000 ở cả bảng và thanh', (await sheets()) === 1 && (await sum()).endsWith('4 giao dịch 620.000 ₫') && (await ev(`$t($cat('Ăn uống'))`)).includes('620.000 ₫'), await sum())

  // 3. Xóa trong danh sách + Hoàn tác
  await step(row('Ăn trưa'), 400)
  await step(`$btn('Xóa').click()`, 500)
  check('Xóa: danh sách bớt 1 khoản, có Hoàn tác', (await sum()).includes('3 giao dịch 495.000 ₫') && (await ev(`!!document.querySelector('.toast-action')`)), await sum())
  const free = await ev(`(() => { const t = document.querySelector('.toast').getBoundingClientRect(), s = document.querySelector('.sheet').getBoundingClientRect(); return t.bottom <= s.top || t.top >= s.bottom })()`)
  check('Thông báo không che danh sách', free)
  await shot('c03-xoa-hoan-tac')
  await step(`document.querySelector('.toast-action').click()`, 500)
  check('Hoàn tác: khoản vừa xóa trở lại danh sách', (await sum()).includes('4 giao dịch 620.000 ₫'), await sum())

  // 4. Đóng: trang cuộn lại được, đúng chỗ cũ
  await esc()
  check('Đóng: trang cuộn được và giữ vị trí', (await sheets()) === 0 && (await ev(`document.body.style.overflow`)) === '' && (await ev(`scrollY`)) === 60, String(await ev(`scrollY`)))

  // 5. Khoản thu, tháng trước
  await step(`[...document.querySelectorAll('section[aria-labelledby=cat-title] .segmented button')].find(b => b.textContent === 'Khoản thu').click()`, 300)
  await step(`$cat('Lương').click()`, 400)
  check('Khoản thu: xem được giao dịch của Lương', JSON.stringify(await rows()) === JSON.stringify(['Lương tháng 12|Tiền mặt|+20.000.000 ₫']), JSON.stringify(await rows()))
  await esc()
  await step(`[...document.querySelectorAll('section[aria-labelledby=cat-title] .segmented button')].find(b => b.textContent === 'Khoản chi').click()`, 200)
  await step(`document.querySelector('[aria-label="Tháng trước"]').click()`, 500)
  await step(`$cat('Ăn uống').click()`, 400)
  check('Tháng trước: chỉ có giao dịch tháng 11', (await sum()) === 'Tháng 11/2026 · 1 giao dịch 90.000 ₫', await sum())

  // 6. Xóa giao dịch cuối cùng
  await step(row('Bún tháng 11'), 400)
  await step(`$btn('Xóa').click()`, 500)
  check('Xóa hết: báo "Không còn giao dịch nào"', (await ev(`$text('.sheet')`)).includes('Không còn giao dịch nào'))
  await esc()
  await step(`document.querySelector('[aria-label="Tháng sau"]').click()`, 500)

  // 7. Giao dịch từ chuyến đi: mở chuyến đi đóng cả 2 bảng, trang không bị kẹt cuộn. Màn 320px, giao diện tối
  await send('Emulation.setDeviceMetricsOverride', { width: 320, height: 640, deviceScaleFactor: 2, mobile: true })
  await step(`document.documentElement.dataset.theme = 'dark'`, 200)
  const over = await ev(`[...document.querySelectorAll('.rank-btn')].filter(b => b.scrollWidth > b.clientWidth + 1 || b.getBoundingClientRect().right > 320).length`)
  await step(`$cat('Ăn uống').click()`, 400)
  check('Màn 320px: thanh và danh sách không tràn ngang', over === 0 && (await ev(`document.documentElement.scrollWidth <= 320 && document.querySelector('.sheet-body').scrollWidth <= document.querySelector('.sheet-body').clientWidth`)), String(over))
  await shot('c04-hep-toi')
  await step(row('Lẩu'), 400)
  await step(`$top().querySelector('a.btn-primary').click()`, 700)
  check('Mở chuyến đi từ giao dịch: đóng cả 2 bảng, trang cuộn được', (await ev(`location.hash`)) === '#/chuyen-di/1' && (await sheets()) === 0 && (await ev(`document.body.style.overflow`)) === '', await ev(`location.hash + document.body.style.overflow`))
} catch (err) {
  results.push('ERROR  ' + err.message)
} finally {
  console.log(results.join('\n'))
  console.log(problems.length ? 'PROBLEMS:\n' + problems.join('\n') : 'No console errors/warnings')
  ws.close(); proc.kill()
}
