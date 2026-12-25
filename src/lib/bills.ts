/** Chi phí cố định hằng tháng — hàm thuần, dễ test. */
import type { Bill, Transaction } from '../db'
import { amountAt } from './amounts'
import { totals } from './finance'
import { formatVND, monthOf, parseISODate, shiftMonth, shortDate, todayISO } from './format'

/** Còn ≤ số ngày này tới hạn thì coi là "sắp đến hạn" */
export const DUE_SOON_DAYS = 3

/** carried = tháng đã qua, phần còn thiếu đã chuyển sang tháng sau (chỉ khoản bật kết chuyển) */
export type BillState = 'overdue' | 'dueSoon' | 'upcoming' | 'paid' | 'carried' | 'skipped'

export function daysInMonth(month: string): number {
  const [y, m] = month.split('-').map(Number)
  return new Date(y, m, 0).getDate()
}

/** Ngày đến hạn trong tháng; ngày 31 ở tháng 30 ngày -> ngày 30. */
export function dueDateOf(month: string, dueDay: number): string {
  const d = Math.min(Math.max(1, Math.floor(dueDay)), daysInMonth(month))
  return `${month}-${String(d).padStart(2, '0')}`
}

export function daysBetween(fromISO: string, toISO: string): number {
  return Math.round((parseISODate(toISO).getTime() - parseISODate(fromISO).getTime()) / 86_400_000)
}

export interface BillStatus {
  bill: Bill
  month: string
  state: BillState
  /** Số dự kiến của riêng tháng này (chưa tính kết chuyển, chưa xét bỏ qua) */
  amount: number
  dueDate: string
  /** Âm = đã quá hạn bấy nhiêu ngày */
  daysLeft: number
  /** Đã trả cho tháng này */
  paid: number
  payments: Transaction[]
  /**
   * Phải trả cho tháng này.
   * Không kết chuyển: đã trả thì = số đã trả, chưa trả thì = số dự kiến.
   * Kết chuyển: số dự kiến (0 nếu bỏ qua) + số dư đầu kỳ.
   */
  expected: number
  /** Còn phải trả trong tháng (0 khi đã trả đủ / bỏ qua / đã kết chuyển) */
  remaining: number
  /** Số dư đầu kỳ từ tháng trước: (+) còn thiếu, (−) trả dư. 0 nếu không kết chuyển. */
  carriedIn: number
  /** Phải trả − đã trả: phần (sẽ) chuyển sang tháng sau. 0 nếu không kết chuyển. */
  balance: number
}

/** Tháng bắt đầu tính kết chuyển (không sớm hơn tháng bắt đầu theo dõi) */
export const carryStart = (bill: Bill) => (bill.carryFrom && bill.carryFrom > bill.startMonth ? bill.carryFrom : bill.startMonth)

/**
 * Số dư đầu kỳ của khoản bật kết chuyển: cộng dồn (phải trả − đã trả) từ tháng bắt đầu kết chuyển
 * đến hết tháng trước `month`. Tháng bỏ qua thì không phát sinh thêm nhưng nợ cũ vẫn chuyển tiếp.
 */
export function billCarryIn(bill: Bill, month: string, billTxs: Transaction[]): number {
  if (!bill.carryOver) return 0
  const start = carryStart(bill)
  if (month <= start) return 0
  const paid = new Map<string, number>()
  for (const t of billTxs) {
    if (t.billId !== bill.id || t.kind !== 'expense' || !t.billMonth || t.billMonth < start || t.billMonth >= month) continue
    paid.set(t.billMonth, (paid.get(t.billMonth) ?? 0) + t.amount)
  }
  let balance = 0
  for (let m = start; m < month; m = shiftMonth(m, 1)) balance += (bill.skippedMonths.includes(m) ? 0 : amountAt(bill, m)) - (paid.get(m) ?? 0)
  return balance
}

