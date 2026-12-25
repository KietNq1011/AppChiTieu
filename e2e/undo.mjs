// E2E: hoàn tác khi xóa giao dịch (form giao dịch, "Hủy đã trả"), kể cả các trường hợp dễ mất dữ liệu.
import { spawn } from 'node:child_process'
import { fixClock } from './clock.mjs'
import { mkdir, writeFile } from 'node:fs/promises'
import { setTimeout as sleep } from 'node:timers/promises'

const [, , chromePath, outDir, url] = process.argv
await mkdir(outDir, { recursive: true })
const port = 9347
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
  window.$text = (sel) => (document.querySelector(sel)?.innerText ?? '').replace(/\\u00a0/g, ' ').replace(/\\s+/g, ' ').trim()
  window.$btn = (text, root = document) => { const b = [...root.querySelectorAll('button')].find(b => b.textContent.trim() === text); if (!b) throw new Error('No button: ' + text); return b }
  window.$db = (fn) => new Promise((res, rej) => { const o = indexedDB.open('so-chi-tieu'); o.onsuccess = () => { const d = o.result, tx = d.transaction([...d.objectStoreNames], 'readwrite'); let out; fn((n) => tx.objectStore(n), (v) => (out = v)); tx.oncomplete = () => { d.close(); res(out) }; tx.onerror = () => rej(tx.error) } })
  window.$all = (name) => $db((S, ret) => { S(name).getAll().onsuccess = (e) => ret(e.target.result) })
  window.$row = (note) => [...document.querySelectorAll('.tx-row')].find(r => r.textContent.includes(note))
