import { describe, expect, it } from 'vitest'
import type { Bill, Transaction } from '../db'
import {
  billCarryIn,
  billHistory,
  billStatus,
  dueDateOf,
  dueLabel,
  fixedSummary,
  lastPayment,
  linkCandidates,
  monthBills,
  needsAttention,
  splitFixedFlexible,
  spendable,
  spendableCarryIn,
  spendableChained,
  spendableStatuses,
  todayBudget,
  todayText,
} from './bills'

const bill = (p: Partial<Bill> & Pick<Bill, 'id'>): Bill => ({
  name: `Bill ${p.id}`,
  amount: 100_000,
  categoryId: 4,
  walletId: 1,
  dueDay: 10,
  startMonth: '2026-01',
  active: true,
  skippedMonths: [],
  createdAt: p.id,
  ...p,
})

let seq = 0
const tx = (p: Partial<Transaction> & Pick<Transaction, 'kind' | 'amount'>): Transaction => ({
  id: ++seq,
  walletId: 1,
  date: '2026-12-05',
  note: '',
  createdAt: seq,
  ...p,
})

describe('dueDateOf', () => {
  it('ngày 31 ở tháng ngắn -> ngày cuối tháng', () => {
    expect(dueDateOf('2026-02', 31)).toBe('2026-02-28')
    expect(dueDateOf('2028-02', 30)).toBe('2028-02-29') // năm nhuận
    expect(dueDateOf('2026-04', 31)).toBe('2026-04-30')
    expect(dueDateOf('2026-12', 5)).toBe('2026-12-05')
  })
})

describe('billStatus', () => {
  const rent = bill({ id: 1, name: 'Tiền nhà', amount: 5_000_000, dueDay: 5 })
  const today = '2026-12-23'

  it('quá hạn / sắp đến hạn / chưa tới', () => {
    expect(billStatus(rent, '2026-12', [], today)).toMatchObject({ state: 'overdue', daysLeft: -18 })
    expect(billStatus(bill({ id: 2, dueDay: 25 }), '2026-12', [], today)).toMatchObject({ state: 'dueSoon', daysLeft: 2 })
    expect(billStatus(bill({ id: 3, dueDay: 23 }), '2026-12', [], today)).toMatchObject({ state: 'dueSoon', daysLeft: 0 })
    expect(billStatus(bill({ id: 4, dueDay: 30 }), '2026-12', [], today)).toMatchObject({ state: 'upcoming' })
  })

  it('đã trả theo billMonth (kể cả trả trễ sang tháng sau)', () => {
    const late = tx({ kind: 'expense', amount: 5_100_000, billId: 1, billMonth: '2026-11', date: '2026-12-02' })
    expect(billStatus(rent, '2026-11', [late], today)).toMatchObject({ state: 'paid', paid: 5_100_000, expected: 5_100_000 })
    expect(billStatus(rent, '2026-12', [late], today)?.state).toBe('overdue')
  })

  it('bỏ qua, tạm dừng, chưa bắt đầu', () => {
    expect(billStatus({ ...rent, skippedMonths: ['2026-12'] }, '2026-12', [], today)?.state).toBe('skipped')
    expect(billStatus({ ...rent, active: false }, '2026-12', [], today)).toBeNull()
    expect(billStatus({ ...rent, startMonth: '2027-01' }, '2026-12', [], today)).toBeNull()
  })

  it('nhãn hạn', () => {
    expect(dueLabel(billStatus(rent, '2026-12', [], today)!)).toBe('Quá hạn 18 ngày')
    expect(dueLabel(billStatus(bill({ id: 5, dueDay: 23 }), '2026-12', [], today)!)).toBe('Hôm nay đến hạn')
    expect(dueLabel(billStatus(bill({ id: 6, dueDay: 30 }), '2026-12', [], today)!)).toBe('Hạn 30/12')
  })
})

