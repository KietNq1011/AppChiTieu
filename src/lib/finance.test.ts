import { describe, expect, it } from 'vitest'
import type { Transaction, Wallet } from '../db'
import { budgetCarryIn, budgetLevel, budgetMonth, carryLoadFrom, inMonth, monthlySeries, niceScale, sortNewestFirst, totals, totalsByCategory, walletBalances } from './finance'

const wallet = (id: number, initialBalance = 0): Wallet => ({
  id,
  name: `W${id}`,
  type: 'cash',
  icon: '💵',
  initialBalance,
  archived: false,
  createdAt: 0,
})

let seq = 0
const tx = (p: Partial<Transaction> & Pick<Transaction, 'kind' | 'amount'>): Transaction => ({
  id: ++seq,
  walletId: 1,
  date: '2026-12-10',
  note: '',
  createdAt: seq,
  ...p,
})

describe('walletBalances', () => {
  it('cộng thu, trừ chi, chuyển tiền giữa ví', () => {
    const wallets = [wallet(1, 1_000_000), wallet(2, 0)]
    const txs = [
      tx({ kind: 'income', amount: 500_000, categoryId: 11 }),
      tx({ kind: 'expense', amount: 200_000, categoryId: 1 }),
      tx({ kind: 'transfer', amount: 300_000, walletId: 1, toWalletId: 2 }),
    ]
    const b = walletBalances(wallets, txs)
    expect(b.get(1)).toBe(1_000_000)
    expect(b.get(2)).toBe(300_000)
  })

  it('bỏ qua giao dịch của ví không tồn tại', () => {
    const b = walletBalances([wallet(1)], [tx({ kind: 'expense', amount: 1, walletId: 99 })])
    expect(b.get(1)).toBe(0)
    expect(b.has(99)).toBe(false)
  })
})

describe('totals & totalsByCategory', () => {
  const txs = [
    tx({ kind: 'expense', amount: 100, categoryId: 1 }),
    tx({ kind: 'expense', amount: 300, categoryId: 2 }),
    tx({ kind: 'expense', amount: 50, categoryId: 1 }),
    tx({ kind: 'income', amount: 1000, categoryId: 11 }),
    tx({ kind: 'transfer', amount: 999, toWalletId: 2 }),
  ]

  it('chuyển tiền không tính vào thu/chi', () => {
    expect(totals(txs)).toEqual({ income: 1000, expense: 450 })
  })

  it('gom theo danh mục, lớn nhất trước', () => {
    expect(totalsByCategory(txs, 'expense')).toEqual([
      { categoryId: 2, total: 300 },
      { categoryId: 1, total: 150 },
    ])
  })
})

describe('inMonth & monthlySeries', () => {
  const txs = [
    tx({ kind: 'expense', amount: 10, date: '2026-11-30' }),
    tx({ kind: 'expense', amount: 20, date: '2026-12-01' }),
    tx({ kind: 'income', amount: 30, date: '2027-01-05' }),
  ]

  it('lọc đúng tháng', () => {
    expect(inMonth(txs, '2026-12').map((t) => t.amount)).toEqual([20])
  })

  it('tạo chuỗi tháng liên tiếp qua năm mới', () => {
    const s = monthlySeries(txs, '2027-01', 3)
    expect(s).toEqual([
      { month: '2026-11', income: 0, expense: 10 },
      { month: '2026-12', income: 0, expense: 20 },
      { month: '2027-01', income: 30, expense: 0 },
    ])
  })
})

describe('budgetLevel', () => {
  it.each([
    [0, 100, 'ok'],
    [79, 100, 'ok'],
    [80, 100, 'warn'],
    [100, 100, 'warn'],
    [101, 100, 'over'],
    [0, 0, 'ok'],
    [50, 0, 'over'],
    [0, -100, 'over'], // tháng trước vượt -> hạn mức khả dụng âm
  ] as const)('chi %d / hạn mức %d -> %s', (spent, limit, level) => {
    expect(budgetLevel(spent, limit)).toBe(level)
  })
})

describe('kết chuyển hạn mức (số dư đầu kỳ)', () => {
  const food = { categoryId: 1, amount: 3_000_000, carryOver: true, carryFrom: '2026-10' }
  const txs = [
    tx({ kind: 'expense', amount: 2_500_000, categoryId: 1, date: '2026-10-15' }), // dư 500k
    tx({ kind: 'expense', amount: 3_800_000, categoryId: 1, date: '2026-11-15' }), // vượt 800k
    tx({ kind: 'expense', amount: 1_000_000, categoryId: 1, date: '2026-12-02' }),
    tx({ kind: 'expense', amount: 9_999_999, categoryId: 2, date: '2026-11-15' }), // danh mục khác
    tx({ kind: 'income', amount: 9_999_999, categoryId: 1, date: '2026-11-15' }),
    tx({ kind: 'expense', amount: 9_999_999, categoryId: 1, date: '2026-09-15' }), // trước tháng bắt đầu
  ]

  it('cộng dồn phần dư và phần vượt', () => {
    expect(budgetCarryIn(food, '2026-10', txs)).toBe(0) // tháng bắt đầu: đầu kỳ = 0
    expect(budgetCarryIn(food, '2026-11', txs)).toBe(500_000)
    expect(budgetCarryIn(food, '2026-12', txs)).toBe(-300_000) // +500k − 800k
    expect(budgetCarryIn(food, '2027-01', txs)).toBe(1_700_000) // −300k + (3tr − 1tr)
  })

  it('tắt kết chuyển hoặc xem tháng trước khi bắt đầu -> 0', () => {
    expect(budgetCarryIn({ ...food, carryOver: false }, '2026-12', txs)).toBe(0)
    expect(budgetCarryIn(food, '2026-09', txs)).toBe(0)
  })

  it('hạn mức khả dụng + mức cảnh báo', () => {
    expect(budgetMonth(food, '2026-12', txs)).toEqual({ carryIn: -300_000, available: 2_700_000, spent: 1_000_000, level: 'ok' })
    const big = { ...food, amount: 500_000 } // tháng 12: đầu kỳ = (500k−2.5tr)+(500k−3.8tr) = −5.3tr
    expect(budgetMonth(big, '2026-12', txs)).toMatchObject({ available: -4_800_000, level: 'over' })
  })

  it('tháng sớm nhất cần tải', () => {
    expect(carryLoadFrom(['2026-10', undefined, '2026-11'], '2026-12')).toBe('2026-10')
    expect(carryLoadFrom([undefined, '2027-02'], '2026-12')).toBe('2026-12')
  })
})

describe('sortNewestFirst', () => {
  it('theo ngày giảm dần, cùng ngày thì mới tạo trước', () => {
    const a = tx({ kind: 'expense', amount: 1, date: '2026-12-01', createdAt: 1 })
    const b = tx({ kind: 'expense', amount: 1, date: '2026-12-02', createdAt: 2 })
    const c = tx({ kind: 'expense', amount: 1, date: '2026-12-02', createdAt: 3 })
    expect(sortNewestFirst([a, b, c]).map((t) => t.id)).toEqual([c.id, b.id, a.id])
  })
})

describe('niceScale', () => {
  it('làm tròn lên mốc đẹp', () => {
    expect(niceScale(4_300_000, 4)).toEqual({ max: 6_000_000, ticks: [0, 2_000_000, 4_000_000, 6_000_000] })
    expect(niceScale(950_000, 4)).toEqual({ max: 1_000_000, ticks: [0, 250_000, 500_000, 750_000, 1_000_000] })
    expect(niceScale(0).ticks).toEqual([0])
  })
})
