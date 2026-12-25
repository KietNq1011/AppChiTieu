import { describe, expect, it } from 'vitest'
import type { Bill, Budget, Transaction } from '../db'
import { amountAt, changeAmount, nextAmount } from './amounts'
import { billCarryIn, billStatus, linkCandidates, spendableCarryIn } from './bills'
import { budgetMonth } from './finance'

let seq = 0
const spend = (date: string, amount: number, extra: Partial<Transaction> = {}): Transaction => ({
  id: ++seq, kind: 'expense', amount, walletId: 1, categoryId: 1, date, note: '', createdAt: seq, ...extra,
})

describe('số tiền theo tháng', () => {
  it('chưa đổi lần nào -> một số cho mọi tháng', () => {
    expect(amountAt({ amount: 5 }, '2020-01')).toBe(5)
    expect(nextAmount({ amount: 5 }, '2020-01')).toBeNull()
  })

  it('đổi từ 1 tháng: các tháng trước giữ số cũ', () => {
    const x = changeAmount({ amount: 4_500_000 }, 5_000_000, '2027-01')
    expect(x).toEqual({ amount: 5_000_000, pastAmounts: [{ until: '2026-12', amount: 4_500_000 }] })
    expect(['2026-01', '2026-12', '2027-01', '2028-01'].map((m) => amountAt(x, m))).toEqual([4_500_000, 4_500_000, 5_000_000, 5_000_000])
    expect(nextAmount(x, '2026-12')).toEqual({ from: '2027-01', amount: 5_000_000 })
    expect(nextAmount(x, '2027-01')).toBeNull()
  })

  it('đổi nhiều lần', () => {
    const x = changeAmount(changeAmount({ amount: 1 }, 2, '2026-05'), 3, '2026-09')
    expect(x).toEqual({ amount: 3, pastAmounts: [{ until: '2026-04', amount: 1 }, { until: '2026-08', amount: 2 }] })
    expect(nextAmount(x, '2026-01')).toEqual({ from: '2026-05', amount: 2 })
    expect(nextAmount(x, '2026-05')).toEqual({ from: '2026-09', amount: 3 })
    // Đổi từ tháng sớm hơn lần đổi trước -> thay hết phần sau
    expect(changeAmount(x, 9, '2026-05')).toEqual({ amount: 9, pastAmounts: [{ until: '2026-04', amount: 1 }] })
    expect(changeAmount(x, 9, '2026-07')).toEqual({ amount: 9, pastAmounts: [{ until: '2026-04', amount: 1 }, { until: '2026-06', amount: 2 }] })
  })

  it('đổi rồi đổi lại số cũ cùng tháng -> như chưa đổi; mọi tháng -> xóa số cũ', () => {
    const x = changeAmount({ amount: 1 }, 2, '2027-01')
    expect(changeAmount(x, 1, '2027-01')).toEqual({ amount: 1 })
    expect(changeAmount(x, 7)).toEqual({ amount: 7 })
    expect(changeAmount({ amount: 1 }, 2, '2026-10', '2026-10')).toEqual({ amount: 2 }) // từ tháng bắt đầu = mọi tháng
    expect(changeAmount({ amount: 1 }, 2, '2026-11', '2026-10').pastAmounts).toHaveLength(1)
  })

  it('không sửa vào dữ liệu gốc', () => {
    const x = { amount: 2, pastAmounts: [{ until: '2026-04', amount: 1 }] }
    const copy = structuredClone(x)
    changeAmount(changeAmount(x, 1, '2026-06'), 1, '2026-08')
    expect(x).toEqual(copy)
  })
})

describe('đổi số tiền khi đang bật kết chuyển', () => {
  const months = ['2026-10', '2026-11', '2026-12']
  const rent: Bill = {
    id: 1, name: 'Tiền nhà', amount: 4_500_000, categoryId: 5, walletId: 1, dueDay: 5, startMonth: '2026-10',
    active: true, skippedMonths: [], carryOver: true, carryFrom: '2026-10', createdAt: 1,
  }
  const paid = months.map((m) => spend(`${m}-05`, 4_500_000, { categoryId: 5, billId: 1, billMonth: m }))

  it('tiền nhà 4,5tr trả đủ 3 tháng, tăng 5tr từ tháng 1 -> tháng 1 phải trả 5tr (không cộng thêm 1,5tr)', () => {
    const b = { ...rent, ...changeAmount(rent, 5_000_000, '2027-01', rent.startMonth) }
    expect(billCarryIn(b, '2027-01', paid)).toBe(0)
    expect(billStatus(b, '2027-01', paid, '2027-01-02')).toMatchObject({ amount: 5_000_000, carriedIn: 0, remaining: 5_000_000 })
    // Đổi sớm trong tháng 12: tháng 12 vẫn "đã trả" đủ
    expect(billStatus(b, '2026-12', paid, '2026-12-25')).toMatchObject({ state: 'paid', amount: 4_500_000, balance: 0 })
  })

  it('chọn "mọi tháng" thì tính lại cả tháng đã qua', () => {
    expect(billStatus({ ...rent, ...changeAmount(rent, 5_000_000) }, '2027-01', paid, '2027-01-02')?.remaining).toBe(6_500_000)
  })

  it('hạn mức 3tr tiêu hết 3 tháng, tăng 4tr -> tháng 1 được 4tr (không phải 7tr)', () => {
    const food: Budget = { categoryId: 1, amount: 3_000_000, carryOver: true, carryFrom: '2026-10' }
    const txs = months.map((m) => spend(`${m}-10`, 3_000_000))
    const b = { ...food, ...changeAmount(food, 4_000_000, '2027-01') }
    expect(budgetMonth(b, '2027-01', txs)).toMatchObject({ carryIn: 0, available: 4_000_000 })
    expect(budgetMonth(b, '2026-12', txs)).toMatchObject({ available: 3_000_000, spent: 3_000_000 })
  })

  it('khoản không kết chuyển: tháng cũ chưa trả và gợi ý gắn dùng số của tháng đó', () => {
    const net: Bill = { ...rent, carryOver: undefined, carryFrom: undefined, ...changeAmount(rent, 6_000_000, '2026-12') }
    expect(billStatus(net, '2026-11', [], '2026-12-25')).toMatchObject({ expected: 4_500_000, remaining: 4_500_000 })
    expect(spendableCarryIn('2026-11', '2026-12', [], [net], [], '2026-12-25')).toBe(-4_500_000)
    const byHand = spend('2026-11-05', 4_500_000, { categoryId: 9 })
    expect(linkCandidates(net, '2026-11', [byHand])).toHaveLength(1)
    expect(linkCandidates(net, '2026-12', [byHand])).toHaveLength(0)
  })
})
