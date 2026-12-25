// E2E: bố cục và thẻ "Hôm nay" — nút + không che số tiền, nút Lưu luôn thấy, không tràn ngang, số liệu đúng.
import { spawn } from 'node:child_process'
import { fixClock } from './clock.mjs'
import { mkdir, writeFile } from 'node:fs/promises'
import { setTimeout as sleep } from 'node:timers/promises'

const [, , chromePath, outDir, url] = process.argv
await mkdir(outDir, { recursive: true })
const port = 9345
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
  window.$text = (sel) => (document.querySelector(sel)?.innerText ?? '').replace(/\\u00a0/g, ' ').replace(/\\s+/g, ' ').trim()
  window.$rect = (sel) => { const r = document.querySelector(sel).getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right } }
  window.$btn = (text) => { const b = [...document.querySelectorAll('.sheet button')].find(b => b.textContent.trim() === text); if (!b) throw new Error('No button: ' + text); return b }
  window.$db = (fn) => new Promise((res, rej) => { const o = indexedDB.open('so-chi-tieu'); o.onsuccess = () => { const d = o.result, tx = d.transaction([...d.objectStoreNames], 'readwrite'); fn((n) => tx.objectStore(n)); tx.oncomplete = () => { d.close(); res() }; tx.onerror = () => rej(tx.error) } })
  // Cuộn hết trang, tìm số tiền / nút bị nút + (kể cả viền) che
  window.$covered = async () => {
    const out = new Set(), max = document.documentElement.scrollHeight - innerHeight
    const nav = document.querySelector('.bottom-nav').getBoundingClientRect().top
    for (let y = 0; y <= max + 23; y += 24) {
      window.scrollTo(0, y); await new Promise(requestAnimationFrame)
      const f = document.querySelector('.fab').getBoundingClientRect()
      for (const el of document.querySelectorAll('main .tx-amount, main .rank-value, main .meter-head > .tabnum, main .list-row > .tabnum, main .link, main .btn-sm, main .kpi-value, main .hero-foot strong, main .part-pct')) {
        const r = el.getBoundingClientRect(), bottom = Math.min(r.bottom, nav)
        if (bottom > r.top && bottom > f.top - 5 && r.right > f.left - 5 && r.left < f.right + 5) out.add(el.textContent)
      }
    }
    window.scrollTo(0, 0)
    return [...out]
  }
