import {
  db,
  legacyUid,
  markUntracked,
  PREF_SPEND_CARRY,
  SYNC_TABLES,
  WALLET_TYPES,
  type EntityTableName,
  type SyncTableName,
  type Tombstone,
  type Bill,
  type Budget,
  type PastAmount,
  type Pref,
  type Category,
  type Transaction,
  type Trip,
  type TripExpense,
  type TripMember,
  type TripSettlement,
  type Wallet,
} from '../db'
import { mergeSnapshots, type DataSnapshot, type MergeResult } from './sync'

/**
 * v1: cơ bản. v2: + Đi chung. v3: + chi phí cố định (bills), prefs (tùy chọn).
 * v4: + uid/updatedAt mỗi bản ghi và dấu xóa (tombstones) để gộp dữ liệu giữa các máy.
 * v5: + pastAmounts (số tiền cũ của khoản cố định / hạn mức). Tăng số để bản app cũ từ chối file thay vì bỏ mất trường này.
 * Nhập được cả 5.
 * File thiếu uid (bản cũ) được gán uid suy ra từ id + createdAt (khớp với uid máy cũ tự gán khi nâng cấp).
 */
export interface BackupFile extends DataSnapshot {
  app: 'so-chi-tieu'
  version: 5
  exportedAt: string
}

const allTables = () => [
  db.wallets,
  db.categories,
  db.transactions,
  db.budgets,
  db.trips,
  db.tripMembers,
  db.tripExpenses,
  db.tripSettlements,
  db.bills,
  db.prefs,
  db.tombstones,
]

/** Toàn bộ dữ liệu hiện tại của máy này */
export function readSnapshot(): Promise<DataSnapshot> {
  return exportBackup()
}

export async function exportBackup(): Promise<BackupFile> {
  return db.transaction('r', allTables(), async () => ({
    app: 'so-chi-tieu' as const,
    version: 5 as const,
    exportedAt: new Date().toISOString(),
    wallets: await db.wallets.toArray(),
    categories: await db.categories.toArray(),
    transactions: await db.transactions.toArray(),
    budgets: await db.budgets.toArray(),
    trips: await db.trips.toArray(),
    tripMembers: await db.tripMembers.toArray(),
    tripExpenses: await db.tripExpenses.toArray(),
    tripSettlements: await db.tripSettlements.toArray(),
    bills: await db.bills.toArray(),
    prefs: await db.prefs.toArray(),
    tombstones: await db.tombstones.toArray(),
  }))
}

// ---- Kiểm tra file nhập vào (không tin dữ liệu từ file) ----

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const isStr = (v: unknown): v is string => typeof v === 'string'
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/

function fail(msg: string): never {
  throw new Error(msg)
}

/** Trường kết chuyển (tùy chọn) của hạn mức / khoản cố định */
function carry(o: Record<string, unknown>): { carryOver?: true; carryFrom?: string } {
  return o.carryOver === true && isStr(o.carryFrom) && MONTH_RE.test(o.carryFrom) ? { carryOver: true, carryFrom: o.carryFrom } : {}
}

/** Các số tiền cũ (tùy chọn): bỏ mục hỏng, xếp tăng dần theo tháng, mỗi tháng 1 mục */
function past(o: Record<string, unknown>): { pastAmounts?: PastAmount[] } {
  const byMonth = new Map<string, number>()
  for (const p of Array.isArray(o.pastAmounts) ? o.pastAmounts.filter(isObj) : [])
    if (isStr(p.until) && MONTH_RE.test(p.until) && isNum(p.amount) && p.amount >= 0) byMonth.set(p.until, Math.round(p.amount))
  const pastAmounts = [...byMonth].map(([until, amount]) => ({ until, amount })).sort((a, b) => (a.until < b.until ? -1 : 1))
  return pastAmounts.length ? { pastAmounts } : {}
}

/** uid + updatedAt của bản ghi (file cũ không có -> uid suy ra từ id/createdAt, updatedAt = 0) */
function meta(table: EntityTableName, o: Record<string, unknown>, tripCreatedAt?: Map<number, unknown>): { uid: string; updatedAt: number } {
  return {
    uid: isStr(o.uid) && o.uid.length > 0 && o.uid.length <= 200 ? o.uid : legacyUid(table, o, tripCreatedAt),
    updatedAt: isNum(o.updatedAt) ? o.updatedAt : 0,
  }
}

function list(obj: Record<string, unknown>, key: string): Record<string, unknown>[] {
  const v = obj[key]
  if (!Array.isArray(v) || !v.every(isObj)) fail(`Thiếu hoặc sai mục "${key}"`)
  return v
}