export function billStatus(bill: Bill, month: string, billTxs: Transaction[], today = todayISO()): BillStatus | null {
  const payments = billTxs.filter((t) => t.billId === bill.id && t.billMonth === month && t.kind === 'expense')
  const applicable = (bill.active && month >= bill.startMonth) || payments.length > 0
  if (!applicable) return null
  const paid = payments.reduce((s, t) => s + t.amount, 0)
  const dueDate = dueDateOf(month, bill.dueDay)
  const daysLeft = daysBetween(today, dueDate)
  const skipped = bill.skippedMonths.includes(month)
  const byDue = (): BillState => (daysLeft < 0 ? 'overdue' : daysLeft <= DUE_SOON_DAYS ? 'dueSoon' : 'upcoming')
  const amount = amountAt(bill, month)
  const base = { bill, month, amount, dueDate, daysLeft, paid, payments }

  // Không kết chuyển: trả bao nhiêu cũng tính là đã trả (hợp với khoản thay đổi như điện, nước)
  if (!bill.carryOver || month < carryStart(bill)) {
    const state: BillState = payments.length ? 'paid' : skipped ? 'skipped' : byDue()
    return {
      ...base,
      state,
      expected: payments.length ? paid : amount,
      remaining: state === 'paid' || state === 'skipped' ? 0 : amount,
      carriedIn: 0,
      balance: 0,
    }
  }

  // Kết chuyển: phải trả đủ; tháng đã qua mà còn thiếu thì chuyển sang tháng sau
  const carriedIn = billCarryIn(bill, month, billTxs)
  const expected = (skipped ? 0 : amount) + carriedIn
  const balance = expected - paid
  let state: BillState
  if (balance <= 0) state = skipped && paid === 0 ? 'skipped' : 'paid'
  else if (month < monthOf(today)) state = 'carried'
  else state = byDue()
  return { ...base, state, expected, remaining: state === 'carried' ? 0 : Math.max(0, balance), carriedIn, balance }
}

const ORDER: Record<BillState, number> = { overdue: 0, dueSoon: 1, upcoming: 2, carried: 3, paid: 4, skipped: 5 }

/** Trạng thái các khoản trong tháng: quá hạn → sắp đến hạn → chưa tới → đã trả → bỏ qua. */
export function monthBills(bills: Bill[], month: string, billTxs: Transaction[], today = todayISO()): BillStatus[] {
  return bills
    .map((b) => billStatus(b, month, billTxs, today))
    .filter((s): s is BillStatus => s !== null)
    .sort((a, b) => ORDER[a.state] - ORDER[b.state] || a.dueDate.localeCompare(b.dueDate) || a.bill.name.localeCompare(b.bill.name, 'vi'))
}

export const isUnpaid = (s: BillStatus) => s.state === 'overdue' || s.state === 'dueSoon' || s.state === 'upcoming'

export interface FixedSummary {
  /** Số khoản cần trả (không tính khoản bỏ qua) */
  count: number
  paidCount: number
  /** Đã trả */
  paid: number
  /** Còn phải trả (dự kiến) */
  due: number
  /** Đã kết chuyển sang tháng sau (tháng đã qua, khoản bật kết chuyển còn thiếu) */
  carried: number
}

export function fixedSummary(statuses: BillStatus[]): FixedSummary {
  const counted = statuses.filter((s) => s.state !== 'skipped')
  return {
    count: counted.length,
    paidCount: counted.filter((s) => s.state === 'paid').length,
    paid: counted.reduce((s, x) => s + x.paid, 0),
    due: counted.filter(isUnpaid).reduce((s, x) => s + x.remaining, 0),
    carried: counted.filter((s) => s.state === 'carried').reduce((s, x) => s + x.balance, 0),
  }
}

/** Chia chi tiêu của tháng (theo ngày giao dịch) thành cố định / linh hoạt. */
export function splitFixedFlexible(monthTxs: Transaction[]): { fixed: number; flexible: number } {
  let fixed = 0
  let flexible = 0
  for (const t of monthTxs) {
    if (t.kind !== 'expense') continue
    if (t.billId != null) fixed += t.amount
    else flexible += t.amount
  }
  return { fixed, flexible }
}

export interface Spendable {
  income: number
  /** Chi cố định đã trả trong tháng (theo ngày trả) */
  fixedPaid: number
  /** Chi cố định còn phải trả của tháng (dự kiến) */
  fixedDue: number
  /** Chi linh hoạt đã tiêu */
  flexible: number
  /** Số dư đầu kỳ kết chuyển từ các tháng trước (0 nếu không kết chuyển) */
  carryIn: number
  /** Còn tiêu được = số dư đầu kỳ + thu − cố định đã trả − cố định còn phải trả − linh hoạt */
  left: number
  /** Chỉ có khi đang xem tháng hiện tại */
  daysRemaining?: number
}