`
const txs = () => ev(`$all('transactions')`)
const tombs = () => ev(`$all('tombstones')`)
const toast = () => ev(`$text('.toast')`)
const hasUndo = () => ev(`!!document.querySelector('.toast-action')`)
const undo = () => step(`document.querySelector('.toast-action').click()`, 500)
const del = async (note) => { await step(`$row('${note}').click()`, 350); await step(`$btn('Xóa', document.querySelector('.sheet')).click()`, 450) }
const same = (a, b) => JSON.stringify(Object.entries(a).filter(([k]) => k !== 'updatedAt').sort()) === JSON.stringify(Object.entries(b).filter(([k]) => k !== 'updatedAt').sort())

try {
  await send('Page.enable'); await send('Runtime.enable')
  await fixClock(send)
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true })
  await send('Page.navigate', { url })
  await sleep(2000)
  await ev(HELPERS)
  await ev(`$db((S) => {
    let k = Date.now(); const m = () => ({ createdAt: ++k, uid: crypto.randomUUID(), updatedAt: 1 })
    S('wallets').add({ id: 2, name: 'VCB', type: 'bank', icon: '🏦', initialBalance: 1000000, archived: false, ...m() })
    S('bills').add({ id: 1, name: 'Tiền nhà', amount: 5000000, categoryId: 5, walletId: 2, dueDay: 5, startMonth: '2026-12', active: true, skippedMonths: [], ...m() })
    const T = (id, date, kind, amount, note, x = {}) => S('transactions').add({ id, date, kind, amount, walletId: 2, note, ...m(), ...x })
    T(1, '2026-12-01', 'income', 20000000, 'Lương', { categoryId: 11 })
    T(2, '2026-12-05', 'expense', 3000000, 'Nhà đợt 1', { categoryId: 5, billId: 1, billMonth: '2026-12' })
    T(3, '2026-12-06', 'expense', 2000000, 'Nhà đợt 2', { categoryId: 5, billId: 1, billMonth: '2026-12' })
    T(4, '2026-12-20', 'transfer', 700000, 'Rút tiền', { toWalletId: 1 })
    T(5, '2026-12-23', 'expense', 45000, 'Phở', { categoryId: 1 })
    T(6, '2026-12-24', 'expense', 30000, 'Trà đá', { categoryId: 1 })
  })`)
  await send('Page.reload'); await sleep(1300); await ev(HELPERS)

  // 1. Xóa rồi hoàn tác
  await step(`location.hash = '#/giao-dich'`, 500)
  const before = await txs()
  await del('Phở')
  check('Xóa: danh sách mất khoản, thông báo có nút Hoàn tác', (await toast()) === 'Đã xóa giao dịch Hoàn tác' && !(await ev(`!!$row('Phở')`)) && (await txs()).length === 5, await toast())
  const box = await ev(`(() => { const r = document.querySelector('.toast').getBoundingClientRect(), a = document.querySelector('.toast-action').getBoundingClientRect(), n = document.querySelector('.bottom-nav').getBoundingClientRect(), f = document.querySelector('.fab').getBoundingClientRect(); return { h: a.height, w: a.width, left: r.left, right: r.right, bottom: r.bottom, nav: Math.min(n.top, f.top) } })()`)
  check('Nút Hoàn tác cao ≥ 44px, thông báo không tràn, không che thanh dưới', box.h >= 44 && box.w >= 44 && box.left >= 8 && box.right <= 382 && box.bottom <= box.nav, JSON.stringify(box))
  await shot('u01-xoa')
  await step(`document.querySelector('.toast span').click()`, 200)
  await sleep(4000)
  check('Sau hơn 4 giây (và lỡ chạm vào chữ) vẫn còn nút Hoàn tác', await hasUndo())
  await undo()
  const after = await txs()
  const pho = (l) => l.find((t) => t.note === 'Phở')
  check('Hoàn tác: giao dịch về y như cũ (cùng id, uid, ngày, ví, danh mục)', after.length === 6 && same(pho(before), pho(after)) && (await ev(`!!$row('Phở')`)), JSON.stringify(pho(after)))
  check('Hoàn tác: báo "Đã khôi phục giao dịch", bỏ dấu xóa, đánh dấu mới sửa để đồng bộ', (await toast()) === 'Đã khôi phục giao dịch' && (await tombs()).length === 0 && pho(after).updatedAt > 1e12, (await toast()) + JSON.stringify(await tombs()))

  // 2. Chuyển ví
  await del('Rút tiền'); await undo()
  check('Hoàn tác khoản chuyển ví: giữ ví nhận', (await txs()).find((t) => t.note === 'Rút tiền')?.toWalletId === 1)

  // 3. Xóa 2 khoản liên tiếp: chỉ hoàn tác khoản sau
  await del('Phở'); await del('Trà đá'); await undo()
  let notes = (await txs()).map((t) => t.note)
  check('Xóa 2 khoản liên tiếp: Hoàn tác đưa về khoản xóa sau', notes.includes('Trà đá') && !notes.includes('Phở'), notes.join())

  // 4. id cũ đã bị khoản khác dùng (đồng bộ nhận khoản mới trong lúc chờ)
  await del('Trà đá')
  await ev(`$db((S) => S('transactions').add({ id: 6, date: '2026-12-24', kind: 'expense', amount: 1000, walletId: 2, categoryId: 1, note: 'Từ máy khác', createdAt: Date.now(), uid: crypto.randomUUID(), updatedAt: Date.now() }))`)
  await undo()
  notes = (await txs()).map((t) => t.note)
  check('id cũ bị dùng mất: giữ cả 2 khoản, không ghi đè', notes.includes('Trà đá') && notes.includes('Từ máy khác'), notes.join())

  // 5. Khoản cố định: xóa 1 giao dịch trả, và "Hủy đã trả" (2 giao dịch)
  await del('Nhà đợt 2')
  check('Xóa khoản trả tiền nhà: thông báo có "chưa trả" + Hoàn tác', (await toast()).includes('chưa trả') && (await hasUndo()), await toast())
  await undo()
  check('Hoàn tác: vẫn gắn với Tiền nhà tháng 12', (await txs()).some((t) => t.note === 'Nhà đợt 2' && t.billId === 1 && t.billMonth === '2026-12'))
  await step(`location.hash = '#/co-dinh'`, 500)
  await step(`document.querySelector('.bill-row .bill-main').click()`, 400)
  await step(`[...document.querySelectorAll('.sheet button')].find(b => b.textContent.includes('Hủy')).click()`, 600)
  check('"Hủy đã trả": xóa cả 2 giao dịch, có Hoàn tác', (await hasUndo()) && !(await txs()).some((t) => t.billId === 1), await toast())
  const hidden = await ev(`(() => { const t = document.querySelector('.toast').getBoundingClientRect(); return [...document.querySelectorAll('.sheet button')].filter(b => { const r = b.getBoundingClientRect(); return r.bottom > t.top && r.top < t.bottom && r.right > t.left && r.left < t.right }).map(b => b.textContent || b.ariaLabel) })()`)
  check('Thông báo không che nút nào của bảng đang mở', hidden.length === 0, hidden.join())
  await shot('u02-huy-da-tra')
  await undo()
  check('Hoàn tác "Hủy đã trả": đủ 2 giao dịch, khoản về "Đã trả"', (await toast()) === 'Đã khôi phục 2 giao dịch' && (await txs()).filter((t) => t.billId === 1).length === 2 && (await ev(`$text('.bill-row')`)).includes('Đã trả'), await toast())
  await step(`document.querySelector('.sheet-header .icon-btn')?.click()`, 300)

  // 6. Ví bị xóa trong lúc chờ -> báo lỗi, không tạo giao dịch mồ côi
  await step(`location.hash = '#/giao-dich'`, 500)
  await del('Rút tiền')
  await ev(`$db((S) => S('wallets').delete(1))`)
  await undo()
  check('Ví đã bị xóa: báo "Không hoàn tác được", không tạo giao dịch thiếu ví', (await toast()).includes('Không hoàn tác được: ví của giao dịch đã bị xóa') && !(await txs()).some((t) => t.note === 'Rút tiền'), await toast())

  // 7. Không bấm -> hết giờ, giao dịch đã xóa hẳn, còn dấu xóa. Màn hẹp + giao diện tối
  await send('Emulation.setDeviceMetricsOverride', { width: 320, height: 640, deviceScaleFactor: 2, mobile: true })
  await step(`document.documentElement.dataset.theme = 'dark'`, 200)
  const uid = (await txs()).find((t) => t.note === 'Nhà đợt 1').uid
  await del('Nhà đợt 1')
  const narrow = await ev(`(() => { const r = document.querySelector('.toast').getBoundingClientRect(), a = document.querySelector('.toast-action').getBoundingClientRect(); return r.left >= 8 && r.right <= 312 && a.right <= r.right && document.documentElement.scrollWidth <= 320 })()`)
  check('Màn 320px: thông báo dài vẫn vừa, thấy đủ nút', narrow)
  await shot('u03-hep-toi')
  await sleep(8200)
  check('Không bấm: thông báo tự tắt, giao dịch xóa hẳn, có dấu xóa để đồng bộ', !(await ev(`!!document.querySelector('.toast')`)) && !(await txs()).some((t) => t.uid === uid) && (await tombs()).some((t) => t.uid === uid))
} catch (err) {
  results.push('ERROR  ' + err.message)
} finally {
  console.log(results.join('\n'))
  console.log(problems.length ? 'PROBLEMS:\n' + problems.join('\n') : 'No console errors/warnings')
  ws.close(); proc.kill()
}
