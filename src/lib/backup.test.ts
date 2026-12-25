import { describe, expect, it } from 'vitest'
import type { Bill, Category, Transaction, Wallet } from '../db'
import { parseBackup, transactionsToCSV } from './backup'

const valid = {
  app: 'so-chi-tieu',
  version: 1,
  exportedAt: '2026-12-23T00:00:00.000Z',
  wallets: [{ id: 1, name: 'Tiền mặt', type: 'cash', icon: '💵', initialBalance: 100, archived: false, createdAt: 1 }],
  categories: [{ id: 1, name: 'Ăn uống', kind: 'expense', icon: '🍜', archived: false }],
  transactions: [{ id: 1, kind: 'expense', amount: 50, walletId: 1, categoryId: 1, date: '2026-12-01', note: 'phở', createdAt: 1 }],
  budgets: [{ categoryId: 1, amount: 1000 }],
}

describe('parseBackup', () => {
  it('nhận file hợp lệ', () => {
    const b = parseBackup(JSON.stringify(valid))
    expect(b.transactions[0]).toMatchObject({ amount: 50, note: 'phở', categoryId: 1, toWalletId: undefined })
    expect(b.budgets).toEqual([{ categoryId: 1, amount: 1000, uid: 'default:categories:1', updatedAt: 0 }])
  })

  it('file cũ (chưa có uid): gán uid suy ra từ id/createdAt, updatedAt = 0; file mới: giữ nguyên', () => {
    const b = parseBackup(JSON.stringify(valid))
    expect(b.wallets[0]).toMatchObject({ uid: 'default:wallets:1', updatedAt: 0 })
    expect(b.categories[0].uid).toBe('default:categories:1')
    expect(b.transactions[0]).toMatchObject({ uid: 'legacy:transactions:1:1', updatedAt: 0 })
    expect(b.tombstones).toEqual([])
    const v4 = {
      ...valid,
      version: 4,
      trips: [],
      tripMembers: [],
      tripExpenses: [],
      tripSettlements: [],
      bills: [],
      transactions: [{ ...valid.transactions[0], uid: 'abc', updatedAt: 99 }],
      tombstones: [
        { table: 'transactions', uid: 'x1', deletedAt: 5 },
        { table: 'evil', uid: 'x2', deletedAt: 5 },
        { table: 'wallets', uid: 'x3' },
      ],
    }
    const n = parseBackup(JSON.stringify(v4))
    expect(n.transactions[0]).toMatchObject({ uid: 'abc', updatedAt: 99 })
    expect(n.tombstones).toEqual([{ key: 'transactions:x1', table: 'transactions', uid: 'x1', deletedAt: 5 }])
  })

  it('bản v1 (chưa có Đi chung) -> danh sách chuyến đi rỗng', () => {
    const b = parseBackup(JSON.stringify(valid))
    expect(b.version).toBe(5)
    expect(b.trips).toEqual([])
    expect(b.tripExpenses).toEqual([])
    expect(b.bills).toEqual([])
  })

  it('bản v2 có Đi chung', () => {
    const v2 = {
      ...valid,
      version: 2,
      transactions: [{ ...valid.transactions[0], tripId: 3 }],
      trips: [{ id: 3, name: 'Đà Lạt', closed: false, createdAt: 1 }],
      tripMembers: [
        { id: 1, tripId: 3, name: 'Tôi', isMe: true },
        { id: 2, tripId: 3, name: 'Bình', isMe: false },
      ],
      tripExpenses: [{ id: 1, tripId: 3, desc: 'Ăn', amount: 100, paidBy: 1, participantIds: [1, 2], categoryId: 1, walletId: 1, date: '2026-12-01', createdAt: 1 }],
      tripSettlements: [{ id: 1, tripId: 3, memberId: 2, direction: 'in', amount: 50, walletId: 1, date: '2026-12-02', createdAt: 2 }],
    }
    const b = parseBackup(JSON.stringify(v2))
    expect(b.transactions[0].tripId).toBe(3)
    expect(b.tripMembers.find((m) => m.isMe)?.name).toBe('Tôi')
    expect(b.tripExpenses[0].participantIds).toEqual([1, 2])
    expect(b.tripSettlements[0].direction).toBe('in')
    expect(() => parseBackup(JSON.stringify({ ...v2, tripExpenses: [{ ...v2.tripExpenses[0], participantIds: 'x' }] }))).toThrow(
      'Khoản chi chung #1',
    )
    expect(() => parseBackup(JSON.stringify({ ...v2, trips: undefined }))).toThrow('trips')
    expect(b.bills).toEqual([]) // v2 chưa có chi phí cố định
  })

  it('bản v3 có chi phí cố định', () => {
    const bill = {
      id: 7,
      name: 'Tiền nhà',
      amount: 5_000_000,
      categoryId: 1,
      walletId: 1,
      dueDay: 5,
      startMonth: '2026-12',
      active: true,
      skippedMonths: ['2027-01', 'xx'],
      createdAt: 1,
    }
    const v3 = {
      ...valid,
      version: 3,
      transactions: [
        { ...valid.transactions[0], billId: 7, billMonth: '2026-12' },
        { ...valid.transactions[0], id: 2, billId: 7, billMonth: 'bad' },
      ],
      trips: [],
      tripMembers: [],
      tripExpenses: [],
      tripSettlements: [],
      bills: [bill],
    }
    const b = parseBackup(JSON.stringify(v3))
    expect(b.bills[0]).toMatchObject({ name: 'Tiền nhà', dueDay: 5, active: true, skippedMonths: ['2027-01'] })
    expect(b.bills[0].carryOver).toBeUndefined()
    const withCarry = parseBackup(
      JSON.stringify({
        ...v3,
        budgets: [{ categoryId: 1, amount: 1000, carryOver: true, carryFrom: '2026-11' }, { categoryId: 2, amount: 5, carryOver: true, carryFrom: 'x' }],
        bills: [{ ...bill, carryOver: true, carryFrom: '2026-12' }],
      }),
    )
    expect(withCarry.budgets).toMatchObject([{ categoryId: 1, amount: 1000, carryOver: true, carryFrom: '2026-11' }, { categoryId: 2, amount: 5 }])
    expect(withCarry.budgets[1].carryOver).toBeUndefined()
    expect(withCarry.bills[0]).toMatchObject({ carryOver: true, carryFrom: '2026-12' })
    expect(b.transactions[0]).toMatchObject({ billId: 7, billMonth: '2026-12' })
    expect(b.transactions[1].billId).toBeUndefined()
    expect(() => parseBackup(JSON.stringify({ ...v3, bills: [{ ...bill, dueDay: 32 }] }))).toThrow('Chi phí cố định #1')
    expect(() => parseBackup(JSON.stringify({ ...v3, bills: undefined }))).toThrow('bills')
  })

  it('số tiền cũ (pastAmounts): xếp theo tháng, bỏ mục hỏng; không có thì không thêm trường', () => {
    const good = [{ until: '2026-11', amount: 900 }, { until: '2026-05', amount: 800.4 }]
    const read = (pastAmounts: unknown) => parseBackup(JSON.stringify({ ...valid, budgets: [{ categoryId: 1, amount: 1000, pastAmounts }] })).budgets[0]
    expect(read([...good, { until: '2026-13', amount: 1 }, { until: '2026-06', amount: -1 }, { until: '2026-07' }, 'x']).pastAmounts).toEqual([
      { until: '2026-05', amount: 800 },
      { until: '2026-11', amount: 900 },
    ])
    for (const bad of [undefined, [], 'x', [{ until: 1 }]]) expect('pastAmounts' in read(bad)).toBe(false)
  })

  it('file do bản app mới hơn tạo -> báo cập nhật app', () => {
    expect(() => parseBackup(JSON.stringify({ ...valid, version: 6 }))).toThrow('cập nhật app')
    expect(() => parseBackup(JSON.stringify({ ...valid, version: 'x' }))).toThrow('không hỗ trợ')
  })

  it('cài đặt kết chuyển "Còn tiêu được" (prefs): tùy chọn, chỉ nhận khóa/giá trị hợp lệ', () => {
    const base = { ...valid, version: 3, trips: [], tripMembers: [], tripExpenses: [], tripSettlements: [], bills: [] }
    expect(parseBackup(JSON.stringify(base)).prefs).toEqual([])
    const prefs = [
      { key: 'spendableCarryFrom', value: '2026-11' },
      { key: 'spendableCarryFrom', value: '2026-13' },
      { key: 'other', value: 'x' },
      'bad',
    ]
    expect(parseBackup(JSON.stringify({ ...base, prefs })).prefs).toEqual([{ key: 'spendableCarryFrom', value: '2026-11', updatedAt: 0 }])
    expect(parseBackup(JSON.stringify({ ...base, prefs: [prefs[1]] })).prefs).toEqual([])
  })

  it('từ chối JSON hỏng / sai app / sai dữ liệu', () => {
    expect(() => parseBackup('{')).toThrow('JSON')
    expect(() => parseBackup(JSON.stringify({ ...valid, app: 'khac' }))).toThrow('không phải bản sao lưu')
    expect(() => parseBackup(JSON.stringify({ ...valid, transactions: [{ ...valid.transactions[0], amount: -5 }] }))).toThrow(
      'Giao dịch #1',
    )
    expect(() => parseBackup(JSON.stringify({ ...valid, transactions: [{ ...valid.transactions[0], date: '1/12/2026' }] }))).toThrow(
      'Giao dịch #1',
    )
    expect(() => parseBackup(JSON.stringify({ ...valid, wallets: 'x' }))).toThrow('wallets')
  })
})