`
const size = (width, height = 844) => send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile: true })
const hero = () => ev(`$text('.hero')`)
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

  // 1. Thẻ đầu trang theo từng tình huống
  let h = await hero()
  check('Chưa có gì: thẻ hiện tổng số dư + gợi ý thêm chi phí cố định', h.includes('Tổng số dư các ví 0 ₫') && h.includes('Thêm chi phí cố định'), h)
  await seed(`S('wallets').put({ id: 2, name: 'Vietcombank', type: 'bank', icon: '🏦', initialBalance: 18500000, archived: false, createdAt: 2, uid: uid(), ...m });
    S('bills').put({ id: 1, name: 'Tiền nhà', amount: 4500000, categoryId: 5, walletId: 2, dueDay: 5, startMonth: '2026-12', active: true, skippedMonths: [], createdAt: 1, uid: uid(), ...m });
    S('bills').put({ id: 2, name: 'Internet', amount: 260000, categoryId: 4, walletId: 2, dueDay: 26, startMonth: '2026-12', active: true, skippedMonths: [], createdAt: 2, uid: uid(), ...m })`)
  h = await hero()
  check('Có chi phí cố định, chưa có thu nhập: nhắc ghi thu nhập, không bịa số', h.includes('Tổng số dư các ví 18.500.000 ₫') && h.includes('Ghi thu nhập tháng này'), h)
  await seed(`${TX} T('2026-12-01', 'income', 19500000, 11, 2, 'Lương'); T('2026-12-05', 'expense', 4500000, 5, 2, 'Tiền nhà', { billId: 1, billMonth: '2026-12' });
    T('2026-12-24', 'expense', 45000, 1, 1, 'Phở bò'); T('2026-12-24', 'expense', 35000, 1, 2, 'Cà phê với khách'); T('2026-12-24', 'expense', 62000, 2, 2, 'Grab đi làm');
    T('2026-12-23', 'expense', 1250000, 3, 2, 'Áo khoác mùa đông và quà Giáng sinh cho cả nhà'); T('2026-12-22', 'expense', 350000, 1, 2, 'Đi siêu thị'); T('2026-12-22', 'transfer', 2000000, undefined, 2, 'Rút tiền mặt', { toWalletId: 1 });
    T('2026-12-20', 'expense', 420000, 7, 2, 'Khám răng'); T('2026-12-18', 'expense', 2080000, 1, 2, 'Ăn uống'); T('2026-12-12', 'expense', 600000, 8, 2, 'Khóa học'); T('2026-12-10', 'expense', 500000, 9, 2, 'Biếu bố mẹ');
    S('budgets').put({ categoryId: 1, amount: 4000000, uid: 'default:categories:1', ...m }); S('budgets').put({ categoryId: 3, amount: 1500000, uid: 'default:categories:3', ...m })`)
  // Còn 19,5tr − 9,842tr − 0,26tr = 9.398.000. Đầu ngày 9.540.000 / 8 = 1.192.500, đã tiêu 142.000 -> 1.050.500
  h = await hero()
  check('Hôm nay còn tiêu được 1.050.000, tháng còn 9.398.000 cho 8 ngày, đã dùng 52%', h.includes('Hôm nay còn tiêu được 1.050.000 ₫') && h.includes('Tháng này còn 9.398.000 ₫ cho 8 ngày') && h.includes('Đã dùng 52%, gồm 260.000 ₫ cố định chưa trả'), h)
  await step(`document.querySelector('main [aria-label="Tháng trước"]').click()`)
  check('Xem tháng trước: thẻ "Hôm nay" không đổi', (await hero()) === h, await hero())
  await step(`document.querySelector('main .month-label').click()`)
  await shot('l01-tong-quan')

  // 2. Điều hướng
  const pos = await ev(`(() => { const f = $rect('.fab'); return { giua: Math.abs((f.left + f.right) / 2 - innerWidth / 2), tab: document.querySelectorAll('.nav-item').length } })()`)
  check('Nút + ở chính giữa thanh điều hướng', pos.giua < 1 && pos.tab === 4, JSON.stringify(pos))
  await step(`document.querySelector('.hero-foot').click()`)
  check('Chạm "Số dư … ví" mở màn Ví, có nút quay lại', (await ev(`location.hash`)) === '#/vi' && (await ev(`!!document.querySelector('.topbar [aria-label="Quay lại"]') && $text('.nav-item[aria-current=page]')`)) === 'Tổng quan')

  // 3. Mọi màn hình: không tràn ngang, nút + không che số tiền
  for (const w of [390, 375, 320]) {
    await size(w)
    const wide = [], covered = []
    for (const r of ['/', '/giao-dich', '/thong-ke', '/ngan-sach', '/co-dinh', '/vi', '/cai-dat', '/di-chung']) {
      await step(`location.hash = '#${r}'`, 250)
      const over = await ev(`document.documentElement.scrollWidth - innerWidth`)
      if (over > 0) wide.push(`${r} ${over}px`)
      const c = await ev(`$covered()`)
      if (c.length) covered.push(`${r}: ${c.join(' | ')}`)
    }
    check(`Rộng ${w}px: 8 màn không tràn ngang`, !wide.length, wide.join(', '))
    check(`Rộng ${w}px: nút + không che số tiền / nút bấm khi cuộn`, !covered.length, covered.join(' ; '))
  }
  await size(320); await step(`location.hash = '#/'`, 250)
  check('Rộng 320px: số Thu / Chi nằm trên 1 dòng', await ev(`[...document.querySelectorAll('.kpi-value')].every(e => e.getBoundingClientRect().height < 30)`))
  await shot('l02-tong-quan-320'); await step(`location.hash = '#/ngan-sach'`, 250); await shot('l03-ngan-sach-320')

  // 4. Nút Lưu luôn thấy
  for (const [w, ht] of [[390, 844], [320, 568]]) {
    await size(w, ht)
    await step(`location.hash = '#/giao-dich'`)
    await step(`document.querySelector('.fab').click()`, 500)
    const s = await ev(`(() => { const b = $btn('Lưu').getBoundingClientRect(), bar = $rect('.sheet .form-actions'), sh = $rect('.sheet'); return { nut: b.bottom <= innerHeight && b.top > sh.top, ho: sh.bottom - bar.bottom, cuon: document.querySelector('.sheet-body').scrollTop } })()`)
    check(`${w}×${ht}: mở form là thấy nút Lưu, sát đáy, chưa cần cuộn`, s.nut && Math.abs(s.ho) < 1 && s.cuon === 0, JSON.stringify(s))
    await step(`$btn('Lưu').click()`)
    const e = await ev(`(() => { const r = $rect('.sheet .form-error'); return { chu: $text('.sheet .form-error'), thay: r.top >= 0 && r.bottom <= innerHeight } })()`)
    check(`${w}×${ht}: bấm Lưu khi thiếu số tiền -> thấy ngay báo lỗi`, e.chu.includes('Nhập số tiền') && e.thay, JSON.stringify(e))
    const end = await ev(`(() => { const b = document.querySelector('.sheet-body'); b.scrollTop = b.scrollHeight; return $rect('.sheet .form-actions').top - $rect('#tx-note').bottom })()`)
    check(`${w}×${ht}: cuộn hết thì ô Ghi chú không bị nút Lưu che`, end >= 0, String(end))
    await shot(`l04-form-${w}`)
    await step(`document.querySelector('.sheet-header .icon-btn').click()`)
  }
  await size(390)

  // 5. Tìm / lọc
  const count = () => ev(`document.querySelectorAll('main .tx-row').length`)
  const total = await count()
  await step(`document.querySelector('[aria-label="Tìm và lọc theo ví"]').click()`)
  await step(`(() => { const el = document.querySelector('input[type=search]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, 'phở'); el.dispatchEvent(new Event('input', { bubbles: true })) })()`)
  const found = await count()
  await step(`document.querySelector('[aria-label="Tìm và lọc theo ví"]').click()`)
  check('Tìm "phở" ra 1 dòng; đóng ô tìm thì hiện lại đủ', found === 1 && (await count()) === total && total === 12, `${found} / ${await count()} / ${total}`)

  // 6. Màu danh mục giống nhau giữa các màn
  const tint = (row) => ev(`(() => { const r = [...document.querySelectorAll('${row}')].find(r => r.textContent.includes('Ăn uống')); return getComputedStyle(r.querySelector('.tx-icon')).backgroundColor })()`)
  const t1 = await tint('main .tx-row')
  await step(`location.hash = '#/thong-ke'`); const t2 = await tint('main .tile-row')
  await step(`location.hash = '#/cai-dat'`); const t3 = await tint('main .cat-btn')
  check('Danh mục Ăn uống cùng 1 màu ở Giao dịch, Thống kê, Cài đặt', t1 === t2 && t2 === t3 && t1 === 'rgb(255, 232, 214)', [t1, t2, t3].join(' '))

  // 7. Tiêu quá
  await step(`location.hash = '#/'`)
  await seed(`${TX} T('2026-12-24', 'expense', 2000000, 3, 2, 'Mua to')`)
  h = await hero() // đầu ngày vẫn 1.192.500; đã tiêu 2.142.000 -> quá 949.500; còn 7.398.000 / 7 ngày = 1.056.857
  check('Tiêu quá mức hôm nay: "đã tiêu quá 949.500", từ mai còn khoảng 1.056.000', h.includes('Hôm nay đã tiêu quá 949.500 ₫') && h.includes('Từ mai còn khoảng 1.056.000 ₫ mỗi ngày'), h)
  await seed(`${TX} T('2026-12-24', 'expense', 9000000, 3, 2, 'Mua rất to')`)
  h = await hero()
  check('Vượt cả tháng: "Tháng này đã tiêu vượt 1.602.000", thẻ đổi màu', h.includes('Tháng này đã tiêu vượt 1.602.000 ₫') && h.includes('Đã dùng 108%') && (await ev(`!!document.querySelector('.hero-over')`)), h)
  await shot('l05-vuot')
} catch (err) {
  results.push('ERROR  ' + err.message)
} finally {
  console.log(results.join('\n'))
  console.log(problems.length ? 'PROBLEMS:\n' + problems.join('\n') : 'No console errors/warnings')
  ws.close(); proc.kill()
}
