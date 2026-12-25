import Dexie, { type EntityTable, type Transaction as DexieTransaction } from 'dexie'

export type TxKind = 'expense' | 'income' | 'transfer'
export type CategoryKind = Exclude<TxKind, 'transfer'>
export type WalletType = 'cash' | 'bank' | 'card' | 'ewallet' | 'saving'

/**
 * Thông tin đồng bộ, do hook bên dưới tự điền (code ghi dữ liệu không cần đặt):
 * uid = định danh chung giữa các máy (id số chỉ có nghĩa trên từng máy), updatedAt = lần sửa cuối (ms).
 */
export interface SyncMeta {
  uid?: string
  updatedAt?: number
}

export interface Wallet extends SyncMeta {
  id: number
  name: string
  type: WalletType
  icon: string
  /** Số dư ban đầu, đơn vị đồng (số nguyên) */
  initialBalance: number
  archived: boolean
  createdAt: number
}

export interface Category extends SyncMeta {
  id: number
  name: string
  kind: CategoryKind
  icon: string
  archived: boolean
}

export interface Transaction extends SyncMeta {
  id: number
  kind: TxKind
  /** Luôn > 0, đơn vị đồng (số nguyên). Dấu được suy ra từ kind. */
  amount: number
  walletId: number
  /** Chỉ dùng khi kind = 'transfer' */
  toWalletId?: number
  /** Chỉ dùng khi kind = 'expense' | 'income' */
  categoryId?: number
  /** YYYY-MM-DD theo giờ địa phương */
  date: string
  note: string
  createdAt: number
  /** Có giá trị = giao dịch được tạo tự động từ chuyến đi chung (không sửa tay). */
  tripId?: number
  /** Có giá trị = giao dịch trả cho khoản chi phí cố định này */
  billId?: number
  /** Tháng (YYYY-MM) của khoản cố định mà giao dịch này trả (có thể khác tháng của `date` khi trả trễ) */
  billMonth?: string
}

/** Chi phí cố định hằng tháng (tiền nhà, điện nước, internet...). */
export interface Bill extends SyncMeta {
  id: number
  name: string
  /** Số tiền dự kiến mỗi tháng (khi trả có thể sửa); số mới nhất, tính theo tháng thì dùng amountAt() */
  amount: number
  /** Các số tiền cũ trước khi đổi */
  pastAmounts?: PastAmount[]
  categoryId: number
  /** Ví mặc định khi trả */
  walletId: number
  /** Ngày đến hạn 1–31; tháng ít ngày hơn thì lấy ngày cuối tháng */
  dueDay: number
  /** Bắt đầu theo dõi từ tháng (YYYY-MM) */
  startMonth: string
  active: boolean
  /** Các tháng được đánh dấu "bỏ qua" */
  skippedMonths: string[]
  /** Kết chuyển: trả thiếu/chưa trả (+) hoặc trả dư (−) cộng vào khoản tháng sau */
  carryOver?: boolean
  /** Tháng bắt đầu tính kết chuyển (YYYY-MM) */
  carryFrom?: string
  createdAt: number
}

/** Số tiền cũ của khoản cố định / hạn mức, áp dụng đến hết tháng `until` (YYYY-MM) */
export interface PastAmount {
  until: string
  amount: number
}

// ---- Đi chung (chia tiền nhóm) ----

export interface Trip extends SyncMeta {
  id: number
  name: string
  closed: boolean
  createdAt: number
}

export interface TripMember extends SyncMeta {
  id: number
  tripId: number
  name: string
  /** Thành viên đại diện cho chủ máy (luôn có đúng 1) */
  isMe: boolean
}

export interface TripExpense extends SyncMeta {
  id: number
  tripId: number
  desc: string
  amount: number
  /** memberId người trả */
  paidBy: number
  /** memberId những người cùng chịu (chia đều) */
  participantIds: number[]
  categoryId: number
  /** Ví đã dùng, bắt buộc khi người trả là "tôi" */
  walletId?: number
  date: string
  createdAt: number
}

/** in = thành viên trả lại cho tôi; out = tôi trả cho thành viên */
export type SettlementDirection = 'in' | 'out'

export interface TripSettlement extends SyncMeta {
  id: number
  tripId: number
  memberId: number
  direction: SettlementDirection
  amount: number
  walletId: number
  date: string
  createdAt: number
}

