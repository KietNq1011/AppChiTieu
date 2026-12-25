import { describe, expect, it } from 'vitest'
import { parseBackup } from './backup'
import { JSON_COL, META_TAB, SheetDataError, TABS, metaRevision, snapshotToTabs, tabsToBackup } from './sheetFormat'
import { emptySnapshot, sameData, type DataSnapshot } from './sync'

const sample = (): DataSnapshot => ({
  ...emptySnapshot(),
  wallets: [
    { id: 1, name: 'Tiền mặt', type: 'cash', icon: '💵', initialBalance: 500_000, archived: false, createdAt: 1, uid: 'default:wallets:1', updatedAt: 0 },
    { id: 2, name: 'VCB', type: 'bank', icon: '🏦', initialBalance: 0, archived: false, createdAt: 2, uid: 'w2', updatedAt: 3 },
  ],
  categories: [
    { id: 1, name: 'Ăn uống', kind: 'expense', icon: '🍜', archived: false, uid: 'default:categories:1', updatedAt: 0 },
    { id: 2, name: 'Lương', kind: 'income', icon: '💰', archived: false, uid: 'c2', updatedAt: 4 },
  ],
  transactions: [
    { id: 1, kind: 'expense', amount: 45_000, walletId: 1, categoryId: 1, date: '2026-12-01', note: '=SUM(A1) "phở"', createdAt: 5, uid: 't1', updatedAt: 5 },
    { id: 2, kind: 'income', amount: 20_000_000, walletId: 2, categoryId: 2, date: '2026-12-05', note: '', createdAt: 6, uid: 't2', updatedAt: 6 },
    { id: 3, kind: 'transfer', amount: 1_000_000, walletId: 2, toWalletId: 1, date: '2026-12-03', note: 'Rút', createdAt: 7, uid: 't3', updatedAt: 7 },
  ],
  budgets: [{ categoryId: 1, amount: 3_000_000, carryOver: true, carryFrom: '2026-11', uid: 'default:categories:1', updatedAt: 8 }],
  prefs: [{ key: 'spendableCarryFrom', value: '2026-10', updatedAt: 9 }],
  tombstones: [{ key: 'transactions:old', table: 'transactions', uid: 'old', deletedAt: 10 }],
})

/** Giả lập Google Sheets trả về: bỏ ô trống cuối dòng */
const asSheets = (tabs: Map<string, unknown[][]>) =>
  new Map(
    [...tabs].map(([k, rows]) => [
      k,
      rows.map((r) => {
        const c = [...r]
        while (c.length && c[c.length - 1] === '') c.pop()
        return c
      }),
    ]),
  )

describe('định dạng Google Sheet', () => {
  it('ghi rồi đọc lại: dữ liệu giữ nguyên', () => {
    const data = sample()
    const tabs = snapshotToTabs(data, 7, new Date('2026-12-24T00:00:00Z'))
    const raw = tabsToBackup(asSheets(tabs))
    expect(raw).not.toBeNull()
    const back = parseBackup(JSON.stringify(raw))
    expect(sameData(back, data)).toBe(true)
    expect(metaRevision(tabs)).toBe(7)
  })

  it('cột dễ đọc: chi âm, thu dương, tên ví/danh mục; giao dịch mới nhất trên cùng', () => {
    const tabs = snapshotToTabs(sample(), 1)
    const tx = tabs.get('Giao dịch')!
    expect(tx[0]).toEqual([...TABS[0].headers, JSON_COL])
    expect(tx.slice(1).map((r) => r[0])).toEqual(['2026-12-05', '2026-12-03', '2026-12-01'])
    expect(tx[1].slice(0, 5)).toEqual(['2026-12-05', 'Thu', 20_000_000, 'Lương', 'VCB'])
    expect(tx[2].slice(0, 6)).toEqual(['2026-12-03', 'Chuyển tiền', 1_000_000, '', 'VCB', 'Tiền mặt'])
    expect(tx[3].slice(0, 5)).toEqual(['2026-12-01', 'Chi', -45_000, 'Ăn uống', 'Tiền mặt'])
    expect(tabs.get('Hạn mức')![1].slice(0, 3)).toEqual(['Ăn uống', 3_000_000, '2026-11'])
    expect(tabs.get(META_TAB)![0]).toEqual(['revision', 1])
  })

  it('Sheet mới tạo (trống) -> null', () => {
    expect(tabsToBackup(new Map())).toBeNull()
    expect(tabsToBackup(new Map(TABS.map((t) => [t.title, []])))).toBeNull()
  })

  it('đã từng ghi nhưng xóa hết dữ liệu -> bộ dữ liệu rỗng, không phải null', () => {
    const tabs = snapshotToTabs(emptySnapshot(), 3)
    const raw = tabsToBackup(asSheets(tabs))
    expect(raw).not.toBeNull()
    expect(raw!.transactions).toEqual([])
  })

  it('bỏ qua dòng trống / xóa tay; báo lỗi khi cột _json bị sửa hỏng hoặc mất', () => {
    const tabs = asSheets(snapshotToTabs(sample(), 1))
    tabs.get('Giao dịch')!.push([], ['2026-12-31', 'Chi', -1])
    expect((tabsToBackup(tabs)!.transactions as unknown[]).length).toBe(3)

    const broken = asSheets(snapshotToTabs(sample(), 1))
    const row = broken.get('Ví')![1]
    row[row.length - 1] = '{"id":1,'
    expect(() => tabsToBackup(broken)).toThrow(SheetDataError)
    expect(() => tabsToBackup(broken)).toThrow(/Ví.*dòng 2/)

    const noCol = asSheets(snapshotToTabs(sample(), 1))
    noCol.set('Ví', noCol.get('Ví')!.map((r) => r.slice(0, 4)))
    expect(() => tabsToBackup(noCol)).toThrow(/thiếu cột/)
  })
})
