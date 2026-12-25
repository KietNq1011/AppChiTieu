import { describe, expect, it } from 'vitest'
import { SHEET_FORMAT, SheetDataError, SheetVersionError, type Cell } from './sheetFormat'
import { SheetBusyError, syncOnce, type SheetApi } from './sheetSync'
import { emptySnapshot, mergeSnapshots, sameData, type DataSnapshot } from './sync'

/** Google Sheet giả trong bộ nhớ (trả về như Sheets: bỏ ô trống cuối dòng, mỗi lần đọc là bản sao) */
class FakeSheet implements SheetApi {
  tabs = new Map<string, unknown[][]>()
  writes = 0
  /** chạy trước mỗi lần readRevision (giả lập máy khác ghi chen vào) */
  beforeRevision?: () => Promise<void>

  async read() {
    return structuredClone(this.tabs)
  }
  async readRevision() {
    await this.beforeRevision?.()
    const row = (this.tabs.get('_meta') ?? []).find((r) => r[0] === 'revision')
    return Number(row?.[1] ?? 0)
  }
  async write(_id: string, tabs: Map<string, Cell[][]>) {
    this.writes++
    this.tabs = new Map(
      [...tabs].map(([k, rows]) => [
        k,
        rows.map((r) => {
          const c = [...r]
          while (c.length && c[c.length - 1] === '') c.pop()
          return c
        }),
      ]),
    )
  }
}

/** 1 thiết bị: dữ liệu IndexedDB giả + hàm gộp như mergeIntoLocal */
class Device {
  constructor(public data: DataSnapshot) {}
  mergeIn = async (remote: DataSnapshot) => {
    const r = mergeSnapshots(this.data, remote, 1000)
    this.data = r.data
    return r
  }
}

const cash = { id: 1, name: 'Tiền mặt', type: 'cash' as const, icon: '💵', initialBalance: 0, archived: false, createdAt: 1, uid: 'default:wallets:1', updatedAt: 0 }
const food = { id: 1, name: 'Ăn uống', kind: 'expense' as const, icon: '🍜', archived: false, uid: 'default:categories:1', updatedAt: 0 }
const tx = (id: number, uid: string, note: string, updatedAt = 10) => ({
  id,
  kind: 'expense' as const,
  amount: 10_000 * id,
  walletId: 1,
  categoryId: 1,
  date: '2026-12-01',
  note,
  createdAt: id,
  uid,
  updatedAt,
})
const device = (txs: ReturnType<typeof tx>[] = []) => new Device({ ...emptySnapshot(), wallets: [cash], categories: [food], transactions: txs })
const notes = (d: DataSnapshot) => d.transactions.map((t) => t.note).sort()