export function parseBackup(text: string): BackupFile {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    fail('File không phải JSON hợp lệ')
  }
  if (!isObj(raw) || raw.app !== 'so-chi-tieu') fail('File không phải bản sao lưu của Sổ Chi Tiêu')
  const version = raw.version
  if (isNum(version) && version > 5) fail('File này do bản app mới hơn tạo. Hãy cập nhật app trên máy này rồi thử lại')
  if (version !== 1 && version !== 2 && version !== 3 && version !== 4 && version !== 5) fail(`Phiên bản sao lưu không hỗ trợ: ${String(version)}`)
  const tripList = (key: string) => (version < 2 ? [] : list(raw as Record<string, unknown>, key))
  const billList = (key: string) => (version < 3 ? [] : list(raw as Record<string, unknown>, key))

  const wallets = list(raw, 'wallets').map((w, i): Wallet => {
    if (!isNum(w.id) || !isStr(w.name) || !isNum(w.initialBalance)) fail(`Ví #${i + 1} không hợp lệ`)
    return {
      id: w.id,
      name: w.name,
      type: isStr(w.type) && w.type in WALLET_TYPES ? (w.type as Wallet['type']) : 'cash',
      icon: isStr(w.icon) ? w.icon : '💵',
      initialBalance: Math.round(w.initialBalance),
      archived: w.archived === true,
      createdAt: isNum(w.createdAt) ? w.createdAt : Date.now(),
      ...meta('wallets', w),
    }
  })

  const categories = list(raw, 'categories').map((c, i): Category => {
    if (!isNum(c.id) || !isStr(c.name) || (c.kind !== 'expense' && c.kind !== 'income')) fail(`Danh mục #${i + 1} không hợp lệ`)
    return { id: c.id, name: c.name, kind: c.kind, icon: isStr(c.icon) ? c.icon : '📦', archived: c.archived === true, ...meta('categories', c) }
  })

  const transactions = list(raw, 'transactions').map((t, i): Transaction => {
    const okKind = t.kind === 'expense' || t.kind === 'income' || t.kind === 'transfer'
    if (!isNum(t.id) || !okKind || !isNum(t.amount) || t.amount <= 0 || !isNum(t.walletId) || !isStr(t.date) || !DATE_RE.test(t.date)) {
      fail(`Giao dịch #${i + 1} không hợp lệ`)
    }
    const kind = t.kind as Transaction['kind']
    return {
      id: t.id,
      kind,
      amount: Math.round(t.amount),
      walletId: t.walletId,
      toWalletId: kind === 'transfer' && isNum(t.toWalletId) ? t.toWalletId : undefined,
      categoryId: kind !== 'transfer' && isNum(t.categoryId) ? t.categoryId : undefined,
      date: t.date,
      note: isStr(t.note) ? t.note : '',
      createdAt: isNum(t.createdAt) ? t.createdAt : Date.now(),
      tripId: isNum(t.tripId) ? t.tripId : undefined,
      ...(kind === 'expense' && isNum(t.billId) && isStr(t.billMonth) && MONTH_RE.test(t.billMonth)
        ? { billId: t.billId, billMonth: t.billMonth }
        : {}),
      ...meta('transactions', t),
    }
  })

  const catUid = new Map(categories.map((c) => [c.id, c.uid]))
  const budgets = list(raw, 'budgets').map((b, i): Budget => {
    if (!isNum(b.categoryId) || !isNum(b.amount) || b.amount < 0) fail(`Ngân sách #${i + 1} không hợp lệ`)
    return { categoryId: b.categoryId, amount: Math.round(b.amount), ...past(b), ...carry(b), uid: catUid.get(b.categoryId), updatedAt: isNum(b.updatedAt) ? b.updatedAt : 0 }
  })

  const trips = tripList('trips').map((t, i): Trip => {
    if (!isNum(t.id) || !isStr(t.name)) fail(`Chuyến đi #${i + 1} không hợp lệ`)
    return { id: t.id, name: t.name, closed: t.closed === true, createdAt: isNum(t.createdAt) ? t.createdAt : Date.now(), ...meta('trips', t) }
  })

  const tripCreatedAt = new Map<number, unknown>(trips.map((t) => [t.id, t.createdAt]))
  const tripMembers = tripList('tripMembers').map((m, i): TripMember => {
    if (!isNum(m.id) || !isNum(m.tripId) || !isStr(m.name)) fail(`Thành viên #${i + 1} không hợp lệ`)
    return { id: m.id, tripId: m.tripId, name: m.name, isMe: m.isMe === true, ...meta('tripMembers', m, tripCreatedAt) }
  })

  const tripExpenses = tripList('tripExpenses').map((e, i): TripExpense => {
    const ok =
      isNum(e.id) && isNum(e.tripId) && isNum(e.amount) && e.amount > 0 && isNum(e.paidBy) && isNum(e.categoryId) &&
      Array.isArray(e.participantIds) && e.participantIds.every(isNum) && isStr(e.date) && DATE_RE.test(e.date)
    if (!ok) fail(`Khoản chi chung #${i + 1} không hợp lệ`)
    return {
      id: e.id as number,
      tripId: e.tripId as number,
      desc: isStr(e.desc) ? e.desc : '',
      amount: Math.round(e.amount as number),
      paidBy: e.paidBy as number,
      participantIds: e.participantIds as number[],
      categoryId: e.categoryId as number,
      walletId: isNum(e.walletId) ? e.walletId : undefined,
      date: e.date as string,
      createdAt: isNum(e.createdAt) ? e.createdAt : Date.now(),
      ...meta('tripExpenses', e),
    }
  })

  const tripSettlements = tripList('tripSettlements').map((s, i): TripSettlement => {
    const ok =
      isNum(s.id) && isNum(s.tripId) && isNum(s.memberId) && (s.direction === 'in' || s.direction === 'out') &&
      isNum(s.amount) && s.amount > 0 && isNum(s.walletId) && isStr(s.date) && DATE_RE.test(s.date)
    if (!ok) fail(`Thanh toán #${i + 1} không hợp lệ`)
    return {
      id: s.id as number,
      tripId: s.tripId as number,
      memberId: s.memberId as number,
      direction: s.direction as TripSettlement['direction'],
      amount: Math.round(s.amount as number),
      walletId: s.walletId as number,
      date: s.date as string,
      createdAt: isNum(s.createdAt) ? s.createdAt : Date.now(),
      ...meta('tripSettlements', s),
    }
  })

  const bills = billList('bills').map((b, i): Bill => {
    const ok =
      isNum(b.id) && isStr(b.name) && isNum(b.amount) && b.amount >= 0 && isNum(b.categoryId) && isNum(b.walletId) &&
      isNum(b.dueDay) && b.dueDay >= 1 && b.dueDay <= 31 && isStr(b.startMonth) && MONTH_RE.test(b.startMonth)
    if (!ok) fail(`Chi phí cố định #${i + 1} không hợp lệ`)
    const skipped = Array.isArray(b.skippedMonths) ? b.skippedMonths.filter((m): m is string => isStr(m) && MONTH_RE.test(m)) : []
    return {
      id: b.id as number,
      name: b.name as string,
      amount: Math.round(b.amount as number),
      categoryId: b.categoryId as number,
      walletId: b.walletId as number,
      dueDay: Math.round(b.dueDay as number),
      startMonth: b.startMonth as string,
      active: b.active !== false,
      skippedMonths: skipped,
      ...past(b),
      ...carry(b),
      createdAt: isNum(b.createdAt) ? b.createdAt : Date.now(),
      ...meta('bills', b),
    }
  })

  // Cài đặt: tùy chọn (file cũ không có); chỉ nhận khóa đã biết với giá trị hợp lệ
  const prefs: Pref[] = (Array.isArray(raw.prefs) ? raw.prefs.filter(isObj) : [])
    .filter((p) => p.key === PREF_SPEND_CARRY && isStr(p.value) && MONTH_RE.test(p.value))
    .map((p) => ({ key: p.key as string, value: p.value as string, updatedAt: isNum(p.updatedAt) ? p.updatedAt : 0 }))
    .slice(0, 1)

  const tombstones: Tombstone[] = (Array.isArray(raw.tombstones) ? raw.tombstones.filter(isObj) : [])
    .filter((t) => SYNC_TABLES.includes(t.table as SyncTableName) && isStr(t.uid) && t.uid.length <= 200 && isNum(t.deletedAt))
    .map((t) => ({ key: `${String(t.table)}:${String(t.uid)}`, table: t.table as SyncTableName, uid: t.uid as string, deletedAt: t.deletedAt as number }))

  return {
    app: 'so-chi-tieu',
    version: 5,
    exportedAt: isStr(raw.exportedAt) ? raw.exportedAt : '',
    wallets,
    categories,
    transactions,
    budgets,
    trips,
    tripMembers,
    tripExpenses,
    tripSettlements,
    bills,
    prefs,
    tombstones,
  }
}

