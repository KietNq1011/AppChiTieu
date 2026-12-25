/**
 * Đi chung: chia tiền nhóm + suy ra giao dịch cho sổ cá nhân của "tôi".
 * Toàn bộ là hàm thuần (không đụng DB) để dễ test.
 *
 * Quy tắc ghi sổ cá nhân:
 *  1. Khoản tôi trả  -> 1 giao dịch chi = toàn bộ số tiền tôi trả.
 *  2. Người khác trả lại tôi -> cấn trừ (giảm) vào các khoản tôi đã trả, theo thứ tự cũ nhất trước,
 *     và ghi chú "X trả lại ...". Nếu tiền về ví khác ví đã trả -> thêm 1 giao dịch chuyển ví.
 *  3. Khoản người khác trả mà tôi có tham gia -> tự cấn trừ 2 chiều với phần họ nợ tôi;
 *     phần còn lại tôi trả họ -> ghi chi theo đúng danh mục của khoản đó.
 *  => Khi đã thanh toán xong, tổng chi trong sổ cá nhân = đúng phần tôi phải chịu.
 */
import type { Transaction, Trip, TripExpense, TripMember, TripSettlement } from '../db'
import type { CategoryTotal } from './finance'
import { dateRangeLabel, formatVND, shortDate } from './format'

export type NewTx = Omit<Transaction, 'id'>

/** Chia đều, dư lẻ (đồng) cộng cho người có id nhỏ trước. Tổng các phần luôn = amount. */
export function splitEqual(amount: number, participantIds: number[]): Map<number, number> {
  const ids = [...new Set(participantIds)].sort((a, b) => a - b)
  const shares = new Map<number, number>()
  if (ids.length === 0) return shares
  const base = Math.floor(amount / ids.length)
  let rest = amount - base * ids.length
  for (const id of ids) {
    shares.set(id, base + (rest > 0 ? 1 : 0))
    if (rest > 0) rest--
  }
  return shares
}

export interface MemberTotals {
  memberId: number
  /** Đã trả */
  paid: number
  /** Phải chịu */
  share: number
  /** > 0: được nhận lại; < 0: phải trả thêm */
  net: number
}

export function memberTotals(members: TripMember[], expenses: TripExpense[]): MemberTotals[] {
  const map = new Map(members.map((m) => [m.id, { memberId: m.id, paid: 0, share: 0, net: 0 }]))
  for (const e of expenses) {
    const payer = map.get(e.paidBy)
    if (payer) payer.paid += e.amount
    for (const [id, s] of splitEqual(e.amount, e.participantIds)) {
      const row = map.get(id)
      if (row) row.share += s
    }
  }
  for (const r of map.values()) r.net = r.paid - r.share
  return [...map.values()]
}

export const tripTotal = (expenses: TripExpense[]) => expenses.reduce((s, e) => s + e.amount, 0)

export function tripCategoryTotals(expenses: TripExpense[]): CategoryTotal[] {
  const map = new Map<number, number>()
  for (const e of expenses) map.set(e.categoryId, (map.get(e.categoryId) ?? 0) + e.amount)
  return [...map].map(([categoryId, total]) => ({ categoryId, total })).sort((a, b) => b.total - a.total)
}

export function tripDates(expenses: TripExpense[]): { from?: string; to?: string } {
  if (!expenses.length) return {}
  const dates = expenses.map((e) => e.date).sort()
  return { from: dates[0], to: dates[dates.length - 1] }
}

export function isMemberUsed(memberId: number, expenses: TripExpense[], settlements: TripSettlement[]): boolean {
  return (
    expenses.some((e) => e.paidBy === memberId || e.participantIds.includes(memberId)) ||
    settlements.some((s) => s.memberId === memberId)
  )
}

const byTime = (a: { date: string; createdAt: number }, b: { date: string; createdAt: number }) =>
  a.date === b.date ? a.createdAt - b.createdAt : a.date < b.date ? -1 : 1

/** Công nợ giữa tôi và 1 thành viên (chỉ tính các khoản liên quan trực tiếp tới tôi). */
export interface MemberStatus {
  memberId: number
  /** Còn nợ tôi */
  owesMe: number
  /** Tôi còn nợ */
  iOwe: number
  /** Đã cấn trừ 2 chiều */
  offset: number
  /** Đã nhận từ họ */
  received: number
  /** Đã trả cho họ */
  paid: number
  /** Thanh toán ghi nhận vượt số nợ (do sửa khoản chi sau đó) */
  excess: number
}

