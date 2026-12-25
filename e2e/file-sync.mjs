// E2E: đồng bộ thủ công bằng file giữa 2 "máy" (2 tiến trình Chrome, 2 profile = 2 IndexedDB riêng).
import { spawn } from 'node:child_process'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { setTimeout as sleep } from 'node:timers/promises'

const [, , chromePath, outDir, url] = process.argv
await mkdir(outDir, { recursive: true })
const results = []
const problems = []
const check = (label, cond, detail = '') => results.push(`${cond ? 'PASS' : 'FAIL'}  ${label}${detail && !cond ? '  → ' + detail : ''}`)

const HELPERS = `
  window.confirm = () => true;
  window.alert = (m) => { window.__alert = m };
  window.$set = (sel, v) => { const el = typeof sel === 'string' ? document.querySelector(sel) : sel; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, v); el.dispatchEvent(new Event('input', { bubbles: true })) }
  window.$btn = (text, root = document) => { const b = [...root.querySelectorAll('button, a')].find(b => b.textContent.replace(/\\s+/g, ' ').trim() === text); if (!b) throw new Error('No button: ' + text); b.click() }
  window.$sheet = () => document.querySelector('.sheet')
  window.$text = (sel) => (document.querySelector(sel)?.innerText ?? '').replace(/\\u00a0/g, ' ').replace(/\\s+/g, ' ').trim()
  // Bắt nội dung file thay vì tải về
  if (!window.__patched) {
    window.__patched = true
    const orig = URL.createObjectURL.bind(URL)
    URL.createObjectURL = (b) => { window.__blob = b; return orig(b) }
    const oc = HTMLAnchorElement.prototype.click
    HTMLAnchorElement.prototype.click = function () { if (this.download) return; return oc.call(this) }
  }
  window.$feed = (sel, text) => { const i = document.querySelector(sel); const dt = new DataTransfer(); dt.items.add(new File([text], 'dong-bo.json', { type: 'application/json' })); i.files = dt.files; i.dispatchEvent(new Event('change', { bubbles: true })) }
  window.$db = (table) => new Promise(r => { const q = indexedDB.open('so-chi-tieu'); q.onsuccess = () => { const d = q.result; const g = d.transaction(table).objectStore(table).getAll(); g.onsuccess = () => { r(g.result); d.close() } } })
`

async function openDevice(name, port, mobile) {
  const profile = `${outDir}/profile-${name}`
  await rm(profile, { recursive: true, force: true })
  const proc = spawn(chromePath, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, '--no-first-run', '--hide-scrollbars', 'about:blank'], { stdio: 'ignore' })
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
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data)
    if (m.id && pending.has(m.id)) {
      const { res, rej } = pending.get(m.id)
      pending.delete(m.id)
      m.error ? rej(new Error(JSON.stringify(m.error))) : res(m.result)
    } else if (m.method === 'Runtime.exceptionThrown') problems.push(`[${name}] ` + m.params.exceptionDetails.exception?.description)
    else if (m.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(m.params.type)) problems.push(`[${name}] ` + m.params.args.map((a) => a.value ?? a.description).join(' '))
  })
  const send = (method, params = {}) => new Promise((res, rej) => { const id = ++seq; pending.set(id, { res, rej }); ws.send(JSON.stringify({ id, method, params })) })
  const ev = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
    if (r.exceptionDetails) throw new Error(`[${name}] ` + (r.exceptionDetails.exception?.description ?? r.exceptionDetails.text))
    return r.result.value
  }
  await send('Page.enable'); await send('Runtime.enable')
  await send('Emulation.setDeviceMetricsOverride', mobile ? { width: 390, height: 844, deviceScaleFactor: 1.5, mobile: true } : { width: 1100, height: 900, deviceScaleFactor: 1, mobile: false })
  await send('Page.navigate', { url })
  await sleep(2500)
  await ev(HELPERS)
  const dev = {
    name, ev,
    step: async (code, wait = 450) => { await ev(code); await sleep(wait) },
    shot: async (file) => { const { data } = await send('Page.captureScreenshot', { format: 'png' }); await writeFile(`${outDir}/${file}.png`, Buffer.from(data, 'base64')) },
    close: () => { ws.close(); proc.kill() },
  }
  return dev
}

