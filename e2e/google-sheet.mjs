// E2E: đồng bộ Google Sheet giữa 2 "máy" (2 Chrome, 2 profile) với Google GIẢ chạy trong Node.
// Mọi request tới accounts.google.com / *.googleapis.com bị chặn bằng CDP Fetch và trả lời bằng backend giả.
// DNS tới *.google.com / *.googleapis.com bị chặn (~NOTFOUND) để không request nào lọt ra Google thật.
import { spawn } from 'node:child_process'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { setTimeout as sleep } from 'node:timers/promises'

const [, , chromePath, outDir, url] = process.argv
await mkdir(outDir, { recursive: true })
const results = []
const problems = []
const check = (label, cond, detail = '') => results.push(`${cond ? 'PASS' : 'FAIL'}  ${label}${detail && !cond ? '  → ' + detail : ''}`)

// ---------------- Google giả ----------------
const G = {
  files: new Map(), // id -> { appProperties, title, tabs: Map<title,{sheetId,hidden,rowCount,values}> , protected: [] }
  log: [],
  writes: 0,
  rejectAll: false, // trả 401
  fail500: false,
  dropWrite: false, // mất mạng đúng lúc đang ghi dữ liệu lên Sheet
  offline: false, // Fetch.failRequest InternetDisconnected
  nextSheet: 1,
}
const FAKE_GIS = `
window.google = { accounts: { oauth2: {
  initTokenClient(cfg) {
    window.__gisInit = (window.__gisInit || 0) + 1
    window.__gisCfg = { client_id: cfg.client_id, scope: cfg.scope }
    return { requestAccessToken(o) {
      window.__gisRequests = (window.__gisRequests || 0) + 1
      setTimeout(() => {
        if (window.__gisDeny) cfg.error_callback && cfg.error_callback({ type: 'popup_closed' })
        else cfg.callback({ access_token: 'tok-' + Math.random().toString(36).slice(2), expires_in: 3599, scope: 'https://www.googleapis.com/auth/drive.file' })
      }, 30)
    } }
  },
  revoke(t, cb) { window.__revoked = t; cb && cb() },
  hasGrantedAllScopes(r, ...s) { return s.every(x => (r.scope || '').split(' ').includes(x)) },
} } }
`
const unquote = (range) => {
  const m = /^'((?:[^']|'')*)'!/.exec(range) ?? /^([^!]+)!/.exec(range)
  return m[1].replace(/''/g, "'")
}
const trimRows = (rows) => {
  const out = rows.map((r) => {
    const c = [...r]
    while (c.length && (c[c.length - 1] === '' || c[c.length - 1] == null)) c.pop()
    return c
  })
  while (out.length && !out[out.length - 1].length) out.pop()
  return out
}
function json(status, body) {
  return { status, body: JSON.stringify(body) }
}
function gError(status, message) {
  return json(status, { error: { code: status, message } })
}

