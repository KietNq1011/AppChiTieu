/**
 * Đồng bộ thủ công bằng file: gộp dữ liệu máy kia (file xuất ra) vào máy này. Hàm thuần, dễ test.
 *
 * - Bản ghi khớp nhau theo uid (id số chỉ có nghĩa trên từng máy, được đánh lại khi gộp).
 * - Cùng 1 bản ghi sửa ở cả 2 máy: giữ bản có updatedAt mới hơn (bằng nhau: chọn cố định theo nội dung,
 *   để gộp 2 chiều luôn ra cùng kết quả).
 * - Dấu xóa (tombstone) mới hơn bản ghi -> xóa. Nhưng nếu bản ghi còn được dùng (VD ví còn giao dịch) thì giữ lại.
 * - Danh mục / ví tạo riêng ở 2 máy nhưng trùng tên -> coi là một.
 * - Giao dịch tự động của "Đi chung" không gộp trực tiếp mà dựng lại từ dữ liệu chuyến đi.
 */
import {
  ENTITY_TABLES,
  newUid,
  type Bill,
  type Budget,
  type Category,
  type EntityTableName,
  type Pref,
  type Tombstone,
  type Transaction,
  type Trip,
  type TripExpense,
  type TripMember,
  type TripSettlement,
  type Wallet,
} from '../db'
import { computeTrip } from './split'

export interface DataSnapshot {
  wallets: Wallet[]
  categories: Category[]
  transactions: Transaction[]
  budgets: Budget[]
  trips: Trip[]
  tripMembers: TripMember[]
  tripExpenses: TripExpense[]
  tripSettlements: TripSettlement[]
  bills: Bill[]
  prefs: Pref[]
  tombstones: Tombstone[]
}

interface RefSpec {
  field: string
  table: EntityTableName
  many?: boolean
  optional?: boolean
}

/** Khóa ngoại của từng bảng (id số -> uid khi so sánh) */
const REFS: Record<EntityTableName, RefSpec[]> = {
  wallets: [],
  categories: [],
  trips: [],
  tripMembers: [{ field: 'tripId', table: 'trips' }],
  bills: [
    { field: 'categoryId', table: 'categories' },
    { field: 'walletId', table: 'wallets' },
  ],
  transactions: [
    { field: 'walletId', table: 'wallets' },
    { field: 'toWalletId', table: 'wallets', optional: true },
    { field: 'categoryId', table: 'categories', optional: true },
    { field: 'billId', table: 'bills', optional: true },
  ],
  tripExpenses: [
    { field: 'tripId', table: 'trips' },
    { field: 'paidBy', table: 'tripMembers' },
    { field: 'participantIds', table: 'tripMembers', many: true },
    { field: 'categoryId', table: 'categories' },
    { field: 'walletId', table: 'wallets', optional: true },
  ],
  tripSettlements: [
    { field: 'tripId', table: 'trips' },
    { field: 'memberId', table: 'tripMembers' },
    { field: 'walletId', table: 'wallets' },
  ],
}

/** Bảng được tham chiếu đứng trước */
const ORDER: EntityTableName[] = ['wallets', 'categories', 'trips', 'tripMembers', 'bills', 'transactions', 'tripExpenses', 'tripSettlements']

/** Bản ghi ở dạng so sánh được giữa 2 máy: không có id số, khóa ngoại là uid */
interface Canon {
  uid: string
  updatedAt: number
  data: Record<string, unknown>
}

type Tables<T> = Record<EntityTableName, T>
type Row = Record<string, unknown>

const isDerived = (t: EntityTableName, r: Row) => t === 'transactions' && r.tripId != null
const norm = (s: unknown) => String(s ?? '').trim().toLocaleLowerCase('vi')

/** JSON với khóa sắp xếp, bỏ giá trị undefined -> so sánh nội dung ổn định */
function stable(data: Row): string {
  return JSON.stringify(Object.keys(data).filter((k) => data[k] !== undefined).sort().map((k) => [k, data[k]]))
}

function strip(r: Row, ...keys: string[]): Row {
  const out: Row = {}
  for (const [k, v] of Object.entries(r)) if (!keys.includes(k) && v !== undefined) out[k] = v
  return out
}

/** Thắng: updatedAt lớn hơn; bằng nhau -> nội dung "lớn hơn" (cố định, không phụ thuộc máy nào gộp) */
function pick(a: Canon | undefined, b: Canon | undefined): Canon {
  if (!a) return b!
  if (!b) return a
  if (a.updatedAt !== b.updatedAt) return a.updatedAt > b.updatedAt ? a : b
  return stable(b.data) > stable(a.data) ? b : a
}