async function addTx(d, amount, catName, note) {
  await d.step(`location.hash = '#/'`, 500)
  await d.step(`document.querySelector('.fab').click()`)
  await d.step(`$set('#tx-amount', '${amount}'); [...$sheet().querySelectorAll('.cat-btn')].find(b => b.textContent.includes('${catName}')).click(); $set('#tx-note', '${note}')`, 250)
  await d.step(`$btn('Lưu', $sheet())`, 700)
}
async function addCategory(d, name) {
  await d.step(`location.hash = '#/cai-dat'`, 600)
  await d.step(`document.querySelector('[aria-label="Thêm danh mục"]').click()`)
  await d.step(`$set('#c-name', '${name}')`, 200)
  await d.step(`$btn('Lưu', $sheet())`, 600)
}
async function openTx(d, note) {
  await d.step(`location.hash = '#/giao-dich'`, 700)
  await d.step(`[...document.querySelectorAll('.tx-row')].find(r => r.textContent.includes('${note}')).click()`)
}
async function send(d) {
  await d.step(`location.hash = '#/cai-dat'; window.__blob = null`, 600)
  await d.step(`$btn('Gửi dữ liệu sang máy khác')`, 800)
  return d.ev(`window.__blob ? window.__blob.text() : null`)
}
async function receive(d, text) {
  await d.step(`location.hash = '#/cai-dat'`, 600)
  await d.step(`$feed('input[aria-label="Chọn file dữ liệu để gộp"]', ${JSON.stringify(text)})`, 900)
}
const txNotes = async (d) => (await d.ev(`$db('transactions')`)).filter((t) => t.tripId == null).map((t) => `${t.note}:${t.amount}`).sort()

