/**
 * Dữ liệu <-> Google Sheet. Mỗi bảng 1 tab: các cột dễ đọc để xem/lọc trên Sheets,
 * cột cuối "_json" (ẩn) chứa nguyên bản ghi để app đọc lại. App chỉ đọc cột "_json".
 * Hàm thuần, dễ test.
 */
import type { DataSnapshot } from './sync'

export type Cell = string | number | boolean
type Row = Record<string, unknown>

/** Bảng tra tên để điền các cột dễ đọc */
interface Names {
  category: Map<number, string>
  wallet: Map<number, string>
  bill: Map<number, string>
  trip: Map<number, string>
  member: Map<number, string>
}

interface TabDef {
  key: keyof DataSnapshot
  title: string
  headers: string[]
  /** Ẩn tab (dữ liệu kỹ thuật) */
  hidden?: boolean
  row: (r: Row, n: Names) => Cell[]
}

const KIND: Record<string, string> = { expense: 'Chi', income: 'Thu', transfer: 'Chuyển tiền' }
const str = (v: unknown) => (v == null ? '' : String(v))
const num = (v: unknown) => (typeof v === 'number' ? v : '')
const yes = (v: unknown) => (v ? 'Có' : '')
const name = (m: Map<number, string>, id: unknown) => (typeof id === 'number' ? (m.get(id) ?? '') : '')

export const JSON_COL = '_json'
export const META_TAB = '_meta'
/**
 * Phiên bản dữ liệu ghi trên Sheet. TĂNG khi thêm/bớt/đổi nghĩa bất kỳ trường nào: bản app cũ bỏ các trường nó không biết,
 * nên gặp số lớn hơn thì nó phải ngừng đồng bộ thay vì ghi đè làm mất dữ liệu (test "2 máy chạy 2 phiên bản app").
 */
export const SHEET_FORMAT = 1

export const TABS: TabDef[] = [
  {
    key: 'transactions',
    title: 'Giao dịch',
    headers: ['Ngày', 'Loại', 'Số tiền', 'Danh mục', 'Ví', 'Sang ví', 'Ghi chú', 'Chi phí cố định', 'Chuyến đi'],
    row: (t, n) => [
      str(t.date),
      KIND[str(t.kind)] ?? str(t.kind),
      // Thu dương, chi âm -> cộng cột là ra chênh lệch; chuyển tiền giữa các ví để dương
      t.kind === 'expense' ? -Number(t.amount) : Number(t.amount),
      name(n.category, t.categoryId),
      name(n.wallet, t.walletId),
      name(n.wallet, t.toWalletId),
      str(t.note),
      t.billId != null ? `${name(n.bill, t.billId)} – ${str(t.billMonth)}` : '',
      name(n.trip, t.tripId),
    ],
  },
  {
    key: 'wallets',
    title: 'Ví',
    headers: ['Tên', 'Loại', 'Số dư ban đầu', 'Đã ẩn'],
    row: (w) => [str(w.name), str(w.type), num(w.initialBalance), yes(w.archived)],
  },
  {
    key: 'categories',
    title: 'Danh mục',
    headers: ['Tên', 'Loại', 'Biểu tượng', 'Đã ẩn'],
    row: (c) => [str(c.name), c.kind === 'income' ? 'Thu' : 'Chi', str(c.icon), yes(c.archived)],
  },
  {
    key: 'budgets',
    title: 'Hạn mức',
    headers: ['Danh mục', 'Hạn mức mỗi tháng', 'Kết chuyển từ tháng'],
    row: (b, n) => [name(n.category, b.categoryId), num(b.amount), b.carryOver ? str(b.carryFrom) : ''],
  },
  {
    key: 'bills',
    title: 'Chi phí cố định',
    headers: ['Tên', 'Số tiền dự kiến', 'Ngày đến hạn', 'Danh mục', 'Ví', 'Từ tháng', 'Đang theo dõi', 'Kết chuyển từ tháng'],
    row: (b, n) => [
      str(b.name),
      num(b.amount),
      num(b.dueDay),
      name(n.category, b.categoryId),
      name(n.wallet, b.walletId),
      str(b.startMonth),
      yes(b.active),
      b.carryOver ? str(b.carryFrom) : '',
    ],
  },
  {
    key: 'trips',
    title: 'Chuyến đi',
    headers: ['Tên', 'Đã kết thúc'],
    row: (t) => [str(t.name), yes(t.closed)],
  },
  {
    key: 'tripMembers',
    title: 'Thành viên',
    headers: ['Chuyến đi', 'Tên', 'Là tôi'],
    row: (m, n) => [name(n.trip, m.tripId), str(m.name), yes(m.isMe)],
  },
  {
    key: 'tripExpenses',
    title: 'Chi chung',
    headers: ['Ngày', 'Chuyến đi', 'Nội dung', 'Số tiền', 'Người trả', 'Người cùng chịu'],
    row: (e, n) => [
      str(e.date),
      name(n.trip, e.tripId),
      str(e.desc),
      num(e.amount),
      name(n.member, e.paidBy),
      Array.isArray(e.participantIds) ? e.participantIds.map((id) => name(n.member, id)).join(', ') : '',
    ],
  },
  {
    key: 'tripSettlements',
    title: 'Thanh toán chung',
    headers: ['Ngày', 'Chuyến đi', 'Thành viên', 'Chiều', 'Số tiền'],
    row: (s, n) => [str(s.date), name(n.trip, s.tripId), name(n.member, s.memberId), s.direction === 'in' ? 'Trả lại tôi' : 'Tôi trả', num(s.amount)],
  },
  {
    key: 'prefs',
    title: 'Cài đặt',
    headers: ['Khóa', 'Giá trị'],
    row: (p) => [str(p.key), str(p.value)],
  },
  {
    key: 'tombstones',
    title: '_xoa',
    hidden: true,
    headers: ['Bảng', 'uid', 'Xóa lúc'],
    row: (t) => [str(t.table), str(t.uid), num(t.deletedAt)],
  },
]