/** Ghi đè toàn bộ dữ liệu hiện tại bằng bản sao lưu (atomic). */
export function restoreBackup(data: DataSnapshot): Promise<void> {
  return writeSnapshot(data)
}

/** Thay toàn bộ dữ liệu bằng `data` (atomic). Giữ nguyên uid/updatedAt, không tạo dấu xóa. */
export async function writeSnapshot(data: DataSnapshot): Promise<void> {
  await db.transaction('rw', allTables(), async (tx) => {
    markUntracked(tx)
    await writeAll(data)
  })
}

/**
 * Gộp `remote` vào dữ liệu máy này: đọc – gộp – ghi trong 1 transaction, nên thao tác của người dùng
 * xảy ra đúng lúc đó sẽ chờ và không bị ghi đè mất.
 */
export async function mergeIntoLocal(remote: DataSnapshot, now = Date.now()): Promise<MergeResult> {
  return db.transaction('rw', allTables(), async (tx) => {
    markUntracked(tx)
    const local = await readAll()
    const result = mergeSnapshots(local, remote, now)
    if (result.changed) await writeAll(result.data)
    return result
  })
}

async function readAll(): Promise<DataSnapshot> {
  return {
    wallets: await db.wallets.toArray(),
    categories: await db.categories.toArray(),
    transactions: await db.transactions.toArray(),
    budgets: await db.budgets.toArray(),
    trips: await db.trips.toArray(),
    tripMembers: await db.tripMembers.toArray(),
    tripExpenses: await db.tripExpenses.toArray(),
    tripSettlements: await db.tripSettlements.toArray(),
    bills: await db.bills.toArray(),
    prefs: await db.prefs.toArray(),
    tombstones: await db.tombstones.toArray(),
  }
}