describe('tổng hợp tháng', () => {
  const today = '2026-12-23'
  const bills = [
    bill({ id: 1, name: 'Tiền nhà', amount: 5_000_000, dueDay: 5 }),
    bill({ id: 2, name: 'Điện', amount: 500_000, dueDay: 25 }),
    bill({ id: 3, name: 'Netflix', amount: 260_000, dueDay: 15, skippedMonths: ['2026-12'] }),
  ]
  const monthTxs = [
    tx({ kind: 'income', amount: 20_000_000 }),
    tx({ kind: 'expense', amount: 5_000_000, billId: 1, billMonth: '2026-12' }),
    tx({ kind: 'expense', amount: 3_000_000 }),
    tx({ kind: 'transfer', amount: 1_000_000, toWalletId: 2 }),
  ]

  it('sắp xếp: quá hạn/sắp hạn trước, đã trả, bỏ qua sau cùng', () => {
    expect(monthBills(bills, '2026-12', monthTxs, today).map((s) => [s.bill.name, s.state])).toEqual([
      ['Điện', 'dueSoon'],
      ['Tiền nhà', 'paid'],
      ['Netflix', 'skipped'],
    ])
  })

  it('đã trả / còn phải trả (không tính khoản bỏ qua)', () => {
    expect(fixedSummary(monthBills(bills, '2026-12', monthTxs, today))).toEqual({ count: 2, paidCount: 1, paid: 5_000_000, due: 500_000, carried: 0 })
  })

  it('cố định vs linh hoạt (bỏ qua chuyển ví)', () => {
    expect(splitFixedFlexible(monthTxs)).toEqual({ fixed: 5_000_000, flexible: 3_000_000 })
  })

  it('còn tiêu được = thu − cố định đã trả − cố định còn phải trả − linh hoạt; chia theo ngày còn lại', () => {
    const s = spendable(monthTxs, monthBills(bills, '2026-12', monthTxs, today), '2026-12', today)
    expect(s).toMatchObject({ income: 20_000_000, fixedPaid: 5_000_000, fixedDue: 500_000, flexible: 3_000_000, left: 11_500_000 })
    expect(s.daysRemaining).toBe(9) // 23..31
    expect(spendable(monthTxs, [], '2026-11', today).daysRemaining).toBeUndefined()
  })

  it('hôm nay còn tiêu được: chia đều số còn lại đầu ngày, rồi trừ khoản đã tiêu hôm nay', () => {
    const t = '2026-12-22' // còn 10 ngày
    const base = [tx({ kind: 'income', amount: 1_000_000, date: '2026-12-01' })]
    const at = (...more: Transaction[]) => {
      const txs = [...base, ...more]
      return todayBudget(spendable(txs, [], '2026-12', t), txs, t)
    }
    expect(at()).toEqual({ allowance: 100_000, spentToday: 0, left: 100_000, nextPerDay: Math.floor(1_000_000 / 9) })
    // Tiêu hôm nay trừ thẳng vào hôm nay, mức của hôm nay không đổi
    expect(at(tx({ kind: 'expense', amount: 30_000, date: t }))).toMatchObject({ allowance: 100_000, spentToday: 30_000, left: 70_000 })
    // Tiêu quá: hôm nay âm, các ngày sau chia lại phần còn lại
    expect(at(tx({ kind: 'expense', amount: 190_000, date: t }))).toMatchObject({ left: -90_000, nextPerDay: 90_000 })
    // Trả chi cố định hôm nay không tính là "tiêu hôm nay"
    expect(at(tx({ kind: 'expense', amount: 500_000, date: t, billId: 1, billMonth: '2026-12' }))).toMatchObject({ allowance: 50_000, spentToday: 0 })
  })

  it('hôm nay còn tiêu được: ngày cuối tháng, đã âm, và tháng khác', () => {
    const income = tx({ kind: 'income', amount: 100_000, date: '2026-12-01' })
    const last = '2026-12-31'
    expect(todayBudget(spendable([income], [], '2026-12', last), [income], last)).toEqual({ allowance: 100_000, spentToday: 0, left: 100_000, nextPerDay: undefined })
    const spent = [income, tx({ kind: 'expense', amount: 300_000, date: '2026-12-10' })]
    expect(todayBudget(spendable(spent, [], '2026-12', '2026-12-20'), spent, '2026-12-20')).toMatchObject({ allowance: 0, left: 0, nextPerDay: 0 })
    expect(todayBudget(spendable(spent, [], '2026-12', '2027-01-05'), spent, '2027-01-05')).toBeNull()
  })

  it('chữ "hôm nay": làm tròn xuống nghìn; tiêu quá thì kèm mức từ mai', () => {
    expect(todayText({ allowance: 1_174_750, spentToday: 124_000, left: 1_050_750, nextPerDay: 1_192_571 })).toEqual({ label: 'Hôm nay còn tiêu được', value: 1_050_000 })
    const over = todayText({ allowance: 100_000, spentToday: 190_000, left: -90_000, nextPerDay: 90_900 })
    expect(over).toMatchObject({ label: 'Hôm nay đã tiêu quá', value: 90_000 })
    expect(over.next).toMatch(/^Từ mai còn khoảng 90\.000\s₫ mỗi ngày$/)
    expect(todayText({ allowance: 0, spentToday: 5, left: -5 }).next).toBeUndefined()
  })

  it('còn tiêu được tháng hiện tại trừ cả khoản quá hạn tháng trước chưa trả', () => {
    const internet = bill({ id: 9, name: 'Internet', amount: 300_000, dueDay: 28, startMonth: '2026-11' })
    const jan = '2027-01-02'
    const income = [tx({ kind: 'income', amount: 10_000_000, date: '2027-01-01' })]
    // Chưa trả T12 (quá hạn) + T1 (chưa tới hạn)
    let s = spendable(income, spendableStatuses([internet], '2027-01', [], jan), '2027-01', jan)
    expect(s).toMatchObject({ fixedDue: 600_000, left: 9_400_000 })
    // Trả T12 vào ngày 02/01 -> số "còn tiêu được" không đổi
    const paidDec = tx({ kind: 'expense', amount: 300_000, date: '2027-01-02', billId: 9, billMonth: '2026-12' })
    s = spendable([...income, paidDec], spendableStatuses([internet], '2027-01', [paidDec], jan), '2027-01', jan)
    expect(s).toMatchObject({ fixedPaid: 300_000, fixedDue: 300_000, left: 9_400_000 })
    // Xem tháng cũ: không cộng tháng trước nữa
    expect(spendableStatuses([internet], '2026-12', [], jan).map((x) => x.month)).toEqual(['2026-12'])
  })

  it('cần chú ý: quá hạn tháng trước + quá hạn/sắp hạn tháng này', () => {
    const r = needsAttention([bill({ id: 9, name: 'Internet', dueDay: 20, startMonth: '2026-11' })], [], today)
    expect(r.map((s) => [s.month, s.state])).toEqual([
      ['2026-11', 'overdue'],
      ['2026-12', 'overdue'],
    ])
  })

  it('lịch sử: mới nhất trước, bỏ tháng trước khi bắt đầu', () => {
    const b = bill({ id: 3, dueDay: 10, startMonth: '2026-10' })
    const txs = [tx({ kind: 'expense', amount: 1, billId: 3, billMonth: '2026-11' })]
    expect(billHistory(b, '2026-12', txs, 6, today).map((s) => [s.month, s.state])).toEqual([
      ['2026-12', 'overdue'],
      ['2026-11', 'paid'],
      ['2026-10', 'overdue'],
    ])
  })

  it('gợi ý gắn giao dịch đã ghi tay (tránh tính 2 lần)', () => {
    const rent = bill({ id: 1, amount: 5_000_000, categoryId: 5, dueDay: 5 })
    const txs = [
      tx({ kind: 'expense', amount: 5_000_000, categoryId: 5, date: '2026-12-03', note: 'nhà T12' }), // cùng danh mục, gần hạn
      tx({ kind: 'expense', amount: 5_000_000, categoryId: 5, date: '2026-11-04', note: 'nhà T11' }), // cùng danh mục, xa hơn
      tx({ kind: 'expense', amount: 4_800_000, categoryId: 10, date: '2026-12-05', note: 'chuyển khoản' }), // khác danh mục, lệch 4%
      tx({ kind: 'expense', amount: 300_000, categoryId: 1, date: '2026-12-05' }), // khác danh mục, lệch nhiều
      tx({ kind: 'expense', amount: 5_000_000, categoryId: 5, date: '2026-12-04', billId: 9, billMonth: '2026-12' }), // đã gắn khoản khác
      tx({ kind: 'expense', amount: 5_000_000, categoryId: 5, date: '2026-12-04', tripId: 2 }), // từ chuyến đi
      tx({ kind: 'income', amount: 5_000_000, categoryId: 5, date: '2026-12-04' }),
      tx({ kind: 'expense', amount: 5_000_000, categoryId: 5, date: '2026-10-30' }), // ngoài khoảng
    ]
    expect(linkCandidates(rent, '2026-12', txs).map((t) => t.note || t.amount)).toEqual(['nhà T12', 'nhà T11', 'chuyển khoản'])
    expect(linkCandidates(rent, '2026-12', txs, 1)).toHaveLength(1)
  })

  it('lần trả gần nhất trước tháng đang xem', () => {
    const e = bill({ id: 2 })
    const txs = [
      tx({ kind: 'expense', amount: 450_000, billId: 2, billMonth: '2026-10' }),
      tx({ kind: 'expense', amount: 520_000, billId: 2, billMonth: '2026-11' }),
    ]
    expect(lastPayment(e, txs, '2026-12')?.amount).toBe(520_000)
    expect(lastPayment(e, txs, '2026-11')?.amount).toBe(450_000)
  })
})

