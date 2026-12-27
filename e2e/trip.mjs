// End-to-end: drive the real UI through the "Đi chung" flow and check personal-book results.
import { spawn } from 'node:child_process'
import { fixClock } from './clock.mjs'
import { mkdir, writeFile } from 'node:fs/promises'
import { setTimeout as sleep } from 'node:timers/promises'

const [, , chromePath, outDir, url] = process.argv
await mkdir(outDir, { recursive: true })
const port = 9335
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
  const { data } = await send('Page.captureScreenshot', { format: 'png' })
  await writeFile(`${outDir}/${name}.png`, Buffer.from(data, 'base64'))
}
const results = []
const check = (label, cond, detail = '') => results.push(`${cond ? 'PASS' : 'FAIL'}  ${label}${detail ? '  → ' + detail : ''}`)

// In-page helpers
const HELPERS = `
  window.$set = (sel, v) => { const el = typeof sel === 'string' ? document.querySelector(sel) : sel; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, v); el.dispatchEvent(new Event('input', { bubbles: true })) }
  window.$btn = (text, root = document) => { const b = [...root.querySelectorAll('button, a')].find(b => b.textContent.replace(/\\s+/g, ' ').trim() === text); if (!b) throw new Error('No button: ' + text); b.click() }
  window.$sheet = () => document.querySelector('.sheet')
  window.$text = (sel) => document.querySelector(sel)?.innerText ?? ''
`
const step = async (code, wait = 400) => { await ev(code); await sleep(wait) }

