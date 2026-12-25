import { useEffect, useId, useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Icon } from './Icon'

/** Các bảng đang mở, bảng trên cùng ở cuối (VD danh sách giao dịch -> form sửa) */
const openSheets: symbol[] = []

/** Bottom sheet dạng modal. Đóng bằng: nút X, chạm nền mờ, phím Esc (chỉ bảng trên cùng), hoặc đổi tab (tất cả). */
export function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const onCloseRef = useRef(onClose)
  const titleId = useId()
  const panelRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    onCloseRef.current = onClose
  }, [onClose])

  useEffect(() => {
    const me = Symbol()
    openSheets.push(me)
    const close = () => onCloseRef.current()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && openSheets.at(-1) === me) close()
    }
    const prevFocus = document.activeElement as HTMLElement | null
    document.body.style.overflow = 'hidden'
    window.addEventListener('keydown', onKey)
    window.addEventListener('hashchange', close)
    if (!panelRef.current?.contains(document.activeElement)) panelRef.current?.focus()
    return () => {
      openSheets.splice(openSheets.indexOf(me), 1)
      // Còn bảng khác đang mở thì trang phía sau vẫn đứng yên
      if (!openSheets.length) document.body.style.overflow = ''
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('hashchange', close)
      prevFocus?.focus?.()
    }
  }, [])

  return createPortal(
    <div className="sheet-backdrop" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="sheet" role="dialog" aria-modal="true" aria-labelledby={titleId} ref={panelRef} tabIndex={-1}>
        <header className="sheet-header">
          <h2 id={titleId}>{title}</h2>
          <button type="button" className="icon-btn" aria-label="Đóng" onClick={onClose}>
            <Icon name="close" />
          </button>
        </header>
        <div className="sheet-body">{children}</div>
      </div>
    </div>,
    document.body,
  )
}
