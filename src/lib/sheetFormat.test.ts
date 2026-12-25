import { describe, expect, it } from 'vitest'
import { parseBackup } from './backup'
import type { Bill, Budget, Category, Pref, Tombstone, Transaction, Trip, TripExpense, TripMember, TripSettlement, Wallet } from '../db'
import { JSON_COL, META_TAB, SHEET_FORMAT, SheetDataError, SheetVersionError, TABS, metaRevision, snapshotToTabs, tabsToBackup } from './sheetFormat'
import { emptySnapshot, sameData, type DataSnapshot } from './sync'

const sample = (): DataSnapshot => ({
  ...emptySnapshot(),
  wallets: [
    { id: 1, name: 'Tiền mặt', type: 'cash', icon: '💵', initialBalance: 500_000, archived: false, createdAt: 1, uid: 'default:wallets:1', updatedAt: 0 },
    { id: 2, name: 'VCB', type: 'bank', icon: '🏦', initialBalance: 0, archived: false, createdAt: 2, uid: 'w2', updatedAt: 3 },
  ],
  categories: [
    { id: 1, name: 'Ăn uống', kind: 'expense', icon: '🍜', archived: false, uid: 'default:categories:1', updatedAt: 0 },
    { id: 2, name: 'Lương', kind: 'income', icon: '💰', archived: false, uid: 'c2', updatedAt: 4 },
  ],
  transactions: [
    { id: 1, kind: 'expense', amount: 45_000, walletId: 1, categoryId: 1, date: '2026-12-01', note: '=SUM(A1) "phở"', createdAt: 5, uid: 't1', updatedAt: 5 },
    { id: 2, kind: 'income', amount: 20_000_000, walletId: 2, categoryId: 2, date: '2026-12-05', note: '', createdAt: 6, uid: 't2', updatedAt: 6 },
    { id: 3, kind: 'transfer', amount: 1_000_000, walletId: 2, toWalletId: 1, date: '2026-12-03', note: 'Rút', createdAt: 7, uid: 't3', updatedAt: 7 },
  ],
  budgets: [{ categoryId: 1, amount: 3_000_000, pastAmounts: [{ until: '2026-11', amount: 2_500_000 }], carryOver: true, carryFrom: '2026-11', uid: 'default:categories:1', updatedAt: 8 }],
  prefs: [{ key: 'spendableCarryFrom', value: '2026-10', updatedAt: 9 }],
  tombstones: [{ key: 'transactions:old', table: 'transactions', uid: 'old', deletedAt: 10 }],
})

/** Giả lập Google Sheets trả về: bỏ ô trống cuối dòng */
const asSheets = (tabs: Map<string, unknown[][]>) =>
  new Map(
    [...tabs].map(([k, rows]) => [
      k,
      rows.map((r) => {
        const c = [...r]
        while (c.length && c[c.length - 1] === '') c.pop()
        return c
      }),
    ]),
  )