try {
  await send('Page.enable'); await send('Runtime.enable')
  await fixClock(send)
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1.5, mobile: true })
  await send('Page.navigate', { url })
  await sleep(2500)
  await ev(HELPERS)

  // Thêm ví ngân hàng để thử trả lại vào ví khác
  await step(`location.hash = '#/vi'`)
  await step(`$btn('Thêm ví')`)
  await step(`$set('#w-name', 'Vietcombank'); $sheet().querySelector('button[type=submit]').click()`, 600)

  // 1. Tạo chuyến đi
  await step(`location.hash = '#/thong-ke'`)
  await step(`$btn('Đi chung')`)
  check('Tab "Đi chung" trong Thống kê', await ev(`location.hash === '#/di-chung'`))
  await shot('e1-group-empty')
  await step(`document.querySelector('.fab').click()`)
  await step(`$set('#trip-name', 'Đà Lạt')`)
  for (const n of ['Bình', 'Chi']) await step(`$set('input[aria-label="Tên người đi cùng"]', '${n}'); $btn('Thêm', $sheet())`, 200)
  await step(`$btn('Tạo chuyến đi', $sheet())`, 800)
  check('Tạo chuyến -> mở chi tiết', await ev(`/^#\\/chuyen-di\\/\\d+$/.test(location.hash) && !$sheet()`), await ev('location.hash'))

  // 2. Khoản chi: Tôi trả khách sạn 3tr cho cả 3
  await step(`document.querySelector('.fab').click()`)
  await step(`$set('#te-amount', '3000000'); $set('#te-desc', 'Khách sạn'); [...$sheet().querySelectorAll('.cat-btn')].find(b => b.textContent.includes('Nhà ở')).click()`)
  await shot('e2-expense-form')
  await step(`$sheet().querySelector('button[type=submit]').click()`, 700)
  // 3. Bình trả ăn tối 600k cho cả 3
  await step(`document.querySelector('.fab').click()`)
  await step(`$set('#te-amount', '600000'); $set('#te-desc', 'Ăn tối'); [...$sheet().querySelectorAll('.cat-btn')].find(b => b.textContent.includes('Ăn uống')).click(); [...$sheet().querySelectorAll('.member-chip[role=radio]')].find(b => b.textContent === 'Bình').click()`)
  await step(`$sheet().querySelector('button[type=submit]').click()`, 700)
  check('2 khoản chi trong danh sách', (await ev(`document.querySelectorAll('main .tx-row').length`)) === 2)
  check('Tổng chi chuyến 3.600.000', (await ev(`$text('.hero-value')`)).includes('3.600.000'), await ev(`$text('.hero-value')`))
  await shot('e3-trip-expenses')

  // 4. Thống kê
  await step(`$btn('Thống kê', document.querySelector('main .segmented'))`)
  const statsText = await ev(`$text('main')`)
  check('Thống kê: Tôi được nhận lại 1.800.000', /Tôi\s*\+1\.800\.000/.test(statsText))
  check('Thống kê: Chi cần trả thêm 1.200.000', /Chi\s*−1\.200\.000/.test(statsText))
  await shot('e4-trip-stats')

  // 5. Công nợ
  await step(`$btn('Công nợ', document.querySelector('main .segmented'))`)
  const settleText = await ev(`$text('main')`)
  check('Bình còn nợ 800.000 (đã cấn trừ 200.000)', /Bình\s*Còn nợ bạn 800\.000[^\n]*đã cấn trừ 200\.000/.test(settleText))
  check('Chi còn nợ 1.000.000', /Chi\s*Còn nợ bạn 1\.000\.000/.test(settleText))

  // Sổ cá nhân trước khi ai trả: khách sạn ghi 2.8tr (đã cấn trừ 200k), phần ăn tối 200k
  const personal = async () => {
    await step(`location.hash = '#/giao-dich'`, 600)
    return ev(`$text('main')`)
  }
  let p = await personal()
  check('Sổ cá nhân: khách sạn 2.800.000 + ghi chú cấn trừ', /Đà Lạt: Khách sạn[^\n]*cấn trừ với Bình[\s\S]{0,40}Nhà ở[\s\S]{0,40}−2\.800\.000/.test(p), p)
  check('Sổ cá nhân: phần ăn tối của tôi 200.000', /phần của tôi – Ăn tối[\s\S]{0,60}Ăn uống[\s\S]{0,40}−200\.000/.test(p), p)

  // 6. Chi trả lại 1tr vào Vietcombank
  await step(`history.back()`, 600)
  await step(`$btn('Công nợ', document.querySelector('main .segmented'))`)
  await step(`[...document.querySelectorAll('.settle-row')].find(r => r.textContent.includes('Chi')).querySelector('button').click()`)
  check('Form thanh toán điền sẵn 1.000.000', (await ev(`document.querySelector('#st-amount').value`)) === '1.000.000')
  await step(`const s = document.querySelector('#st-wallet'); s.value = [...s.options].find(o => o.text.includes('Vietcombank')).value; s.dispatchEvent(new Event('change', { bubbles: true }))`)
  await shot('e5-settle-form')
  await step(`$sheet().querySelector('button[type=submit]').click()`, 700)
  check('Toast cấn trừ', (await ev(`$text('.toast')`)).includes('cấn trừ'), await ev(`$text('.toast')`))
  await shot('e6-settle-after')

  p = await personal()
  check('Sau khi Chi trả: khách sạn còn 1.800.000 + ghi chú "Chi trả lại"', /Khách sạn[^\n]*Chi trả lại 1\.000\.000[\s\S]{0,40}−1\.800\.000/.test(p))
  check('Có giao dịch chuyển ví Tiền mặt → Vietcombank', /Tiền mặt → Vietcombank/.test(p))
  await shot('e7-personal-book')

  // 7. Mở giao dịch tự động -> thông báo, không cho sửa
  await step(`[...document.querySelectorAll('.tx-row')].find(r => r.textContent.includes('Khách sạn')).click()`)
  check('Giao dịch tự động mở thông báo (không phải form sửa)', (await ev(`$sheet()?.querySelector('h2')?.textContent`)) === 'Giao dịch từ chuyến đi')
  await shot('e8-auto-tx-notice')
  await step(`$btn('Mở chuyến đi', $sheet())`, 700)
  check('Nút "Mở chuyến đi" quay lại chuyến', await ev(`/^#\\/chuyen-di\\/\\d+$/.test(location.hash) && !$sheet()`))

  // 8. Chia sẻ tổng kết
  await step(`document.querySelector('.topbar button[aria-label="Chia sẻ tổng kết"]').click()`)
  const share = await ev(`document.querySelector('.share-text').value`)
  check('Tổng kết có tiêu đề, ai trả/chịu, danh mục, công nợ', ['🧳 Đà Lạt', '👥 Ai trả / ai chịu', '🗂 Theo danh mục', 'Bình cần trả Tôi 800.000', 'Chi tiết'].every((s) => share.includes(s)))
  await shot('e9-share')
  await step(`document.querySelector('.sheet-header .icon-btn').click()`)

  // 9. Tổng quan có thẻ "Đang đi chung"
  await step(`location.hash = '#/'`, 600)
  check('Tổng quan hiện thẻ chuyến đi', (await ev(`$text('main')`)).includes('Đang đi chung'))
  await shot('e10-overview')

  // 10. Chế độ tối cho màn thống kê chuyến
  await step(`location.hash = '#/di-chung'`, 500)
  await step(`document.querySelector('.trip-card').click()`, 600)
  await step(`$btn('Thống kê', document.querySelector('main .segmented'))`)
  await step(`localStorage.setItem('sct:theme','dark'); document.documentElement.dataset.theme='dark'`)
  await shot('e11-stats-dark')
} catch (err) {
  results.push('ERROR  ' + err.message)
} finally {
  console.log(results.join('\n'))
  console.log(problems.length ? 'PROBLEMS:\n' + problems.join('\n') : 'No console errors/warnings')
  ws.close(); proc.kill()
}