function handleGoogle(method, u, headers, body) {
  G.log.push(`${method} ${u.host}${u.pathname}`)
  if (u.host === 'accounts.google.com') return { status: 200, body: FAKE_GIS, type: 'text/javascript' }
  const auth = headers.Authorization ?? headers.authorization ?? ''
  if (!/^Bearer tok-/.test(auth) || G.rejectAll) return gError(401, 'Request had invalid authentication credentials.')
  if (G.fail500) return gError(500, 'Internal error')
  const p = u.pathname
  // Drive
  if (u.host === 'www.googleapis.com' && p === '/drive/v3/files' && method === 'GET') {
    const q = u.searchParams.get('q') ?? ''
    const m = /appProperties has \{ key='([^']+)' and value='([^']+)' \}/.exec(q)
    if (!m || !q.includes('trashed = false')) return gError(400, 'bad q ' + q)
    const files = [...G.files].filter(([, f]) => f.appProperties?.[m[1]] === m[2] && !f.trashed).map(([id]) => ({ id }))
    return json(200, { files })
  }
  let m = /^\/drive\/v3\/files\/([^/]+)$/.exec(p)
  if (u.host === 'www.googleapis.com' && m && method === 'PATCH') {
    const f = G.files.get(m[1])
    if (!f) return gError(404, 'File not found')
    f.appProperties = { ...f.appProperties, ...body.appProperties }
    return json(200, { id: m[1] })
  }
  if (u.host !== 'sheets.googleapis.com') return gError(404, 'unknown host')
  if (p === '/v4/spreadsheets' && method === 'POST') {
    const id = `sheet${G.nextSheet++}`
    const tabs = new Map()
    let sid = 100
    for (const s of body.sheets) tabs.set(s.properties.title, { sheetId: sid++, hidden: !!s.properties.hidden, frozen: s.properties.gridProperties?.frozenRowCount ?? 0, rowCount: 1000, values: [] })
    G.files.set(id, { title: body.properties.title, appProperties: {}, tabs, protected: [], hiddenCols: [] })
    return json(200, { spreadsheetId: id, sheets: [...tabs].map(([title, t]) => ({ properties: { sheetId: t.sheetId, title } })) })
  }
  m = /^\/v4\/spreadsheets\/([^/:]+)(.*)$/.exec(p)
  if (!m) return gError(404, 'bad path')
  const f = G.files.get(m[1])
  if (!f) return gError(404, 'Requested entity was not found.')
  const rest = decodeURIComponent(m[2])
  const bySheetId = (id) => [...f.tabs.values()].find((t) => t.sheetId === id)
  const cellValue = ({ userEnteredValue: v } = {}) => v?.stringValue ?? v?.numberValue ?? v?.boolValue ?? ''
  if (rest === '' && method === 'GET') return json(200, { sheets: [...f.tabs].map(([title, t]) => ({ properties: { sheetId: t.sheetId, title } })) })
  if (rest === ':batchUpdate' && method === 'POST') {
    const before = structuredClone(f.tabs)
    const gError = (status, message) => {
      f.tabs = before // 1 request con sai -> không áp dụng gì
      return json(status, { error: { code: status, message } })
    }
    for (const r of body.requests) {
      if (r.addSheet) {
        const pr = r.addSheet.properties
        if (f.tabs.has(pr.title)) return gError(400, 'already exists')
        f.tabs.set(pr.title, { sheetId: 500 + f.tabs.size, hidden: !!pr.hidden, rowCount: 1000, values: [] })
      } else if (r.updateSheetProperties) {
        const t = bySheetId(r.updateSheetProperties.properties.sheetId)
        if (!t) return gError(400, 'no sheet')
        if (r.updateSheetProperties.fields === 'gridProperties.rowCount') t.rowCount = r.updateSheetProperties.properties.gridProperties.rowCount
      } else if (r.updateCells) {
        const { range, rows, fields } = r.updateCells
        const t = bySheetId(range.sheetId)
        if (!t || fields !== 'userEnteredValue' || Object.keys(range).length !== 1) return gError(400, 'bad updateCells')
        if (rows.length > t.rowCount) return gError(400, 'exceeds grid limits. Max rows: ' + t.rowCount)
        if (rows.some((row) => row.values.length > 26)) return gError(400, 'exceeds columns')
        t.values = rows.map((row) => row.values.map(cellValue))
      } else if (r.updateDimensionProperties) f.hiddenCols.push(r.updateDimensionProperties.range)
      else if (r.repeatCell) {
        /* định dạng: bỏ qua */
      } else if (r.addProtectedRange) f.protected.push(r.addProtectedRange.protectedRange)
      else return gError(400, 'unknown request ' + Object.keys(r))
    }
    if (body.requests.some((r) => r.updateCells)) G.writes++
    return json(200, { replies: [] })
  }
  if (rest === '/values:batchGet' && method === 'GET') {
    if (u.searchParams.get('valueRenderOption') !== 'UNFORMATTED_VALUE') return gError(400, 'render option')
    const valueRanges = u.searchParams.getAll('ranges').map((r) => {
      const t = f.tabs.get(unquote(r))
      if (!t) throw new Error('range ' + r)
      const values = trimRows(t.values)
      return values.length ? { range: r, majorDimension: 'ROWS', values } : { range: r, majorDimension: 'ROWS' }
    })
    return json(200, { spreadsheetId: m[1], valueRanges })
  }
  if (rest.startsWith('/values/') && method === 'GET') {
    const r = rest.slice('/values/'.length)
    const t = f.tabs.get(unquote(r))
    if (!t) return gError(400, 'Unable to parse range')
    const values = trimRows(t.values).slice(0, 10).map((row) => row.slice(0, 2))
    return json(200, values.length ? { range: r, values } : { range: r })
  }
  return gError(404, 'unhandled ' + method + ' ' + rest)
}

// ---------------- Chrome ----------------
const HELPERS = `
  window.confirm = () => true;
  window.alert = (m) => { window.__alert = m };
  window.$set = (sel, v) => { const el = typeof sel === 'string' ? document.querySelector(sel) : sel; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, v); el.dispatchEvent(new Event('input', { bubbles: true })) }
  window.$btn = (text, root = document) => { const b = [...root.querySelectorAll('button, a')].find(b => b.textContent.replace(/\\s+/g, ' ').trim() === text); if (!b) throw new Error('No button: ' + text); if (b.disabled) throw new Error('Disabled: ' + text); b.click() }
  window.$has = (text, root = document) => [...root.querySelectorAll('button, a')].some(b => b.textContent.replace(/\\s+/g, ' ').trim() === text)
  window.$sheet = () => document.querySelector('.sheet')
  window.$card = () => document.querySelector('[aria-labelledby=gsync-title]')
  window.$text = (sel) => (document.querySelector(sel)?.innerText ?? '').replace(/\\u00a0/g, ' ').replace(/\\s+/g, ' ').trim()
  window.$db = (table) => new Promise(r => { const q = indexedDB.open('so-chi-tieu'); q.onsuccess = () => { const d = q.result; const g = d.transaction(table).objectStore(table).getAll(); g.onsuccess = () => { r(g.result); d.close() } } })
`
const INTERCEPT = ['https://accounts.google.com/*', 'https://sheets.googleapis.com/*', 'https://www.googleapis.com/*']

