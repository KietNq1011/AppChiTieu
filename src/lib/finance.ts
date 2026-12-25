import type { Budget, CategoryKind, Transaction, Wallet } from '../db'
import { amountAt } from './amounts'
import { monthOf, shiftMonth } from './format'

export interface Totals {
  income: number
  expense: number
}

/** Số dư từng ví = số dư ban đầu + thu − chi − chuyển đi + chuyển đến. */
export function walletBalances(wallets: Wallet[], txs: Transaction[]): Map<number, number> {
  const balances = new Map<number, number>()
  for (const w of wallets) balances.set(w.id, w.initialBalance)
  const add = (id: number | undefined, delta: number) => {
    if (id == null) return
    const cur = balances.get(id)
    if (cur != null) balances.set(id, cur + delta)
  }
  for (const t of txs) {
    if (t.kind === 'income') add(t.walletId, t.amount)
    else if (t.kind === 'expense') add(t.walletId, -t.amount)
    else {
      add(t.walletId, -t.amount)
      add(t.toWalletId, t.amount)
    }
  }
  return balances
}

export const inMonth = (txs: Transaction[], month: string) => txs.filter((t) => t.date.startsWith(`${month}-`))

/** Tổng thu/chi. Chuyển tiền giữa ví không tính là thu hay chi. */
export function totals(txs: Transaction[]): Totals {
  let income = 0
  let expense = 0
  for (const t of txs) {
    if (t.kind === 'income') income += t.amount
    else if (t.kind === 'expense') expense += t.amount
  }
  return { income, expense }
}

export interface CategoryTotal {
  categoryId: number
  total: number
}

/** Tổng theo danh mục, lớn nhất trước. */
export function totalsByCategory(txs: Transaction[], kind: CategoryKind): CategoryTotal[] {
  const map = new Map<number, number>()
  for (const t of txs) {
    if (t.kind !== kind || t.categoryId == null) continue
    map.set(t.categoryId, (map.get(t.categoryId) ?? 0) + t.amount)
  }
  return [...map].map(([categoryId, total]) => ({ categoryId, total })).sort((a, b) => b.total - a.total)
}

export interface MonthPoint extends Totals {
  month: string
}

/** `count` tháng liên tiếp, kết thúc ở `endMonth` (tăng dần theo thời gian). */
export function monthlySeries(txs: Transaction[], endMonth: string, count: number): MonthPoint[] {
  const points: MonthPoint[] = []
  const index = new Map<string, MonthPoint>()
  for (let i = count - 1; i >= 0; i--) {
    const p = { month: shiftMonth(endMonth, -i), income: 0, expense: 0 }
    points.push(p)
    index.set(p.month, p)
  }
  for (const t of txs) {
    const p = index.get(t.date.slice(0, 7))
    if (!p) continue
    if (t.kind === 'income') p.income += t.amount
    else if (t.kind === 'expense') p.expense += t.amount
  }
  return points
}

export type BudgetLevel = 'ok' | 'warn' | 'over'
export const BUDGET_WARN_RATIO = 0.8

/** `limit` có thể ≤ 0 khi kết chuyển phần vượt của tháng trước: âm = đã vượt sẵn. */
export function budgetLevel(spent: number, limit: number): BudgetLevel {
  if (spent > limit || limit < 0) return 'over'
  if (limit === 0) return 'ok'
  if (spent >= limit * BUDGET_WARN_RATIO) return 'warn'
  return 'ok'
}

/**
 * Số dư đầu kỳ của hạn mức có bật kết chuyển: cộng dồn (hạn mức − đã chi) của các tháng
 * từ `carryFrom` đến hết tháng trước `month`, mỗi tháng theo hạn mức của tháng đó. Dương = còn dư, âm = tiêu vượt. Không bật = 0.
 */
export function budgetCarryIn(budget: Budget, month: string, txs: Transaction[]): number {
  const from = budget.carryFrom
  if (!budget.carryOver || !from || month <= from) return 0
  const spent = new Map<string, number>()
  for (const t of txs) {
    if (t.kind !== 'expense' || t.categoryId !== budget.categoryId) continue
    const m = monthOf(t.date)
    if (m >= from && m < month) spent.set(m, (spent.get(m) ?? 0) + t.amount)
  }
  let balance = 0
  for (let m = from; m < month; m = shiftMonth(m, 1)) balance += amountAt(budget, m) - (spent.get(m) ?? 0)
  return balance
}

/** Hạn mức khả dụng của tháng = hạn mức + số dư đầu kỳ (kết chuyển). */
export interface BudgetMonth {
  carryIn: number
  available: number
  spent: number
  level: BudgetLevel
}

export function budgetMonth(budget: Budget, month: string, txs: Transaction[]): BudgetMonth {
  const carryIn = budgetCarryIn(budget, month, txs)
  const available = amountAt(budget, month) + carryIn
  let spent = 0
  for (const t of txs) if (t.kind === 'expense' && t.categoryId === budget.categoryId && monthOf(t.date) === month) spent += t.amount
  return { carryIn, available, spent, level: budgetLevel(spent, available) }
}

/** Tháng sớm nhất cần tải giao dịch để tính kết chuyển cho tháng `month`. */
export function carryLoadFrom(carryFroms: (string | undefined)[], month: string): string {
  return carryFroms.reduce<string>((min, f) => (f && f < min ? f : min), month)
}

/** Mới nhất trước: theo ngày, rồi theo thời điểm tạo. */
export function sortNewestFirst(txs: Transaction[]): Transaction[] {
  return [...txs].sort((a, b) => (a.date === b.date ? b.createdAt - a.createdAt : a.date < b.date ? 1 : -1))
}

/** Thang chia "đẹp" cho trục Y: niceScale(4_300_000) -> max 5tr, bước 1tr...  */
export function niceScale(maxValue: number, tickCount = 4): { max: number; ticks: number[] } {
  if (!(maxValue > 0)) return { max: 1, ticks: [0] }
  const raw = maxValue / tickCount
  const mag = 10 ** Math.floor(Math.log10(raw))
  const norm = raw / mag
  const step = (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 2.5 ? 2.5 : norm <= 5 ? 5 : 10) * mag
  const max = Math.ceil(maxValue / step) * step
  const ticks: number[] = []
  for (let v = 0; v <= max + step / 2; v += step) ticks.push(v)
  return { max, ticks }
}