export interface TripLedger {
  /** Giao dịch cần có trong sổ cá nhân cho chuyến này */
  txs: NewTx[]
  status: MemberStatus[]
}

interface QueueItem {
  e: TripExpense
  left: number
}

export function computeTrip(trip: Trip, members: TripMember[], expenses: TripExpense[], settlements: TripSettlement[]): TripLedger {
  const me = members.find((m) => m.isMe)
  if (!me) return { txs: [], status: [] }

  const tag = trip.name
  const exps = [...expenses].sort(byTime)
  const shares = new Map(exps.map((e) => [e.id, splitEqual(e.amount, e.participantIds)]))
  const out: NewTx[] = []
  const tx = (t: Omit<NewTx, 'tripId'>) => out.push({ ...t, tripId: trip.id })

  // Khoản tôi trả: số tiền còn lại trong sổ + ghi chú cấn trừ
  const mine = new Map<number, { e: TripExpense; amount: number; notes: string[] }>()
  for (const e of exps) {
    if (e.paidBy === me.id && e.walletId != null) mine.set(e.id, { e, amount: e.amount, notes: [] })
  }

  const status: MemberStatus[] = []
  for (const m of members) {
    if (m.isMe) continue
    const st: MemberStatus = { memberId: m.id, owesMe: 0, iOwe: 0, offset: 0, received: 0, paid: 0, excess: 0 }
    const recv: QueueItem[] = exps
      .filter((e) => mine.has(e.id) && (shares.get(e.id)!.get(m.id) ?? 0) > 0)
      .map((e) => ({ e, left: shares.get(e.id)!.get(m.id)! }))
    const pay: QueueItem[] = exps
      .filter((e) => e.paidBy === m.id && (shares.get(e.id)!.get(me.id) ?? 0) > 0)
      .map((e) => ({ e, left: shares.get(e.id)!.get(me.id)! }))

    // 1) Cấn trừ 2 chiều: phần họ nợ tôi <-> phần tôi nợ họ
    for (let i = 0, j = 0; i < recv.length && j < pay.length; ) {
      const r = recv[i]
      const p = pay[j]
      const a = Math.min(r.left, p.left)
      r.left -= a
      p.left -= a
      st.offset += a
      const t = mine.get(r.e.id)!
      t.amount -= a
      t.notes.push(`cấn trừ với ${m.name} ${formatVND(a)}`)
      tx({
        kind: 'expense',
        amount: a,
        categoryId: p.e.categoryId,
        walletId: r.e.walletId!,
        date: p.e.date,
        note: `${tag}: phần của tôi – ${p.e.desc} (${m.name} trả, cấn trừ)`,
        createdAt: p.e.createdAt,
      })
      if (r.left === 0) i++
      if (p.left === 0) j++
    }

    // 2) Các lần thanh toán đã ghi nhận, theo thời gian
    for (const s of settlements.filter((x) => x.memberId === m.id).sort(byTime)) {
      let left = s.amount
      if (s.direction === 'in') {
        for (const r of recv) {
          if (left === 0) break
          const a = Math.min(r.left, left)
          if (a === 0) continue
          r.left -= a
          left -= a
          st.received += a
          const t = mine.get(r.e.id)!
          t.amount -= a
          t.notes.push(`${m.name} trả lại ${formatVND(a)} (${shortDate(s.date)})`)
          if (s.walletId !== r.e.walletId) {
            tx({
              kind: 'transfer',
              amount: a,
              walletId: r.e.walletId!,
              toWalletId: s.walletId,
              date: s.date,
              note: `${tag}: ${m.name} trả lại (vào ví khác ví đã chi)`,
              createdAt: s.createdAt,
            })
          }
        }
      } else {
        for (const p of pay) {
          if (left === 0) break
          const a = Math.min(p.left, left)
          if (a === 0) continue
          p.left -= a
          left -= a
          st.paid += a
          tx({
            kind: 'expense',
            amount: a,
            categoryId: p.e.categoryId,
            walletId: s.walletId,
            date: s.date,
            note: `${tag}: trả ${m.name} – ${p.e.desc}`,
            createdAt: s.createdAt,
          })
        }
      }
      st.excess += left
    }

    st.owesMe = recv.reduce((sum, r) => sum + r.left, 0)
    st.iOwe = pay.reduce((sum, p) => sum + p.left, 0)
    status.push(st)
  }

  // 3) Khoản tôi trả: còn bao nhiêu thì ghi bấy nhiêu, kèm ghi chú
  for (const t of mine.values()) {
    if (t.amount <= 0) continue
    const n = t.e.participantIds.length
    const who = !t.e.participantIds.includes(me.id) ? `trả hộ ${n} người` : n > 1 ? `chia ${n} người` : ''
    tx({
      kind: 'expense',
      amount: t.amount,
      categoryId: t.e.categoryId,
      walletId: t.e.walletId!,
      date: t.e.date,
      note: [`${tag}: ${t.e.desc}`, who, ...t.notes].filter(Boolean).join(' · '),
      createdAt: t.e.createdAt,
    })
  }

  return { txs: mergeTxs(out), status }
}