/** Hạn mức chi mỗi tháng cho 1 danh mục chi. uid = uid của danh mục. */
export interface Budget extends SyncMeta {
  categoryId: number
  /** Số mới nhất, tính theo tháng thì dùng amountAt() */
  amount: number
  /** Các hạn mức cũ trước khi đổi */
  pastAmounts?: PastAmount[]
  /** Kết chuyển: phần dư (+) / vượt (−) cuối tháng thành số dư đầu kỳ tháng sau */
  carryOver?: boolean
  /** Tháng bắt đầu tính kết chuyển (YYYY-MM); số dư đầu kỳ của tháng này = 0 */
  carryFrom?: string
}

export const WALLET_TYPES: Record<WalletType, string> = {
  cash: 'Tiền mặt',
  bank: 'Ngân hàng',
  card: 'Thẻ tín dụng',
  ewallet: 'Ví điện tử',
  saving: 'Tiết kiệm',
}

export const WALLET_ICONS = ['💵', '🏦', '💳', '📱', '🐷', '👛', '💼', '🪙']
export const EXPENSE_ICONS = ['🍜', '☕', '🛒', '🛍️', '🚗', '⛽', '🏠', '💡', '📱', '🧾', '🎬', '✈️', '💊', '📚', '👶', '👨‍👩‍👧', '🐶', '🎁', '👕', '🔧', '🏋️', '💸', '📦', '❤️']
export const INCOME_ICONS = ['💰', '💵', '🎁', '💼', '📈', '🏦', '🪙', '🤝', '🏷️', '💳']

export const DEFAULT_CATEGORIES: Omit<Category, 'id'>[] = [
  { name: 'Ăn uống', kind: 'expense', icon: '🍜', archived: false },
  { name: 'Đi lại', kind: 'expense', icon: '🚗', archived: false },
  { name: 'Mua sắm', kind: 'expense', icon: '🛍️', archived: false },
  { name: 'Hóa đơn', kind: 'expense', icon: '🧾', archived: false },
  { name: 'Nhà ở', kind: 'expense', icon: '🏠', archived: false },
  { name: 'Giải trí', kind: 'expense', icon: '🎬', archived: false },
  { name: 'Sức khỏe', kind: 'expense', icon: '💊', archived: false },
  { name: 'Giáo dục', kind: 'expense', icon: '📚', archived: false },
  { name: 'Gia đình', kind: 'expense', icon: '👨‍👩‍👧', archived: false },
  { name: 'Khác', kind: 'expense', icon: '📦', archived: false },
  { name: 'Lương', kind: 'income', icon: '💰', archived: false },
  { name: 'Thưởng', kind: 'income', icon: '🎁', archived: false },
  { name: 'Kinh doanh', kind: 'income', icon: '💼', archived: false },
  { name: 'Đầu tư', kind: 'income', icon: '📈', archived: false },
  { name: 'Thu khác', kind: 'income', icon: '💵', archived: false },
]

/** Cài đặt dạng khóa–giá trị, lưu cùng dữ liệu (có trong sao lưu, bị xóa khi xóa toàn bộ) */
export interface Pref {
  key: string
  value: string
  updatedAt?: number
}

/** Bảng có uid riêng (budgets dùng uid danh mục, prefs dùng key) */
export const ENTITY_TABLES = ['wallets', 'categories', 'transactions', 'trips', 'tripMembers', 'tripExpenses', 'tripSettlements', 'bills'] as const
export type EntityTableName = (typeof ENTITY_TABLES)[number]
export type SyncTableName = EntityTableName | 'budgets' | 'prefs'
export const SYNC_TABLES: readonly SyncTableName[] = [...ENTITY_TABLES, 'budgets', 'prefs']

/** Dấu xóa: để khi gộp dữ liệu giữa các máy, khoản đã xóa ở máy này không "sống lại" từ máy kia */
export interface Tombstone {
  /** `${table}:${uid}` */
  key: string
  table: SyncTableName
  uid: string
  deletedAt: number
}

/** UUID v4. Không dùng crypto.randomUUID vì cần secure context (mở qua http://IP-LAN sẽ không có). */
export function newUid(): string {
  const b = crypto.getRandomValues(new Uint8Array(16))
  b[6] = (b[6] & 0x0f) | 0x40
  b[8] = (b[8] & 0x3f) | 0x80
  const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
}