describe('định dạng Google Sheet', () => {
  it('ghi rồi đọc lại: dữ liệu giữ nguyên', () => {
    const data = sample()
    const tabs = snapshotToTabs(data, 7, new Date('2026-12-24T00:00:00Z'))
    const raw = tabsToBackup(asSheets(tabs))
    expect(raw).not.toBeNull()
    const back = parseBackup(JSON.stringify(raw))
    expect(sameData(back, data)).toBe(true)
    expect(metaRevision(tabs)).toBe(7)
  })

  it('cột dễ đọc: chi âm, thu dương, tên ví/danh mục; giao dịch mới nhất trên cùng', () => {
    const tabs = snapshotToTabs(sample(), 1)
    const tx = tabs.get('Giao dịch')!
    expect(tx[0]).toEqual([...TABS[0].headers, JSON_COL])
    expect(tx.slice(1).map((r) => r[0])).toEqual(['2026-12-05', '2026-12-03', '2026-12-01'])
    expect(tx[1].slice(0, 5)).toEqual(['2026-12-05', 'Thu', 20_000_000, 'Lương', 'VCB'])
    expect(tx[2].slice(0, 6)).toEqual(['2026-12-03', 'Chuyển tiền', 1_000_000, '', 'VCB', 'Tiền mặt'])
    expect(tx[3].slice(0, 5)).toEqual(['2026-12-01', 'Chi', -45_000, 'Ăn uống', 'Tiền mặt'])
    expect(tabs.get('Hạn mức')![1].slice(0, 3)).toEqual(['Ăn uống', 3_000_000, '2026-11'])
    expect(tabs.get(META_TAB)![0]).toEqual(['revision', 1])
  })

  it('Sheet mới tạo (trống) -> null', () => {
    expect(tabsToBackup(new Map())).toBeNull()
    expect(tabsToBackup(new Map(TABS.map((t) => [t.title, []])))).toBeNull()
  })

  it('đã từng ghi nhưng xóa hết dữ liệu -> bộ dữ liệu rỗng, không phải null', () => {
    const tabs = snapshotToTabs(emptySnapshot(), 3)
    const raw = tabsToBackup(asSheets(tabs))
    expect(raw).not.toBeNull()
    expect(raw!.transactions).toEqual([])
  })

  it('bỏ qua dòng trống / xóa tay; báo lỗi khi cột _json bị sửa hỏng hoặc mất', () => {
    const tabs = asSheets(snapshotToTabs(sample(), 1))
    tabs.get('Giao dịch')!.push([], ['2026-12-31', 'Chi', -1])
    expect((tabsToBackup(tabs)!.transactions as unknown[]).length).toBe(3)

    const broken = asSheets(snapshotToTabs(sample(), 1))
    const row = broken.get('Ví')![1]
    row[row.length - 1] = '{"id":1,'
    expect(() => tabsToBackup(broken)).toThrow(SheetDataError)
    expect(() => tabsToBackup(broken)).toThrow(/Ví.*dòng 2/)

    const noCol = asSheets(snapshotToTabs(sample(), 1))
    noCol.set('Ví', noCol.get('Ví')!.map((r) => r.slice(0, 4)))
    expect(() => tabsToBackup(noCol)).toThrow(/thiếu cột/)
  })
})