let A, B
try {
  A = await openDevice('A-maytinh', 9341, false)
  B = await openDevice('B-dienthoai', 9342, true)

  const idbA = await A.ev(`new Promise(r => { const q = indexedDB.open('so-chi-tieu'); q.onsuccess = () => { const d = q.result; r({ v: d.version, stores: [...d.objectStoreNames] }); d.close() } })`)
  check('DB mới: version 50, có bảng tombstones', idbA.v === 50 && idbA.stores.includes('tombstones'), JSON.stringify(idbA))
  const cats0 = await A.ev(`$db('categories')`)
  check('Danh mục + ví mặc định: uid cố định, updatedAt = 0', (await A.ev(`$db('wallets')`))[0].updatedAt === 0 && cats0.every((c, i) => c.uid === `default:categories:${i + 1}` && c.updatedAt === 0) && cats0.length === 15, JSON.stringify(cats0.slice(0, 2)))

  // Máy A: ghi chi, thêm danh mục Cafe, đặt hạn mức
  await addTx(A, 50000, 'Ăn uống', 'Cơm A')
  await addCategory(A, 'Cafe')
  await A.step(`location.hash = '#/ngan-sach'`, 700)
  await A.step(`[...document.querySelectorAll('.list-row')].find(r => r.textContent.includes('Ăn uống')).click()`)
  await A.step(`$set('#budget-amount', '3000000'); $btn('Lưu', $sheet())`, 700)
  const txA = (await A.ev(`$db('transactions')`))[0]
  check('Giao dịch mới tự có uid (UUID) + updatedAt', /^[0-9a-f-]{36}$/.test(txA.uid) && txA.updatedAt > 1e12, JSON.stringify(txA))

  // Máy B: ghi chi khác, cũng tạo danh mục "Cafe"
  await addTx(B, 70000, 'Đi lại', 'Grab B')
  await addCategory(B, 'Cafe')
  await addTx(B, 30000, 'Cafe', 'Cafe B')

  // A gửi -> B nhận & gộp
  const fileA = await send(A)
  check('Gửi dữ liệu: tạo file JSON v4', !!fileA && JSON.parse(fileA).version === 4, String(fileA).slice(0, 100))
  await A.shot('s01-settings-sync')
  await receive(B, fileA)
  const prevB = await B.ev(`$text('.sheet')`)
  check('B xem trước: Giao dịch thêm 1, Hạn mức thêm 1, không thêm danh mục Cafe', /Giao dịch 1 – –/.test(prevB) && /Hạn mức 1 – –/.test(prevB) && !prevB.includes('Danh mục'), prevB)
  await B.shot('s02-merge-preview')
  await B.step(`$btn('Gộp vào máy này', $sheet())`, 900)
  check('B: toast "Đã gộp"', (await B.ev(`$text('.toast')`)).includes('Đã gộp'))
  check('B có đủ: Cafe B, Cơm A, Grab B', JSON.stringify(await txNotes(B)) === JSON.stringify(['Cafe B:30000', 'Cơm A:50000', 'Grab B:70000']), JSON.stringify(await txNotes(B)))
  const catsB = await B.ev(`$db('categories')`)
  check('B: chỉ 1 danh mục Cafe, 1 ví', catsB.filter((c) => c.name === 'Cafe').length === 1 && catsB.length === 16 && (await B.ev(`$db('wallets')`)).length === 1, JSON.stringify(catsB.map((c) => c.name)))
  check('B: hạn mức Ăn uống 3.000.000', (await B.ev(`$db('budgets')`)).some((b) => b.categoryId === 1 && b.amount === 3000000))

  // B sửa Grab B, xóa Cơm A, rồi gửi lại cho A
  await openTx(B, 'Grab B')
  await B.step(`$set('#tx-amount', '80000'); $btn('Lưu', $sheet())`, 700)
  await openTx(B, 'Cơm A')
  await B.step(`$btn('Xóa', $sheet())`, 900)
  const tombB = await B.ev(`$db('tombstones')`)
  check('B xóa Cơm A -> có dấu xóa', tombB.length === 1 && tombB[0].table === 'transactions' && tombB[0].uid === txA.uid, JSON.stringify(tombB))
  const fileB = await send(B)
  await receive(A, fileB)
  const prevA = await A.ev(`$text('.sheet')`)
  check('A xem trước: Giao dịch thêm 2, xóa 1', /Giao dịch 2 – 1/.test(prevA), prevA)
  await A.step(`$btn('Gộp vào máy này', $sheet())`, 900)
  check('A sau khi gộp: Cafe B, Grab B 80.000, không còn Cơm A', JSON.stringify(await txNotes(A)) === JSON.stringify(['Cafe B:30000', 'Grab B:80000']), JSON.stringify(await txNotes(A)))
  const catsA = await A.ev(`$db('categories')`)
  const cafeA = catsA.filter((c) => c.name === 'Cafe')
  const cafeTx = (await A.ev(`$db('transactions')`)).find((t) => t.note === 'Cafe B')
  check('A: 1 danh mục Cafe, giao dịch Cafe B thuộc Cafe', cafeA.length === 1 && cafeTx.categoryId === cafeA[0].id, JSON.stringify({ cafeA, cafeTx }))
  check('A: uid Cafe giống B', cafeA[0].uid === catsB.find((c) => c.name === 'Cafe').uid)
  check('A: hạn mức vẫn còn', (await A.ev(`$db('budgets')`)).some((b) => b.categoryId === 1 && b.amount === 3000000))

  // A gửi lại -> B: không có gì mới
  const fileA2 = await send(A)
  await receive(B, fileA2)
  check('B nhận lại: "Không có gì mới" (2 máy đã giống nhau)', (await B.ev(`$text('.toast')`)).includes('Không có gì mới') && !(await B.ev(`!!document.querySelector('.sheet')`)), await B.ev(`$text('.toast')`))

  // Xung đột: A sửa trước, B sửa sau -> giữ bản của B ở cả 2 máy
  await openTx(A, 'Cafe B')
  await A.step(`$set('#tx-note', 'Cafe – sửa trên máy tính'); $btn('Lưu', $sheet())`, 700)
  await sleep(50)
  await openTx(B, 'Cafe B')
  await B.step(`$set('#tx-note', 'Cafe – sửa trên điện thoại'); $btn('Lưu', $sheet())`, 700)
  await receive(B, await send(A))
  check('B nhận bản cũ hơn của A: giữ bản của B', (await B.ev(`$text('.toast')`)).includes('Không có gì mới') || !(await B.ev(`$text('.sheet')`)).includes('Giao dịch'), await B.ev(`$text('.sheet')`))
  await B.step(`document.querySelector('.sheet') && document.querySelector('.sheet-header .icon-btn').click()`, 300)
  await receive(A, await send(B))
  check('A xem trước: Giao dịch sửa 1', /Giao dịch – 1 –/.test(await A.ev(`$text('.sheet')`)), await A.ev(`$text('.sheet')`))
  await A.step(`$btn('Gộp vào máy này', $sheet())`, 900)
  const notesA = await txNotes(A), notesB = await txNotes(B)
  check('Cả 2 máy: "Cafe – sửa trên điện thoại"', JSON.stringify(notesA) === JSON.stringify(notesB) && notesA.includes('Cafe – sửa trên điện thoại:30000'), JSON.stringify({ notesA, notesB }))

  // Tổng quan 2 máy giống nhau
  await A.step(`location.hash = '#/'`, 700)
  await B.step(`location.hash = '#/'`, 700)
  const kpi = (d) => d.ev(`$text('section[aria-label="Thu chi trong tháng"]')`)
  check('Tổng quan 2 máy giống nhau (Chi −110.000)', (await kpi(A)) === (await kpi(B)) && (await kpi(A)).includes('110.000'), `${await kpi(A)} || ${await kpi(B)}`)
  await B.step(`location.hash = '#/cai-dat'`, 700)
  await B.ev(`document.querySelector('section[aria-labelledby=sync-title]').scrollIntoView({ block: 'start' }); window.scrollBy(0, -70)`)
  await sleep(300)
  await B.shot('s03-settings-sync-mobile')

  // Tối
  await B.step(`localStorage.setItem('sct:theme','dark'); document.documentElement.dataset.theme='dark'`, 400)
  await B.shot('s04-settings-sync-dark')
} catch (err) {
  results.push('ERROR  ' + err.message)
} finally {
  console.log(results.join('\n'))
  console.log(problems.length ? 'PROBLEMS:\n' + problems.join('\n') : 'No console errors/warnings')
  A?.close(); B?.close()
}