interface CanonSnapshot {
  recs: Tables<Map<string, Canon>>
  /** khóa = uid danh mục */
  budgets: Map<string, Canon>
  prefs: Map<string, Canon>
  tombstones: Map<string, Tombstone>
}

function canonicalize(snap: DataSnapshot): CanonSnapshot {
  const uidOf = {} as Tables<Map<number, string>>
  for (const t of ENTITY_TABLES) {
    uidOf[t] = new Map()
    for (const r of snap[t] as unknown as Row[]) if (!isDerived(t, r) && typeof r.uid === 'string') uidOf[t].set(r.id as number, r.uid)
  }
  const recs = {} as Tables<Map<string, Canon>>
  for (const t of ENTITY_TABLES) {
    recs[t] = new Map()
    for (const r of snap[t] as unknown as Row[]) {
      if (isDerived(t, r) || typeof r.uid !== 'string') continue
      const data = strip(r, 'id', 'uid', 'updatedAt', 'tripId')
      if (t !== 'transactions' && r.tripId != null) data.tripId = r.tripId
      let ok = true
      for (const ref of REFS[t]) {
        const v = data[ref.field]
        if (ref.many) {
          data[ref.field] = Array.isArray(v) ? v.map((id) => uidOf[ref.table].get(id)).filter((u): u is string => !!u) : []
        } else if (v == null) {
          if (!ref.optional) ok = false
        } else {
          const u = uidOf[ref.table].get(v as number)
          if (u) data[ref.field] = u
          else if (ref.optional) delete data[ref.field]
          else ok = false
        }
      }
      if (ok) recs[t].set(r.uid, { uid: r.uid, updatedAt: Number(r.updatedAt) || 0, data })
    }
  }
  const budgets = new Map<string, Canon>()
  for (const b of snap.budgets) {
    const cat = uidOf.categories.get(b.categoryId)
    if (cat) budgets.set(cat, { uid: cat, updatedAt: b.updatedAt ?? 0, data: strip(b as unknown as Row, 'categoryId', 'uid', 'updatedAt') })
  }
  const prefs = new Map<string, Canon>()
  for (const p of snap.prefs) prefs.set(p.key, { uid: p.key, updatedAt: p.updatedAt ?? 0, data: { value: p.value } })
  const tombstones = new Map<string, Tombstone>()
  for (const t of snap.tombstones) addTombstone(tombstones, t)
  return { recs, budgets, prefs, tombstones }
}

function addTombstone(map: Map<string, Tombstone>, t: Tombstone) {
  const key = `${t.table}:${t.uid}`
  const cur = map.get(key)
  if (!cur || t.deletedAt > cur.deletedAt) map.set(key, { ...t, key })
}

/** Đổi uid theo bảng bí danh (danh mục / ví trùng tên) ở mọi chỗ: bản ghi, khóa ngoại, hạn mức, dấu xóa */
function applyAlias(c: CanonSnapshot, alias: Map<string, string>): CanonSnapshot {
  if (!alias.size) return c
  const res = (u: string) => alias.get(u) ?? u
  const recs = {} as Tables<Map<string, Canon>>
  for (const t of ENTITY_TABLES) {
    recs[t] = new Map()
    for (const x of c.recs[t].values()) {
      const data = { ...x.data }
      for (const ref of REFS[t]) {
        const v = data[ref.field]
        if (Array.isArray(v)) data[ref.field] = v.map((u) => res(u as string))
        else if (typeof v === 'string') data[ref.field] = res(v)
      }
      recs[t].set(res(x.uid), { ...x, uid: res(x.uid), data })
    }
  }
  const budgets = new Map([...c.budgets.values()].map((b) => [res(b.uid), { ...b, uid: res(b.uid) }]))
  const tombstones = new Map<string, Tombstone>()
  for (const t of c.tombstones.values()) addTombstone(tombstones, { ...t, uid: res(t.uid) })
  return { recs, budgets, prefs: c.prefs, tombstones }
}

/** Danh mục (cùng loại + tên) / ví (cùng tên) chỉ có ở 1 bên mỗi máy -> là một; uid chung = uid nhỏ hơn */
function nameAliases(L: CanonSnapshot, R: CanonSnapshot): Map<string, string> {
  const alias = new Map<string, string>()
  for (const t of ['categories', 'wallets'] as const) {
    const keyOf = (c: Canon) => (t === 'categories' ? `${String(c.data.kind)}|${norm(c.data.name)}` : norm(c.data.name))
    const unique = (list: Canon[]) => {
      const m = new Map<string, Canon | null>()
      for (const c of list) m.set(keyOf(c), m.has(keyOf(c)) ? null : c)
      return m
    }
    const lm = unique([...L.recs[t].values()].filter((c) => !R.recs[t].has(c.uid)))
    const rm = unique([...R.recs[t].values()].filter((c) => !L.recs[t].has(c.uid)))
    for (const [k, r] of rm) {
      const l = lm.get(k)
      if (!r || !l) continue
      const fin = l.uid < r.uid ? l.uid : r.uid
      alias.set(l.uid, fin)
      alias.set(r.uid, fin)
    }
  }
  return alias
}

