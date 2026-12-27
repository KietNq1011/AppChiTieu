// Chạy các bài kiểm tra trên trình duyệt thật (Chrome ẩn, điều khiển qua CDP).
//   npm run test:e2e                  chạy tất cả
//   npm run test:e2e -- google-sheet  chạy 1 bài
// Tự mở server riêng ở cổng 5199 và dùng profile Chrome tạm, không đụng tới dữ liệu thật.
// Google là bản giả chạy trong Node: không có request nào tới Google thật.
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'

const ALL = ['trip', 'bills', 'carry', 'iphone', 'layout', 'undo', 'category', 'everyday', 'backup', 'file-sync', 'google-sheet']
const picked = process.argv.slice(2)
const unknown = picked.filter((n) => !ALL.includes(n))
if (unknown.length) {
  console.error(`Không có bài: ${unknown.join(', ')}. Chọn trong: ${ALL.join(', ')}`)
  process.exit(1)
}
const chrome = [
  process.env.CHROME_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
].find((p) => p && existsSync(p))
if (!chrome) {
  console.error('Không tìm thấy Chrome. Đặt biến môi trường CHROME_PATH.')
  process.exit(1)
}

// Bài google-sheet kiểm tra cả màn nhập Client ID nên bỏ qua Client ID trong .env.local
process.env.VITE_GOOGLE_CLIENT_ID = ''
const root = fileURLToPath(new URL('..', import.meta.url))
const server = await createServer({ root, server: { port: 5199, strictPort: true }, logLevel: 'error' })
await server.listen()

// Mỗi bài dùng cổng Chrome + profile riêng nên chạy song song được; giới hạn để không làm nặng máy
const PARALLEL = 3
const queue = [...(picked.length ? picked : ALL)].sort((a, b) => (b === 'google-sheet') - (a === 'google-sheet')) // bài lâu nhất chạy trước
let failed = 0

async function runOne(name) {
  const out = await mkdtemp(join(tmpdir(), `so-chi-tieu-${name}-`))
  const text = await new Promise((resolve) => {
    const p = spawn(process.execPath, [join(root, 'e2e', `${name}.mjs`), chrome, out, 'http://localhost:5199/'], { stdio: ['ignore', 'pipe', 'inherit'] })
    let s = ''
    p.stdout.on('data', (d) => (s += d))
    p.on('close', (code) => resolve(code ? `${s}\nERROR  thoát với mã ${code}` : s))
  })
  const lines = text.split('\n')
  const pass = lines.filter((l) => l.startsWith('PASS')).length
  const at = lines.findIndex((l) => l.startsWith('PROBLEMS'))
  const bad = [...lines.filter((l) => /^(FAIL|ERROR)/.test(l)), ...(at < 0 ? [] : lines.slice(at).filter(Boolean))]
  const ok = pass > 0 && !bad.length
  console.log(`${ok ? '✓' : '✗'} ${name}: ${pass} qua${ok ? '' : `, ${bad.length} lỗi\n  ${bad.join('\n  ')}\n  Ảnh chụp: ${out}`}`)
  if (ok) await rm(out, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }).catch(() => {})
  else failed++
}
await Promise.all(
  Array.from({ length: PARALLEL }, async () => {
    for (let name = queue.shift(); name; name = queue.shift()) await runOne(name)
  }),
)
await server.close()
process.exit(failed ? 1 : 0)