describe('kết chuyển khoản cố định', () => {
  const today = '2026-12-23'
  const loan = bill({ id: 20, name: 'Trả góp', amount: 2_000_000, dueDay: 10, startMonth: '2026-10', carryOver: true, carryFrom: '2026-10' })
  const pay = (m: string, amount: number) => tx({ kind: 'expense', amount, billId: 20, billMonth: m, date: `${m}-10` })

  it('trả thiếu tháng trước -> tháng trước "đã kết chuyển", cộng vào tháng sau', () => {
    const txs = [pay('2026-10', 2_000_000), pay('2026-11', 1_500_000)]
    expect(billStatus(loan, '2026-11', txs, today)).toMatchObject({ state: 'carried', paid: 1_500_000, expected: 2_000_000, balance: 500_000, remaining: 0 })
    expect(billStatus(loan, '2026-12', txs, today)).toMatchObject({ state: 'overdue', carriedIn: 500_000, expected: 2_500_000, remaining: 2_500_000 })
  })

  it('trả 1 phần trong tháng: vẫn "chưa trả", còn thiếu phần còn lại', () => {
    const txs = [pay('2026-10', 2_000_000), pay('2026-11', 2_000_000), pay('2026-12', 1_000_000)]
    expect(billStatus(loan, '2026-12', txs, today)).toMatchObject({ state: 'overdue', paid: 1_000_000, remaining: 1_000_000 })
  })

  it('không trả cả tháng -> chuyển toàn bộ; trả dư -> trừ vào tháng sau', () => {
    const txs = [pay('2026-10', 2_500_000)]
    expect(billStatus(loan, '2026-10', txs, today)).toMatchObject({ state: 'paid', balance: -500_000 })
    expect(billStatus(loan, '2026-11', txs, today)).toMatchObject({ state: 'carried', expected: 1_500_000, balance: 1_500_000 })
    expect(billStatus(loan, '2026-12', txs, today)).toMatchObject({ carriedIn: 1_500_000, expected: 3_500_000 })
    expect(billCarryIn(loan, '2027-01', txs)).toBe(3_500_000) // −0,5tr + 2tr + 2tr
  })

  it('dư từ tháng trước đủ trả -> "đã trả" mà không cần giao dịch', () => {
    const txs = [pay('2026-10', 4_000_000)]
    expect(billStatus(loan, '2026-11', txs, today)).toMatchObject({ state: 'paid', paid: 0, expected: 0, payments: [] })
    expect(billStatus(loan, '2026-12', txs, today)).toMatchObject({ carriedIn: 0, expected: 2_000_000 })
  })

  it('bỏ qua tháng: không phát sinh thêm nhưng nợ cũ vẫn phải trả', () => {
    const l = { ...loan, skippedMonths: ['2026-11'] }
    const txs = [pay('2026-10', 1_000_000)]
    expect(billStatus(l, '2026-11', txs, today)).toMatchObject({ state: 'carried', expected: 1_000_000 })
    expect(billStatus(l, '2026-12', txs, today)?.expected).toBe(3_000_000)
    expect(billStatus({ ...l, skippedMonths: ['2026-10', '2026-11'] }, '2026-11', [], today)?.state).toBe('skipped')
  })

  it('trước tháng bắt đầu kết chuyển: tính như cũ', () => {
    const l = { ...loan, carryFrom: '2026-12' }
    const txs = [pay('2026-11', 500_000)]
    expect(billStatus(l, '2026-11', txs, today)).toMatchObject({ state: 'paid', balance: 0 })
    expect(billStatus(l, '2026-12', txs, today)).toMatchObject({ carriedIn: 0, expected: 2_000_000 })
    expect(billCarryIn({ ...loan, carryOver: false }, '2026-12', [])).toBe(0)
  })

  it('tổng hợp, nhắc hạn, còn tiêu được: không tính trùng phần kết chuyển', () => {
    const txs = [pay('2026-10', 2_000_000), pay('2026-11', 1_500_000)]
    expect(fixedSummary(monthBills([loan], '2026-11', txs, today))).toEqual({ count: 1, paidCount: 0, paid: 1_500_000, due: 0, carried: 500_000 })
    expect(needsAttention([loan], txs, today).map((s) => s.month)).toEqual(['2026-12'])
    expect(spendable([], spendableStatuses([loan], '2026-12', txs, today), '2026-12', today).fixedDue).toBe(2_500_000)
  })
})

