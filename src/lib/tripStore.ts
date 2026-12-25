import { db, type TripExpense, type TripSettlement } from '../db'
import { computeTrip, isMemberUsed } from './split'

/**
 * Mọi thay đổi của chuyến đi chạy trong 1 transaction, rồi dựng lại các giao dịch tự động
 * của chuyến trong sổ cá nhân (xóa hết giao dịch có tripId, tạo lại từ dữ liệu chuyến đi).
 */
function inTripTx<T>(fn: () => Promise<T>): Promise<T> {
  return db.transaction('rw', [db.trips, db.tripMembers, db.tripExpenses, db.tripSettlements, db.transactions], fn)
}

async function rebuildLedger(tripId: number): Promise<void> {
  await db.transactions.where('tripId').equals(tripId).delete()
  const trip = await db.trips.get(tripId)
  if (!trip) return
  const [members, expenses, settlements] = await Promise.all([
    db.tripMembers.where('tripId').equals(tripId).toArray(),
    db.tripExpenses.where('tripId').equals(tripId).toArray(),
    db.tripSettlements.where('tripId').equals(tripId).toArray(),
  ])
  const { txs } = computeTrip(trip, members, expenses, settlements)
  if (txs.length) await db.transactions.bulkAdd(txs)
}

export function createTrip(name: string, meName: string, others: string[]): Promise<number> {
  return inTripTx(async () => {
    const tripId = await db.trips.add({ name, closed: false, createdAt: Date.now() })
    await db.tripMembers.bulkAdd([
      { tripId, name: meName, isMe: true },
      ...others.map((n) => ({ tripId, name: n, isMe: false })),
    ])
    return tripId
  })
}

export interface MemberEdit {
  id?: number
  name: string
  isMe: boolean
}

export function updateTrip(tripId: number, patch: { name: string; closed: boolean }, members: MemberEdit[]): Promise<void> {
  return inTripTx(async () => {
    const [existing, expenses, settlements] = await Promise.all([
      db.tripMembers.where('tripId').equals(tripId).toArray(),
      db.tripExpenses.where('tripId').equals(tripId).toArray(),
      db.tripSettlements.where('tripId').equals(tripId).toArray(),
    ])
    const keep = new Set(members.map((m) => m.id).filter((id) => id != null))
    const removed = existing.filter((m) => !m.isMe && !keep.has(m.id))
    const blocked = removed.find((m) => isMemberUsed(m.id, expenses, settlements))
    if (blocked) throw new Error(`“${blocked.name}” đã có khoản chi/thanh toán nên không xóa được`)

    await db.trips.update(tripId, patch)
    await db.tripMembers.bulkDelete(removed.map((m) => m.id))
    for (const m of members) {
      if (m.id != null) await db.tripMembers.update(m.id, { name: m.name })
      else await db.tripMembers.add({ tripId, name: m.name, isMe: false })
    }
    await rebuildLedger(tripId)
  })
}

export function deleteTrip(tripId: number): Promise<void> {
  return inTripTx(async () => {
    await Promise.all([
      db.tripMembers.where('tripId').equals(tripId).delete(),
      db.tripExpenses.where('tripId').equals(tripId).delete(),
      db.tripSettlements.where('tripId').equals(tripId).delete(),
      db.transactions.where('tripId').equals(tripId).delete(),
    ])
    await db.trips.delete(tripId)
  })
}

export type TripExpenseInput = Omit<TripExpense, 'id' | 'createdAt'>

export function saveTripExpense(data: TripExpenseInput, id?: number): Promise<void> {
  return inTripTx(async () => {
    if (id != null) await db.tripExpenses.update(id, data)
    else await db.tripExpenses.add({ ...data, createdAt: Date.now() })
    await rebuildLedger(data.tripId)
  })
}

export function deleteTripExpense(e: TripExpense): Promise<void> {
  return inTripTx(async () => {
    await db.tripExpenses.delete(e.id)
    await rebuildLedger(e.tripId)
  })
}

export function addSettlement(data: Omit<TripSettlement, 'id' | 'createdAt'>): Promise<void> {
  return inTripTx(async () => {
    await db.tripSettlements.add({ ...data, createdAt: Date.now() })
    await rebuildLedger(data.tripId)
  })
}

export function deleteSettlement(s: TripSettlement): Promise<void> {
  return inTripTx(async () => {
    await db.tripSettlements.delete(s.id)
    await rebuildLedger(s.tripId)
  })
}
