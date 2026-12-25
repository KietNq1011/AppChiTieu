/**
 * Đăng nhập Google (Google Identity Services, mô hình token trong trình duyệt — không có server)
 * và gọi Google Drive / Sheets API. Chỉ xin quyền drive.file: app chỉ thấy file do chính app tạo.
 */
import { ALL_TAB_TITLES, JSON_COL, META_TAB, TABS, metaRevision, type Cell } from './sheetFormat'
import type { SheetApi } from './sheetSync'

const GIS_SRC = 'https://accounts.google.com/gsi/client'
export const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file'
const CLIENT_KEY = 'sct:gclient'
const TOKEN_KEY = 'sct:gtoken'

interface TokenResponse {
  access_token?: string
  expires_in?: number | string
  scope?: string
  error?: string
  error_description?: string
}
interface TokenClient {
  requestAccessToken(o?: { prompt?: string }): void
}
export interface GoogleOAuth2 {
  initTokenClient(c: {
    client_id: string
    scope: string
    callback: (r: TokenResponse) => void
    error_callback?: (e: { type: string; message?: string }) => void
  }): TokenClient
  revoke(token: string, done?: () => void): void
  hasGrantedAllScopes(r: TokenResponse, ...scopes: string[]): boolean
}
declare global {
  interface Window {
    google?: { accounts?: { oauth2?: GoogleOAuth2 } }
  }
}

// ---- Client ID: lúc build (VITE_GOOGLE_CLIENT_ID) hoặc dán trong app ----

export const ENV_CLIENT_ID = String(import.meta.env.VITE_GOOGLE_CLIENT_ID ?? '').trim()
export const getClientId = () => ENV_CLIENT_ID || localStorage.getItem(CLIENT_KEY) || ''
export function setClientId(id: string): void {
  if (id.trim()) localStorage.setItem(CLIENT_KEY, id.trim())
  else localStorage.removeItem(CLIENT_KEY)
}
export const CLIENT_ID_RE = /^[\w-]+\.apps\.googleusercontent\.com$/

// ---- Google Identity Services ----

let gis: Promise<GoogleOAuth2> | null = null
export function loadGis(): Promise<GoogleOAuth2> {
  const ready = window.google?.accounts?.oauth2
  if (ready) return Promise.resolve(ready)
  gis ??= new Promise<GoogleOAuth2>((resolve, reject) => {
    const s = document.createElement('script')
    s.src = GIS_SRC
    s.async = true
    s.onload = () => {
      const o = window.google?.accounts?.oauth2
      if (o) resolve(o)
      else reject(new Error('Không tải được Google Sign-In'))
    }
    s.onerror = () => {
      gis = null
      reject(new Error('Không tải được Google Sign-In — kiểm tra mạng'))
    }
    document.head.appendChild(s)
  })
  return gis
}

/** Token còn hạn (dư 1 phút), null nếu chưa đăng nhập / hết hạn */
export function getToken(): string | null {
  try {
    const t = JSON.parse(localStorage.getItem(TOKEN_KEY) ?? 'null') as { token: string; exp: number } | null
    return t && t.exp > Date.now() + 60_000 ? t.token : null
  } catch {
    return null
  }
}
export const clearToken = () => localStorage.removeItem(TOKEN_KEY)

let client: { id: string; tc: TokenClient } | null = null
let waiting: { resolve: (t: string) => void; reject: (e: Error) => void } | null = null

const POPUP_ERR: Record<string, string> = {
  popup_closed: 'Đã đóng cửa sổ đăng nhập',
  popup_failed_to_open: 'Trình duyệt chặn cửa sổ đăng nhập — cho phép popup rồi thử lại',
}

