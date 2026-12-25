import { describe, expect, it } from 'vitest'
import type { Trip, TripExpense, TripMember, TripSettlement } from '../db'
import { computeTrip, isMemberUsed, memberTotals, splitEqual, tripCategoryTotals, tripSummaryText, type NewTx } from './split'

const CASH = 10
const BANK = 20
const FOOD = 1
const HOTEL = 5
const TAXI = 2

const trip: Trip = { id: 7, name: 'Đà Lạt', closed: false, createdAt: 0 }
const ME = 1
const BINH = 2
const CHI = 3
const members: TripMember[] = [
  { id: ME, tripId: 7, name: 'Tôi', isMe: true },
  { id: BINH, tripId: 7, name: 'Bình', isMe: false },
  { id: CHI, tripId: 7, name: 'Chi', isMe: false },
]

let seq = 0
const exp = (p: Partial<TripExpense> & Pick<TripExpense, 'amount' | 'paidBy' | 'participantIds'>): TripExpense => ({
  id: ++seq,
  tripId: 7,
  desc: `Khoản ${seq}`,
  categoryId: FOOD,
  date: '2026-12-20',
  createdAt: seq,
  ...p,
})
const pay = (p: Pick<TripSettlement, 'memberId' | 'direction' | 'amount' | 'walletId'> & Partial<TripSettlement>): TripSettlement => ({
  id: ++seq,
  tripId: 7,
  date: '2026-12-24',
  createdAt: seq,
  ...p,
})

const expenseSum = (txs: NewTx[]) => txs.filter((t) => t.kind === 'expense').reduce((s, t) => s + t.amount, 0)
const walletDelta = (txs: NewTx[], walletId: number) =>
  txs.reduce((s, t) => {
    if (t.kind === 'expense' && t.walletId === walletId) return s - t.amount
    if (t.kind === 'transfer' && t.walletId === walletId) return s - t.amount
    if (t.kind === 'transfer' && t.toWalletId === walletId) return s + t.amount
    return s
  }, 0)

describe('splitEqual', () => {
  it('chia đều, dư lẻ cho người đầu, tổng không đổi', () => {
    const s = splitEqual(100_000, [3, 1, 2])
    expect([...s.values()].reduce((a, b) => a + b, 0)).toBe(100_000)
    expect(s.get(1)).toBe(33_334)
    expect(s.get(2)).toBe(33_333)
    expect(s.get(3)).toBe(33_333)
  })
  it('bỏ trùng, danh sách rỗng', () => {
    expect([...splitEqual(10, [1, 1]).entries()]).toEqual([[1, 10]])
    expect(splitEqual(10, []).size).toBe(0)
  })
})

describe('memberTotals & tripCategoryTotals', () => {
  it('đã trả / phải chịu / chênh lệch', () => {
    const exps = [
      exp({ amount: 3_000_000, paidBy: ME, participantIds: [ME, BINH, CHI], walletId: CASH, categoryId: HOTEL }),
      exp({ amount: 600_000, paidBy: BINH, participantIds: [ME, BINH, CHI] }),
    ]
    expect(memberTotals(members, exps)).toEqual([
      { memberId: ME, paid: 3_000_000, share: 1_200_000, net: 1_800_000 },
      { memberId: BINH, paid: 600_000, share: 1_200_000, net: -600_000 },
      { memberId: CHI, paid: 0, share: 1_200_000, net: -1_200_000 },
    ])
    expect(tripCategoryTotals(exps)).toEqual([
      { categoryId: HOTEL, total: 3_000_000 },
      { categoryId: FOOD, total: 600_000 },
    ])
  })
})