export interface MergeCount {
  added: number
  updated: number
  removed: number
}

export type MergeGroup = 'transactions' | 'wallets' | 'categories' | 'budgets' | 'bills' | 'trips' | 'prefs'

export interface MergeResult {
  /** Dữ liệu sau khi gộp, id theo máy này */
  data: DataSnapshot
  stats: Record<MergeGroup, MergeCount>
  /** Có gì khác so với dữ liệu hiện tại (kể cả thay đổi không thấy được như dấu xóa) */
  changed: boolean
}

/** Nhóm hiển thị khi báo kết quả (thành viên chuyến đi không đếm riêng) */
const GROUP: Record<EntityTableName, MergeGroup | null> = {
  transactions: 'transactions',
  wallets: 'wallets',
  categories: 'categories',
  bills: 'bills',
  trips: 'trips',
  tripMembers: null,
  tripExpenses: 'trips',
  tripSettlements: 'trips',
}

export function mergeSnapshots(local: DataSnapshot, remote: DataSnapshot, now = Date.now()): MergeResult {
  const L0 = canonicalize(local)
  const R0 = canonicalize(remote)
  const alias = nameAliases(L0, R0)
  const L = applyAlias(L0, alias)
  const R = applyAlias(R0, alias)

  const tombs = new Map(L.tombstones)
  for (const t of R.tombstones.values()) addTombstone(tombs, t)

  // 1) Chọn bản thắng, áp dấu xóa
  const out = {} as Tables<Map<string, Canon>>
  const dead = {} as Tables<Map<string, Canon>>
  for (const t of ENTITY_TABLES) {
    out[t] = new Map()
    dead[t] = new Map()
    for (const uid of new Set([...L.recs[t].keys(), ...R.recs[t].keys()])) {
      const w = pick(L.recs[t].get(uid), R.recs[t].get(uid))
      const rec = { ...w, data: { ...w.data } }
      const tomb = tombs.get(`${t}:${uid}`)
      if (tomb && tomb.deletedAt >= w.updatedAt) dead[t].set(uid, rec)
      else {
        out[t].set(uid, rec)
        if (tomb) tombs.delete(`${t}:${uid}`) // sửa sau khi bị xóa ở máy kia -> giữ
      }
    }
  }

  // 2) Toàn vẹn tham chiếu: bản ghi còn dùng tới thứ đã xóa -> giữ lại thứ đó (updatedAt = bây giờ để máy kia cũng nhận lại)
  for (let again = true; again; ) {
    again = false
    for (const t of ORDER) {
      for (const [uid, c] of out[t]) {
        for (const ref of REFS[t]) {
          const v = c.data[ref.field]
          const targets = Array.isArray(v) ? (v as string[]) : typeof v === 'string' ? [v] : []
          for (const u of targets) {
            if (out[ref.table].has(u)) continue
            const d = dead[ref.table].get(u)
            if (d) {
              dead[ref.table].delete(u)
              out[ref.table].set(u, { ...d, updatedAt: now })
              tombs.delete(`${ref.table}:${u}`)
              again = true
            } else if (ref.many) {
              c.data[ref.field] = (c.data[ref.field] as string[]).filter((x) => x !== u)
            } else if (ref.optional) {
              delete c.data[ref.field]
            } else {
              out[t].delete(uid)
              again = true
              break
            }
          }
          if (!out[t].has(uid)) break
        }
      }
    }
  }

  // 3) Hạn mức (theo danh mục, không làm danh mục đã xóa sống lại) + cài đặt
  const budgets = new Map<string, Canon>()
  for (const key of new Set([...L.budgets.keys(), ...R.budgets.keys()])) {
    const w = pick(L.budgets.get(key), R.budgets.get(key))
    const tomb = tombs.get(`budgets:${key}`)
    if ((tomb && tomb.deletedAt >= w.updatedAt) || !out.categories.has(key)) continue
    budgets.set(key, w)
    if (tomb) tombs.delete(`budgets:${key}`)
  }
  const prefs = new Map<string, Canon>()
  for (const key of new Set([...L.prefs.keys(), ...R.prefs.keys()])) {
    const w = pick(L.prefs.get(key), R.prefs.get(key))
    const tomb = tombs.get(`prefs:${key}`)
    if (tomb && tomb.deletedAt >= w.updatedAt) continue
    prefs.set(key, w)
    if (tomb) tombs.delete(`prefs:${key}`)
  }

  // 4) Đổi về id số của máy này (giữ id cũ, bản ghi mới lấy id tiếp theo)
  const idOf = {} as Tables<Map<string, number>>
  const data = { budgets: [], prefs: [], tombstones: [] } as unknown as DataSnapshot
  let nextTxId = 1
  for (const t of ORDER) {
    const localId = new Map<string, number>()
    let next = 1
    for (const r of local[t] as unknown as Row[]) {
      next = Math.max(next, Number(r.id) + 1)
      if (!isDerived(t, r) && typeof r.uid === 'string') localId.set(alias.get(r.uid) ?? r.uid, r.id as number)
    }
    idOf[t] = new Map()
    const NEW = Number.MAX_SAFE_INTEGER
    const ordered = [...out[t].values()].sort((a, b) => (localId.get(a.uid) ?? NEW) - (localId.get(b.uid) ?? NEW))
    for (const c of ordered) idOf[t].set(c.uid, localId.get(c.uid) ?? next++)
    const rows: Row[] = ordered.map((c) => {
      const row: Row = { ...c.data, id: idOf[t].get(c.uid), uid: c.uid, updatedAt: c.updatedAt }
      for (const ref of REFS[t]) {
        const v = row[ref.field]
        if (Array.isArray(v)) row[ref.field] = v.map((u) => idOf[ref.table].get(u as string))
        else if (typeof v === 'string') row[ref.field] = idOf[ref.table].get(v)
      }
      return row
    })
    ;(data as unknown as Record<string, Row[]>)[t] = rows
    if (t === 'transactions') nextTxId = next
  }
  data.budgets = [...budgets.values()].map((b) => ({ ...(b.data as Omit<Budget, 'categoryId'>), categoryId: idOf.categories.get(b.uid)!, uid: b.uid, updatedAt: b.updatedAt }))
  data.prefs = [...prefs.values()].map((p) => ({ key: p.uid, value: String(p.data.value), updatedAt: p.updatedAt }))
  data.tombstones = [...tombs.values()]

  // 5) Dựng lại giao dịch tự động của các chuyến đi chung
  for (const trip of data.trips) {
    const { txs } = computeTrip(
      trip,
      data.tripMembers.filter((m) => m.tripId === trip.id),
      data.tripExpenses.filter((e) => e.tripId === trip.id),
      data.tripSettlements.filter((s) => s.tripId === trip.id),
    )
    for (const tx of txs) data.transactions.push({ ...tx, id: nextTxId++, uid: newUid(), updatedAt: now })
  }

  // 6) Thống kê so với dữ liệu hiện tại
  const stats = Object.fromEntries(
    (['transactions', 'wallets', 'categories', 'budgets', 'bills', 'trips', 'prefs'] as MergeGroup[]).map((g) => [g, { added: 0, updated: 0, removed: 0 }]),
  ) as Record<MergeGroup, MergeCount>
  const count = (g: MergeGroup, before: Map<string, Canon>, after: Map<string, Canon>) => {
    for (const [uid, c] of after) {
      const b = before.get(uid)
      if (!b) stats[g].added++
      else if (stable(b.data) !== stable(c.data)) stats[g].updated++
    }
    for (const uid of before.keys()) if (!after.has(uid)) stats[g].removed++
  }
  for (const t of ENTITY_TABLES) {
    const g = GROUP[t]
    if (g) count(g, L.recs[t], out[t])
  }
  count('budgets', L.budgets, budgets)
  count('prefs', L.prefs, prefs)

  const visible = Object.values(stats).some((s) => s.added || s.updated || s.removed)
  const changed = visible || fingerprint(L0) !== fingerprint(canonicalize(data))
  return { data, stats, changed }
}

/** 2 bộ dữ liệu có cùng nội dung không (không tính id số, giao dịch tự động của chuyến đi) */
export function sameData(a: DataSnapshot, b: DataSnapshot): boolean {
  return fingerprint(canonicalize(a)) === fingerprint(canonicalize(b))
}

export const emptySnapshot = (): DataSnapshot => ({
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

/** Dấu vân tay toàn bộ dữ liệu (uid, updatedAt, nội dung, dấu xóa) để biết có gì thay đổi */
function fingerprint(c: CanonSnapshot): string {
  const part = (m: Map<string, Canon>) => [...m.values()].map((x) => `${x.uid}|${x.updatedAt}|${stable(x.data)}`).sort()
  return JSON.stringify([
    ...ENTITY_TABLES.map((t) => part(c.recs[t])),
    part(c.budgets),
    part(c.prefs),
    [...c.tombstones.values()].map((t) => `${t.key}|${t.deletedAt}`).sort(),
  ])
}
