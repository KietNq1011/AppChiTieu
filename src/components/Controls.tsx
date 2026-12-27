import { useState, type ReactNode } from 'react'
import { formatNumber, formatVND, monthLabel, parseAmount, readAmount, shiftMonth, currentMonth } from '../lib/format'
import { Icon } from './Icon'

export function TopBar({ title, left, right }: { title: string; left?: ReactNode; right?: ReactNode }) {
  return (
    <header className="topbar">
      {left}
      <h1>{title}</h1>
      <div className="topbar-right">{right}</div>
    </header>
  )
}

export function MonthPicker({ month, onChange }: { month: string; onChange: (m: string) => void }) {
  const isCurrent = month === currentMonth()
  return (
    <div className="month-picker">
      <button type="button" className="icon-btn" aria-label="Tháng trước" onClick={() => onChange(shiftMonth(month, -1))}>
        <Icon name="chevronLeft" />
      </button>
      <button
        type="button"
        className="month-label"
        onClick={() => onChange(currentMonth())}
        title={isCurrent ? undefined : 'Về tháng hiện tại'}
      >
        {monthLabel(month)}
        {!isCurrent && <span className="month-hint">Về tháng này</span>}
      </button>
      <button type="button" className="icon-btn" aria-label="Tháng sau" onClick={() => onChange(shiftMonth(month, 1))}>
        <Icon name="chevronRight" />
      </button>
    </div>
  )
}

/**
 * Ô chọn tháng (YYYY-MM), mới nhất trên cùng: 12 tháng tới đến 3 năm trước, luôn có tháng đang chọn.
 * Dùng danh sách thay cho <input type="month"> vì ô gốc hiện theo ngôn ngữ của máy và khó chỉnh trên iPhone.
 */
export function MonthSelect({ id, value, onChange }: { id: string; value: string; onChange: (month: string) => void }) {
  const now = currentMonth()
  const newest = shiftMonth(now, 12)
  const oldest = shiftMonth(now, -36)
  const months: string[] = []
  for (let m = value > newest ? value : newest; m >= oldest || m >= value; m = shiftMonth(m, -1)) months.push(m)
  return (
    <select id={id} className="input" value={value} onChange={(e) => onChange(e.target.value)}>
      {months.map((m) => (
        <option key={m} value={m}>
          {monthLabel(m)}
        </option>
      ))}
    </select>
  )
}

export function Segmented<T extends string>({
  value,
  options,
  onChange,
  label,
}: {
  value: T
  options: { value: T; label: string }[]
  onChange: (v: T) => void
  label: string
}) {
  return (
    <div className="segmented" role="group" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} type="button" aria-pressed={o.value === value} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  )
}

export function AmountInput({
  id,
  value,
  onChange,
  autoFocus,
  size = 'lg',
}: {
  id: string
  value: number
  /** clear = false: chưa rõ số tiền (VD "1,5" chưa có đơn vị), khi đó v = 0 */
  onChange: (v: number, clear: boolean) => void
  autoFocus?: boolean
  size?: 'lg' | 'md'
}) {
  // Đang gõ tắt ("50k", "1,5tr"): giữ nguyên chữ đã gõ, rời ô mới đổi thành số
  const [draft, setDraft] = useState<{ text: string; value: number; clear: boolean } | null>(null)
  const typing = draft?.value === value ? draft : null // số bị đổi từ bên ngoài (nút +50k) thì bỏ chữ đang gõ

  function onType(text: string) {
    // Chỉ có số và dấu chấm ngăn nghìn (kể cả khi đang xóa / chèn giữa số) -> định dạng lại ngay
    const plain = /^[\d.]*$/.test(text) && !text.endsWith('.') && (!typing || !text.includes('.') || /^\d{1,3}(\.\d{3})+$/.test(text))
    if (plain) {
      setDraft(null)
      return onChange(parseAmount(text), true)
    }
    const v = readAmount(text)
    setDraft({ text, value: v ?? 0, clear: v != null })
    onChange(v ?? 0, v != null)
  }

  return (
    <>
      <div className={`amount-input amount-${size}`}>
        <input
          id={id}
          inputMode="numeric"
          autoComplete="off"
          enterKeyHint="done"
          placeholder="0"
          value={typing ? typing.text : value ? formatNumber(value) : ''}
          onChange={(e) => onType(e.target.value)}
          onBlur={() => typing?.clear && setDraft(null)}
          aria-describedby={typing ? `${id}-read` : undefined}
          autoFocus={autoFocus}
        />
        <span className="amount-suffix" aria-hidden="true">
          ₫
        </span>
      </div>
      {typing && (
        <p id={`${id}-read`} className="hint amount-read" aria-live="polite">
          {typing.clear ? `= ${formatVND(typing.value)}` : 'Chưa rõ số tiền. Gõ như 50k, 1,5tr hoặc 2tỷ.'}
        </p>
      )}
    </>
  )
}

export function EmojiPicker({ value, options, onChange, label }: { value: string; options: string[]; onChange: (v: string) => void; label: string }) {
  return (
    <div className="emoji-grid" role="radiogroup" aria-label={label}>
      {options.map((e) => (
        <button key={e} type="button" role="radio" aria-checked={e === value} className="emoji-btn" onClick={() => onChange(e)}>
          {e}
        </button>
      ))}
    </div>
  )
}

export function EmptyState({ icon, title, children }: { icon: string; title: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <div className="empty-icon" aria-hidden="true">
        {icon}
      </div>
      <p className="empty-title">{title}</p>
      {children && <p className="muted">{children}</p>}
    </div>
  )
}
