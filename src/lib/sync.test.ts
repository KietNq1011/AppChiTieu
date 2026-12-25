import { describe, expect, it } from 'vitest'
import type { Category, Transaction, Wallet } from '../db'
import { computeTrip } from './split'
import { mergeSnapshots, type DataSnapshot } from './sync'

const empty = (): DataSnapshot => ({
  wallets: [],
  categories: [],
  transactions: [],
  budgets: [],
  trips: [],
  tripMembers: [],
  tripExpenses: [],
  tripSettlements: [],
  bills: [],
  prefs: [],
  tombstones: [],
})
const cash = (p: Partial<Wallet> = {}): Wallet => ({
  id: 1,
  name: 'Tiền mặt',
  type: 'cash',
  icon: '💵',
  initialBalance: 0,
  archived: false,
  createdAt: 1,
  uid: 'default:wallets:1',
  updatedAt: 0,
  ...p,
})
const cat = (id: number, name: string, p: Partial<Category> = {}): Category => ({
  id,
  name,
  kind: 'expense',
  icon: '🍜',
  archived: false,
  uid: `default:categories:${id}`,
  updatedAt: 0,
  ...p,
})
const tx = (id: number, uid: string, p: Partial<Transaction> = {}): Transaction => ({
  id,
  kind: 'expense',
  amount: 1000,
  walletId: 1,
  categoryId: 1,
  date: '2026-12-01',
  note: '',
  createdAt: id,
  uid,
  updatedAt: 10,
  ...p,
})
const base = (p: Partial<DataSnapshot> = {}): DataSnapshot => ({ ...empty(), wallets: [cash()], categories: [cat(1, 'Ăn uống'), cat(2, 'Đi lại')], ...p })
const byUid = (d: DataSnapshot, uid: string) => d.transactions.find((t) => t.uid === uid)

