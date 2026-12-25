import { useSyncExternalStore } from 'react'

/** Sự kiện cài đặt PWA (Chrome/Edge Android & desktop). Không có trên iOS Safari. */
interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

let deferred: BeforeInstallPromptEvent | null = null
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((l) => l())

// Phải gắn sớm (import trong main.tsx) để không lỡ sự kiện
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault()
  deferred = e as BeforeInstallPromptEvent
  emit()
})
window.addEventListener('appinstalled', () => {
  deferred = null
  emit()
})

const subscribe = (cb: () => void) => {
  listeners.add(cb)
  return () => listeners.delete(cb)
}

/** Trả về hàm cài đặt nếu trình duyệt cho phép, ngược lại null. */
export function useInstallPrompt(): (() => Promise<void>) | null {
  const evt = useSyncExternalStore(subscribe, () => deferred)
  if (!evt) return null
  return async () => {
    await evt.prompt()
    await evt.userChoice
    deferred = null
    emit()
  }
}

export function isStandalone(): boolean {
  return window.matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true
}

export function isIOS(): boolean {
  return /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
}