export function spendable(monthTxs: Transaction[], statuses: BillStatus[], month: string, today = todayISO(), carryIn = 0): Spendable {
  const { income } = totals(monthTxs)
  const { fixed: fixedPaid, flexible } = splitFixedFlexible(monthTxs)
  const fixedDue = statuses.filter(isUnpaid).reduce((s, x) => s + x.remaining, 0)
  const left = carryIn + income - fixedPaid - fixedDue - flexible
  const result: Spendable = { income, fixedPaid, fixedDue, flexible, carryIn, left }
  if (monthOf(today) === month) result.daysRemaining = daysInMonth(month) - Number(today.slice(8, 10)) + 1
  return result
}

export interface TodayBudget {
  /** Mức chi linh hoạt của riêng hôm nay = số còn lại đầu ngày chia đều cho các ngày còn lại (kể cả hôm nay) */
  allowance: number
  /** Chi linh hoạt đã ghi hôm nay (không gồm chi cố định) */
  spentToday: number
  /** allowance − spentToday; âm = hôm nay đã tiêu quá mức */
  left: number
  /** Mức mỗi ngày từ ngày mai; undefined = hôm nay là ngày cuối tháng */
  nextPerDay?: number
}

/** "Hôm nay còn tiêu được". null khi không phải tháng hiện tại. */
export function todayBudget(s: Spendable, monthTxs: Transaction[], today = todayISO()): TodayBudget | null {
  if (!s.daysRemaining) return null
  const spentToday = splitFixedFlexible(monthTxs.filter((t) => t.date === today)).flexible
  const allowance = Math.max(0, Math.floor((s.left + spentToday) / s.daysRemaining))
  return {
    allowance,
    spentToday,
    left: allowance - spentToday,
    nextPerDay: s.daysRemaining > 1 ? Math.max(0, Math.floor(s.left / (s.daysRemaining - 1))) : undefined,
  }
}

/** Số gợi ý mỗi ngày: làm tròn xuống nghìn cho dễ đọc */
const roundK = (n: number) => (n >= 1000 ? Math.floor(n / 1000) * 1000 : n)

/** Nhãn + số "hôm nay" để hiển thị; Tổng quan và Thống kê dùng chung nên luôn ra cùng một số. */
export function todayText(day: TodayBudget): { label: string; value: number; next?: string } {
  if (day.left >= 0) return { label: 'Hôm nay còn tiêu được', value: roundK(day.left) }
  return {
    label: 'Hôm nay đã tiêu quá',
    value: -day.left,
    next: day.nextPerDay == null ? undefined : `Từ mai còn khoảng ${formatVND(roundK(day.nextPerDay))} mỗi ngày`,
  }
}

/** Lần trả gần nhất trước tháng `month` (để gợi ý số tiền, VD tiền điện tháng trước). */
export function lastPayment(bill: Bill, billTxs: Transaction[], month: string): Transaction | undefined {
  return billTxs
    .filter((t) => t.billId === bill.id && t.billMonth != null && t.billMonth < month)
    .sort((a, b) => (a.billMonth === b.billMonth ? b.createdAt - a.createdAt : a.billMonth! < b.billMonth! ? 1 : -1))[0]
}

/**
 * Khoản chi đã ghi tay có thể chính là lần trả này -> gợi ý "gắn" thay vì ghi thêm (tránh tính 2 lần).
 * Điều kiện: chi thường (không thuộc khoản cố định / chuyến đi khác), ngày trong tháng trước..tháng sau,
 * cùng danh mục hoặc số tiền lệch ≤ 10%. Cùng danh mục trước, rồi gần ngày đến hạn nhất.
 */
export function linkCandidates(bill: Bill, month: string, txs: Transaction[], limit = 3): Transaction[] {
  const from = `${shiftMonth(month, -1)}-01`
  const to = `${shiftMonth(month, 1)}-31`
  const due = dueDateOf(month, bill.dueDay)
  const amount = amountAt(bill, month)
  const sameCat = (t: Transaction) => t.categoryId === bill.categoryId
  return txs
    .filter(
      (t) =>
        t.kind === 'expense' &&
        t.billId == null &&
        t.tripId == null &&
        t.date >= from &&
        t.date <= to &&
        (sameCat(t) || Math.abs(t.amount - amount) <= amount * 0.1),
    )
    .sort(
      (a, b) =>
        Number(sameCat(b)) - Number(sameCat(a)) ||
        Math.abs(daysBetween(a.date, due)) - Math.abs(daysBetween(b.date, due)) ||
        b.createdAt - a.createdAt,
    )
    .slice(0, limit)
}

