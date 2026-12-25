/**
 * Tự đồng bộ với Google Sheet: khi mở app, khi có mạng lại, vài giây sau mỗi lần sửa dữ liệu, và khi bấm "Đồng bộ ngay".
 * Trạng thái để ngoài React (useSyncExternalStore) để chạy được ở mọi màn hình.
 */
import { useSyncExternalStore } from 'react'
import { onLocalChange } from '../db'
import { mergeIntoLocal } from './backup'
import { AuthError, NotFoundError, createSheet, findSheet, getToken, googleSheetApi, signIn, signOut, type GoogleOAuth2 } from './google'
import { SheetBusyError, syncOnce } from './sheetSync'
import type { MergeResult } from './sync'

export type SheetSyncStatus = 'off' | 'idle' | 'syncing' | 'needsLogin' | 'error'

export interface SheetSyncState {
  enabled: boolean
  sheetId: string | null
  status: SheetSyncStatus
  lastSyncAt: number | null
  error: string | null
  /** Có thay đổi trên máy này chưa đưa lên Sheet */
  dirty: boolean
  /** Số thay đổi nhận về máy này ở lượt đồng bộ gần nhất */
  lastReceived: number
}

const STATE_KEY = 'sct:gsync'
const DIRTY_KEY = 'sct:gdirty'
const DEBOUNCE_MS = 4000
const STALE_MS = 60_000

function load(): SheetSyncState {
  let saved: Partial<SheetSyncState> = {}
  try {
    saved = JSON.parse(localStorage.getItem(STATE_KEY) ?? '{}') as Partial<SheetSyncState>
  } catch {
    /* hỏng thì coi như chưa bật */
  }
  const enabled = saved.enabled === true
  return {
    enabled,
    sheetId: typeof saved.sheetId === 'string' ? saved.sheetId : null,
    status: enabled ? 'idle' : 'off',
    lastSyncAt: typeof saved.lastSyncAt === 'number' ? saved.lastSyncAt : null,
    error: null,
    dirty: localStorage.getItem(DIRTY_KEY) === '1',
    lastReceived: 0,
  }
}

let state = load()
const listeners = new Set<() => void>()
const receivedListeners = new Set<(n: number) => void>()

function set(patch: Partial<SheetSyncState>) {
  state = { ...state, ...patch }
  localStorage.setItem(STATE_KEY, JSON.stringify({ enabled: state.enabled, sheetId: state.sheetId, lastSyncAt: state.lastSyncAt }))
  if (state.dirty) localStorage.setItem(DIRTY_KEY, '1')
  else localStorage.removeItem(DIRTY_KEY)
  for (const fn of listeners) fn()
}

const subscribe = (fn: () => void) => {
  listeners.add(fn)
  return () => listeners.delete(fn)
}
export const getSheetSyncState = () => state
export const useSheetSync = () => useSyncExternalStore(subscribe, getSheetSyncState)

/** Báo khi lượt đồng bộ mang thay đổi từ máy khác về máy này (để hiện thông báo) */
export function onSheetReceived(fn: (changes: number) => void): () => void {
  receivedListeners.add(fn)
  return () => receivedListeners.delete(fn)
}

const changeCount = (r: MergeResult) => Object.values(r.stats).reduce((s, c) => s + c.added + c.updated + c.removed, 0)

let running: Promise<void> | null = null
let again = false
let timer: ReturnType<typeof setTimeout> | undefined

async function runOnce(): Promise<void> {
  if (!state.enabled) return
  if (!getToken()) return set({ status: 'needsLogin' })
  set({ status: 'syncing', error: null })
  const wasDirty = state.dirty
  // Sửa trong lúc đang đồng bộ sẽ bật lại dirty và hẹn lượt sau
  set({ dirty: false })
  try {
    let id = state.sheetId ?? (await findSheet()) ?? (await createSheet())
    if (id !== state.sheetId) set({ sheetId: id })
    let out
    try {
      out = await syncOnce(googleSheetApi, id, (remote) => mergeIntoLocal(remote))
    } catch (err) {
      if (!(err instanceof NotFoundError)) throw err
      // Sheet bị xóa hẳn / đổi tài khoản Google: tìm lại hoặc tạo Sheet mới từ dữ liệu máy này
      id = (await findSheet()) ?? (await createSheet())
      set({ sheetId: id })
      out = await syncOnce(googleSheetApi, id, (remote) => mergeIntoLocal(remote))
    }
    const n = changeCount(out.result)
    set({ status: 'idle', lastSyncAt: Date.now(), error: null, lastReceived: n })
    if (n > 0) for (const fn of receivedListeners) fn(n)
  } catch (err) {
    const dirty = state.dirty || wasDirty
    if (err instanceof AuthError) set({ status: 'needsLogin', dirty })
    else {
      const msg =
        err instanceof SheetBusyError
          ? err.message
          : err instanceof TypeError
            ? 'Không kết nối được Google — kiểm tra mạng'
            : err instanceof Error
              ? err.message
              : String(err)
      set({ status: 'error', error: msg, dirty })
    }
  }
}

/** Đồng bộ ngay (nếu đang chạy thì chạy thêm 1 lượt sau khi xong) */
export function syncNow(): Promise<void> {
  clearTimeout(timer)
  if (running) {
    again = true
    return running
  }
  running = (async () => {
    try {
      do {
        again = false
        await runOnce()
      } while (again && state.enabled && state.status === 'idle')
    } finally {
      running = null
    }
  })()
  return running
}

function schedule(ms = DEBOUNCE_MS) {
  clearTimeout(timer)
  timer = setTimeout(() => void syncNow(), ms)
}

/** Đăng nhập Google rồi bật đồng bộ. Gọi trực tiếp trong sự kiện bấm nút (để trình duyệt không chặn cửa sổ đăng nhập). */
export async function connect(oauth2: GoogleOAuth2): Promise<void> {
  await signIn(oauth2)
  set({ enabled: true, status: 'idle', error: null })
  await syncNow()
}

/** Đăng nhập lại khi phiên hết hạn */
export async function relogin(oauth2: GoogleOAuth2): Promise<void> {
  await signIn(oauth2)
  set({ status: 'idle', error: null })
  await syncNow()
}

/** Tắt đồng bộ trên máy này (dữ liệu trên máy và trên Sheet vẫn giữ nguyên) */
export function disconnect(): void {
  clearTimeout(timer)
  signOut()
  set({ enabled: false, sheetId: null, status: 'off', error: null, dirty: false })
}

let started = false
/** Gọi 1 lần khi mở app */
export function initSheetSync(): void {
  if (started) return
  started = true
  onLocalChange(() => {
    if (!state.enabled) return
    if (!state.dirty) set({ dirty: true })
    if (state.status !== 'needsLogin') schedule()
  })
  window.addEventListener('online', () => {
    if (state.enabled) void syncNow()
  })
  document.addEventListener('visibilitychange', () => {
    if (!state.enabled) return
    if (document.visibilityState === 'hidden') {
      // Sắp chuyển sang app khác: đẩy thay đổi lên ngay, không chờ hẹn giờ
      if (state.dirty && getToken()) void syncNow()
      return
    }
    if (state.dirty || !state.lastSyncAt || Date.now() - state.lastSyncAt > STALE_MS) void syncNow()
  })
  if (state.enabled) void syncNow()
}