describe('2 máy chạy 2 phiên bản app', () => {
  it('Sheet do bản app mới hơn ghi -> báo cập nhật app, không đọc', () => {
    const tabs = snapshotToTabs(sample(), 4)
    tabs.get(META_TAB)!.find((r) => r[0] === 'format')![1] = SHEET_FORMAT + 1
    expect(() => tabsToBackup(asSheets(tabs))).toThrow(SheetVersionError)
    expect(() => tabsToBackup(asSheets(tabs))).toThrow(/cập nhật/)
  })

  it('cùng phiên bản, cũ hơn hoặc thiếu số phiên bản -> đọc bình thường', () => {
    const tabs = asSheets(snapshotToTabs(sample(), 4))
    expect(tabsToBackup(tabs)).not.toBeNull()
    tabs.set(META_TAB, [])
    expect(tabsToBackup(tabs)).not.toBeNull()
  })

  /**
   * Các trường của từng bảng theo SHEET_FORMAT. Bản app cũ bỏ các trường nó không biết, nên khi thêm/bớt/đổi nghĩa
   * trường nào phải TĂNG SHEET_FORMAT và thêm 1 mục mới ở đây (đừng sửa mục cũ) để máy chưa cập nhật ngừng ghi đè.
   */
  const FIELDS: Record<number, Record<keyof DataSnapshot, string>> = {
    1: {
      wallets: 'archived createdAt icon id initialBalance name type uid updatedAt',
      categories: 'archived icon id kind name uid updatedAt',
      transactions: 'amount billId billMonth categoryId createdAt date id kind note toWalletId tripId uid updatedAt walletId',
      budgets: 'amount carryFrom carryOver categoryId uid updatedAt',
      trips: 'closed createdAt id name uid updatedAt',
      tripMembers: 'id isMe name tripId uid updatedAt',
      tripExpenses: 'amount categoryId createdAt date desc id paidBy participantIds tripId uid updatedAt walletId',
      tripSettlements: 'amount createdAt date direction id memberId tripId uid updatedAt walletId',
      bills: 'active amount carryFrom carryOver categoryId createdAt dueDay id name skippedMonths startMonth uid updatedAt walletId',
      prefs: 'key updatedAt value',
      tombstones: 'deletedAt key table uid',
    },
    // + pastAmounts ở budgets, bills
    2: {
      wallets: 'archived createdAt icon id initialBalance name type uid updatedAt',
      categories: 'archived icon id kind name uid updatedAt',
      transactions: 'amount billId billMonth categoryId createdAt date id kind note toWalletId tripId uid updatedAt walletId',
      budgets: 'amount carryFrom carryOver categoryId pastAmounts uid updatedAt',
      trips: 'closed createdAt id name uid updatedAt',
      tripMembers: 'id isMe name tripId uid updatedAt',
      tripExpenses: 'amount categoryId createdAt date desc id paidBy participantIds tripId uid updatedAt walletId',
      tripSettlements: 'amount createdAt date direction id memberId tripId uid updatedAt walletId',
      bills: 'active amount carryFrom carryOver categoryId createdAt dueDay id name pastAmounts skippedMonths startMonth uid updatedAt walletId',
      prefs: 'key updatedAt value',
      tombstones: 'deletedAt key table uid',
    },
  }
  const m = { uid: 'u', updatedAt: 1 }
  // Required<...>: thêm trường vào db.ts mà quên ở đây thì tsc báo lỗi
  const full: {
    wallets: Required<Wallet>
    categories: Required<Category>
    transactions: Required<Transaction>
    budgets: Required<Budget>
    trips: Required<Trip>
    tripMembers: Required<TripMember>
    tripExpenses: Required<TripExpense>
    tripSettlements: Required<TripSettlement>
    bills: Required<Bill>
    prefs: Required<Pref>
    tombstones: Required<Tombstone>
  } = {
    wallets: { id: 1, name: 'V', type: 'cash', icon: 'x', initialBalance: 0, archived: false, createdAt: 1, ...m },
    categories: { id: 1, name: 'C', kind: 'expense', icon: 'x', archived: false, ...m },
    transactions: { id: 1, kind: 'expense', amount: 1, walletId: 1, toWalletId: 1, categoryId: 1, date: '2026-12-01', note: '', createdAt: 1, tripId: 1, billId: 1, billMonth: '2026-12', ...m },
    budgets: { categoryId: 1, amount: 1, pastAmounts: [{ until: '2026-11', amount: 2 }], carryOver: true, carryFrom: '2026-12', ...m },
    trips: { id: 1, name: 'T', closed: false, createdAt: 1, ...m },
    tripMembers: { id: 1, tripId: 1, name: 'M', isMe: true, ...m },
    tripExpenses: { id: 1, tripId: 1, desc: '', amount: 1, paidBy: 1, participantIds: [1], categoryId: 1, walletId: 1, date: '2026-12-01', createdAt: 1, ...m },
    tripSettlements: { id: 1, tripId: 1, memberId: 1, direction: 'in', amount: 1, walletId: 1, date: '2026-12-01', createdAt: 1, ...m },
    bills: { id: 1, name: 'B', amount: 1, pastAmounts: [{ until: '2026-11', amount: 2 }], categoryId: 1, walletId: 1, dueDay: 1, startMonth: '2026-12', active: true, skippedMonths: [], carryOver: true, carryFrom: '2026-12', createdAt: 1, ...m },
    prefs: { key: 'spendableCarryFrom', value: '2026-12', updatedAt: 1 },
    tombstones: { key: 'wallets:u', table: 'wallets', uid: 'u', deletedAt: 1 },
  }

  it('đổi trường dữ liệu thì phải tăng SHEET_FORMAT', () => {
    const now = Object.fromEntries(Object.entries(full).map(([k, r]) => [k, Object.keys(r).sort().join(' ')]))
    expect(now).toEqual(FIELDS[SHEET_FORMAT])
  })

  it('đọc từ Sheet về không làm rơi trường nào', () => {
    // toWalletId chỉ có ở giao dịch chuyển tiền, categoryId/bill* chỉ có ở chi -> cần cả 2 loại
    const data = { ...Object.fromEntries(Object.entries(full).map(([k, r]) => [k, [r]])), transactions: [full.transactions, { ...full.transactions, id: 2, kind: 'transfer' }] } as unknown as DataSnapshot
    const back = parseBackup(JSON.stringify(tabsToBackup(asSheets(snapshotToTabs(data, 1)))))
    for (const [k, r] of Object.entries(full)) {
      const kept = new Set((back[k as keyof DataSnapshot] as object[]).flatMap((x) => Object.entries(x).filter(([, v]) => v !== undefined).map(([f]) => f)))
      expect([...kept].sort(), k).toEqual(Object.keys(r).sort())
    }
  })
})
