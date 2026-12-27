const vnd = new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND', maximumFractionDigits: 0 })
const int = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 0 })
const oneDecimal = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 1 })
const weekday = new Intl.DateTimeFormat('vi-VN', { weekday: 'long' })

/** 1250000 -> "1.250.000 ₫" */
export const formatVND = (n: number) => vnd.format(Math.round(n))
/** Có dấu: "+500.000 ₫" / "−300.000 ₫" / "0 ₫" */
export const formatSignedVND = (n: number) => (n > 0 ? '+' : n < 0 ? '−' : '') + formatVND(Math.abs(n))

/** 1250000 -> "1.250.000" */
export const formatNumber = (n: number) => int.format(Math.round(n))

/** Rút gọn cho trục biểu đồ: 1500000 -> "1,5 tr" */
export function formatCompact(n: number): string {
  const abs = Math.abs(n)
  const sign = n < 0 ? '-' : ''
  if (abs >= 1e9) return `${sign}${oneDecimal.format(abs / 1e9)} tỷ`
  if (abs >= 1e6) return `${sign}${oneDecimal.format(abs / 1e6)} tr`
  if (abs >= 1e3) return `${sign}${oneDecimal.format(abs / 1e3)}k`
  return `${sign}${abs}`
}

/** Chỉ giữ chữ số, tối đa 13 chữ số (< 10.000 tỷ) để an toàn với Number. */
export function parseAmount(input: string): number {
  const digits = input.replace(/\D/g, '').replace(/^0+/, '').slice(0, 13)
  return digits ? Number(digits) : 0
}

/** Bỏ dấu tiếng Việt + chữ thường: "Phở Bò" -> "pho bo" */
export const fold = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replaceAll('đ', 'd')

const UNITS: Record<string, number> = { k: 1e3, n: 1e3, ng: 1e3, nghin: 1e3, ngan: 1e3, tr: 1e6, trieu: 1e6, m: 1e6, ty: 1e9, ti: 1e9 }
const AMOUNT_RE = new RegExp(`^([\\d.,]+)(?:(${Object.keys(UNITS).sort((a, b) => b.length - a.length).join('|')})(\\d{0,3}))?$`)
const MAX_AMOUNT = 1e13

/**
 * Đọc số tiền gõ tay, kể cả gõ tắt: "50k", "1,5tr", "1tr5", "2 tỷ", "50.000đ", "50,000 VND".
 * null = không chắc là bao nhiêu (VD "1,5" chưa có đơn vị): thà báo còn hơn đoán sai.
 */
export function readAmount(input: string): number | null {
  const s = fold(input)
    .replace(/[\s₫]/g, '')
    .replace(/^[+\-−]/, '')
    .replace(/(vnd|dong|d)$/, '')
  if (!s) return 0
  const m = AMOUNT_RE.exec(s)
  if (!m) return null
  const [, num, unit, tail] = m
  let n: number
  if (/^\d+$/.test(num)) n = Number(num)
  else if (/^\d{1,3}(\.\d{3})+$/.test(num)) n = Number(num.replaceAll('.', ''))
  else if (!unit) {
    if (!/^\d{1,3}(,\d{3})+$/.test(num)) return null
    n = Number(num.replaceAll(',', ''))
  } else if (tail) return null // "1,5tr5"
  else if (/^(\d+|\d{1,3}(\.\d{3})+),\d+$/.test(num)) n = Number(num.replaceAll('.', '').replace(',', '.'))
  else if (/^\d+\.\d+$/.test(num)) n = Number(num)
  else return null
  if (unit) n = (n + (tail ? Number(`0.${tail}`) : 0)) * UNITS[unit]
  n = Math.round(n)
  return n < MAX_AMOUNT ? n : null
}

// ---- Ngày tháng: luôn dùng giờ địa phương, không dùng toISOString() (lệch UTC) ----

const pad = (n: number) => String(n).padStart(2, '0')

export function toISODate(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

export function parseISODate(iso: string): Date {
  const [y, m, d] = iso.split('-').map(Number)
  return new Date(y, m - 1, d)
}

export const todayISO = () => toISODate(new Date())
export const monthOf = (isoDate: string) => isoDate.slice(0, 7)
export const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/
export const currentMonth = () => monthOf(todayISO())

export function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split('-').map(Number)
  const d = new Date(y, m - 1 + delta, 1)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`
}

/** "2026-12" -> "Tháng 12/2026" */
export function monthLabel(month: string): string {
  const [y, m] = month.split('-')
  return `Tháng ${Number(m)}/${y}`
}

/** "2026-12" -> "T12" */
export const shortMonthLabel = (month: string) => `T${Number(month.slice(5, 7))}`

/** "2026-12-22" -> "22/12" */
export const shortDate = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`

/** "20/12 – 23/12/2026" | "20/12/2026" | "" */
export function dateRangeLabel(from?: string, to?: string): string {
  if (!from || !to) return ''
  if (from === to) return `${shortDate(from)}/${from.slice(0, 4)}`
  const sameYear = from.slice(0, 4) === to.slice(0, 4)
  return `${shortDate(from)}${sameYear ? '' : `/${from.slice(0, 4)}`} – ${shortDate(to)}/${to.slice(0, 4)}`
}

/** "Hôm nay" | "Hôm qua" | "Thứ Hai, 21/12" */
export function dayLabel(iso: string, today = todayISO()): string {
  if (iso === today) return 'Hôm nay'
  const y = parseISODate(today)
  y.setDate(y.getDate() - 1)
  if (iso === toISODate(y)) return 'Hôm qua'
  const d = parseISODate(iso)
  const wd = weekday.format(d)
  return `${wd.charAt(0).toUpperCase()}${wd.slice(1)}, ${pad(d.getDate())}/${pad(d.getMonth() + 1)}`
}

/** "Hôm nay, 25/12/2026" | "Thứ Hai, 21/12/2026" */
export function fullDayLabel(iso: string, today = todayISO()): string {
  const day = dayLabel(iso, today)
  return day.includes(',') ? `${day}/${iso.slice(0, 4)}` : `${day}, ${shortDate(iso)}/${iso.slice(0, 4)}`
}

/** Tên cột của lịch, tuần bắt đầu từ thứ Hai */
export const WEEKDAYS = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN']

/** Các ô của lịch tháng: null = ô trống trước ngày 1 */
export function monthGrid(month: string): (string | null)[] {
  const [y, m] = month.split('-').map(Number)
  const lead = (new Date(y, m - 1, 1).getDay() + 6) % 7
  const days = new Date(y, m, 0).getDate()
  return [...Array<null>(lead).fill(null), ...Array.from({ length: days }, (_, i) => `${month}-${pad(i + 1)}`)]
}
