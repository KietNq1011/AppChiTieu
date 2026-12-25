import { useEffect, useRef, useState } from 'react'
import { useToday } from '../hooks'
import { fullDayLabel, monthGrid, monthOf, WEEKDAYS } from '../lib/format'
import { isIOS } from '../lib/install'
import { MonthPicker } from './Controls'
import { Icon } from './Icon'

interface Props {
  id: string
  /** Tên ô cho trình đọc màn hình (giống chữ trong <label>) */
  label: string
  /** YYYY-MM-DD */
  value: string
  onChange: (iso: string) => void
}

/**
 * Ô chọn ngày. iPhone/iPad dùng lịch của app vì lịch gốc của iOS hiện "Thứ 2, Thứ 3…" chồng lên nhau
 * và không chỉnh được bằng CSS. Máy khác dùng ô ngày của trình duyệt (gõ được bằng bàn phím).
 */
export function DateField(props: Props) {
  if (isIOS()) return <CalendarField {...props} />
  return <input id={props.id} type="date" className="input" value={props.value} onChange={(e) => props.onChange(e.target.value)} required />
}

function CalendarField({ id, label, value, onChange }: Props) {
  const today = useToday()
  const [open, setOpen] = useState(false)
  const [month, setMonth] = useState(() => monthOf(value || today))
  const calRef = useRef<HTMLDivElement>(null)
  const btnRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (open) calRef.current?.scrollIntoView({ block: 'nearest' })
  }, [open])

  function toggle() {
    if (!open) setMonth(monthOf(value || today))
    setOpen(!open)
  }

  function pick(iso: string) {
    onChange(iso)
    setOpen(false)
    btnRef.current?.focus({ preventScroll: true })
  }

  const text = value ? fullDayLabel(value, today) : 'Chọn ngày'
  return (
    <>
      <button ref={btnRef} id={id} type="button" className="input date-btn" aria-label={`${label}: ${text}`} aria-expanded={open} onClick={toggle}>
        <span>{text}</span>
        <Icon name="calendar" size={20} />
      </button>
      {open && (
        <div ref={calRef} className="cal" role="group" aria-label="Lịch">
          <MonthPicker month={month} onChange={setMonth} />
          <div className="cal-grid">
            {WEEKDAYS.map((d) => (
              <span key={d} className="cal-head" aria-hidden="true">
                {d}
              </span>
            ))}
            {monthGrid(month).map((iso, i) =>
              iso ? (
                <button
                  key={iso}
                  type="button"
                  className="cal-day"
                  aria-label={fullDayLabel(iso, today)}
                  aria-pressed={iso === value}
                  aria-current={iso === today ? 'date' : undefined}
                  onClick={() => pick(iso)}
                >
                  {Number(iso.slice(8))}
                </button>
              ) : (
                <span key={`trong-${i}`} />
              ),
            )}
          </div>
        </div>
      )}
    </>
  )
}
