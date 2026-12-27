/**
 * Nhắc sao lưu. Ghi nhớ trên từng máy (localStorage, không đồng bộ): bản sao lưu là việc của từng máy.
 * Không nhắc khi đang đồng bộ Google Sheet (dữ liệu đã tự lên Drive, lỗi thì có thanh báo riêng).
 */
import { useSyncExternalStore } from 'react'
import { parseISODate, toISODate } from './format'
import type { DataSnapshot } from './sync'

/** Số ngày giữa 2 lần nhắc; 0 = tắt */
export type RemindEvery = 0 | 7 | 30

export interface BackupState {
  /** Lần sao lưu gần nhất (ms). null = chưa ghi nhận lần nào */
  lastAt: number | null
  every: RemindEvery
  /** Bấm "Để sau": không nhắc trước ngày này (YYYY-MM-DD) */
  snoozedUntil: string | null
}

export const SNOOZE_DAYS = 3
const KEY = 'sct:backup'
const INITIAL: BackupState = { lastAt: null, every: 7, snoozedUntil: null }

// ---- Phần thuần (có test) ----

export function parseBackupState(json: string | null): BackupState {
  let parsed: unknown
  try {
    parsed = JSON.parse(json ?? 'null')
  } catch {
    /* hỏng thì coi như chưa có */
  }
  if (typeof parsed !== 'object' || parsed === null) return INITIAL
  const raw = parsed as Partial<Record<keyof BackupState, unknown>>
  return {
    lastAt: typeof raw.lastAt === 'number' && raw.lastAt > 0 ? raw.lastAt : null,
    every: raw.every === 0 || raw.every === 30 ? raw.every : 7,
    snoozedUntil: typeof raw.snoozedUntil === 'string' ? raw.snoozedUntil : null,
  }
}

export interface Unsaved {
  /** Số khoản thu chi (kể cả khoản đi chung) mới hoặc vừa sửa từ lần sao lưu trước */
  items: number
  /** Có bất kỳ thay đổi nào: cả ví, danh mục, hạn mức, khoản đã xóa… */
  changed: boolean
  /** Lúc ghi khoản đầu tiên trên máy (ms), để tính hạn khi chưa sao lưu lần nào */
  firstAt: number | null
}

export function unsavedOf(data: DataSnapshot, lastAt: number | null): Unsaved {
  // Giao dịch có tripId do app dựng lại từ chuyến đi: đếm khoản gốc của chuyến thay cho nó
  const entries = [...data.transactions.filter((t) => t.tripId == null), ...data.tripExpenses, ...data.tripSettlements]
  const isNew = (r: { updatedAt?: number }) => lastAt == null || (r.updatedAt ?? 0) > lastAt
  const items = entries.filter(isNew).length
  const others = [data.wallets, data.categories, data.budgets, data.trips, data.tripMembers, data.bills, data.prefs]
  return {
    items,
    // Chưa sao lưu lần nào: ví và danh mục có sẵn khi mới cài không tính là dữ liệu cần giữ
    changed: items > 0 || (lastAt != null && (others.some((rows) => rows.some(isNew)) || data.tombstones.some((t) => t.deletedAt > lastAt))),
    firstAt: entries.length ? entries.reduce((min, e) => Math.min(min, e.createdAt), Infinity) : null,
  }
}

/** Số ngày (theo lịch) từ lúc `ms` đến hôm nay */
export const daysSince = (ms: number, today: string) =>
  Math.round((parseISODate(today).getTime() - parseISODate(toISODate(new Date(ms))).getTime()) / 86_400_000)

export function isBackupDue(state: BackupState, unsaved: Unsaved, today: string): boolean {
  const from = state.lastAt ?? unsaved.firstAt
  if (!state.every || !unsaved.changed || from == null) return false
  if (state.snoozedUntil && today < state.snoozedUntil) return false
  return daysSince(from, today) >= state.every
}

// ---- Lưu trạng thái ----

const read = () => {
  try {
    return parseBackupState(localStorage.getItem(KEY))
  } catch {
    return INITIAL
  }
}
let state = read()
const listeners = new Set<() => void>()

function set(patch: Partial<BackupState>) {
  state = { ...state, ...patch }
  try {
    localStorage.setItem(KEY, JSON.stringify(state))
  } catch {
    /* chế độ riêng tư: chỉ nhớ trong phiên này */
  }
  for (const fn of listeners) fn()
}

const subscribe = (fn: () => void) => {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}
export const getBackupState = () => state
export const useBackupState = () => useSyncExternalStore(subscribe, getBackupState)

/** Dữ liệu của máy này đã có trong 1 file tạo lúc `iso` (vừa xuất, hoặc vừa khôi phục từ file đó) */
export function markBackedUp(iso: string): void {
  const at = Date.parse(iso)
  set({ lastAt: Number.isNaN(at) ? Date.now() : Math.min(at, Date.now()), snoozedUntil: null })
}
export const setRemindEvery = (every: RemindEvery) => set({ every, snoozedUntil: null })

export function snoozeBackup(today: string): void {
  const d = parseISODate(today)
  d.setDate(d.getDate() + SNOOZE_DAYS)
  set({ snoozedUntil: toISODate(d) })
}

/** Sau khi xóa toàn bộ dữ liệu: giữ lịch nhắc đã chọn */
export const forgetBackup = () => set({ lastAt: null, snoozedUntil: null })
