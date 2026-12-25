import { useSyncExternalStore } from 'react'

export type ThemePref = 'light' | 'dark' | 'system'
export type Theme = 'light' | 'dark'

// Giữ khớp với script inline trong index.html (chạy trước khi vẽ để không bị nháy màu)
export const THEME_KEY = 'sct:theme'
export const DEFAULT_THEME: ThemePref = 'light'
const THEME_COLOR: Record<Theme, string> = { light: '#f3f5f9', dark: '#0b0b0b' }

const isPref = (v: unknown): v is ThemePref => v === 'light' || v === 'dark' || v === 'system'

/** Thuần: dễ test. */
export function resolveTheme(pref: ThemePref, systemDark: boolean): Theme {
  return pref === 'system' ? (systemDark ? 'dark' : 'light') : pref
}

const darkQuery = () => window.matchMedia('(prefers-color-scheme: dark)')

export function getThemePref(): ThemePref {
  try {
    const v = localStorage.getItem(THEME_KEY)
    return isPref(v) ? v : DEFAULT_THEME
  } catch {
    return DEFAULT_THEME
  }
}

export function applyTheme(pref: ThemePref = getThemePref()): void {
  const theme = resolveTheme(pref, darkQuery().matches)
  document.documentElement.dataset.theme = theme
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', THEME_COLOR[theme])
}

const listeners = new Set<() => void>()
const emit = () => listeners.forEach((l) => l())

export function setThemePref(pref: ThemePref): void {
  try {
    localStorage.setItem(THEME_KEY, pref)
  } catch {
    /* chế độ riêng tư: vẫn đổi giao diện trong phiên này */
  }
  applyTheme(pref)
  emit()
}

/** Gọi 1 lần khi khởi động (main.tsx). */
export function initTheme(): void {
  applyTheme()
  // Khi chọn "Theo máy": đổi ngay khi người dùng đổi chế độ sáng/tối của máy
  darkQuery().addEventListener('change', () => {
    if (getThemePref() === 'system') {
      applyTheme('system')
      emit()
    }
  })
}

function subscribe(cb: () => void) {
  listeners.add(cb)
  return () => {
    listeners.delete(cb)
  }
}

const getResolved = () => resolveTheme(getThemePref(), darkQuery().matches)

/** [lựa chọn đã lưu, giao diện đang hiển thị, hàm đổi] */
export function useTheme(): [ThemePref, Theme, (p: ThemePref) => void] {
  const pref = useSyncExternalStore(subscribe, getThemePref)
  const theme = useSyncExternalStore(subscribe, getResolved)
  return [pref, theme, setThemePref]
}