describe('kết chuyển "Còn tiêu được"', () => {
  const today = '2026-12-23'
  const internet = bill({ id: 20, name: 'Internet', amount: 300_000, dueDay: 28, startMonth: '2026-11' })
  const nov = [tx({ kind: 'income', amount: 10_000_000, date: '2026-11-01' }), tx({ kind: 'expense', amount: 7_000_000, date: '2026-11-15' })]
  const dec = [tx({ kind: 'income', amount: 10_000_000, date: '2026-12-01' }), tx({ kind: 'expense', amount: 2_000_000, date: '2026-12-10' })]
  const leftOf = (carryFrom: string | undefined, txs: Transaction[], billTxs: Transaction[]) => {
    const carryIn = spendableCarryIn(carryFrom, '2026-12', txs, [internet], billTxs, today)
    const decTxs = txs.filter((t) => t.date.startsWith('2026-12'))
    return spendable(decTxs, spendableStatuses([internet], '2026-12', billTxs, today, carryFrom), '2026-12', today, carryIn)
  }

  it('số dư đầu kỳ = thu − chi − cố định chưa trả của tháng trước; không trừ lại khoản quá hạn tháng trước', () => {
    // T11: 10tr − 7tr − Internet T11 chưa trả 300k = 2,7tr
    expect(spendableCarryIn('2026-11', '2026-12', [...nov, ...dec], [internet], [], today)).toBe(2_700_000)
    const s = leftOf('2026-11', [...nov, ...dec], [])
    // T12: 2,7tr + 10tr − Internet T12 300k − 2tr (Internet T11 không bị trừ lần 2)
    expect(s).toMatchObject({ carryIn: 2_700_000, fixedDue: 300_000, left: 10_400_000 })
    // Không kết chuyển: trừ cả Internet T11 quá hạn
    expect(leftOf(undefined, [...nov, ...dec], [])).toMatchObject({ carryIn: 0, fixedDue: 600_000, left: 7_400_000 })
  })

  it('trả khoản tháng trước vào tháng này -> còn tiêu được không đổi', () => {
    const paidNov = tx({ kind: 'expense', amount: 300_000, date: '2026-12-02', billId: 20, billMonth: '2026-11' })
    const s = leftOf('2026-11', [...nov, ...dec, paidNov], [paidNov])
    expect(s).toMatchObject({ carryIn: 3_000_000, fixedPaid: 300_000, fixedDue: 300_000, left: 10_400_000 })
  })

  it('tháng trước tiêu vượt -> số dư đầu kỳ âm; cộng dồn nhiều tháng', () => {
    const over = [tx({ kind: 'income', amount: 10_000_000, date: '2026-11-01' }), tx({ kind: 'expense', amount: 12_000_000, date: '2026-11-15' })]
    expect(spendableCarryIn('2026-11', '2026-12', over, [internet], [], today)).toBe(-2_300_000)
    const oct = tx({ kind: 'income', amount: 1_000_000, date: '2026-10-05' })
    expect(spendableCarryIn('2026-10', '2026-12', [oct, ...over], [internet], [], today)).toBe(-1_300_000)
    // Chuyển ví không tính
    expect(spendableCarryIn('2026-11', '2026-12', [...over, tx({ kind: 'transfer', amount: 5_000_000, date: '2026-11-03', toWalletId: 2 })], [internet], [], today)).toBe(-2_300_000)
  })

  it('tắt / bắt đầu từ tháng này / tháng sau -> 0', () => {
    expect(spendableCarryIn(undefined, '2026-12', nov, [internet], [], today)).toBe(0)
    expect(spendableCarryIn('2026-12', '2026-12', nov, [internet], [], today)).toBe(0)
    expect(spendableCarryIn('2027-01', '2026-12', nov, [internet], [], today)).toBe(0)
    expect([spendableChained(undefined, '2026-12'), spendableChained('2026-12', '2026-12'), spendableChained('2026-11', '2026-12')]).toEqual([false, false, true])
    // Bắt đầu từ tháng này: vẫn trừ khoản quá hạn tháng trước như khi tắt
    expect(spendableStatuses([internet], '2026-12', [], today, '2026-12').map((s) => s.month)).toEqual(['2026-11', '2026-12'])
  })
})