export const ALL_TAB_TITLES = [...TABS.map((t) => t.title), META_TAB]

/** Dữ liệu -> nội dung từng tab (hàng đầu là tiêu đề) + tab _meta */
export function snapshotToTabs(data: DataSnapshot, revision: number, now = new Date()): Map<string, Cell[][]> {
  const byId = (list: Row[], label = 'name') => new Map(list.map((r) => [r.id as number, str(r[label])]))
  const n: Names = {
    category: byId(data.categories as unknown as Row[]),
    wallet: byId(data.wallets as unknown as Row[]),
    bill: byId(data.bills as unknown as Row[]),
    trip: byId(data.trips as unknown as Row[]),
    member: byId(data.tripMembers as unknown as Row[]),
  }
  const tabs = new Map<string, Cell[][]>()
  for (const def of TABS) {
    const rows = (data[def.key] as unknown as Row[]).map((r) => [...def.row(r, n), JSON.stringify(r)])
    if (def.key === 'transactions') rows.sort((a, b) => String(b[0]).localeCompare(String(a[0]))) // mới nhất trên cùng
    tabs.set(def.title, [[...def.headers, JSON_COL], ...rows])
  }
  tabs.set(META_TAB, [
    ['revision', revision],
    ['updatedAt', now.toISOString()],
    ['app', 'so-chi-tieu'],
    ['format', SHEET_FORMAT],
  ])
  return tabs
}

function metaNumber(values: Map<string, unknown[][]>, key: string): number {
  const row = (values.get(META_TAB) ?? []).find((r) => r[0] === key)
  return Number(row?.[1]) || 0
}
export const metaRevision = (values: Map<string, unknown[][]>) => metaNumber(values, 'revision')

export class SheetDataError extends Error {}
/** Sheet do bản app mới hơn ghi: máy này phải cập nhật app trước khi đồng bộ */
export class SheetVersionError extends Error {}

/**
 * Nội dung các tab -> object dạng file sao lưu v4 (chưa kiểm tra; đưa qua parseBackup để kiểm tra).
 * null = Sheet chưa có dữ liệu (mới tạo).
 */
export function tabsToBackup(values: Map<string, unknown[][]>): Record<string, unknown> | null {
  if (metaNumber(values, 'format') > SHEET_FORMAT)
    throw new SheetVersionError('Dữ liệu trên Sheet do bản app mới hơn ghi. Đóng hẳn app rồi mở lại để cập nhật, sau đó đồng bộ lại')
  const out: Record<string, unknown> = { app: 'so-chi-tieu', version: 4, exportedAt: '' }
  let found = false
  for (const def of TABS) {
    const rows = values.get(def.title) ?? []
    const col = rows[0]?.indexOf(JSON_COL) ?? -1
    const list: unknown[] = []
    if (rows.length > 1 && col < 0) throw new SheetDataError(`Tab “${def.title}” thiếu cột ${JSON_COL}`)
    rows.slice(1).forEach((r, i) => {
      const cell = r[col]
      if (typeof cell !== 'string' || !cell.trim()) return // dòng trống / bị xóa tay
      try {
        list.push(JSON.parse(cell))
        found = true
      } catch {
        throw new SheetDataError(`Tab “${def.title}” dòng ${i + 2}: cột ${JSON_COL} bị sửa hỏng`)
      }
    })
    out[def.key] = list
  }
  return found || metaRevision(values) > 0 ? out : null
}
