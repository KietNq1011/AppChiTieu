// E2E: kết chuyển (số dư đầu kỳ) cho hạn mức + chi phí cố định. Chạy trên UI thật qua CDP.
import { spawn } from 'node:child_process'
import { fixClock } from './clock.mjs'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { setTimeout as sleep } from 'node:timers/promises'

const [, , chromePath, outDir, url] = process.argv
await rm(`${outDir}/profile`, { recursive: true, force: true })
await mkdir(outDir, { recursive: true })
const port = 9339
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
const sx = (s) => s.replace(/\s+/g, ' ').trim()

try {
  await send('Page.enable'); await send('Runtime.enable')
  await fixClock(send)
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1.5, mobile: true })
  await send('Page.navigate', { url })
  await sleep(2500)
  await reloadHelpers()

  // Tháng này M, tháng trước P
  const { M, P, PL, ML } = await ev(`(() => { const d = new Date(), p = (n) => String(n).padStart(2, '0'); const M = d.getFullYear() + '-' + p(d.getMonth() + 1); const q = new Date(d.getFullYear(), d.getMonth() - 1, 1); const P = q.getFullYear() + '-' + p(q.getMonth() + 1); return { M, P, PL: 'T' + (q.getMonth() + 1), ML: 'T' + (d.getMonth() + 1) } })()`)
  const tx = (id, kind, amount, categoryId, date, note, extra = {}) => ({ id, kind, amount, walletId: 1, categoryId, date, note, createdAt: id, ...extra })
  const backup = {
    app: 'so-chi-tieu', version: 3, exportedAt: new Date().toISOString(),
    wallets: [{ id: 1, name: 'Tiền mặt', type: 'cash', icon: '💵', initialBalance: 20000000, archived: false, createdAt: 1 }],
    categories: [
      { id: 1, name: 'Ăn uống', kind: 'expense', icon: '🍜' }, { id: 2, name: 'Đi lại', kind: 'expense', icon: '🛵' },
      { id: 3, name: 'Mua sắm', kind: 'expense', icon: '🛍️' }, { id: 4, name: 'Hóa đơn', kind: 'expense', icon: '🧾' },
      { id: 11, name: 'Lương', kind: 'income', icon: '💰' },
    ],
    budgets: [
      { categoryId: 1, amount: 3000000, carryOver: true, carryFrom: P },
      { categoryId: 3, amount: 1000000, carryOver: true, carryFrom: P },
      { categoryId: 2, amount: 1000000 },
    ],
    transactions: [
      tx(1, 'expense', 2500000, 1, `${P}-10`, 'Ăn uống tháng trước'),
      tx(2, 'expense', 1300000, 3, `${P}-12`, 'Mua sắm tháng trước'),
      tx(3, 'expense', 800000, 2, `${P}-03`, 'Đi lại tháng trước'),
      tx(4, 'expense', 1500000, 4, `${P}-05`, 'Trả góp – tháng trước', { billId: 1, billMonth: P }),
      tx(5, 'expense', 250000, 4, `${P}-10`, 'Internet – tháng trước', { billId: 2, billMonth: P }),
      tx(6, 'income', 20000000, 11, `${M}-01`, 'Lương'),
      tx(7, 'expense', 1000000, 1, `${M}-01`, 'Ăn uống'),
      tx(8, 'expense', 600000, 3, `${M}-01`, 'Mua sắm'),
      tx(9, 'income', 15000000, 11, `${P}-01`, 'Lương tháng trước'),
    ],
    trips: [], tripMembers: [], tripExpenses: [], tripSettlements: [],
    bills: [
      { id: 1, name: 'Trả góp', amount: 2000000, categoryId: 4, walletId: 1, dueDay: 28, startMonth: P, active: true, skippedMonths: [], carryOver: true, carryFrom: P, createdAt: 1 },
      { id: 2, name: 'Internet', amount: 300000, categoryId: 4, walletId: 1, dueDay: 28, startMonth: P, active: true, skippedMonths: [], createdAt: 2 },
    ],
  }

  // 0. Nạp dữ liệu qua "Khôi phục từ sao lưu" (kiểm tra luôn đọc trường kết chuyển)
  await step(`location.hash = '#/cai-dat'`, 600)
  await step(`(() => { const i = document.querySelector('section[aria-labelledby=data-title] input[type=file]'); const dt = new DataTransfer(); dt.items.add(new File([${JSON.stringify(JSON.stringify(backup))}], 'b.json', { type: 'application/json' })); i.files = dt.files; i.dispatchEvent(new Event('change', { bubbles: true })) })()`, 1200)
  check('Khôi phục sao lưu có trường kết chuyển', (await ev(`$text('.toast')`)).includes('Đã khôi phục'), await ev(`$text('.toast')`))
  const dbBudgets = await ev(`new Promise(r => { const q = indexedDB.open('so-chi-tieu'); q.onsuccess = () => { const d = q.result; const g = d.transaction('budgets').objectStore('budgets').getAll(); g.onsuccess = () => { r(g.result); d.close() } } })`)
  check('DB giữ carryOver/carryFrom của hạn mức', dbBudgets.find((b) => b.categoryId === 1)?.carryFrom === P && dbBudgets.find((b) => b.categoryId === 2)?.carryOver === undefined, JSON.stringify(dbBudgets))

  // 1. Hạn mức tháng này
  await step(`location.hash = '#/ngan-sach'`, 700)
  const rowOf = (name) => `sx([...document.querySelectorAll('.meter-row')].find(r => r.innerText.includes('${name}'))?.innerText ?? '')`
  await ev(`window.sx = ${sx.toString()}`)
  const an = (await ev(rowOf('Ăn uống'))).replace(/\u00a0/g, ' ')
  check('Ăn uống: 1.000.000 / 3.500.000 (3tr + dư 500k)', an.includes('1.000.000 ₫ / 3.500.000 ₫') && an.includes('↻ Hạn mức 3.000.000 ₫ + dư tháng trước 500.000 ₫'), an)
  const ms = (await ev(rowOf('Mua sắm'))).replace(/\u00a0/g, ' ')
  check('Mua sắm: 600.000 / 700.000 (1tr − vượt 300k)', ms.includes('600.000 ₫ / 700.000 ₫') && ms.includes('− vượt tháng trước 300.000 ₫'), ms)
  const dl = (await ev(rowOf('Đi lại'))).replace(/\u00a0/g, ' ')
  check('Đi lại (không kết chuyển): 0 / 1.000.000, không có dòng ↻', dl.includes('0 ₫ / 1.000.000 ₫') && !dl.includes('↻'), dl)
  const total = await ev(`$text('section[aria-label="Tổng ngân sách"]')`)
  check('Tổng: 1.600.000 / 5.200.000', sx(total).includes('1.600.000 ₫ / 5.200.000 ₫'), total)
  const order = await ev(`[...document.querySelectorAll('.meter-row')].map(r => r.innerText.includes('Mua sắm') ? 'MS' : r.innerText.includes('Ăn uống') ? 'AU' : 'DL').join(',')`)
  check('Sắp xếp theo % hạn mức khả dụng: Mua sắm (86%) trước', order === 'MS,AU,DL', order)
  await shot('c01-limits')

  // 2. Tháng trước: chưa có số dư đầu kỳ
  await step(`document.querySelector('[aria-label="Tháng trước"]').click()`, 700)
  const anP = (await ev(rowOf('Ăn uống'))).replace(/\u00a0/g, ' ')
  check('Tháng trước — Ăn uống 2.500.000 / 3.000.000, "bắt đầu kết chuyển từ tháng này"', anP.includes('2.500.000 ₫ / 3.000.000 ₫') && anP.includes('bắt đầu kết chuyển từ tháng này'), anP)
  const msP = (await ev(rowOf('Mua sắm'))).replace(/\u00a0/g, ' ')
  check('Tháng trước — Mua sắm 1.300.000 / 1.000.000 (vượt)', msP.includes('1.300.000 ₫ / 1.000.000 ₫'), msP)
  await step(`document.querySelector('[aria-label="Tháng sau"]').click()`, 500)

  // 3. Tổng quan: cảnh báo theo hạn mức khả dụng
  await step(`location.hash = '#/'`, 700)
  const alerts = await ev(`$text('section[aria-labelledby=alerts-title]')`)
  check('Tổng quan: "Mua sắm: đã dùng 86%, còn 100.000 ₫" (theo 700k, không phải 1tr)', sx(alerts).includes('Mua sắm: đã dùng 86%, còn 100.000 ₫') && !alerts.includes('Ăn uống'), alerts)

  // 4. Cố định: Trả góp 2.5tr gồm 500k còn thiếu; Internet không đổi
  await step(`location.hash = '#/co-dinh'`, 700)
  const rowText = (n) => ev(`sx($row('${n}')?.innerText ?? '').replace(/\\u00a0/g, ' ')`)
  let tg = await rowText('Trả góp')
  check(`Trả góp: 2.500.000, "gồm 500.000 ₫ còn thiếu ${PL}"`, tg.includes('2.500.000 ₫') && tg.includes(`gồm 500.000 ₫ còn thiếu ${PL}`), tg)
  const inet = await rowText('Internet')
  check('Internet (không kết chuyển): 300.000, không có ghi chú kết chuyển', inet.includes('300.000 ₫') && !inet.includes('gồm'), inet)
  const sum1 = await ev(`$text('main section[aria-label="Tổng chi phí cố định"]')`)
  check('Tổng cố định: còn phải trả 2.800.000', /Còn phải trả\s*2\.800\.000/.test(sum1), sum1)
  await shot('c02-fixed')

  // 5. Trả 1 phần
  await step(`$row('Trả góp').querySelector('.bill-side button').click()`)
  check('Sheet trả điền sẵn 2.500.000', (await ev(`document.querySelector('#pay-amount').value`)) === '2.500.000')
  check('Khoản kết chuyển: không có ô "Dùng số này làm số dự kiến"', !(await ev(`$sheet().innerText`)).includes('số dự kiến'))
  await step(`$set('#pay-amount', '1000000')`, 250)
  const hint = await ev(`$sheet().innerText.replace(/\\u00a0/g, ' ')`)
  check('Gợi ý trả thiếu 1.500.000', hint.includes('1.500.000'), hint.slice(0, 600))
  await shot('c03-pay-partial')
  await step(`$btn('Xác nhận đã trả', $sheet())`, 800)
  tg = await rowText('Trả góp')
  check('Sau khi trả 1tr: còn 1.500.000, "đã trả 1.000.000 ₫", vẫn có nút Đã trả', tg.includes('1.500.000 ₫') && tg.includes('đã trả 1.000.000 ₫') && (await ev(`!!$row('Trả góp').querySelector('.bill-side button')`)), tg)

  // 6. Trả nốt
  await step(`$row('Trả góp').querySelector('.bill-side button').click()`)
  check('Lần 2 điền sẵn phần còn thiếu 1.500.000', (await ev(`document.querySelector('#pay-amount').value`)) === '1.500.000')
  await step(`$btn('Xác nhận đã trả', $sheet())`, 800)
  tg = await rowText('Trả góp')
  check('Trả đủ: "Đã trả", 2.500.000, hết nút trả', tg.includes('Đã trả') && tg.includes('2.500.000 ₫') && (await ev(`!$row('Trả góp').querySelector('.bill-side button')`)), tg)

  // 7. Tháng trước: Trả góp "Chuyển 500.000 sang T…"; Internet đã trả
  await step(`document.querySelector('[aria-label="Tháng trước"]').click()`, 700)
  const tgP = await rowText('Trả góp')
  check(`Tháng trước — Trả góp "↪ Chuyển 500.000 ₫ sang ${ML}"`, tgP.includes(`↪ Chuyển 500.000 ₫ sang ${ML}`), tgP)
  const inP = await rowText('Internet')
  check('Tháng trước — Internet trả 250.000 vẫn tính "Đã trả" (không kết chuyển)', inP.includes('Đã trả') && inP.includes('250.000 ₫'), inP)
  await step(`$row('Trả góp').querySelector('.bill-main').click()`)
  const det = await ev(`$sheet().innerText.replace(/\\u00a0/g, ' ')`)
  check('Chi tiết tháng trước có "Đã chuyển sang tháng sau"', det.includes('Đã chuyển sang tháng sau'), det.slice(0, 800))
  await shot('c04-prev-detail')
  await step(`document.querySelector('.sheet-header .icon-btn')?.click()`, 300)
  await step(`document.querySelector('[aria-label="Tháng sau"]').click()`, 500)

  // 8. Toast sau khi ghi chi: % theo hạn mức khả dụng 3.5tr
  await step(`location.hash = '#/'`, 600)
  await step(`document.querySelector('.fab').click()`)
  await step(`$set('#tx-amount', '1900000'); [...$sheet().querySelectorAll('.cat-btn')].find(b => b.textContent.includes('Ăn uống')).click()`, 250)
  await step(`$btn('Lưu', $sheet())`, 800)
  const toast = (await ev(`$text('.toast')`))
  check('Toast: "Ăn uống: đã dùng 83% ngân sách tháng" (2.9tr / 3.5tr)', toast.includes('Ăn uống: đã dùng 83%'), toast)

  // 9. Bật kết chuyển cho Đi lại
  await step(`location.hash = '#/ngan-sach'`, 700)
  await step(`[...document.querySelectorAll('.meter-row')].find(r => r.innerText.includes('Đi lại')).click()`)
  await step(`[...$sheet().querySelectorAll('.check-row')].find(r => r.textContent.includes('Kết chuyển')).querySelector('input').click()`, 250)
  check('Form: "Tính từ tháng" mặc định là tháng trước', (await ev(`document.querySelector('#budget-carry-from').value`)) === P)
  await shot('c05-budget-form')
  await step(`$btn('Lưu', $sheet())`, 800)
  const dl2 = (await ev(rowOf('Đi lại'))).replace(/\u00a0/g, ' ')
  check('Đi lại sau khi bật: 0 / 1.200.000, "+ dư tháng trước 200.000 ₫"', dl2.includes('0 ₫ / 1.200.000 ₫') && dl2.includes('+ dư tháng trước 200.000 ₫'), dl2)
  const an2 = (await ev(rowOf('Ăn uống'))).replace(/\u00a0/g, ' ')
  check('Ăn uống sau khi ghi thêm: 2.900.000 / 3.500.000', an2.includes('2.900.000 ₫ / 3.500.000 ₫'), an2)

  // 10. Kết chuyển "Còn tiêu được"
  // Tháng này: thu 20tr − cố định đã trả 2,5tr − Internet chưa trả 300k − linh hoạt 3,5tr = 13,7tr
  // Tháng trước: thu 15tr − cố định 1,75tr − linh hoạt 4,6tr = 8,65tr (Trả góp thiếu 500k đã chuyển sang khoản tháng này)
  await step(`location.hash = '#/'`, 700)
  let ov = sx(await ev(`$text('main')`))
  check('Tổng quan (chưa kết chuyển): Còn tiêu được 13.700.000', /Còn tiêu được 13\.700\.000/.test(ov) && !ov.includes('số dư đầu kỳ'), ov.slice(0, 500))
  await step(`location.hash = '#/thong-ke'`, 800)
  check('Thống kê: nút "Kết chuyển: Tắt"', sx(await ev(`$text('section[aria-labelledby=left-title] .card-title-row')`)).includes('Kết chuyển: Tắt'))
  await step(`$btn('Kết chuyển: Tắt', document.querySelector('section[aria-labelledby=left-title]'))`)
  await step(`$sheet().querySelector('.check-row input').click()`, 250)
  check('Sheet kết chuyển: "Tính từ tháng" mặc định tháng trước', (await ev(`document.querySelector('#spend-carry-from').value`)) === P)
  await shot('c08-spend-carry-sheet')
  await step(`$btn('Lưu', $sheet())`, 800)
  let lt = sx(await ev(`$text('section[aria-labelledby=left-title]')`))
  check('Thống kê: "Số dư đầu kỳ +8.650.000", Còn tiêu được 22.350.000, nút "Kết chuyển: Bật"', lt.includes('Số dư đầu kỳ +8.650.000 ₫') && /Còn tiêu được 22\.350\.000/.test(lt.split('Thu nhập')[1] ?? '') && lt.includes('Kết chuyển: Bật'), lt)
  const prefs = await ev(`new Promise(r => { const q = indexedDB.open('so-chi-tieu'); q.onsuccess = () => { const d = q.result; const g = d.transaction('prefs').objectStore('prefs').getAll(); g.onsuccess = () => { r(g.result); d.close() } } })`)
  check('Lưu cài đặt vào DB (bảng prefs)', prefs.length === 1 && prefs[0].key === 'spendableCarryFrom' && prefs[0].value === P && prefs[0].updatedAt > 1e12, JSON.stringify(prefs))
  await ev(`document.querySelector('section[aria-labelledby=left-title]').scrollIntoView({ block: 'start' }); window.scrollBy(0, -70)`)
  await sleep(300)
  await shot('c09-stats-spend-carry')
  // Tháng trước = tháng bắt đầu: không có số dư đầu kỳ, còn tiêu được 8.650.000 (= số chuyển sang)
  await step(`document.querySelector('[aria-label="Tháng trước"]').click()`, 700)
  lt = sx(await ev(`$text('section[aria-labelledby=left-title]')`))
  check('Tháng trước: Còn tiêu được 8.650.000, "Bắt đầu kết chuyển từ tháng này", không có dòng số dư đầu kỳ', /Còn tiêu được 8\.650\.000/.test(lt.split('Thu nhập')[1] ?? '') && lt.includes('Bắt đầu kết chuyển từ tháng này') && !lt.includes('Số dư đầu kỳ +'), lt)
  await step(`document.querySelector('[aria-label="Tháng sau"]').click()`, 500)
  await step(`location.hash = '#/'`, 700)
  ov = sx(await ev(`$text('main')`))
  check('Tổng quan: Còn tiêu được 22.350.000 + "↻ Gồm số dư đầu kỳ +8.650.000 ₫"', /Còn tiêu được 22\.350\.000/.test(ov) && ov.includes('↻ Gồm số dư đầu kỳ +8.650.000 ₫'), ov.slice(0, 600))
  await shot('c10-overview-spend-carry')

  // 11. Chế độ tối
  await step(`localStorage.setItem('sct:theme','dark'); document.documentElement.dataset.theme='dark'`, 500)
  await shot('c06-limits-dark')
  await step(`location.hash = '#/co-dinh'`, 700)
  await step(`document.querySelector('[aria-label="Tháng trước"]').click()`, 700)
  await shot('c07-fixed-prev-dark')
  await step(`location.hash = '#/thong-ke'`, 800)
  await step(`document.querySelector('[aria-label="Tháng sau"]').click()`, 700)
  await ev(`document.querySelector('section[aria-labelledby=left-title]').scrollIntoView({ block: 'start' }); window.scrollBy(0, -70)`)
  await sleep(300)
  await shot('c11-stats-dark')

  // 12. Tắt kết chuyển -> về như cũ
  await step(`$btn('Kết chuyển: Bật', document.querySelector('section[aria-labelledby=left-title]'))`)
  await step(`$sheet().querySelector('.check-row input').click()`, 250)
  await step(`$btn('Lưu', $sheet())`, 800)
  await step(`location.hash = '#/'`, 700)
  const ovOff = sx(await ev(`$text('main')`))
  check('Tắt kết chuyển: Còn tiêu được (tháng đang xem) không còn số dư đầu kỳ', !ovOff.includes('số dư đầu kỳ'), ovOff.slice(0, 500))

  // 13. Số "hôm nay" ở Tổng quan và Thống kê phải là một (còn 13,7tr / 8 ngày, hôm nay đã tiêu 1,9tr)
  await step(`localStorage.setItem('sct:theme','light'); document.documentElement.dataset.theme='light'`, 300)
  const todayOnBoth = async () => {
    await step(`location.hash = '#/'`, 700)
    const hero = await ev(`({ label: $text('.hero-today .hero-label'), value: $text('.hero-today .hero-value'), sub: $text('.hero-today .hero-sub') })`)
    await step(`location.hash = '#/thong-ke'`, 800)
    return { hero, stats: sx(await ev(`$text('section[aria-labelledby=left-title]')`)) }
  }
  let both = await todayOnBoth()
  check('Hôm nay còn tiêu được 50.000 ₫ ở cả Tổng quan và Thống kê', both.hero.label === 'Hôm nay còn tiêu được' && both.hero.value === '50.000 ₫' && both.stats.includes('Hôm nay còn tiêu được 50.000 ₫ (đã tiêu 1.900.000 ₫)'), JSON.stringify(both))
  await step(`location.hash = '#/'`, 600)
  await step(`document.querySelector('.fab').click()`)
  await step(`$set('#tx-amount', '500000'); [...$sheet().querySelectorAll('.cat-btn')].find(b => b.textContent.includes('Đi lại')).click()`, 250)
  await step(`$btn('Lưu', $sheet())`, 800)
  both = await todayOnBoth()
  check('Tiêu quá: cùng "đã tiêu quá 450.000 ₫" và "Từ mai còn khoảng 1.885.000 ₫ mỗi ngày"', both.hero.label === 'Hôm nay đã tiêu quá' && both.hero.value === '450.000 ₫' && both.hero.sub.includes('1.885.000 ₫ mỗi ngày') && both.stats.includes('Hôm nay đã tiêu quá 450.000 ₫. Từ mai còn khoảng 1.885.000 ₫ mỗi ngày'), JSON.stringify(both))
  await ev(`document.querySelector('section[aria-labelledby=left-title]').scrollIntoView({ block: 'start' }); window.scrollBy(0, -70)`)
  await sleep(300)
  await shot('c12-stats-today')

  // 14. Đổi số tiền khoản cố định đang kết chuyển: tháng này đã trả đủ -> số mới tính từ tháng sau
  const next = await ev(`(() => { const [y, m] = '${M}'.split('-').map(Number); const d = new Date(y, m, 1); return { v: d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0'), t: 'tháng ' + (d.getMonth() + 1) + '/' + d.getFullYear() } })()`)
  const go = (label) => step(`document.querySelector('[aria-label="${label}"]').click()`, 700)
  await step(`location.hash = '#/co-dinh'`, 700)
  await step(`$row('Trả góp').querySelector('.bill-main').click()`)
  await step(`$btn('Sửa khoản', $sheet())`)
  check('Chưa đổi số tiền: không hiện ô "áp dụng từ"', await ev(`!document.querySelector('#bill-amount-from')`))
  await step(`$set('#bill-amount', '2500000')`, 250)
  const fromBill = await ev(`({ v: document.querySelector('#bill-amount-from')?.value, hint: $text('#bill-amount-from + .hint') })`)
  check('Đổi số tiền: mặc định áp dụng từ tháng sau vì tháng này đã trả', fromBill.v === next.v && fromBill.hint.includes('vẫn tính 2.000.000 ₫'), JSON.stringify(fromBill))
  check('Form không trượt ngang', await ev(`$sheet().scrollWidth <= $sheet().clientWidth && document.documentElement.scrollWidth <= innerWidth`))
  await ev(`document.querySelector('#bill-amount-from').scrollIntoView({ block: 'center' })`)
  await shot('c13-bill-amount-from')
  await step(`$btn('Lưu', $sheet())`, 800)
  const savedToast = await ev(`$text('.toast')`)
  check('Toast ghi rõ tháng và số mới', savedToast.includes(`Từ ${next.t}: 2.500.000 ₫`), savedToast)
  tg = await rowText('Trả góp')
  check('Tháng này vẫn "Đã trả" 2.500.000 (2tr + thiếu 500k), không thành còn thiếu', tg.includes('Đã trả') && tg.includes('2.500.000 ₫') && (await ev(`!$row('Trả góp').querySelector('.bill-side button')`)), tg)
  await go('Tháng sau')
  tg = await rowText('Trả góp')
  check('Tháng sau: phải trả đúng 2.500.000, không cộng chênh lệch các tháng cũ', tg.includes('2.500.000 ₫') && !tg.includes('gồm') && !tg.includes('trả dư'), tg)
  await go('Tháng trước'); await go('Tháng trước')
  tg = await rowText('Trả góp')
  check('Tháng trước: vẫn chuyển 500.000 như cũ', tg.includes(`↪ Chuyển 500.000 ₫ sang ${ML}`), tg)
  await go('Tháng sau')

  // 15. Đổi hạn mức đang kết chuyển: từ tháng này, rồi từ tháng sau, rồi mọi tháng
  await step(`location.hash = '#/ngan-sach'`, 700)
  const anRow = async () => (await ev(rowOf('Ăn uống'))).replace(/\u00a0/g, ' ')
  const editLimit = async (amount, from) => {
    await step(`[...document.querySelectorAll('.meter-row')].find(r => r.innerText.includes('Ăn uống')).click()`)
    await step(`$set('#budget-amount', '${amount}')`, 250)
    const shown = await ev(`document.querySelector('#budget-amount-from').value`)
    if (from) await step(`$select('#budget-amount-from', '${from}')`, 200)
    if (from === next.v) await shot('c14-budget-amount-from')
    await step(`$btn('Lưu', $sheet())`, 800)
    return shown
  }
  check('Đổi hạn mức: mặc định từ tháng này', (await editLimit(4000000)) === M)
  let anNow = await anRow()
  check('Hạn mức 3tr → 4tr: được 4.500.000 (dư tháng trước vẫn 500.000, không thành 1.500.000)', anNow.includes('2.900.000 ₫ / 4.500.000 ₫') && anNow.includes('+ dư tháng trước 500.000 ₫'), anNow)
  await editLimit(5000000, next.v)
  anNow = await anRow()
  check('Đặt 5tr từ tháng sau: tháng này giữ 4.500.000, có dòng báo trước', anNow.includes('/ 4.500.000 ₫') && anNow.includes(`Từ ${next.t}: hạn mức 5.000.000 ₫`), anNow)
  await shot('c15-limits-next')
  await go('Tháng sau')
  anNow = await anRow()
  check('Tháng sau: 5tr + dư 1.600.000 = 6.600.000', anNow.includes('/ 6.600.000 ₫') && anNow.includes('Hạn mức 5.000.000 ₫ + dư tháng trước 1.600.000 ₫'), anNow)
  await go('Tháng trước')
  await editLimit(3000000, 'all')
  anNow = await anRow()
  check('"Mọi tháng" 3tr: về đúng 3.500.000 như ban đầu', anNow.includes('/ 3.500.000 ₫') && !anNow.includes(`Từ ${next.t}`), anNow)
  const limitDb = await ev(`new Promise(r => { const q = indexedDB.open('so-chi-tieu'); q.onsuccess = () => { const d = q.result; const g = d.transaction('budgets').objectStore('budgets').get(1); g.onsuccess = () => { r(g.result); d.close() } } })`)
  check('"Mọi tháng" xóa các số cũ trong DB', limitDb.amount === 3000000 && !('pastAmounts' in limitDb), JSON.stringify(limitDb))
} catch (err) {
  results.push('ERROR  ' + err.message)
} finally {
  console.log(results.join('\n'))
  console.log(problems.length ? 'PROBLEMS:\n' + problems.join('\n') : 'No console errors/warnings')
  ws.close(); proc.kill()
}
