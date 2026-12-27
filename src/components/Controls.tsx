import type { ReactNode } from 'react'
import { formatNumber, monthLabel, parseAmount, shiftMonth, currentMonth } from '../lib/format'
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
  onChange: (v: number) => void
  autoFocus?: boolean
  size?: 'lg' | 'md'
}) {
  return (
    <div className={`amount-input amount-${size}`}>
      <input
        id={id}
        inputMode="numeric"
        autoComplete="off"
        enterKeyHint="done"
        placeholder="0"
        value={value ? formatNumber(value) : ''}
        onChange={(e) => onChange(parseAmount(e.target.value))}
        autoFocus={autoFocus}
      />
      <span className="amount-suffix" aria-hidden="true">
        ₫
      </span>
    </div>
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
