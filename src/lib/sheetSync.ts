/** Một lượt đồng bộ với Google Sheet: đọc Sheet -> gộp vào máy -> ghi lại Sheet nếu khác. Không phụ thuộc Google/IndexedDB để test được. */
import { parseBackup } from './backup'
import { metaRevision, snapshotToTabs, tabsToBackup, type Cell } from './sheetFormat'
import { emptySnapshot, sameData, type DataSnapshot, type MergeResult } from './sync'

export interface SheetApi {
  /** Nội dung mọi tab (tab thiếu thì tạo, trả về rỗng) */
  read(id: string): Promise<Map<string, unknown[][]>>
  /** Chỉ đọc số revision trong tab _meta (để phát hiện máy khác vừa ghi) */
  readRevision(id: string): Promise<number>
  /** Ghi đè toàn bộ các tab */
  write(id: string, tabs: Map<string, Cell[][]>): Promise<void>
}

export interface SyncOutcome {
  result: MergeResult
  sheetWritten: boolean
}

export class SheetBusyError extends Error {}

/**
 * @param mergeIn gộp dữ liệu Sheet vào máy này (atomic), trả về kết quả gộp
 */
export async function syncOnce(
  api: SheetApi,
  sheetId: string,
  mergeIn: (remote: DataSnapshot) => Promise<MergeResult>,
  now: () => number = Date.now,
): Promise<SyncOutcome> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const values = await api.read(sheetId)
    const raw = tabsToBackup(values)
    const remote = raw ? parseBackup(JSON.stringify(raw)) : emptySnapshot()
    const revision = metaRevision(values)
    const result = await mergeIn(remote)
    if (raw && sameData(remote, result.data)) return { result, sheetWritten: false }
    // Máy khác vừa ghi trong lúc gộp -> đọc lại và gộp lần nữa (dữ liệu máy này vẫn còn, không mất gì)
    if ((await api.readRevision(sheetId)) !== revision) continue
    await api.write(sheetId, snapshotToTabs(result.data, revision + 1, new Date(now())))
    return { result, sheetWritten: true }
  }
  throw new SheetBusyError('Sheet đang được máy khác ghi liên tục, thử lại sau')
}
