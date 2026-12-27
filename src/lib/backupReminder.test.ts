import { describe, expect, it } from 'vitest'
import { daysSince, isBackupDue, parseBackupState, unsavedOf, type BackupState, type Unsaved } from './backupReminder'
import type { DataSnapshot } from './sync'

const at = (iso: string) => new Date(`${iso}T10:00:00`).getTime()
const TODAY = '2026-12-24'
const state = (p: Partial<BackupState> = {}): BackupState => ({ lastAt: null, every: 7, snoozedUntil: null, ...p })
const some = (p: Partial<Unsaved> = {}): Unsaved => ({ items: 3, changed: true, firstAt: at('2026-12-01'), ...p })

const empty: DataSnapshot = {
  wallets: [], categories: [], transactions: [], budgets: [], trips: [], tripMembers: [], tripExpenses: [], tripSettlements: [], bills: [], prefs: [], tombstones: [],
}
const tx = (id: number, updatedAt: number, extra = {}) => ({ id, kind: 'expense' as const, amount: 1000, walletId: 1, categoryId: 1, date: TODAY, note: '', createdAt: at('2026-12-01') + id, uid: `t${id}`, updatedAt, ...extra })

describe('isBackupDue', () => {
  it('đủ 7 ngày từ lần sao lưu trước và có thay đổi -> nhắc', () => {
    expect(isBackupDue(state({ lastAt: at('2026-12-17') }), some(), TODAY)).toBe(true)
    expect(isBackupDue(state({ lastAt: at('2026-12-18') }), some(), TODAY)).toBe(false)
  })
  it('không có gì mới -> không nhắc dù đã lâu', () => {
    expect(isBackupDue(state({ lastAt: at('2026-01-01') }), some({ items: 0, changed: false }), TODAY)).toBe(false)
  })
  it('chưa sao lưu lần nào -> tính từ khoản đầu tiên', () => {
    expect(isBackupDue(state(), some({ firstAt: at('2026-12-17') }), TODAY)).toBe(true)
    expect(isBackupDue(state(), some({ firstAt: at('2026-12-20') }), TODAY)).toBe(false)
    expect(isBackupDue(state(), some({ items: 0, changed: false, firstAt: null }), TODAY)).toBe(false)
  })
  it('mỗi tháng, tắt, để sau', () => {
    const old = { lastAt: at('2026-12-01') }
    expect(isBackupDue(state({ ...old, every: 30 }), some(), TODAY)).toBe(false)
    expect(isBackupDue(state({ lastAt: at('2026-11-24'), every: 30 }), some(), TODAY)).toBe(true)
    expect(isBackupDue(state({ ...old, every: 0 }), some(), TODAY)).toBe(false)
    expect(isBackupDue(state({ ...old, snoozedUntil: '2026-12-25' }), some(), TODAY)).toBe(false)
    expect(isBackupDue(state({ ...old, snoozedUntil: '2026-12-24' }), some(), TODAY)).toBe(true)
  })
  it('daysSince tính theo ngày lịch, không theo 24 giờ', () => {
    expect(daysSince(new Date('2026-12-23T23:59:00').getTime(), TODAY)).toBe(1)
    expect(daysSince(new Date('2026-12-24T00:01:00').getTime(), TODAY)).toBe(0)
  })
})

describe('unsavedOf', () => {
  const last = at('2026-12-10')
  it('đếm khoản mới / vừa sửa sau lần sao lưu', () => {
    const data = { ...empty, transactions: [tx(1, last - 1), tx(2, last + 1), tx(3, last + 2)] }
    expect(unsavedOf(data, last)).toEqual({ items: 2, changed: true, firstAt: at('2026-12-01') + 1 })
    expect(unsavedOf(data, null).items).toBe(3)
    expect(unsavedOf({ ...empty, transactions: [tx(1, last - 1)] }, last)).toMatchObject({ items: 0, changed: false })
  })
  it('giao dịch tự động của chuyến đi không bị đếm 2 lần', () => {
    const e = { id: 1, tripId: 1, desc: 'Ăn tối', amount: 1000, categoryId: 1, paidBy: 1, participantIds: [1], date: TODAY, createdAt: last, uid: 'e1', updatedAt: last + 1 }
    expect(unsavedOf({ ...empty, tripExpenses: [e], transactions: [tx(1, last + 1, { tripId: 1 })] }, last).items).toBe(1)
  })
  it('chỉ xóa khoản hoặc sửa ví cũng là thay đổi', () => {
    expect(unsavedOf({ ...empty, tombstones: [{ key: 'transactions:x', table: 'transactions', uid: 'x', deletedAt: last + 1 }] }, last)).toMatchObject({ items: 0, changed: true })
    const wallet = { id: 1, name: 'Tiền mặt', type: 'cash' as const, icon: '', initialBalance: 0, archived: false, createdAt: 1, uid: 'w', updatedAt: last + 1 }
    expect(unsavedOf({ ...empty, wallets: [wallet] }, last).changed).toBe(true)
    expect(unsavedOf({ ...empty, wallets: [wallet] }, null).changed).toBe(false) // mới cài, chưa ghi gì
  })
})

describe('parseBackupState', () => {
  it('trống hoặc hỏng -> mặc định mỗi tuần', () => {
    for (const s of [null, '', '{', '5', 'null', '{"every":5,"lastAt":"x"}']) expect(parseBackupState(s)).toEqual(state())
  })
  it('đọc lại được', () => expect(parseBackupState('{"lastAt":5,"every":0,"snoozedUntil":"2026-12-27"}')).toEqual({ lastAt: 5, every: 0, snoozedUntil: '2026-12-27' }))
})