describe('computeTrip – ghi sổ cá nhân', () => {
  const hotel = exp({ desc: 'Khách sạn', amount: 3_000_000, paidBy: ME, participantIds: [ME, BINH, CHI], walletId: CASH, categoryId: HOTEL })
  const dinner = exp({ desc: 'Ăn tối', amount: 600_000, paidBy: BINH, participantIds: [ME, BINH, CHI], date: '2026-12-21' })

  it('tôi trả -> ghi toàn bộ; khoản người khác trả -> tự cấn trừ 2 chiều', () => {
    const { txs, status } = computeTrip(trip, members, [hotel, dinner], [])
    const hotelTx = txs.find((t) => t.categoryId === HOTEL)!
    expect(hotelTx.amount).toBe(2_800_000) // 3tr − 200k cấn trừ với Bình
    expect(hotelTx.note).toContain('cấn trừ với Bình')
    expect(hotelTx.note).toContain('chia 3 người')
    const myDinner = txs.find((t) => t.categoryId === FOOD)!
    expect(myDinner).toMatchObject({ amount: 200_000, walletId: CASH, date: '2026-12-21' })
    expect(txs.every((t) => t.tripId === 7)).toBe(true)
    // Chưa ai trả tiền: tiền mặt giảm đúng 3tr tôi đã chi
    expect(walletDelta(txs, CASH)).toBe(-3_000_000)
    expect(status.find((s) => s.memberId === BINH)).toMatchObject({ owesMe: 800_000, iOwe: 0, offset: 200_000 })
    expect(status.find((s) => s.memberId === CHI)).toMatchObject({ owesMe: 1_000_000, iOwe: 0 })
  })

  it('mọi người trả lại -> cấn trừ vào khoản tôi trả, có ghi chú; trả xong = đúng phần của tôi', () => {
    const settlements = [
      pay({ memberId: BINH, direction: 'in', amount: 800_000, walletId: BANK, date: '2026-12-22' }),
      pay({ memberId: CHI, direction: 'in', amount: 1_000_000, walletId: CASH }),
    ]
    const { txs, status } = computeTrip(trip, members, [hotel, dinner], settlements)
    const hotelTx = txs.find((t) => t.categoryId === HOTEL)!
    expect(hotelTx.amount).toBe(1_000_000)
    expect(hotelTx.note).toContain('Bình trả lại 800.000')
    expect(hotelTx.note).toContain('(22/12)')
    expect(hotelTx.note).toContain('Chi trả lại 1.000.000')
    // Bình trả vào ngân hàng (khác ví đã chi) -> có giao dịch chuyển ví
    expect(txs.filter((t) => t.kind === 'transfer')).toEqual([
      expect.objectContaining({ amount: 800_000, walletId: CASH, toWalletId: BANK }),
    ])
    // Tổng chi trong sổ = phần tôi chịu (1tr khách sạn + 200k ăn tối)
    expect(expenseSum(txs)).toBe(1_200_000)
    expect(walletDelta(txs, CASH)).toBe(-2_000_000)
    expect(walletDelta(txs, BANK)).toBe(800_000)
    expect(status.every((s) => s.owesMe === 0 && s.iOwe === 0 && s.excess === 0)).toBe(true)
  })

  it('tôi trả lại người khác -> ghi chi theo danh mục của khoản đó', () => {
    const taxi = exp({ desc: 'Taxi', amount: 300_000, paidBy: CHI, participantIds: [ME, CHI], categoryId: TAXI })
    const before = computeTrip(trip, members, [taxi], [])
    expect(before.txs).toEqual([])
    expect(before.status.find((s) => s.memberId === CHI)).toMatchObject({ iOwe: 150_000 })

    const after = computeTrip(trip, members, [taxi], [pay({ memberId: CHI, direction: 'out', amount: 150_000, walletId: BANK })])
    expect(after.txs).toEqual([expect.objectContaining({ kind: 'expense', amount: 150_000, categoryId: TAXI, walletId: BANK })])
    expect(after.status.find((s) => s.memberId === CHI)).toMatchObject({ iOwe: 0, paid: 150_000 })
  })

  it('trả hộ toàn bộ (tôi không tham gia) -> trả xong thì không còn giao dịch chi', () => {
    const gift = exp({ desc: 'Quà', amount: 400_000, paidBy: ME, participantIds: [BINH, CHI], walletId: CASH })
    const { txs } = computeTrip(trip, members, [gift], [
      pay({ memberId: BINH, direction: 'in', amount: 200_000, walletId: CASH }),
      pay({ memberId: CHI, direction: 'in', amount: 200_000, walletId: CASH }),
    ])
    expect(expenseSum(txs)).toBe(0)
  })

  it('ghi nhận thanh toán vượt số nợ -> báo excess', () => {
    const { status } = computeTrip(trip, members, [hotel], [pay({ memberId: CHI, direction: 'in', amount: 1_500_000, walletId: CASH })])
    expect(status.find((s) => s.memberId === CHI)).toMatchObject({ owesMe: 0, received: 1_000_000, excess: 500_000 })
  })
})

describe('isMemberUsed & tóm tắt', () => {
  it('thành viên đã có khoản chi thì không xóa được', () => {
    const e = exp({ amount: 1, paidBy: ME, participantIds: [ME, BINH], walletId: CASH })
    expect(isMemberUsed(BINH, [e], [])).toBe(true)
    expect(isMemberUsed(CHI, [e], [])).toBe(false)
  })

  it('văn bản tổng kết có đủ các phần', () => {
    const e1 = exp({ desc: 'Khách sạn', amount: 3_000_000, paidBy: ME, participantIds: [ME, BINH, CHI], walletId: CASH, categoryId: HOTEL })
    const { status } = computeTrip(trip, members, [e1], [])
    const text = tripSummaryText({ trip, members, expenses: [e1], status, categoryLabel: (id) => (id === HOTEL ? '🏠 Nhà ở' : '?') })
    expect(text).toContain('🧳 Đà Lạt')
    expect(text).toContain('Tôi: đã trả 3.000.000')
    expect(text).toContain('🏠 Nhà ở')
    expect(text).toContain('Bình cần trả Tôi 1.000.000')
    expect(text).toContain('Khách sạn: 3.000.000')
    expect(text).toContain('chia cả nhóm')
  })
})