async function openDevice(name, port, mobile, dark = false) {
  const profile = `${outDir}/profile-${name}`
  await rm(profile, { recursive: true, force: true })
  const proc = spawn(
    chromePath,
    [
      '--headless=new',
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${profile}`,
      '--no-first-run',
      '--hide-scrollbars',
      '--disable-background-networking',
      '--disable-component-update',
      '--host-resolver-rules=MAP *.google.com ~NOTFOUND, MAP google.com ~NOTFOUND, MAP *.googleapis.com ~NOTFOUND, MAP *.gstatic.com ~NOTFOUND',
      'about:blank',
    ],
    { stdio: 'ignore' },
  )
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
  const send = (method, params = {}) =>
    new Promise((res, rej) => {
      const id = ++seq
      pending.set(id, { res, rej })
      ws.send(JSON.stringify({ id, method, params }))
    })
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data)
    if (m.id && pending.has(m.id)) {
      const { res, rej } = pending.get(m.id)
      pending.delete(m.id)
      m.error ? rej(new Error(JSON.stringify(m.error))) : res(m.result)
    } else if (m.method === 'Fetch.requestPaused') {
      const { requestId, request } = m.params
      const u = new URL(request.url)
      let body = null
      const raw = request.postData ?? (request.postDataEntries ? request.postDataEntries.map((x) => Buffer.from(x.bytes ?? '', 'base64').toString('utf8')).join('') : null)
      if (raw) body = JSON.parse(raw)
      const cors = [
        { name: 'Access-Control-Allow-Origin', value: new URL(url).origin },
        { name: 'Access-Control-Allow-Headers', value: 'Authorization, Content-Type' },
        { name: 'Access-Control-Allow-Methods', value: 'GET, POST, PATCH, OPTIONS' },
      ]
      if (G.offline || (G.dropWrite && body?.requests?.some((r) => r.updateCells))) {
        send('Fetch.failRequest', { requestId, errorReason: 'InternetDisconnected' })
        return
      }
      if (request.method === 'OPTIONS') {
        G.log.push(`PREFLIGHT ${u.host}${u.pathname}`)
        send('Fetch.fulfillRequest', { requestId, responseCode: 204, responseHeaders: cors })
        return
      }
      let r
      try {
        r = handleGoogle(request.method, u, request.headers, body)
      } catch (err) {
        r = gError(500, 'fake backend crash: ' + err.message)
        problems.push(`[backend] ${err.message}`)
      }
      send('Fetch.fulfillRequest', {
        requestId,
        responseCode: r.status,
        responseHeaders: [...cors, { name: 'Content-Type', value: r.type ?? 'application/json; charset=utf-8' }],
        body: Buffer.from(r.body, 'utf8').toString('base64'),
      })
    } else if (m.method === 'Network.loadingFailed' && !m.params.canceled && !G.offline && !G.dropWrite) problems.push(`[${name}] request failed ${m.params.errorText}`)
    else if (m.method === 'Network.requestWillBeSent') {
      const h = new URL(m.params.request.url).host
      if (/google/.test(h) && !INTERCEPT.some((p) => m.params.request.url.startsWith(p.slice(0, -1)))) problems.push(`[${name}] lọt request ra ngoài: ${m.params.request.url}`)
    } else if (m.method === 'Runtime.exceptionThrown') problems.push(`[${name}] ` + m.params.exceptionDetails.exception?.description)
    else if (m.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(m.params.type)) problems.push(`[${name}] console: ` + m.params.args.map((a) => a.value ?? a.description).join(' '))
  })
  const ev = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
    if (r.exceptionDetails) throw new Error(`[${name}] ` + (r.exceptionDetails.exception?.description ?? r.exceptionDetails.text))
    return r.result.value
  }
  await send('Page.enable')
  await send('Runtime.enable')
  await send('Network.enable')
  await send('Fetch.enable', { patterns: INTERCEPT.map((urlPattern) => ({ urlPattern, requestStage: 'Request' })) })
  await send('Emulation.setDeviceMetricsOverride', mobile ? { width: 390, height: 844, deviceScaleFactor: 1.5, mobile: true } : { width: 1100, height: 900, deviceScaleFactor: 1, mobile: false })
  await send('Page.navigate', { url })
  await sleep(2500)
  if (dark) await ev(`localStorage.setItem('theme', 'dark')`)
  await ev(HELPERS)
  const dev = {
    name,
    ev,
    send,
    step: async (code, wait = 450) => {
      await ev(code)
      await sleep(wait)
    },
    reload: async () => {
      await send('Page.reload')
      await sleep(2500)
      await ev(HELPERS)
    },
    shot: async (file) => {
      const { data } = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })
      await writeFile(`${outDir}/${file}.png`, Buffer.from(data, 'base64'))
    },
    close: () => {
      ws.close()
      proc.kill()
    },
  }
  return dev
}

async function addTx(d, amount, catName, note) {
  await d.step(`location.hash = '#/'`, 500)
  await d.step(`document.querySelector('.fab').click()`)
  await d.step(`$set('#tx-amount', '${amount}'); [...$sheet().querySelectorAll('.cat-btn')].find(b => b.textContent.includes('${catName}')).click(); $set('#tx-note', '${note}')`, 250)
  await d.step(`$btn('Lưu', $sheet())`, 700)
}
async function deleteTx(d, note) {
  await d.step(`location.hash = '#/giao-dich'`, 700)
  await d.step(`[...document.querySelectorAll('.tx-row')].find(r => r.textContent.includes('${note}')).click()`)
  await d.step(`$btn('Xóa', $sheet())`, 700)
}
const settings = (d) => d.step(`location.hash = '#/cai-dat'`, 700)
const status = (d) => d.ev(`$card() ? $card().querySelector('.status-line')?.innerText.replace(/\\s+/g, ' ').trim() ?? '' : ''`)
const toast = (d) => d.ev(`$text('.toast')`)
const txNotes = async (d) => (await d.ev(`$db('transactions')`)).filter((t) => t.tripId == null).map((t) => `${t.note}:${t.amount}`).sort()
const sheetTx = (id = [...G.files.keys()][0]) => {
  const rows = G.files.get(id)?.tabs.get('Giao dịch')?.values ?? []
  const col = rows[0]?.indexOf('_json') ?? -1
  return rows.slice(1).map((r) => JSON.parse(r[col])).map((t) => `${t.note}:${t.amount}`).sort()
}
async function waitFor(fn, ms = 8000) {
  const t0 = Date.now()
  while (Date.now() - t0 < ms) {
    if (await fn()) return true
    await sleep(200)
  }
  return false
}

let A, B
try {
  A = await openDevice('A-maytinh', 9351, false)
  B = await openDevice('B-dienthoai', 9352, true)

  // ---- Máy A: chưa có Client ID ----
  await addTx(A, 45000, 'Ăn uống', 'Phở A')
  await settings(A)
  const cardA0 = await A.ev(`$card().innerText`)
  check('A: chưa có Client ID → hiện form + origin cần khai báo', cardA0.includes('Google Client ID') && cardA0.includes(new URL(url).origin), cardA0)
  check('A: chưa tải script Google khi chưa có Client ID', !G.log.some((l) => l.includes('accounts.google.com')), G.log.join('\n'))
  await A.step(`$set('#g-client', 'abc'); $btn('Lưu', $card())`, 300)
  check('A: Client ID sai dạng → báo lỗi', (await A.ev(`$text('#g-client-err')`)).includes('apps.googleusercontent.com') && (await A.ev(`document.querySelector('#g-client').getAttribute('aria-invalid')`)) === 'true')
  await A.step(`window.scrollTo(0, 0); $card().scrollIntoView({ block: 'start' })`, 300)
  await A.shot('g01-client-id-form')
  await A.step(`$set('#g-client', '123-test.apps.googleusercontent.com'); $btn('Lưu', $card())`, 1200)
  check('A: lưu Client ID → tải script Google, hiện nút đăng nhập', (await A.ev(`$has('Đăng nhập Google & bật đồng bộ', $card())`)) && G.log.some((l) => l.includes('accounts.google.com')))
  await A.step(`window.scrollTo(0, 0); $card().scrollIntoView({ block: 'start' })`, 300)
  await A.shot('g02-before-connect')

  // ---- Bấm đăng nhập: người dùng đóng cửa sổ đăng nhập ----
  await A.step(`window.__gisDeny = true; $btn('Đăng nhập Google & bật đồng bộ', $card())`, 800)
  check('A: đóng cửa sổ đăng nhập → báo, chưa bật', (await toast(A)).includes('Đã đóng cửa sổ đăng nhập') && G.files.size === 0 && (await A.ev(`$has('Đăng nhập Google & bật đồng bộ', $card())`)), await toast(A))

  // ---- Đăng nhập thành công: tạo Sheet, đẩy dữ liệu lên ----
  await A.step(`window.__gisDeny = false; $btn('Đăng nhập Google & bật đồng bộ', $card())`, 2000)
  check('A: GIS dùng đúng Client ID + scope drive.file', JSON.stringify(await A.ev(`window.__gisCfg`)) === JSON.stringify({ client_id: '123-test.apps.googleusercontent.com', scope: 'https://www.googleapis.com/auth/drive.file' }), JSON.stringify(await A.ev(`window.__gisCfg`)))
  check('A: tạo đúng 1 Google Sheet, gắn appProperties', G.files.size === 1 && [...G.files.values()][0].appProperties.soChiTieu === 'data-v1')
  const f1 = [...G.files.values()][0]
  const sheetId1 = [...G.files.keys()][0]
  check('Sheet có đủ tab; _xoa và _meta ẩn', ['Giao dịch', 'Ví', 'Danh mục', 'Hạn mức', 'Chi phí cố định', 'Chuyến đi', 'Thành viên', 'Chi chung', 'Thanh toán chung', 'Cài đặt', '_xoa', '_meta'].every((t) => f1.tabs.has(t)) && f1.tabs.get('_xoa').hidden && f1.tabs.get('_meta').hidden && !f1.tabs.get('Giao dịch').hidden)
  check('Sheet: cột _json bị ẩn, có cảnh báo khi sửa tay', f1.hiddenCols.length === 11 && f1.protected.length === 11 && f1.protected.every((p) => p.warningOnly))
  const gd = f1.tabs.get('Giao dịch').values
  check('Sheet "Giao dịch": tiêu đề + dòng Phở A, số tiền âm, tên danh mục/ví', gd[0][0] === 'Ngày' && gd[0].at(-1) === '_json' && gd[1][1] === 'Chi' && gd[1][2] === -45000 && gd[1][3] === 'Ăn uống' && gd[1][4] === 'Tiền mặt' && gd[1][6] === 'Phở A', JSON.stringify(gd))
  check('Sheet "Danh mục" có 15 danh mục mặc định', f1.tabs.get('Danh mục').values.length === 16)
  check('Sheet _meta revision = 1', f1.tabs.get('_meta').values[0][1] === 1, JSON.stringify(f1.tabs.get('_meta').values))
  check('Ghi Sheet trong đúng 1 request, có resize số dòng', G.writes === 1 && f1.tabs.get('Giao dịch').rowCount === 52, `writes=${G.writes} rows=${f1.tabs.get('Giao dịch').rowCount}`)
  check('A: toast "Đã bật đồng bộ Google Sheet"', (await toast(A)) === 'Đã bật đồng bộ Google Sheet', await toast(A))
  check('A: trạng thái "Đã đồng bộ lúc …"', /Đã đồng bộ lúc \d{2}:\d{2}/.test(await status(A)), await status(A))
  check('A: link Mở Google Sheet đúng', (await A.ev(`$card().querySelector('a[target=_blank]').href`)) === `https://docs.google.com/spreadsheets/d/${sheetId1}/edit`)
  await A.step(`window.scrollTo(0, 0); $card().scrollIntoView({ block: 'start' })`, 300)
  await A.shot('g03-connected')

  // ---- Máy B (điện thoại): có sẵn 1 khoản, đăng nhập cùng tài khoản → lấy dữ liệu về ----
  await addTx(B, 30000, 'Đi lại', 'Grab B')
  await settings(B)
  await B.step(`$set('#g-client', '123-test.apps.googleusercontent.com'); $btn('Lưu', $card())`, 1200)
  await B.step(`$btn('Đăng nhập Google & bật đồng bộ', $card())`, 2000)
  check('B: tìm thấy Sheet cũ, không tạo Sheet mới', G.files.size === 1)
  check('B: có cả Phở A và Grab B', JSON.stringify(await txNotes(B)) === JSON.stringify(['Grab B:30000', 'Phở A:45000']), JSON.stringify(await txNotes(B)))
  check('B: toast báo số thay đổi nhận về', (await toast(B)) === 'Đã bật đồng bộ Google Sheet — nhận 1 thay đổi từ Sheet', await toast(B))
  check('Sheet có cả 2 khoản', JSON.stringify(sheetTx()) === JSON.stringify(['Grab B:30000', 'Phở A:45000']), JSON.stringify(sheetTx()))
  check('B: danh mục không bị nhân đôi', (await B.ev(`$db('categories')`)).length === 15)
  await B.step(`window.scrollTo(0, 0); $card().scrollIntoView({ block: 'start' })`, 300)
  await B.shot('g04-phone-connected')

  // ---- A sửa → tự đồng bộ sau vài giây ----
  const w0 = G.writes
  await addTx(A, 25000, 'Ăn uống', 'Bún A')
  await settings(A)
  check('A: vừa sửa → "có thay đổi đang chờ gửi"', (await status(A)).includes('có thay đổi đang chờ gửi'), await status(A))
  const auto = await waitFor(() => sheetTx().includes('Bún A:25000'), 9000)
  check('A: tự đẩy lên Sheet sau ~4 giây', auto && G.writes === w0 + 1, `writes ${w0}→${G.writes}`)
  await sleep(400)
  check('A: hết "đang chờ" sau khi đồng bộ', !(await status(A)).includes('đang chờ'), await status(A))

  // ---- B bấm Đồng bộ ngay → nhận Bún A ----
  await B.step(`$btn('Đồng bộ ngay', $card())`, 1500)
  check('B: Đồng bộ ngay → có Bún A', (await txNotes(B)).includes('Bún A:25000'), JSON.stringify(await txNotes(B)))
  check('B: toast "Đã đồng bộ — nhận 1 thay đổi từ Sheet"', (await toast(B)) === 'Đã đồng bộ — nhận 1 thay đổi từ Sheet', await toast(B))
  const w1 = G.writes
  await B.step(`$btn('Đồng bộ ngay', $card())`, 1200)
  check('Không có gì mới → không ghi lại Sheet', G.writes === w1 && (await toast(B)) === 'Đã đồng bộ', `${w1}→${G.writes} ${await toast(B)}`)

  // ---- B xóa Grab B → A cũng mất ----
  await deleteTx(B, 'Grab B')
  await waitFor(() => !sheetTx().includes('Grab B:30000'), 9000)
  check('B xóa → Sheet mất Grab B, tab _xoa có dấu xóa', !sheetTx().includes('Grab B:30000') && f1.tabs.get('_xoa').values.length === 2, JSON.stringify(sheetTx()))
  await settings(A)
  await A.step(`$btn('Đồng bộ ngay', $card())`, 1500)
  check('A: Grab B bị xóa theo', JSON.stringify(await txNotes(A)) === JSON.stringify(['Bún A:25000', 'Phở A:45000']), JSON.stringify(await txNotes(A)))

  // ---- B xóa Bún A, lệnh xóa đã lên Sheet, rồi mới bấm Hoàn tác ----
  await addTx(A, 12000, 'Ăn uống', 'Chè A')
  await waitFor(() => sheetTx().includes('Chè A:12000'), 9000)
  await deleteTx(B, 'Bún A')
  const goneFromSheet = await waitFor(() => !sheetTx().includes('Bún A:25000'), 7000)
  await sleep(300)
  // Lượt đồng bộ này cũng nhận Chè A từ A: thông báo "Đã nhận…" không được chen mất nút Hoàn tác
  check('B xóa Bún A, đã đồng bộ và nhận khoản mới của A: vẫn còn nút Hoàn tác', goneFromSheet && (await txNotes(B)).includes('Chè A:12000') && (await toast(B)).includes('Hoàn tác'), `${await toast(B)} ${JSON.stringify(await txNotes(B))}`)
  await B.step(`document.querySelector('.toast-action').click()`, 500)
  check('B hoàn tác → Bún A trở lại Sheet, hết dấu xóa', (await waitFor(() => sheetTx().includes('Bún A:25000'), 9000)) && !JSON.stringify(f1.tabs.get('_xoa').values).includes((await B.ev(`$db('transactions')`)).find((t) => t.note === 'Bún A').uid), JSON.stringify(sheetTx()))
  await settings(A)
  await A.step(`$btn('Đồng bộ ngay', $card())`, 1500)
  check('A đồng bộ → vẫn còn Bún A', (await txNotes(A)).includes('Bún A:25000'), JSON.stringify(await txNotes(A)))
  await deleteTx(A, 'Chè A')
  await waitFor(() => !sheetTx().includes('Chè A:12000'), 9000)
  await settings(A)

  // ---- Sửa tay trên Sheet: cột dễ đọc bị bỏ qua; cột _json hỏng → báo lỗi, không ghi đè ----
  f1.tabs.get('Giao dịch').values[1][6] = 'SỬA TAY'
  await A.step(`$btn('Đồng bộ ngay', $card())`, 1200)
  check('Sửa tay cột Ghi chú trên Sheet → app bỏ qua', JSON.stringify(await txNotes(A)) === JSON.stringify(['Bún A:25000', 'Phở A:45000']))
  const savedRow = [...f1.tabs.get('Giao dịch').values[1]]
  f1.tabs.get('Giao dịch').values[1][9] = '{hỏng'
  const w2 = G.writes
  await A.step(`$btn('Đồng bộ ngay', $card())`, 1200)
  check('Cột _json hỏng → báo lỗi rõ dòng, không ghi đè Sheet', (await status(A)).includes('dòng 2') && (await status(A)).includes('bị sửa hỏng') && G.writes === w2, await status(A))
  await A.step(`location.hash = '#/'`, 600)
  check('Tổng quan: thanh báo lỗi + nút Thử lại', (await A.ev(`$text('.banner-warn')`)).includes('Chưa đồng bộ được Google Sheet') && (await A.ev(`$has('Thử lại')`)))
  await A.shot('g05-error-banner')
  f1.tabs.get('Giao dịch').values[1] = savedRow
  await A.step(`$btn('Thử lại')`, 1500)
  check('Thử lại sau khi sửa → hết lỗi', !(await A.ev(`!!document.querySelector('.banner-warn')`)))

  // ---- Lỗi máy chủ / mất mạng ----
  G.fail500 = true
  await settings(A)
  await A.step(`$btn('Đồng bộ ngay', $card())`, 1200)
  check('Google lỗi 500 → hiện lỗi', (await status(A)).includes('Google API lỗi 500'), await status(A))
  G.fail500 = false
  G.offline = true
  await A.step(`$btn('Đồng bộ ngay', $card())`, 1200)
  const offlineStatus = await status(A)
  G.offline = false
  check('Mất mạng → "kiểm tra mạng"', offlineStatus.includes('kiểm tra mạng'), offlineStatus)
  await A.step(`window.dispatchEvent(new Event('online'))`, 1500)
  check('Có mạng lại → tự đồng bộ lại, hết lỗi', /Đã đồng bộ lúc/.test(await status(A)), await status(A))

  // ---- Mất mạng đúng lúc đang ghi: Sheet phải giữ nguyên, không bị trống ----
  const beforeDrop = JSON.stringify([...f1.tabs])
  G.dropWrite = true
  await addTx(A, 20000, 'Ăn uống', 'Kem A')
  await sleep(5500)
  await settings(A)
  check('Đứt mạng lúc đang ghi → Sheet giữ nguyên bản cũ, app báo lỗi', JSON.stringify([...f1.tabs]) === beforeDrop && sheetTx().length === 2 && (await status(A)).includes('Chưa đồng bộ được'), `${await status(A)} ${JSON.stringify(sheetTx())}`)
  G.dropWrite = false
  await A.step(`$btn('Đồng bộ ngay', $card())`, 1500)
  check('Có mạng lại → khoản vừa ghi được gửi lên', sheetTx().includes('Kem A:20000'), JSON.stringify(sheetTx()))
  await deleteTx(A, 'Kem A')
  await waitFor(() => !sheetTx().includes('Kem A:20000'), 9000)

  // ---- Sheet do bản app mới hơn ghi: máy cũ phải ngừng, không ghi đè ----
  const fmt = f1.tabs.get('_meta').values.find((r) => r[0] === 'format')
  fmt[1]++
  const w4 = G.writes
  const localBefore = JSON.stringify(await txNotes(A))
  await settings(A)
  await A.step(`$btn('Đồng bộ ngay', $card())`, 1200)
  check('Sheet do bản app mới hơn ghi → nhắc cập nhật app, không ghi đè, dữ liệu máy còn nguyên', (await status(A)).includes('bản app mới hơn') && G.writes === w4 && JSON.stringify(await txNotes(A)) === localBefore, await status(A))
  await A.shot('g09-newer-version')
  fmt[1]--
  await A.step(`$btn('Đồng bộ ngay', $card())`, 1200)

  // ---- Hết phiên đăng nhập (401) ----
  G.rejectAll = true
  await addTx(A, 15000, 'Ăn uống', 'Trà A')
  await sleep(5500)
  await settings(A)
  check('401 → trạng thái cần đăng nhập lại, có nút Đăng nhập Google', (await status(A)).includes('đăng nhập lại') && (await A.ev(`$has('Đăng nhập Google', $card())`)), await status(A))
  check('Token hết hạn bị xóa khỏi máy', (await A.ev(`localStorage.getItem('sct:gtoken')`)) === null)
  G.rejectAll = false
  await A.step(`location.hash = '#/'`, 600)
  check('Tổng quan: nhắc đăng nhập + "gửi thay đổi của máy này lên"', (await A.ev(`$text('.banner')`)).includes('Đăng nhập Google để lấy dữ liệu mới từ Sheet và gửi thay đổi'), await A.ev(`$text('.banner')`))
  await A.shot('g06-login-banner')
  await A.step(`$btn('Đăng nhập')`, 2000)
  check('Đăng nhập lại từ thanh nhắc → đẩy Trà A lên, thanh nhắc biến mất', sheetTx().includes('Trà A:15000') && !(await A.ev(`!!document.querySelector('.banner')`)), JSON.stringify(sheetTx()))

  // ---- Mở lại app khi token hết hạn → nhắc đăng nhập; còn hạn → tự đồng bộ khi mở ----
  await addTx(B, 99000, 'Đi lại', 'Taxi B')
  await waitFor(() => sheetTx().includes('Taxi B:99000'), 9000)
  await A.ev(`(() => { const t = JSON.parse(localStorage.getItem('sct:gtoken')); t.exp = Date.now() - 1000; localStorage.setItem('sct:gtoken', JSON.stringify(t)) })()`)
  await A.reload()
  check('Mở app, token hết hạn → nhắc đăng nhập, chưa có Taxi B', (await A.ev(`$text('.banner')`)).includes('Đăng nhập Google') && !(await txNotes(A)).includes('Taxi B:99000'))
  await A.step(`$btn('Đăng nhập')`, 2000)
  check('Đăng nhập → lấy Taxi B về', (await txNotes(A)).includes('Taxi B:99000'))
  await addTx(B, 12000, 'Đi lại', 'Xe ôm B')
  await waitFor(() => sheetTx().includes('Xe ôm B:12000'), 9000)
  await A.reload()
  await sleep(1500)
  check('Mở app, token còn hạn → tự lấy dữ liệu mới, không cần bấm gì', (await txNotes(A)).includes('Xe ôm B:12000') && !(await A.ev(`!!document.querySelector('.banner')`)))

  // ---- Sheet bị xóa trên Drive → tạo lại từ dữ liệu máy ----
  G.files.delete(sheetId1)
  await settings(A)
  await A.step(`$btn('Đồng bộ ngay', $card())`, 2000)
  const newId = [...G.files.keys()][0]
  check('Sheet bị xóa → tạo Sheet mới đủ dữ liệu', G.files.size === 1 && newId !== sheetId1 && sheetTx(newId).length === 5 && /Đã đồng bộ/.test(await status(A)), `${newId} ${JSON.stringify(sheetTx(newId))} ${await status(A)}`)
  await settings(B)
  await B.step(`$btn('Đồng bộ ngay', $card())`, 2000)
  check('B: tự tìm Sheet mới', (await B.ev(`$card().querySelector('a[target=_blank]').href`)).endsWith(`/${newId}/edit`) && G.files.size === 1)
  check('2 máy giống nhau', JSON.stringify(await txNotes(A)) === JSON.stringify(await txNotes(B)), `${JSON.stringify(await txNotes(A))} vs ${JSON.stringify(await txNotes(B))}`)

  // ---- Tắt đồng bộ trên B ----
  await B.step(`$btn('Tắt đồng bộ trên máy này', $card())`, 600)
  check('B: tắt → thu hồi token, về nút đăng nhập, dữ liệu còn nguyên', !!(await B.ev(`window.__revoked`)) && (await B.ev(`$has('Đăng nhập Google & bật đồng bộ', $card())`)) && (await txNotes(B)).length === 5)
  const w3 = G.writes
  await addTx(B, 1000, 'Đi lại', 'Sau khi tắt')
  await sleep(5000)
  check('B: đã tắt → không gửi gì lên Sheet', G.writes === w3)

  // ---- Xóa toàn bộ dữ liệu trên A khi đang đồng bộ ----
  await settings(A)
  await A.ev(`window.__confirms = []; window.confirm = (m) => { window.__confirms.push(m); return true }`)
  await A.ev(`$btn('Xóa toàn bộ dữ liệu')`)
  await sleep(3000)
  await A.ev(HELPERS)
  await settings(A)
  check('Xóa toàn bộ → tắt đồng bộ, không lấy lại dữ liệu từ Sheet', (await txNotes(A)).length === 0 && (await A.ev(`$has('Đăng nhập Google & bật đồng bộ', $card())`)) && sheetTx(newId).length === 5, JSON.stringify(await txNotes(A)))

  // ---- Ảnh: giao diện tối ----
  await settings(B)
  await B.step(`$btn('Đăng nhập Google & bật đồng bộ', $card())`, 2000)
  await B.ev(`localStorage.setItem('sct:theme', 'dark')`)
  await B.reload()
  await settings(B)
  await B.ev(`$card().scrollIntoView({ block: 'center' })`)
  await sleep(300)
  await B.shot('g07-phone-dark-connected')
  await B.ev(`localStorage.setItem('sct:theme', 'light')`)
  await B.reload()
  await settings(B)
  await B.ev(`$card().scrollIntoView({ block: 'center' })`)
  await sleep(300)
  await B.shot('g08-phone-light-connected')
} catch (err) {
  results.push('FAIL  lỗi kịch bản: ' + (err.stack ?? err))
} finally {
  results.push(`INFO  preflight CORS bị chặn bắt: ${G.log.filter((l) => l.startsWith('PREFLIGHT')).length}; tổng request Google giả: ${G.log.length}`)
  A?.close()
  B?.close()
}
const fails = results.filter((r) => r.startsWith('FAIL')).length
console.log(results.join('\n'))
console.log(`\n${results.filter((r) => r.startsWith('PASS')).length} PASS, ${fails} FAIL`)
console.log(problems.length ? 'PROBLEMS:\n' + [...new Set(problems)].join('\n') : 'No console errors')