/**
 * uid cho dữ liệu tạo trước khi có đồng bộ (hoặc file sao lưu cũ). Tính từ id + createdAt nên
 * 2 máy có cùng dữ liệu (đã từng khôi phục từ cùng 1 bản sao lưu) ra cùng uid.
 * Danh mục mặc định và ví "Tiền mặt" mặc định có uid cố định để không bị nhân đôi khi gộp.
 */
export function legacyUid(table: EntityTableName, r: Record<string, unknown>, tripCreatedAt?: Map<number, unknown>): string {
  const id = Number(r.id)
  if (table === 'categories') {
    const def = DEFAULT_CATEGORIES[id - 1]
    return def && def.kind === r.kind ? `default:categories:${id}` : `legacy:categories:${id}:${String(r.kind)}:${String(r.name)}`
  }
  if (table === 'wallets' && id === 1 && r.name === 'Tiền mặt' && r.type === 'cash') return 'default:wallets:1'
  if (table === 'tripMembers') return `legacy:tripMembers:${String(tripCreatedAt?.get(Number(r.tripId)))}:${id}:${String(r.name)}`
  return `legacy:${table}:${id}:${String(r.createdAt)}`
}

/** Tháng bắt đầu kết chuyển "Còn tiêu được" (YYYY-MM). Không có = tắt. */
export const PREF_SPEND_CARRY = 'spendableCarryFrom'

export class AppDB extends Dexie {
  wallets!: EntityTable<Wallet, 'id'>
  categories!: EntityTable<Category, 'id'>
  transactions!: EntityTable<Transaction, 'id'>
  budgets!: EntityTable<Budget, 'categoryId'>
  trips!: EntityTable<Trip, 'id'>
  tripMembers!: EntityTable<TripMember, 'id'>
  tripExpenses!: EntityTable<TripExpense, 'id'>
  tripSettlements!: EntityTable<TripSettlement, 'id'>
  bills!: EntityTable<Bill, 'id'>
  prefs!: EntityTable<Pref, 'key'>
  tombstones!: EntityTable<Tombstone, 'key'>

  constructor(name = 'so-chi-tieu') {
    super(name)
    this.version(1).stores({
      wallets: '++id',
      categories: '++id, kind',
      transactions: '++id, date, walletId, toWalletId, categoryId, kind',
      budgets: 'categoryId',
    })
    // v2: thêm "Đi chung". Dữ liệu cũ giữ nguyên, chỉ thêm bảng + index tripId.
    this.version(2).stores({
      transactions: '++id, date, walletId, toWalletId, categoryId, kind, tripId',
      trips: '++id',
      tripMembers: '++id, tripId',
      tripExpenses: '++id, tripId',
      tripSettlements: '++id, tripId',
    })
    // v3: chi phí cố định hằng tháng
    this.version(3).stores({
      transactions: '++id, date, walletId, toWalletId, categoryId, kind, tripId, billId',
      bills: '++id',
    })
    // v4: cài đặt (kết chuyển "Còn tiêu được")
    this.version(4).stores({
      prefs: 'key',
    })
    // v5: đồng bộ giữa các máy bằng file — gắn uid + updatedAt cho dữ liệu cũ, thêm bảng dấu xóa
    this.version(5)
      .stores({ tombstones: 'key' })
      .upgrade(async (tx) => {
        syncState.tracking = false
        try {
          const tripCreatedAt = new Map((await tx.table('trips').toArray()).map((t) => [t.id as number, t.createdAt]))
          for (const name of ENTITY_TABLES) {
            await tx
              .table(name)
              .toCollection()
              .modify((r: Record<string, unknown>) => {
                if (typeof r.uid !== 'string') r.uid = legacyUid(name, r, tripCreatedAt)
                if (typeof r.updatedAt !== 'number') r.updatedAt = 0
              })
          }
          const catUid = new Map((await tx.table('categories').toArray()).map((c) => [c.id as number, c.uid as string]))
          await tx
            .table('budgets')
            .toCollection()
            .modify((b: Record<string, unknown>) => {
              b.uid = catUid.get(Number(b.categoryId))
              if (typeof b.updatedAt !== 'number') b.updatedAt = 0
            })
          await tx
            .table('prefs')
            .toCollection()
            .modify((p: Record<string, unknown>) => {
              if (typeof p.updatedAt !== 'number') p.updatedAt = 0
            })
        } finally {
          syncState.tracking = true
        }
      })
    // Chạy 1 lần khi DB được tạo lần đầu
    this.on('populate', (tx) => {
      tx.table('categories').bulkAdd(DEFAULT_CATEGORIES.map((c, i) => ({ ...c, uid: `default:categories:${i + 1}`, updatedAt: 0 })))
      tx.table('wallets').add({
        name: 'Tiền mặt',
        type: 'cash',
        icon: '💵',
        initialBalance: 0,
        archived: false,
        createdAt: Date.now(),
        uid: 'default:wallets:1',
        updatedAt: 0,
      } satisfies Omit<Wallet, 'id'>)
    })
  }
}