/** Mở cửa sổ đăng nhập Google. Gọi ngay trong sự kiện bấm nút, nếu không trình duyệt có thể chặn popup. */
export function signIn(oauth2: GoogleOAuth2): Promise<string> {
  const id = getClientId()
  if (!id) return Promise.reject(new Error('Chưa có Google Client ID'))
  if (!client || client.id !== id) {
    const tc = oauth2.initTokenClient({
      client_id: id,
      scope: DRIVE_SCOPE,
      callback: (r) => {
        const w = waiting
        waiting = null
        if (!w) return
        if (r.error || !r.access_token) return w.reject(new Error(r.error_description || r.error || 'Đăng nhập không thành công'))
        if (!oauth2.hasGrantedAllScopes(r, DRIVE_SCOPE)) return w.reject(new Error('Cần cho phép app tạo và sửa file của app trên Google Drive'))
        localStorage.setItem(TOKEN_KEY, JSON.stringify({ token: r.access_token, exp: Date.now() + Number(r.expires_in ?? 3600) * 1000 }))
        w.resolve(r.access_token)
      },
      error_callback: (e) => {
        const w = waiting
        waiting = null
        w?.reject(new Error(POPUP_ERR[e.type] ?? e.message ?? e.type))
      },
    })
    client = { id, tc }
  }
  return new Promise<string>((resolve, reject) => {
    waiting?.reject(new Error('Đã hủy'))
    waiting = { resolve, reject }
    client!.tc.requestAccessToken({ prompt: '' })
  })
}

export function signOut(): void {
  const t = getToken()
  clearToken()
  if (t) window.google?.accounts?.oauth2?.revoke(t)
}

// ---- REST ----

export class AuthError extends Error {}
export class NotFoundError extends Error {}

async function gfetch<T>(url: string, init: RequestInit = {}): Promise<T> {
  const token = getToken()
  if (!token) throw new AuthError('Cần đăng nhập Google')
  const res = await fetch(url, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, ...(init.body ? { 'Content-Type': 'application/json' } : {}) },
  })
  if (res.status === 401) {
    clearToken()
    throw new AuthError('Phiên đăng nhập Google đã hết hạn')
  }
  if (res.status === 404) throw new NotFoundError('Không tìm thấy Google Sheet')
  if (!res.ok) {
    let msg = ''
    try {
      msg = ((await res.json()) as { error?: { message?: string } }).error?.message ?? ''
    } catch {
      /* không có nội dung lỗi */
    }
    throw new Error(`Google API lỗi ${res.status}${msg ? `: ${msg}` : ''}`)
  }
  return (await res.json()) as T
}

const SHEETS = 'https://sheets.googleapis.com/v4/spreadsheets'
const DRIVE = 'https://www.googleapis.com/drive/v3/files'
const APP_PROP = { key: 'soChiTieu', value: 'data-v1' }
const quote = (title: string) => `'${title.replace(/'/g, "''")}'`
const HIDDEN_TABS = new Set([...TABS.filter((t) => t.hidden).map((t) => t.title), META_TAB])

export const sheetUrl = (id: string) => `https://docs.google.com/spreadsheets/d/${id}/edit`

interface SheetProps {
  sheetId: number
  title: string
}

/** Tìm Sheet dữ liệu app đã tạo (từ bất kỳ máy nào đăng nhập cùng tài khoản) */
export async function findSheet(): Promise<string | null> {
  const q = `appProperties has { key='${APP_PROP.key}' and value='${APP_PROP.value}' } and trashed = false`
  const r = await gfetch<{ files?: { id: string }[] }>(`${DRIVE}?q=${encodeURIComponent(q)}&orderBy=modifiedTime%20desc&fields=files(id)&spaces=drive`)
  return r.files?.[0]?.id ?? null
}

export async function createSheet(): Promise<string> {
  const r = await gfetch<{ spreadsheetId: string; sheets: { properties: SheetProps }[] }>(SHEETS, {
    method: 'POST',
    body: JSON.stringify({
      properties: { title: 'Sổ Chi Tiêu – dữ liệu' },
      sheets: ALL_TAB_TITLES.map((title) => ({
        properties: { title, hidden: HIDDEN_TABS.has(title), gridProperties: { frozenRowCount: title === META_TAB ? 0 : 1 } },
      })),
    }),
  })
  await gfetch(`${DRIVE}/${r.spreadsheetId}`, { method: 'PATCH', body: JSON.stringify({ appProperties: { [APP_PROP.key]: APP_PROP.value } }) })
  // Ẩn cột _json, in đậm tiêu đề, cảnh báo khi sửa tay (dữ liệu do app ghi đè)
  const requests = r.sheets.flatMap(({ properties: p }) => {
    const def = TABS.find((t) => t.title === p.title)
    if (!def) return []
    return [
      {
        updateDimensionProperties: {
          range: { sheetId: p.sheetId, dimension: 'COLUMNS', startIndex: def.headers.length, endIndex: def.headers.length + 1 },
          properties: { hiddenByUser: true },
          fields: 'hiddenByUser',
        },
      },
      {
        repeatCell: {
          range: { sheetId: p.sheetId, startRowIndex: 0, endRowIndex: 1 },
          cell: { userEnteredFormat: { textFormat: { bold: true } } },
          fields: 'userEnteredFormat.textFormat.bold',
        },
      },
      {
        addProtectedRange: {
          protectedRange: { range: { sheetId: p.sheetId }, warningOnly: true, description: `Dữ liệu do app Sổ Chi Tiêu ghi — sửa ở đây sẽ bị ghi đè (${JSON_COL} là dữ liệu gốc)` },
        },
      },
    ]
  })
  if (requests.length) await gfetch(`${SHEETS}/${r.spreadsheetId}:batchUpdate`, { method: 'POST', body: JSON.stringify({ requests }) })
  return r.spreadsheetId
}

