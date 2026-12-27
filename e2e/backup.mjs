// E2E: nhắc sao lưu — đúng hạn, không nhắc thừa, để sau, sao lưu xong thì hết nhắc.
import { spawn } from 'node:child_process'
import { fixClock } from './clock.mjs'
import { mkdir, writeFile } from 'node:fs/promises'
import { setTimeout as sleep } from 'node:timers/promises'

const [, , chromePath, outDir, url] = process.argv
await mkdir(outDir, { recursive: true })
const port = 9355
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

  const banner = () => ev(`$text('.banner-stack')`), toast = () => ev(`$text('.toast')`)
  const at = (d) => new Date(d + 'T10:00:00').getTime()
  /** Đặt lần sao lưu gần nhất rồi mở lại app */
  const reopen = async (state) => { await ev(state === null ? `localStorage.removeItem('sct:backup')` : `localStorage.setItem('sct:backup', '${JSON.stringify(state)}')`); await step(`location.hash = '#/'`, 100); await send('Page.reload'); await sleep(1300); await ev(HELPERS); await ev(CATCH) }
  const saved = () => ev(`JSON.parse(localStorage.getItem('sct:backup'))`)
  const click = (t, wait = 500) => step(`[...document.querySelectorAll('main button')].find(b => b.textContent.trim() === '${t}').click()`, wait)
  const CATCH = `{ const orig = URL.createObjectURL.bind(URL); window.__files = []; URL.createObjectURL = (b) => { window.__files.push(b); return orig(b) }; HTMLAnchorElement.prototype.click = function () { window.__name = this.download } }`
  const fileTx = () => ev(`window.__files.length ? window.__files.at(-1).text().then(t => JSON.parse(t).transactions.map(x => x.note).join()) : ''`)

  // 1. Mới cài / mới dùng: không nhắc
  await reopen(null); check('Mới cài, chưa ghi gì: không nhắc', !(await banner()), await banner())
  await seed(`${TX} T('2026-12-20', 'expense', 45000, 1, 1, 'Phở', { createdAt: ${at('2026-12-20')}, updatedAt: ${at('2026-12-20')} })`)
  check('Mới dùng 4 ngày: chưa nhắc', !(await banner()), await banner())
  await seed(`${TX} T('2026-12-10', 'expense', 35000, 1, 1, 'Cà phê', { createdAt: ${at('2026-12-10')}, updatedAt: ${at('2026-12-18')} })`)
  check('Dùng 14 ngày chưa sao lưu lần nào: nhắc, nêu số khoản', (await banner()).includes('Chưa ghi nhận lần sao lưu nào cho 2 khoản trên máy này'), await banner())
  await shot('k01-nhac'); await ev(CATCH)

  // 2. Để sau
  await click('Để sau', 300)
  check('Để sau: ẩn, báo khi nào nhắc lại, nhớ ngày 27/12', !(await banner()) && (await toast()).includes('sau 3 ngày') && (await saved()).snoozedUntil === '2026-12-27', JSON.stringify(await saved()))
  await reopen({ lastAt: null, every: 7, snoozedUntil: '2026-12-24' }); check('Đến ngày hẹn: nhắc lại', !!(await banner()))

  // 3. Sao lưu ngay (máy tính: tải file)
  await click('Sao lưu ngay', 700)
  const s1 = await saved()
  check('Sao lưu ngay: tải đúng file có đủ dữ liệu', (await ev(`window.__name`)) === 'so-chi-tieu-2026-12-24.json' && (await fileTx()) === 'Phở,Cà phê', (await ev(`window.__name`)) + ' ' + (await fileTx()))
  check('… thanh nhắc biến mất, nhớ lần sao lưu hôm nay, bỏ hẹn', !(await banner()) && new Date(s1.lastAt).getDate() === 24 && s1.snoozedUntil === null && (await toast()).startsWith('Đã tải file sao lưu'), JSON.stringify(s1) + (await toast()))

  // 4. Đã sao lưu lâu rồi
  const dayMs = 86400000
  await reopen({ lastAt: s1.lastAt - 9 * dayMs, every: 7, snoozedUntil: null })
  check('9 ngày trước, có khoản mới: "Đã 9 ngày chưa sao lưu, có 2 khoản"', (await banner()).includes('Đã 9 ngày chưa sao lưu, có 2 khoản mới hoặc vừa sửa.'), await banner())
  await reopen({ lastAt: s1.lastAt - 9 * dayMs, every: 30, snoozedUntil: null }); check('Đặt mỗi tháng: 9 ngày chưa nhắc', !(await banner()))
  await reopen({ lastAt: s1.lastAt - 9 * dayMs, every: 0, snoozedUntil: null }); check('Tắt: không nhắc', !(await banner()))
  // Không có gì mới: mọi bản ghi cũ hơn lần sao lưu
  await ev(`$db((S) => { for (const n of ['transactions', 'wallets', 'categories']) S(n).openCursor().onsuccess = (e) => { const c = e.target.result; if (c) { c.update({ ...c.value, updatedAt: 1 }); c.continue() } } })`)
  await reopen({ lastAt: s1.lastAt - 60 * dayMs, every: 7, snoozedUntil: null })
  check('60 ngày nhưng không có gì mới: không nhắc', !(await banner()), await banner())
  // Xóa 1 khoản cũng là thay đổi
  await step(`[...document.querySelectorAll('main .tx-row')].find(r => r.textContent.includes('Phở')).click()`, 450); await step(`$btn('Xóa').click()`, 500)
  check('Xóa 1 khoản: nhắc "dữ liệu đã có thay đổi"', (await banner()).includes('Đã 60 ngày chưa sao lưu, dữ liệu đã có thay đổi.'), await banner())

  // 5. Cài đặt
  await step(`location.hash = '#/cai-dat'`)
  const info = () => ev(`$text('.backup-info')`)
  check('Cài đặt: ngày sao lưu gần nhất + có thay đổi', (await info()).includes('Sao lưu gần nhất: Chủ Nhật, 25/10/2026 · có thay đổi chưa sao lưu'), await info())
  await click('Mỗi tháng', 200); check('Chọn Mỗi tháng: được lưu', (await saved()).every === 30 && (await ev(`$text('.backup-info [aria-pressed=true]')`)) === 'Mỗi tháng')
  await ev(`document.querySelector('.backup-info').scrollIntoView({ block: 'center' })`); await shot('k02-cai-dat')
  await step(`[...document.querySelectorAll('.menu-row')].find(b => b.textContent.includes('Xuất sao lưu')).click()`, 700)
  check('Xuất sao lưu trong Cài đặt: cũng được ghi nhận', (await info()).includes('Sao lưu gần nhất: Hôm nay, 24/12/2026 · không có gì mới'), await info())

  // 6. Điện thoại: bảng chia sẻ; hủy chia sẻ thì không tính là đã sao lưu
  await ev(`{ const mm = matchMedia.bind(window); window.matchMedia = (q) => (q === '(pointer: coarse)' ? { matches: true } : mm(q)); navigator.canShare = () => true
    window.__cancel = true; navigator.share = async (d) => { if (window.__cancel) throw new DOMException('x', 'AbortError'); window.__shared = d.files[0].name } }`)
  await ev(`localStorage.setItem('sct:x', '1')`)
  const before = (await saved()).lastAt; await sleep(50)
  const out = () => step(`[...document.querySelectorAll('.menu-row')].find(b => b.textContent.includes('Xuất sao lưu')).click()`, 600)
  await out(); check('Hủy bảng chia sẻ: không tính là đã sao lưu', (await saved()).lastAt === before)
  await ev(`window.__cancel = false`); await out()
  check('Chia sẻ xong: tính là đã sao lưu', (await saved()).lastAt > before && (await ev(`window.__shared`)) === 'so-chi-tieu-2026-12-24.json' && (await toast()) === 'Đã sao lưu', JSON.stringify(await saved()) + (await toast()))
  const b2 = (await saved()).lastAt; await sleep(50)
  await step(`[...document.querySelectorAll('main button')].find(b => b.textContent.includes('Gửi dữ liệu sang máy khác')).click()`, 600)
  check('Gửi dữ liệu sang máy khác: cũng tính là đã sao lưu', (await saved()).lastAt > b2)

  // 7. Đang bật Google Sheet: không nhắc sao lưu
  await ev(`localStorage.setItem('sct:gsync', JSON.stringify({ enabled: true, sheetId: 'x', lastSyncAt: 1 }))`)
  await reopen({ lastAt: null, every: 7, snoozedUntil: null })
  check('Bật Google Sheet: không nhắc sao lưu, chỉ còn thanh đăng nhập', !(await banner()) && (await ev(`document.querySelectorAll('.banner').length`)) === 1, await ev(`$text('main')`))
  await step(`location.hash = '#/cai-dat'`); check('Cài đặt nói rõ vì sao không nhắc', (await info()).includes('Đang đồng bộ Google Sheet nên app không nhắc sao lưu'), await info())
  await ev(`localStorage.removeItem('sct:gsync')`)

  // 8. Khôi phục từ file / gộp file: dữ liệu đã có sẵn trong file đó
  await reopen(null); await step(`location.hash = '#/cai-dat'`)
  await step(`[...document.querySelectorAll('.menu-row')].find(b => b.textContent.includes('Xuất sao lưu')).click()`, 600)
  await ev(`window.__files.at(-1).text().then(t => { sessionStorage.setItem('file', JSON.stringify({ ...JSON.parse(t), exportedAt: '2026-12-15T03:00:00.000Z' })) })`)
  const pickFile = (sel) => step(`(() => { const i = document.querySelector('${sel}'), dt = new DataTransfer(); dt.items.add(new File([sessionStorage.getItem('file')], 'b.json', { type: 'application/json' })); i.files = dt.files; i.dispatchEvent(new Event('change', { bubbles: true })) })()`, 900)
  const lastDay = async () => { const v = (await saved())?.lastAt; return v ? new Date(v).toISOString().slice(0, 10) : null }
  const merge = async () => { await step(`location.hash = '#/cai-dat'`); await pickFile('[aria-label="Chọn file dữ liệu để gộp"]'); await step(`$btn('Gộp vào máy này').click()`, 800) }
  await pickFile('section[aria-labelledby=data-title] input[type=file]')
  check('Khôi phục từ file: lần sao lưu = ngày tạo file', (await lastDay()) === '2026-12-15' && (await toast()) === 'Đã khôi phục dữ liệu', (await lastDay()) + ' ' + (await toast()))
  await ev(`$db((S) => { S('transactions').clear() })`); await reopen(null); await merge()
  check('Máy mới nhận file: lần sao lưu = ngày tạo file', (await lastDay()) === '2026-12-15', await lastDay())
  await ev(`$db((S) => { S('transactions').clear(); S('transactions').add({ date: '2026-12-01', kind: 'expense', amount: 1000, categoryId: 1, walletId: 1, note: 'Riêng máy này', createdAt: 1, uid: 'rieng', updatedAt: 1 }) })`)
  await reopen(null); await merge()
  check('Máy đã có khoản riêng: gộp file không bị coi là đã sao lưu', (await lastDay()) === null, await lastDay())

  // 9. Màn hẹp
  await reopen({ lastAt: null, every: 7, snoozedUntil: null }); await size(320); await sleep(200)
  const fit = await ev(`(() => { const b = [...document.querySelectorAll('.banner-actions button')].map(b => b.getBoundingClientRect()); return { tran: document.documentElement.scrollWidth - innerWidth, motDong: new Set(b.map(r => r.top)).size === 1, cach: b[1].left - b[0].right } })()`)
  check('Rộng 320px: thanh nhắc không tràn, 2 nút trên 1 dòng', fit.tran <= 0 && fit.motDong && fit.cach >= 8, JSON.stringify(fit))
  await shot('k03-nhac-320'); await ev(`localStorage.setItem('sct:theme', 'dark')`); await size(390); await reopen({ lastAt: null, every: 7, snoozedUntil: null }); await shot('k04-nhac-toi')
} catch (err) {
  results.push('ERROR  ' + err.message)
} finally {
  console.log(results.join('\n'))
  console.log(problems.length ? 'PROBLEMS:\n' + problems.join('\n') : 'No console errors/warnings')
  ws.close(); proc.kill()
}