/** tracking = false khi nâng cấp DB: giữ nguyên updatedAt và không tạo dấu xóa */
export const syncState = { tracking: true }

/**
 * Transaction do app tự ghi khi khôi phục / gộp dữ liệu: giữ nguyên uid/updatedAt, không tạo dấu xóa,
 * không báo "có thay đổi". Đánh dấu theo từng transaction nên thao tác của người dùng chạy xen vẫn được theo dõi.
 */
const untracked = new WeakSet<DexieTransaction>()
export function markUntracked(tx: DexieTransaction): void {
  untracked.add(tx)
}
const tracked = (trans: DexieTransaction | undefined) => syncState.tracking && !(trans && untracked.has(trans))

/** Báo mỗi khi người dùng thêm/sửa/xóa dữ liệu (để tự đồng bộ) */
const changeListeners = new Set<() => void>()
export function onLocalChange(fn: () => void): () => void {
  changeListeners.add(fn)
  return () => changeListeners.delete(fn)
}
function notifyChange() {
  for (const fn of changeListeners) fn()
}

export const db = new AppDB()

// ---- Hook đồng bộ: mọi chỗ ghi dữ liệu tự có uid/updatedAt, mọi chỗ xóa tự để lại dấu xóa ----

const pendingTombstones = new WeakMap<DexieTransaction, Tombstone[]>()

function queueTombstone(trans: DexieTransaction, t: Tombstone) {
  let list = pendingTombstones.get(trans)
  if (!list) {
    const items: Tombstone[] = []
    list = items
    pendingTombstones.set(trans, items)
    // Ghi sau khi transaction xong (bảng tombstones có thể không nằm trong phạm vi transaction đang chạy)
    trans.on('complete', () => {
      void db.tombstones.bulkPut(items)
    })
  }
  list.push(t)
}

for (const name of SYNC_TABLES) {
  const hasOwnUid = (ENTITY_TABLES as readonly string[]).includes(name)
  const table = db.table(name)
  table.hook('creating', (_pk, obj: Record<string, unknown>, trans) => {
    if (hasOwnUid && typeof obj.uid !== 'string') obj.uid = newUid()
    // Bản ghi mới: giữ updatedAt nếu đã có (dữ liệu mặc định = 0, khôi phục / gộp = giá trị trong file)
    if (typeof obj.updatedAt !== 'number') obj.updatedAt = Date.now()
    if (tracked(trans)) notifyChange()
  })
  table.hook('updating', (modifications: object, _pk, obj: Record<string, unknown>, trans) => {
    const mods = modifications as Record<string, unknown>
    const extra: Record<string, unknown> = {}
    if (tracked(trans)) {
      extra.updatedAt = Date.now()
      notifyChange()
    }
    // put() thay cả bản ghi mà thiếu uid -> giữ uid cũ
    if ('uid' in mods && mods.uid === undefined && typeof obj.uid === 'string') extra.uid = obj.uid
    return Object.keys(extra).length ? extra : undefined
  })
  table.hook('deleting', (pk, obj: Record<string, unknown> | undefined, trans) => {
    if (!tracked(trans) || !obj) return
    // Giao dịch tự động của chuyến đi được dựng lại từ dữ liệu chuyến đi, không cần dấu xóa
    if (name === 'transactions' && obj.tripId != null) return
    notifyChange()
    const uid = name === 'prefs' ? String(pk) : obj.uid
    if (typeof uid !== 'string') return
    queueTombstone(trans, { key: `${name}:${uid}`, table: name, uid, deletedAt: Date.now() })
  })
}

/** Khoảng ngày [đầu tháng, cuối tháng] dạng chuỗi để query index `date`. */
export function monthRange(month: string): [string, string] {
  return [`${month}-01`, `${month}-31`]
}