async function sheetProps(id: string): Promise<SheetProps[]> {
  const r = await gfetch<{ sheets: { properties: SheetProps }[] }>(`${SHEETS}/${id}?fields=sheets.properties(sheetId,title)`)
  return r.sheets.map((s) => s.properties)
}

/** Chữ luôn gửi dạng stringValue (không phải formulaValue), kể cả ghi chú bắt đầu bằng "=" */
function cellData(v: Cell) {
  if (v === '') return {}
  return { userEnteredValue: typeof v === 'number' ? { numberValue: v } : typeof v === 'boolean' ? { boolValue: v } : { stringValue: v } }
}

export const googleSheetApi: SheetApi = {
  async read(id) {
    const have = new Set((await sheetProps(id)).map((p) => p.title))
    const missing = ALL_TAB_TITLES.filter((t) => !have.has(t))
    if (missing.length) {
      await gfetch(`${SHEETS}/${id}:batchUpdate`, {
        method: 'POST',
        body: JSON.stringify({ requests: missing.map((title) => ({ addSheet: { properties: { title, hidden: HIDDEN_TABS.has(title) } } })) }),
      })
    }
    const ranges = ALL_TAB_TITLES.map((t) => `ranges=${encodeURIComponent(`${quote(t)}!A1:Z`)}`).join('&')
    const r = await gfetch<{ valueRanges?: { values?: unknown[][] }[] }>(`${SHEETS}/${id}/values:batchGet?${ranges}&valueRenderOption=UNFORMATTED_VALUE`)
    return new Map(ALL_TAB_TITLES.map((t, i) => [t, r.valueRanges?.[i]?.values ?? []]))
  },

  async readRevision(id) {
    const r = await gfetch<{ values?: unknown[][] }>(`${SHEETS}/${id}/values/${encodeURIComponent(`${quote(META_TAB)}!A1:B10`)}?valueRenderOption=UNFORMATTED_VALUE`)
    return metaRevision(new Map([[META_TAB, r.values ?? []]]))
  },

  /**
   * Ghi tất cả các tab trong ĐÚNG 1 request batchUpdate: Google áp dụng trọn vẹn hoặc không áp dụng gì,
   * nên mất mạng / tắt app giữa chừng không làm Sheet bị trống hay ghi dở. Đừng tách thành xóa rồi ghi.
   */
  async write(id, tabs: Map<string, Cell[][]>) {
    const props = new Map((await sheetProps(id)).map((p) => [p.title, p]))
    const requests = [...tabs].flatMap(([title, rows]) => {
      const p = props.get(title)
      if (!p) throw new Error(`Sheet thiếu tab “${title}” — đồng bộ lại để tạo lại tab`)
      return [
        // Đủ số dòng cho dữ liệu (ghi vượt kích thước lưới sẽ lỗi)
        { updateSheetProperties: { properties: { sheetId: p.sheetId, gridProperties: { rowCount: rows.length + 50 } }, fields: 'gridProperties.rowCount' } },
        // range = cả tab: ô không có trong rows được xóa, nên không còn sót dòng cũ
        { updateCells: { range: { sheetId: p.sheetId }, rows: rows.map((r) => ({ values: r.map(cellData) })), fields: 'userEnteredValue' } },
      ]
    })
    await gfetch(`${SHEETS}/${id}:batchUpdate`, { method: 'POST', body: JSON.stringify({ requests }) })
  },
}
