import type { HasAmount } from '../lib/amounts'
import { amountAt } from '../lib/amounts'
import { currentMonth, formatVND, monthLabel, shiftMonth } from '../lib/format'

/** Giá trị "Mọi tháng" của ô chọn */
export const ALL_MONTHS = 'all'
/** Cho chọn lùi tối đa bấy nhiêu tháng (đổi muộn: tiền nhà tăng từ tháng trước, giờ mới sửa) */
const MONTHS_BACK = 12

const lower = (month: string) => monthLabel(month).toLowerCase()

/**
 * Ô "Số tiền mới áp dụng từ": hiện khi sửa số tiền của khoản cố định / hạn mức đã có.
 * Chưa đổi số thì chỉ nhắc các số cũ (nếu có).
 */
export function AmountFrom({
  id,
  item,
  amount,
  value,
  onChange,
  start,
}: {
  id: string
  item: HasAmount
  /** Số đang nhập */
  amount: number
  /** Tháng (YYYY-MM) hoặc ALL_MONTHS */
  value: string
  onChange: (v: string) => void
  /** Tháng bắt đầu của khoản: không cho chọn sớm hơn */
  start?: string
}) {
  if (amount <= 0 || amount === item.amount) {
    if (!item.pastAmounts?.length) return null
    return (
      <p className="hint">
        Trước đó: {item.pastAmounts.slice(-3).map((p) => `${formatVND(p.amount)} đến hết ${lower(p.until)}`).join('; ')}.
      </p>
    )
  }

  const now = currentMonth()
  const next = shiftMonth(now, 1)
  const months: string[] = []
  const oldest = shiftMonth(now, -MONTHS_BACK)
  for (let m = start && start > next ? start : next; m >= oldest && (!start || m >= start); m = shiftMonth(m, -1)) months.push(m)
  if (value !== ALL_MONTHS && !months.includes(value)) months.push(value)
  const old = amountAt(item, shiftMonth(value === ALL_MONTHS ? now : value, -1))

  return (
    <div className="field">
      <label htmlFor={id}>Số tiền mới áp dụng từ</label>
      <select id={id} className="input" value={value} onChange={(e) => onChange(e.target.value)}>
        {months.map((m) => (
          <option key={m} value={m}>
            {monthLabel(m)}
            {m === now ? ' (tháng này)' : m === next ? ' (tháng sau)' : ''}
          </option>
        ))}
        <option value={ALL_MONTHS}>Mọi tháng, kể cả tháng đã qua</option>
      </select>
      <p className="hint">
        {value === ALL_MONTHS || (start && value <= start)
          ? 'Tính lại mọi tháng theo số mới. Chỉ nên chọn khi số cũ nhập sai.'
          : `Đến hết ${lower(shiftMonth(value, -1))} vẫn tính ${formatVND(old)}.`}
      </p>
    </div>
  )
}