/** Gộp các mảnh giống hệt nhau (cùng loại/ví/ngày/ghi chú) thành 1 giao dịch. */
function mergeTxs(txs: NewTx[]): NewTx[] {
  const map = new Map<string, NewTx>()
  for (const t of txs) {
    const key = [t.kind, t.categoryId, t.walletId, t.toWalletId, t.date, t.note].join('|')
    const cur = map.get(key)
    if (cur) cur.amount += t.amount
    else map.set(key, { ...t })
  }
  return [...map.values()]
}

export function myBalance(status: MemberStatus[]): { owedToMe: number; iOwe: number } {
  return {
    owedToMe: status.reduce((s, x) => s + x.owesMe, 0),
    iOwe: status.reduce((s, x) => s + x.iOwe, 0),
  }
}

/** Văn bản tổng kết để gửi vào nhóm chat. */
export function tripSummaryText(p: {
  trip: Trip
  members: TripMember[]
  expenses: TripExpense[]
  status: MemberStatus[]
  categoryLabel: (id: number) => string
}): string {
  const { trip, members, expenses, status, categoryLabel } = p
  const name = (id: number) => members.find((m) => m.id === id)?.name ?? '?'
  const me = members.find((m) => m.isMe)
  const total = tripTotal(expenses)
  const { from, to } = tripDates(expenses)
  const L: string[] = []

  L.push(`🧳 ${trip.name}`)
  L.push([dateRangeLabel(from, to), `${members.length} người`, `${expenses.length} khoản chi`].filter(Boolean).join(' · '))
  L.push(`Tổng chi: ${formatVND(total)} · TB ${formatVND(members.length ? total / members.length : 0)}/người`)

  L.push('', '👥 Ai trả / ai chịu')
  for (const t of memberTotals(members, expenses)) {
    const net = t.net > 0 ? `được nhận lại ${formatVND(t.net)}` : t.net < 0 ? `cần trả thêm ${formatVND(-t.net)}` : 'đã cân bằng'
    L.push(`• ${name(t.memberId)}: đã trả ${formatVND(t.paid)} · phần chịu ${formatVND(t.share)} → ${net}`)
  }

  const cats = tripCategoryTotals(expenses)
  if (cats.length) {
    L.push('', '🗂 Theo danh mục')
    for (const c of cats) L.push(`• ${categoryLabel(c.categoryId)}: ${formatVND(c.total)} (${Math.round((c.total / total) * 100)}%)`)
  }

  if (me && members.length > 1) {
    L.push('', `💸 Thanh toán với ${me.name}`)
    const pending = status.filter((s) => s.owesMe > 0 || s.iOwe > 0)
    if (!pending.length) L.push('• Đã thanh toán xong ✓')
    for (const s of pending) {
      if (s.owesMe > 0) L.push(`• ${name(s.memberId)} cần trả ${me.name} ${formatVND(s.owesMe)}`)
      if (s.iOwe > 0) L.push(`• ${me.name} cần trả ${name(s.memberId)} ${formatVND(s.iOwe)}`)
    }
  }

  if (expenses.length) {
    L.push('', `🧾 Chi tiết`)
    for (const e of [...expenses].sort(byTime)) {
      const who = e.participantIds.length === members.length ? 'cả nhóm' : e.participantIds.map(name).join(', ')
      L.push(`• ${shortDate(e.date)} ${e.desc}: ${formatVND(e.amount)} – ${name(e.paidBy)} trả – chia ${who}`)
    }
  }
  return L.join('\n')
}