/** Gọi bên trong transaction đã đánh dấu untracked */
async function writeAll(data: DataSnapshot): Promise<void> {
  await Promise.all(allTables().map((t) => t.clear()))
  await db.wallets.bulkAdd(data.wallets)
  await db.categories.bulkAdd(data.categories)
  await db.transactions.bulkAdd(data.transactions)
  await db.budgets.bulkAdd(data.budgets)
  await db.trips.bulkAdd(data.trips)
  await db.tripMembers.bulkAdd(data.tripMembers)
  await db.tripExpenses.bulkAdd(data.tripExpenses)
  await db.tripSettlements.bulkAdd(data.tripSettlements)
  await db.bills.bulkAdd(data.bills)
  await db.prefs.bulkAdd(data.prefs)
  await db.tombstones.bulkAdd(data.tombstones)
}

// ---- CSV ----

const KIND_LABEL: Record<Transaction['kind'], string> = { expense: 'Chi', income: 'Thu', transfer: 'Chuyển tiền' }

/** Chặn CSV/formula injection khi mở bằng Excel/Sheets. */
function csvCell(value: string | number): string {
  if (typeof value === 'number') return String(value)
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value
  return /[",\n\r;]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe
}

export function transactionsToCSV(txs: Transaction[], categories: Category[], wallets: Wallet[], bills: Bill[] = []): string {
  const cat = new Map(categories.map((c) => [c.id, c.name]))
  const wal = new Map(wallets.map((w) => [w.id, w.name]))
  const bil = new Map(bills.map((b) => [b.id, b.name]))
  const header = ['Ngày', 'Loại', 'Số tiền', 'Danh mục', 'Ví', 'Ví nhận', 'Ghi chú', 'Chi phí cố định']
  const rows = [...txs]
    .sort((a, b) => (a.date === b.date ? a.createdAt - b.createdAt : a.date < b.date ? -1 : 1))
    .map((t) => [
      t.date,
      KIND_LABEL[t.kind],
      t.amount,
      t.categoryId != null ? (cat.get(t.categoryId) ?? '') : '',
      wal.get(t.walletId) ?? '',
      t.toWalletId != null ? (wal.get(t.toWalletId) ?? '') : '',
      t.note,
      t.billId != null ? `${bil.get(t.billId) ?? '(đã xóa)'} – ${t.billMonth ?? ''}` : '',
    ])
  // BOM để Excel đọc đúng tiếng Việt (UTF-8)
  return '\uFEFF' + [header, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n')
}

/** Điện thoại: mở bảng chia sẻ (Zalo, Messenger, Drive…); máy tính hoặc không hỗ trợ: tải file về */
export async function shareOrDownload(name: string, content: string, title: string): Promise<'shared' | 'cancelled' | 'downloaded'> {
  const file = new File([content], name, { type: 'application/json' })
  const touch = window.matchMedia?.('(pointer: coarse)').matches
  if (touch && typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title })
      return 'shared'
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return 'cancelled'
    }
  }
  downloadFile(name, content, 'application/json')
  return 'downloaded'
}

export function downloadFile(filename: string, content: string, mime: string): void {
  const url = URL.createObjectURL(new Blob([content], { type: mime }))
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
