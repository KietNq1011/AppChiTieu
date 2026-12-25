import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { googleSheetApi } from './google'
import { ALL_TAB_TITLES, META_TAB, type Cell } from './sheetFormat'

type Value = { stringValue?: string; numberValue?: number; boolValue?: boolean }
interface Tab {
  sheetId: number
  rowCount: number
  values: unknown[][]
}

/** Google Sheets giả: mỗi request được áp dụng trọn vẹn hoặc không áp dụng gì (như tài liệu của Google) */
class FakeGoogle {
  tabs = new Map<string, Tab>(ALL_TAB_TITLES.map((t, i) => [t, { sheetId: i + 1, rowCount: 1000, values: [] }]))
  /** Các request có ghi dữ liệu / đổi kích thước */
  writes: string[] = []
  /** Mất mạng từ request ghi thứ n (tính từ 1) */
  cutAtWrite = Infinity

  private title = (range: string) => /^'((?:[^']|'')*)'!/.exec(range)![1].replace(/''/g, "'")

  fetch = async (input: string, init: RequestInit = {}): Promise<Response> => {
    const url = new URL(input)
    const path = decodeURIComponent(url.pathname)
    const ok = (b: unknown) => new Response(JSON.stringify(b), { status: 200 })
    if ((init.method ?? 'GET') === 'GET') {
      if (path.endsWith('/values:batchGet')) return ok({ valueRanges: url.searchParams.getAll('ranges').map((r) => ({ values: this.tabs.get(this.title(r))!.values })) })
      return ok({ sheets: [...this.tabs].map(([title, t]) => ({ properties: { sheetId: t.sheetId, title } })) })
    }
    this.writes.push(path)
    if (this.writes.length >= this.cutAtWrite) throw new TypeError('Failed to fetch')
    const body = JSON.parse(String(init.body))
    if (path.endsWith('/values:batchClear')) for (const r of body.ranges) this.tabs.get(this.title(r))!.values = []
    else if (path.endsWith('/values:batchUpdate')) for (const d of body.data) this.tabs.get(this.title(d.range))!.values = d.values
    else {
      const next = structuredClone(this.tabs)
      const byId = (id: number) => [...next.values()].find((t) => t.sheetId === id)!
      for (const r of body.requests) {
        if (r.updateSheetProperties) byId(r.updateSheetProperties.properties.sheetId).rowCount = r.updateSheetProperties.properties.gridProperties.rowCount
        else if (r.updateCells) {
          const t = byId(r.updateCells.range.sheetId)
          if (r.updateCells.rows.length > t.rowCount) return new Response('{}', { status: 400 })
          // range là cả tab -> ô không có trong rows bị xóa
          t.values = r.updateCells.rows.map((row: { values: { userEnteredValue?: Value }[] }) =>
            row.values.map(({ userEnteredValue: v }) => v?.stringValue ?? v?.numberValue ?? v?.boolValue ?? ''),
          )
        }
      }
      this.tabs = next
    }
    return ok({})
  }
}

const content = (revision: number, notes: string[]) =>
  new Map<string, Cell[][]>(
    ALL_TAB_TITLES.map((t) => [
      t,
      t === META_TAB ? [['revision', revision]] : t === 'Giao dịch' ? [['Ghi chú', 'Số tiền', '_json'], ...notes.map((n): Cell[] => [n, -1000, `{"note":${JSON.stringify(n)}}`])] : [['Tên', '_json']],
    ]),
  )

describe('ghi Google Sheet', () => {
  let g: FakeGoogle
  beforeEach(() => {
    g = new FakeGoogle()
    const store = new Map([['sct:gtoken', JSON.stringify({ token: 't', exp: Date.now() + 3_600_000 })]])
    vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k) })
    vi.stubGlobal('fetch', g.fetch)
  })
  afterEach(() => vi.unstubAllGlobals())

  it('ghi rồi đọc lại giống nhau; ghi bản ngắn hơn thì không còn dòng cũ', async () => {
    await googleSheetApi.write('id', content(1, ['Phở', 'Bún', '=1+1']))
    expect((await googleSheetApi.read('id')).get('Giao dịch')).toEqual(content(1, ['Phở', 'Bún', '=1+1']).get('Giao dịch'))
    await googleSheetApi.write('id', content(2, ['Phở']))
    expect((await googleSheetApi.read('id')).get('Giao dịch')).toHaveLength(2)
    expect((await googleSheetApi.read('id')).get(META_TAB)).toEqual([['revision', 2]])
  })

  it('đứt mạng ở bất kỳ bước ghi nào: Sheet giữ nguyên bản cũ, không bao giờ bị trống', async () => {
    await googleSheetApi.write('id', content(1, ['Phở', 'Bún']))
    const before = structuredClone(await googleSheetApi.read('id'))
    const steps = g.writes.length
    for (let cut = 1; cut <= steps; cut++) {
      g.writes = []
      g.cutAtWrite = cut
      await expect(googleSheetApi.write('id', content(2, ['Mới']))).rejects.toThrow()
      expect(await googleSheetApi.read('id'), `đứt ở request ghi thứ ${cut}`).toEqual(before)
    }
  })

  it('ghi nhiều dòng hơn kích thước tab hiện tại', async () => {
    const many = Array.from({ length: 1500 }, (_, i) => `Khoản ${i}`)
    await googleSheetApi.write('id', content(1, many))
    expect((await googleSheetApi.read('id')).get('Giao dịch')).toHaveLength(1501)
  })

  it('thiếu tab lúc ghi (ai đó vừa xóa): báo lỗi, không ghi dở', async () => {
    await googleSheetApi.write('id', content(1, ['Phở']))
    g.tabs.delete('Ví')
    const before = structuredClone(g.tabs)
    await expect(googleSheetApi.write('id', content(2, ['Mới']))).rejects.toThrow(/Ví/)
    expect(g.tabs).toEqual(before)
  })
})