/** Trạng thái `count` tháng gần nhất tính đến `month` (mới nhất trước), bỏ các tháng không áp dụng. */
export function billHistory(bill: Bill, month: string, billTxs: Transaction[], count = 6, today = todayISO()): BillStatus[] {
  const out: BillStatus[] = []
  for (let i = 0; i < count; i++) {
    const s = billStatus(bill, shiftMonth(month, -i), billTxs, today)
    if (s) out.push(s)
  }
  return out
}

/**
 * Các khoản dùng để tính "còn tiêu được" của `month`: các khoản của tháng đó, và nếu đang là tháng hiện tại
 * thì cả khoản quá hạn tháng trước chưa trả (vẫn phải trả, trả xong sẽ ghi vào tháng này).
 */
/** Tháng trước của `month` có nằm trong chuỗi kết chuyển "Còn tiêu được" bắt đầu từ `carryFrom` không */
export const spendableChained = (carryFrom: string | undefined, month: string) => !!carryFrom && carryFrom < month

/**
 * Số dư đầu kỳ của "Còn tiêu được" = Σ (thu − chi − cố định chưa trả của chính tháng đó)
 * các tháng từ `carryFrom` đến tháng trước. Dư thì cộng, vượt thì trừ (cộng dồn).
 * Cố định chưa trả của tháng cũ đã trừ ở đây, nên tháng này không trừ lại (xem spendableStatuses).
 * `txs` cần có giao dịch từ `carryFrom` đến tháng trước.
 */
export function spendableCarryIn(
  carryFrom: string | undefined,
  month: string,
  txs: Transaction[],
  bills: Bill[],
  billTxs: Transaction[],
  today = todayISO(),
): number {
  if (!carryFrom || !spendableChained(carryFrom, month)) return 0
  const flow = new Map<string, number>()
  for (const t of txs) {
    const m = monthOf(t.date)
    if (m < carryFrom || m >= month) continue
    if (t.kind === 'income') flow.set(m, (flow.get(m) ?? 0) + t.amount)
    else if (t.kind === 'expense') flow.set(m, (flow.get(m) ?? 0) - t.amount)
  }
  let balance = 0
  for (let m = carryFrom; m < month; m = shiftMonth(m, 1)) {
    const due = monthBills(bills, m, billTxs, today)
      .filter(isUnpaid)
      .reduce((s, x) => s + x.remaining, 0)
    balance += (flow.get(m) ?? 0) - due
  }
  return balance
}

/**
 * Các khoản tính vào "cố định chưa trả" của `month`. Tháng hiện tại cộng thêm khoản quá hạn tháng trước,
 * trừ khi tháng trước đã nằm trong chuỗi kết chuyển (khi đó đã trừ trong số dư đầu kỳ).
 */
export function spendableStatuses(bills: Bill[], month: string, billTxs: Transaction[], today = todayISO(), carryFrom?: string): BillStatus[] {
  const cur = monthBills(bills, month, billTxs, today)
  if (month !== monthOf(today) || spendableChained(carryFrom, month)) return cur
  const prevOverdue = monthBills(bills, shiftMonth(month, -1), billTxs, today).filter((s) => s.state === 'overdue')
  return [...prevOverdue, ...cur]
}

/** Cần chú ý ngay: quá hạn / sắp đến hạn của tháng này + quá hạn còn sót của tháng trước (khoản kết chuyển thì đã nằm ở tháng này). */
export function needsAttention(bills: Bill[], billTxs: Transaction[], today = todayISO()): BillStatus[] {
  const month = monthOf(today)
  const prev = monthBills(bills, shiftMonth(month, -1), billTxs, today).filter((s) => s.state === 'overdue')
  const cur = monthBills(bills, month, billTxs, today).filter((s) => s.state === 'overdue' || s.state === 'dueSoon')
  return [...prev, ...cur]
}

/** "Quá hạn 3 ngày" | "Hôm nay đến hạn" | "Còn 2 ngày" | "Hạn 15/12" */
export function dueLabel(s: BillStatus): string {
  if (s.daysLeft < 0) return `Quá hạn ${-s.daysLeft} ngày`
  if (s.daysLeft === 0) return 'Hôm nay đến hạn'
  if (s.daysLeft <= DUE_SOON_DAYS) return `Còn ${s.daysLeft} ngày`
  return `Hạn ${shortDate(s.dueDate)}`
}
