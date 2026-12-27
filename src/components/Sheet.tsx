import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Icon } from './Icon'

interface OpenSheet {
  dirty: boolean
  close: () => void
}
/** Các bảng đang mở, bảng trên cùng ở cuối (VD danh sách giao dịch -> form sửa) */
const openSheets: OpenSheet[] = []

const confirmDiscard = () => window.confirm('Nội dung đang nhập chưa được lưu. Đóng và bỏ nội dung này?')

/**
 * Đổi trang (nút Quay lại của trình duyệt / điện thoại) khi đang mở bảng: đóng mọi bảng. Nếu có nội dung chưa lưu và
 * người dùng chọn ở lại thì trả lại địa chỉ cũ, không cho router biết. Gắn ở pha capture để chạy trước router.
 */
window.addEventListener(
  'hashchange',
  (e) => {
    if (openSheets.some((s) => s.dirty) && !confirmDiscard()) {
      e.stopImmediatePropagation()
      window.history.pushState(null, '', e.oldURL)
      return
    }
    for (const s of [...openSheets]) s.close()
  },
  true,
)

/** true khi các giá trị của form khác lúc mới mở. Chỉ đưa vào giá trị do người dùng nhập, không đưa giá trị app tự điền sau khi mở. */
export function useDirty(values: unknown): boolean {
  const now = JSON.stringify(values)
  const [first] = useState(now)
  return now !== first
}

/**
 * Bottom sheet dạng modal. Đóng bằng: nút X, chạm nền mờ, phím Esc (chỉ bảng trên cùng), hoặc đổi trang (tất cả).
 * dirty = có nội dung chưa lưu: hỏi lại trước khi đóng bằng các cách trên (gọi onClose trực tiếp thì không hỏi).
 */
export function Sheet({ title, onClose, dirty = false, children }: { title: string; onClose: () => void; dirty?: boolean; children: ReactNode }) {
  const meRef = useRef<OpenSheet>({ dirty, close: onClose })
  const titleId = useId()
  const panelRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    meRef.current.dirty = dirty
    meRef.current.close = onClose
  }, [dirty, onClose])

  const askClose = () => {
    const me = meRef.current
    if (!me.dirty || confirmDiscard()) me.close()
  }

  useEffect(() => {
    const me = meRef.current
    openSheets.push(me)
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && openSheets.at(-1) === me && (!me.dirty || confirmDiscard())) me.close()
    }
    const prevFocus = document.activeElement as HTMLElement | null
    document.body.style.overflow = 'hidden'
    window.addEventListener('keydown', onKey)
    if (!panelRef.current?.contains(document.activeElement)) panelRef.current?.focus()
    return () => {
      openSheets.splice(openSheets.indexOf(me), 1)
      // Còn bảng khác đang mở thì trang phía sau vẫn đứng yên
      if (!openSheets.length) document.body.style.overflow = ''
      window.removeEventListener('keydown', onKey)
      prevFocus?.focus?.()
    }
  }, [])

  return createPortal(
    <div className="sheet-backdrop" onClick={(e) => e.target === e.currentTarget && askClose()}>
      <div className="sheet" role="dialog" aria-modal="true" aria-labelledby={titleId} ref={panelRef} tabIndex={-1}>
        <header className="sheet-header">
          <h2 id={titleId}>{title}</h2>
          <button type="button" className="icon-btn" aria-label="Đóng" onClick={askClose}>
            <Icon name="close" />
          </button>
        </header>
        <div className="sheet-body">{children}</div>
      </div>
    </div>,
    document.body,
  )
}