describe('gộp dữ liệu 2 máy', () => {
  it('gộp với chính nó: không có gì thay đổi', () => {
    const a = base({ transactions: [tx(1, 'a1')], budgets: [{ categoryId: 1, amount: 5, uid: 'default:categories:1', updatedAt: 1 }] })
    const r = mergeSnapshots(a, structuredClone(a))
    expect(r.changed).toBe(false)
    expect(Object.values(r.stats).every((s) => !s.added && !s.updated && !s.removed)).toBe(true)
  })

  it('thêm ở 2 máy -> có đủ cả hai; id đánh lại theo máy này, khóa ngoại đúng', () => {
    const a = base({ transactions: [tx(1, 'a1', { note: 'Cơm A' })] })
    const b = base({
      wallets: [cash(), { ...cash(), id: 2, name: 'VCB', type: 'bank', uid: 'w-b', createdAt: 5 }],
      transactions: [tx(1, 'b1', { note: 'Grab B', walletId: 2, categoryId: 2 })],
    })
    const r = mergeSnapshots(a, b)
    expect(r.data.transactions.map((t) => t.note).sort()).toEqual(['Cơm A', 'Grab B'])
    const vcb = r.data.wallets.find((w) => w.uid === 'w-b')!
    expect(vcb.id).toBe(2)
    expect(byUid(r.data, 'a1')!.id).toBe(1)
    expect(byUid(r.data, 'b1')).toMatchObject({ id: 2, walletId: vcb.id, categoryId: 2 })
    expect(r.stats.transactions).toEqual({ added: 1, updated: 0, removed: 0 })
    expect(r.stats.wallets.added).toBe(1)
    expect(r.data.categories).toHaveLength(2) // danh mục mặc định không bị nhân đôi
  })

  it('danh mục tạo riêng ở 2 máy nhưng trùng tên -> một danh mục', () => {
    const a = base({ categories: [cat(1, 'Ăn uống'), cat(2, 'Đi lại'), cat(16, 'Cafe', { uid: 'zzz' })], transactions: [tx(1, 'a1', { categoryId: 16 })] })
    const b = base({ categories: [cat(1, 'Ăn uống'), cat(2, 'Đi lại'), cat(20, ' cafe ', { uid: 'aaa' })], transactions: [tx(1, 'b1', { categoryId: 20 })] })
    const r = mergeSnapshots(a, b)
    const cafes = r.data.categories.filter((c) => c.name.trim().toLowerCase() === 'cafe')
    expect(cafes).toHaveLength(1)
    expect(cafes[0]).toMatchObject({ id: 16, uid: 'aaa' })
    expect(r.data.transactions.map((t) => t.categoryId)).toEqual([16, 16])
    // Máy kia gộp lại cũng ra uid 'aaa' -> lần sau khớp theo uid
    expect(mergeSnapshots(b, r.data).data.categories.find((c) => c.uid === 'aaa')?.id).toBe(20)
  })

  it('cùng 1 khoản sửa ở 2 máy: giữ bản sửa sau; bằng giờ thì 2 chiều vẫn ra cùng kết quả', () => {
    const a = base({ transactions: [tx(1, 't', { note: 'A', updatedAt: 100 })] })
    const b = base({ transactions: [tx(1, 't', { note: 'B', updatedAt: 200 })] })
    expect(byUid(mergeSnapshots(a, b).data, 't')!.note).toBe('B')
    expect(byUid(mergeSnapshots(b, a).data, 't')!.note).toBe('B')
    expect(mergeSnapshots(a, b).stats.transactions.updated).toBe(1)
    const a2 = base({ transactions: [tx(1, 't', { note: 'A', updatedAt: 100 })] })
    const b2 = base({ transactions: [tx(1, 't', { note: 'B', updatedAt: 100 })] })
    expect(byUid(mergeSnapshots(a2, b2).data, 't')!.note).toBe(byUid(mergeSnapshots(b2, a2).data, 't')!.note)
  })

  it('dấu xóa mới hơn -> xóa; sửa sau khi bị xóa -> giữ; khoản đã xóa ở máy này không sống lại', () => {
    const del = { key: 'transactions:t', table: 'transactions' as const, uid: 't', deletedAt: 150 }
    const a = base({ transactions: [tx(1, 't', { updatedAt: 100 })] })
    const b = base({ tombstones: [del] })
    let r = mergeSnapshots(a, b)
    expect(r.data.transactions).toEqual([])
    expect(r.stats.transactions.removed).toBe(1)
    expect(r.data.tombstones).toEqual([del])

    r = mergeSnapshots(base({ transactions: [tx(1, 't', { updatedAt: 200 })] }), b)
    expect(r.data.transactions).toHaveLength(1)
    expect(r.data.tombstones).toEqual([])

    r = mergeSnapshots(b, a)
    expect(r.data.transactions).toEqual([])
    expect(r.stats.transactions.added).toBe(0)
  })

  it('máy kia xóa ví nhưng máy này còn giao dịch trong ví -> giữ ví, đánh dấu sửa bây giờ', () => {
    const vcb = { ...cash(), id: 2, name: 'VCB', type: 'bank' as const, uid: 'w2', createdAt: 2, updatedAt: 10 }
    const a = base({ wallets: [cash(), vcb], transactions: [tx(1, 't1', { walletId: 2, updatedAt: 300 })] })
    const b = base({ tombstones: [{ key: 'wallets:w2', table: 'wallets', uid: 'w2', deletedAt: 200 }] })
    const r = mergeSnapshots(a, b, 999)
    expect(r.data.wallets.find((w) => w.uid === 'w2')).toMatchObject({ id: 2, updatedAt: 999 })
    expect(r.data.tombstones).toEqual([])
    // Chiều ngược lại: máy đã xóa ví nhận giao dịch mới -> ví quay lại
    const r2 = mergeSnapshots(b, a, 999)
    expect(r2.data.wallets.map((w) => w.uid)).toContain('w2')
    expect(r2.data.transactions[0].walletId).toBe(r2.data.wallets.find((w) => w.uid === 'w2')!.id)
  })

  it('hạn mức khớp theo danh mục (dù id khác nhau giữa 2 máy); danh mục bị xóa thì bỏ hạn mức', () => {
    const a = base({ budgets: [{ categoryId: 1, amount: 100, uid: 'default:categories:1', updatedAt: 5 }] })
    const b = base({
      categories: [cat(2, 'Đi lại'), cat(7, 'Ăn uống', { uid: 'default:categories:1' })],
      budgets: [{ categoryId: 7, amount: 200, uid: 'default:categories:1', updatedAt: 9 }],
    })
    const r = mergeSnapshots(a, b)
    expect(r.data.budgets).toEqual([{ categoryId: 1, amount: 200, uid: 'default:categories:1', updatedAt: 9 }])
    expect(r.stats.budgets.updated).toBe(1)
    const c = base({ tombstones: [{ key: 'categories:default:categories:1', table: 'categories', uid: 'default:categories:1', deletedAt: 50 }] })
    expect(mergeSnapshots(a, c).data.budgets).toEqual([])
  })

  it('chuyến đi chung: gộp dữ liệu chuyến đi, dựng lại giao dịch tự động (không nhân đôi)', () => {
    const trip = { id: 1, uid: 'trip1', name: 'Đà Lạt', closed: false, createdAt: 1, updatedAt: 1 }
    const members = [
      { id: 1, tripId: 1, name: 'Tôi', isMe: true, uid: 'm1', updatedAt: 1 },
      { id: 2, tripId: 1, name: 'Bình', isMe: false, uid: 'm2', updatedAt: 1 },
    ]
    const expense = { id: 1, tripId: 1, desc: 'Ăn', amount: 100_000, paidBy: 1, participantIds: [1, 2], categoryId: 1, walletId: 1, date: '2026-12-01', createdAt: 1, uid: 'e1', updatedAt: 1 }
    const derived = computeTrip(trip, members, [expense], []).txs.map((t, i) => ({ ...t, id: 1 + i, uid: `d${i}`, updatedAt: 1 }))
    const b = base({ trips: [trip], tripMembers: members, tripExpenses: [expense], transactions: derived })
    const a = base({ transactions: [tx(5, 'a5')] })
    const r = mergeSnapshots(a, b)
    const auto = r.data.transactions.filter((t) => t.tripId != null)
    expect(auto).toHaveLength(derived.length)
    const oldUids = new Set<string | undefined>(derived.map((t) => t.uid))
    expect(auto.every((t) => t.tripId === r.data.trips[0].id && t.id! > 5 && !oldUids.has(t.uid))).toBe(true)
    expect(r.data.tripExpenses[0].participantIds).toEqual(r.data.tripMembers.map((m) => m.id))
    expect(r.stats.trips.added).toBe(2) // chuyến + khoản chi (thành viên không đếm)
    expect(r.stats.transactions.added).toBe(0) // giao dịch tự động không tính
    // Gộp lại lần nữa: không có gì mới
    expect(mergeSnapshots(r.data, b).changed).toBe(false)
  })

  it('cài đặt: bản mới hơn thắng; dấu xóa mới hơn thì tắt', () => {
    const a = base({ prefs: [{ key: 'spendableCarryFrom', value: '2026-10', updatedAt: 5 }] })
    const b = base({ prefs: [{ key: 'spendableCarryFrom', value: '2026-11', updatedAt: 9 }] })
    expect(mergeSnapshots(a, b).data.prefs).toEqual([{ key: 'spendableCarryFrom', value: '2026-11', updatedAt: 9 }])
    const off = base({ tombstones: [{ key: 'prefs:spendableCarryFrom', table: 'prefs', uid: 'spendableCarryFrom', deletedAt: 7 }] })
    expect(mergeSnapshots(a, off).data.prefs).toEqual([])
  })

  it('gộp 2 chiều (A nhận của B, rồi B nhận của A) -> 2 máy giống nhau', () => {
    const a = base({
      categories: [cat(1, 'Ăn uống'), cat(2, 'Đi lại'), cat(16, 'Cafe', { uid: 'c-a' })],
      transactions: [tx(1, 'x', { note: 'chung', updatedAt: 50 }), tx(2, 'a-only', { categoryId: 16 }), tx(3, 'del-by-b', { updatedAt: 20 })],
    })
    const b = base({
      categories: [cat(1, 'Ăn uống'), cat(2, 'Đi lại'), cat(16, 'Cafe', { uid: 'c-b' })],
      transactions: [tx(1, 'x', { note: 'chung (B sửa)', updatedAt: 60 }), tx(2, 'b-only', { categoryId: 16, amount: 7 })],
      tombstones: [{ key: 'transactions:del-by-b', table: 'transactions', uid: 'del-by-b', deletedAt: 30 }],
    })
    const a1 = mergeSnapshots(a, b).data
    const b1 = mergeSnapshots(b, a1).data
    const view = (d: DataSnapshot) =>
      d.transactions
        .map((t) => `${t.uid}|${t.note}|${t.amount}|${d.categories.find((c) => c.id === t.categoryId)?.uid}`)
        .sort()
    expect(view(a1)).toEqual(view(b1))
    expect(view(a1)).toEqual(['a-only||1000|c-a', 'b-only||7|c-a', 'x|chung (B sửa)|1000|default:categories:1'])
    expect(mergeSnapshots(a1, b1).changed).toBe(false)
    expect(mergeSnapshots(b1, a1).changed).toBe(false)
  })
})