describe('đồng bộ qua Google Sheet', () => {
  it('Sheet trống: ghi dữ liệu máy lên; lần sau không ghi lại nếu không có gì mới', async () => {
    const sheet = new FakeSheet()
    const pc = device([tx(1, 'p1', 'Phở')])
    const r1 = await syncOnce(sheet, 'id', pc.mergeIn)
    expect(r1.sheetWritten).toBe(true)
    expect(sheet.writes).toBe(1)
    const r2 = await syncOnce(sheet, 'id', pc.mergeIn)
    expect(r2.sheetWritten).toBe(false)
    expect(r2.result.changed).toBe(false)
    expect(sheet.writes).toBe(1)
  })

  it('2 máy: điện thoại lấy được dữ liệu máy tính và ngược lại, cuối cùng giống nhau', async () => {
    const sheet = new FakeSheet()
    const pc = device([tx(1, 'p1', 'Phở')])
    const phone = device([tx(1, 'm1', 'Cà phê')])
    await syncOnce(sheet, 'id', pc.mergeIn)
    const r = await syncOnce(sheet, 'id', phone.mergeIn)
    expect(r.result.stats.transactions.added).toBe(1)
    expect(notes(phone.data)).toEqual(['Cà phê', 'Phở'])
    await syncOnce(sheet, 'id', pc.mergeIn)
    expect(notes(pc.data)).toEqual(['Cà phê', 'Phở'])
    expect(sameData(pc.data, phone.data)).toBe(true)
    // Xóa ở máy tính -> điện thoại cũng mất
    pc.data = {
      ...pc.data,
      transactions: pc.data.transactions.filter((t) => t.uid !== 'm1'),
      tombstones: [{ key: 'transactions:m1', table: 'transactions', uid: 'm1', deletedAt: 50 }],
    }
    await syncOnce(sheet, 'id', pc.mergeIn)
    await syncOnce(sheet, 'id', phone.mergeIn)
    expect(notes(phone.data)).toEqual(['Phở'])
  })

  it('máy khác ghi chen vào giữa chừng: đọc lại, gộp lại, không mất dữ liệu của ai', async () => {
    const sheet = new FakeSheet()
    const pc = device([tx(1, 'p1', 'Phở')])
    const phone = device([tx(1, 'm1', 'Cà phê')])
    let once = true
    sheet.beforeRevision = async () => {
      if (!once) return
      once = false
      // điện thoại đồng bộ xong đúng lúc máy tính đang gộp
      const saved = sheet.beforeRevision
      sheet.beforeRevision = undefined
      await syncOnce(sheet, 'id', phone.mergeIn)
      sheet.beforeRevision = saved
    }
    const r = await syncOnce(sheet, 'id', pc.mergeIn)
    expect(r.sheetWritten).toBe(true)
    expect(notes(pc.data)).toEqual(['Cà phê', 'Phở'])
    expect(sheet.writes).toBe(2) // điện thoại 1 lần + máy tính 1 lần (lần đầu của máy tính bị bỏ, không ghi đè)
    await syncOnce(sheet, 'id', phone.mergeIn)
    expect(sameData(pc.data, phone.data)).toBe(true)
  })

  it('Sheet bị ghi liên tục -> báo bận sau 3 lần, không ghi đè', async () => {
    const sheet = new FakeSheet()
    await syncOnce(sheet, 'id', device([tx(1, 'a', 'A')]).mergeIn)
    let rev = 100
    sheet.beforeRevision = async () => {
      sheet.tabs.set('_meta', [['revision', rev++]])
    }
    await expect(syncOnce(sheet, 'id', device([tx(1, 'b', 'B')]).mergeIn)).rejects.toThrow(SheetBusyError)
    expect(sheet.writes).toBe(1)
  })

  it('cột _json bị sửa hỏng: báo lỗi, không đụng dữ liệu máy, không ghi Sheet', async () => {
    const sheet = new FakeSheet()
    await syncOnce(sheet, 'id', device([tx(1, 'p1', 'Phở')]).mergeIn)
    const rows = sheet.tabs.get('Giao dịch')!
    rows[1][rows[1].length - 1] = '{hỏng'
    const phone = device([tx(1, 'm1', 'Cà phê')])
    const before = structuredClone(phone.data)
    await expect(syncOnce(sheet, 'id', phone.mergeIn)).rejects.toThrow(SheetDataError)
    expect(phone.data).toEqual(before)
    expect(sheet.writes).toBe(1)
  })

  it('Sheet do bản app mới hơn ghi: không gộp, không ghi đè (để không làm rơi trường mới)', async () => {
    const sheet = new FakeSheet()
    await syncOnce(sheet, 'id', device([tx(1, 'p1', 'Phở')]).mergeIn)
    sheet.tabs.get('_meta')!.find((r) => r[0] === 'format')![1] = SHEET_FORMAT + 1
    const before = structuredClone(sheet.tabs)
    const old = device([tx(1, 'm1', 'Cà phê')])
    const local = structuredClone(old.data)
    await expect(syncOnce(sheet, 'id', old.mergeIn)).rejects.toThrow(SheetVersionError)
    expect(old.data).toEqual(local)
    expect(sheet.tabs).toEqual(before)
  })

  it('sửa tay cột dễ đọc trên Sheet: bị bỏ qua (app chỉ đọc _json)', async () => {
    const sheet = new FakeSheet()
    const pc = device([tx(1, 'p1', 'Phở')])
    await syncOnce(sheet, 'id', pc.mergeIn)
    sheet.tabs.get('Giao dịch')![1][6] = 'sửa tay'
    const phone = device()
    await syncOnce(sheet, 'id', phone.mergeIn)
    expect(notes(phone.data)).toEqual(['Phở'])
  })
})