describe('transactionsToCSV', () => {
  it('có BOM, escape dấu phẩy/ngoặc kép và chặn công thức', () => {
    const cats = valid.categories as Category[]
    const wallets = valid.wallets as Wallet[]
    const txs: Transaction[] = [
      { id: 1, kind: 'expense', amount: 50, walletId: 1, categoryId: 1, date: '2026-12-01', note: '=HYPERLINK("x")', createdAt: 1 },
      { id: 2, kind: 'income', amount: 70, walletId: 1, categoryId: 1, date: '2026-12-02', note: 'a, "b"', createdAt: 2 },
    ]
    const csv = transactionsToCSV(txs, cats, wallets)
    const lines = csv.split('\r\n')
    expect(csv.startsWith('\uFEFF')).toBe(true)
    expect(lines[1]).toBe(`2026-12-01,Chi,50,Ăn uống,Tiền mặt,,"'=HYPERLINK(""x"")",`)
    expect(lines[2]).toBe('2026-12-02,Thu,70,Ăn uống,Tiền mặt,,"a, ""b""",')
  })

  it('cột chi phí cố định', () => {
    const tx: Transaction = {
      id: 1,
      kind: 'expense',
      amount: 9,
      walletId: 1,
      categoryId: 1,
      date: '2026-12-05',
      note: '',
      createdAt: 1,
      billId: 2,
      billMonth: '2026-12',
    }
    const bill = { id: 2, name: 'Internet' } as Bill
    const csv = transactionsToCSV([tx], valid.categories as Category[], valid.wallets as Wallet[], [bill])
    expect(csv.split('\r\n')[1]).toBe('2026-12-05,Chi,9,Ăn uống,Tiền mặt,,,Internet – 2026-12')
  })
})
