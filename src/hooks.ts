import { useEffect, useMemo, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { todayISO } from './lib/format'
import {
  db,
  monthRange,
  PREF_SPEND_CARRY,
  type Bill,
  type Budget,
  type Category,
  type Transaction,
  type Trip,
  type TripExpense,
  type TripMember,
  type TripSettlement,
  type Wallet,
} from './db'

// Hằng rỗng dùng chung để giữ tham chiếu ổn định khi đang tải
const NO_WALLETS: Wallet[] = []
const NO_CATEGORIES: Category[] = []
const NO_TXS: Transaction[] = []
const NO_BUDGETS: Budget[] = []
const NO_BILLS: Bill[] = []

export const useWallets = () => useLiveQuery(() => db.wallets.toArray(), [], NO_WALLETS)
export const useCategories = () => useLiveQuery(() => db.categories.toArray(), [], NO_CATEGORIES)
export const useBudgets = () => useLiveQuery(() => db.budgets.toArray(), [], NO_BUDGETS)
export const useAllTransactions = () => useLiveQuery(() => db.transactions.toArray(), [], NO_TXS)
/** Chi phí cố định hằng tháng. undefined = đang tải (để không nháy trạng thái rỗng). */
export const useBills = () => useLiveQuery(() => db.bills.toArray(), [])
export const useBillsOrEmpty = () => useLiveQuery(() => db.bills.toArray(), [], NO_BILLS)
/** Tháng bắt đầu kết chuyển "Còn tiêu được"; undefined = tắt (hoặc đang tải) */
export const useSpendableCarryFrom = () => useLiveQuery(() => db.prefs.get(PREF_SPEND_CARRY), [])?.value
/** Mọi giao dịch trả chi phí cố định (ít, đọc qua index billId). */
export const useBillTransactions = () =>
  useLiveQuery(() => db.transactions.where('billId').aboveOrEqual(0).toArray(), [], NO_TXS)

/**
 * Ngày hôm nay (YYYY-MM-DD), tự cập nhật khi qua nửa đêm và khi app được mở lại từ nền
 * (PWA trên điện thoại thường không tải lại trang, nên không thể chỉ tính lúc render).
 */
export function useToday(): string {
  const [today, setToday] = useState(todayISO)
  useEffect(() => {
    const refresh = () => setToday(todayISO())
    const now = new Date()
    const nextMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 1)
    const timer = setTimeout(refresh, nextMidnight.getTime() - now.getTime())
    document.addEventListener('visibilitychange', refresh)
    window.addEventListener('focus', refresh)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', refresh)
      window.removeEventListener('focus', refresh)
    }
  }, [today])
  return today
}

/** Giao dịch từ đầu `fromMonth` đến hết `toMonth` (YYYY-MM). */
export function useTransactionsBetween(fromMonth: string, toMonth: string) {
  return useLiveQuery(
    () => db.transactions.where('date').between(monthRange(fromMonth)[0], monthRange(toMonth)[1], true, true).toArray(),
    [fromMonth, toMonth],
    NO_TXS,
  )
}

/** Mọi giao dịch, chỉ đọc khi cần (đang tìm kiếm). undefined = không cần hoặc đang tải */
export const useAllTransactionsWhen = (needed: boolean) => useLiveQuery(async () => (needed ? await db.transactions.toArray() : undefined), [needed])

export const useMonthTransactions = (month: string) => useTransactionsBetween(month, month)

export interface TripBundle {
  trip: Trip
  members: TripMember[]
  expenses: TripExpense[]
  settlements: TripSettlement[]
}

/** undefined = đang tải; null = không tồn tại */
export function useTrip(tripId: number): TripBundle | null | undefined {
  return useLiveQuery(async () => {
    const trip = await db.trips.get(tripId)
    if (!trip) return null
    const [members, expenses, settlements] = await Promise.all([
      db.tripMembers.where('tripId').equals(tripId).toArray(),
      db.tripExpenses.where('tripId').equals(tripId).toArray(),
      db.tripSettlements.where('tripId').equals(tripId).toArray(),
    ])
    return { trip, members, expenses, settlements }
  }, [tripId])
}

/** Tất cả chuyến đi (dữ liệu nhỏ nên đọc 1 lần rồi gom theo tripId). undefined = đang tải. */
export function useAllTrips(): TripBundle[] | undefined {
  return useLiveQuery(async () => {
    const [trips, members, expenses, settlements] = await Promise.all([
      db.trips.toArray(),
      db.tripMembers.toArray(),
      db.tripExpenses.toArray(),
      db.tripSettlements.toArray(),
    ])
    return trips.map((trip) => ({
      trip,
      members: members.filter((m) => m.tripId === trip.id),
      expenses: expenses.filter((e) => e.tripId === trip.id),
      settlements: settlements.filter((s) => s.tripId === trip.id),
    }))
  }, [])
}

export interface Lookup {
  wallets: Wallet[]
  categories: Category[]
  walletById: Map<number, Wallet>
  categoryById: Map<number, Category>
}

export function useLookup(): Lookup {
  const wallets = useWallets()
  const categories = useCategories()
  return useMemo(
    () => ({
      wallets,
      categories,
      walletById: new Map(wallets.map((w) => [w.id, w])),
      categoryById: new Map(categories.map((c) => [c.id, c])),
    }),
    [wallets, categories],
  )
}
