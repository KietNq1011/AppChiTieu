// E2E: những chỗ iPhone chạy khác (nhận diện bằng user agent). Vẫn là Chrome nên không thay được việc thử trên máy thật.
import { spawn } from 'node:child_process'
import { fixClock } from './clock.mjs'
import { mkdir, writeFile } from 'node:fs/promises'
import { setTimeout as sleep } from 'node:timers/promises'

const [, , chromePath, outDir, url] = process.argv
await mkdir(outDir, { recursive: true })
const port = 9343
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
  window.$date = () => document.querySelector('#tx-date')
  window.$day = (label) => document.querySelector('.cal-day[aria-label="' + label + '"]')
  window.$set = (sel, v) => { const el = document.querySelector(sel); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, v); el.dispatchEvent(new Event('input', { bubbles: true })) }
  window.$txs = () => new Promise(r => { const q = indexedDB.open('so-chi-tieu'); q.onsuccess = () => { const d = q.result; const g = d.transaction('transactions').objectStore('transactions').getAll(); g.onsuccess = () => { r(g.result); d.close() } } })
  // Chữ có tràn khỏi ô của nó, hoặc 2 ô có đè lên nhau không
  window.$overlap = () => {
    const els = [...document.querySelectorAll('.cal-head, .cal-day')]
    const text = (el) => { const r = document.createRange(); r.selectNodeContents(el); return r.getBoundingClientRect() }
    const out = els.filter(el => { const a = text(el), b = el.getBoundingClientRect(); return a.left < b.left - 0.5 || a.right > b.right + 0.5 }).map(el => el.textContent)
    for (let i = 1; i < els.length; i++) { const a = els[i - 1].getBoundingClientRect(), b = els[i].getBoundingClientRect(); if (a.top === b.top && a.right > b.left + 0.5) out.push(els[i - 1].textContent + '|' + els[i].textContent) }
    const body = document.querySelector('.sheet-body')
    if (body.scrollWidth > body.clientWidth) out.push('tràn ngang')
    return out
  }
`
const size = (width) => send('Emulation.setDeviceMetricsOverride', { width, height: 844, deviceScaleFactor: 2, mobile: true })

try {
  await send('Page.enable'); await send('Runtime.enable')
  await fixClock(send) // hôm nay = 24/12/2026
  await send('Emulation.setUserAgentOverride', { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1' })
  await size(390)
  await send('Page.navigate', { url })
  await sleep(2000)
  await ev(HELPERS)

  await step(`document.querySelector('.fab').click()`, 500)
  check('Không dùng ô ngày gốc của iPhone', await ev(`!document.querySelector('input[type=date]') && $date().tagName === 'BUTTON'`))
  check('Ô Ngày ghi "Hôm nay, 24/12/2026"', (await ev(`$date().innerText.trim()`)) === 'Hôm nay, 24/12/2026', await ev(`$date().innerText`))

  await step(`$date().click()`)
  check('Lịch có đủ cột T2 … CN', (await ev(`[...document.querySelectorAll('.cal-head')].map(e => e.textContent).join(' ')`)) === 'T2 T3 T4 T5 T6 T7 CN')
  check('Ngày 24/12 đang chọn và nằm ở cột T5', await ev(`(() => { const d = $day('Hôm nay, 24/12/2026'), h = [...document.querySelectorAll('.cal-head')].find(e => e.textContent === 'T5'); return d.getAttribute('aria-pressed') === 'true' && Math.abs(d.getBoundingClientRect().left - h.getBoundingClientRect().left) < 1 })()`))
  const box = () => ev(`(() => { const r = document.querySelector('.cal').getBoundingClientRect(); return { top: r.top, bottom: r.bottom, h: document.querySelector('.sheet .form-actions').getBoundingClientRect().top } })()`)
  const fits = (b) => b.top >= 0 && b.bottom <= b.h
  const dec = await box()
  check('Lịch hiện trọn trong màn hình, không bị nút Lưu che', fits(dec), JSON.stringify(dec))
  await shot('i01-calendar')
  for (const w of [390, 375, 320]) {
    await size(w); await sleep(200)
    const bad = await ev(`$overlap()`)
    check(`Rộng ${w}px: chữ không đè nhau, không tràn`, bad.length === 0, bad.join(', '))
  }
  await size(390)

  await step(`document.querySelector('.cal [aria-label="Tháng trước"]').click()`)
  const nov = await box() // tháng 11/2026 cần 6 hàng, tháng 12 chỉ 5
  check('Sang tháng 6 hàng: lịch vẫn trọn màn hình, không nhảy', fits(nov) && nov.top === dec.top && nov.bottom === dec.bottom, JSON.stringify([dec, nov]))
  await step(`$day('Thứ Hai, 30/11/2026').click()`)
  check('Chọn 30/11: lịch đóng, ô ghi "Thứ Hai, 30/11/2026"', await ev(`!document.querySelector('.cal') && $date().innerText.trim() === 'Thứ Hai, 30/11/2026'`), await ev(`$date().innerText`))
  check('Chọn ngày không tự gửi form', (await ev(`$txs()`)).length === 0 && (await ev(`!!document.querySelector('.sheet')`)))
  await step(`$date().click()`)
  check('Mở lại thì lịch ở đúng tháng đã chọn', (await ev(`document.querySelector('.cal .month-label').innerText`)).includes('Tháng 11/2026'))
  await step(`$date().click()`)

  await step(`$set('#tx-amount', '45000'); [...document.querySelectorAll('.sheet .cat-btn')][0].click()`)
  await step(`[...document.querySelectorAll('.sheet button')].find(b => b.textContent.trim() === 'Lưu').click()`, 700)
  const txs = await ev(`$txs()`)
  check('Lưu đúng ngày đã chọn', txs.length === 1 && txs[0].date === '2026-11-30', JSON.stringify(txs))

  await ev(`localStorage.setItem('sct:theme', 'dark')`)
  await send('Page.reload'); await sleep(1500)
  await ev(HELPERS)
  await step(`document.querySelector('.fab').click()`, 500)
  await step(`$date().click()`)
  await shot('i02-calendar-dark')
} catch (err) {
  results.push('ERROR  ' + err.message)
} finally {
  console.log(results.join('\n'))
  console.log(problems.length ? 'PROBLEMS:\n' + problems.join('\n') : 'No console errors/warnings')
  ws.close(); proc.kill()
}
