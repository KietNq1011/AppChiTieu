import type { Transaction } from '../db'
import { todayBudget, type Spendable } from '../lib/bills'
import { formatVND } from '../lib/format'
import { Icon } from './Icon'

/** Số gợi ý mỗi ngày: làm tròn xuống nghìn cho dễ đọc */
const roundK = (n: number) => (n >= 1000 ? Math.floor(n / 1000) * 1000 : n)
const signed = (n: number) => `${n < 0 ? '−' : ''}${formatVND(Math.abs(n))}`

/**
 * Thẻ đầu trang Tổng quan, luôn nói về hôm nay (không đổi theo tháng đang xem).
 * Có chi phí cố định / kết chuyển và đã có thu nhập -> "Hôm nay còn tiêu được"; nếu chưa -> tổng số dư.
 */
export function TodayHero({
  now,
  monthTxs,
  today,
  balance,
  walletCount,
}: {
  /** "Còn tiêu được" của tháng này; null = chưa đủ dữ liệu để tính; undefined = đang tải */
  now: Spendable | null | undefined
  monthTxs: Transaction[]
  today: string
  balance: number
  walletCount: number
}) {
  if (now === undefined) return <section className="hero hero-today" aria-hidden="true" />

  const usable = now ? now.income + now.carryIn : 0
  const day = now && usable > 0 ? todayBudget(now, monthTxs, today) : null

  if (!now || !day)
    return (
      <section className="hero hero-today" aria-label="Tổng số dư">
        <span className="hero-label">Tổng số dư các ví</span>
        <span className="hero-value">{signed(balance)}</span>
        {now ? (
          <span className="hero-sub">Ghi thu nhập tháng này để biết mỗi ngày còn tiêu được bao nhiêu.</span>
        ) : (
          <a className="hero-sub" href="#/co-dinh">
            Thêm chi phí cố định để biết mỗi ngày còn tiêu được bao nhiêu
          </a>
        )}
        <a className="hero-foot" href="#/vi">
          <span>Số dư {walletCount} ví</span>
          <Icon name="chevronRight" size={18} />
        </a>
      </section>
    )

  const over = now.left < 0
  const dayOver = !over && day.left < 0
  const pct = Math.round(((now.fixedPaid + now.fixedDue + now.flexible) / usable) * 100)
  const [label, value] = over
    ? ['Tháng này đã tiêu vượt', -now.left]
    : dayOver
      ? ['Hôm nay đã tiêu quá', -day.left]
      : ['Hôm nay còn tiêu được', roundK(day.left)]

  return (
    <section className={over ? 'hero hero-today hero-over' : 'hero hero-today'} aria-label="Hôm nay">
      <span className="hero-label">{label}</span>
      <span className="hero-value">{formatVND(value)}</span>
      <span className="hero-sub">
        {over
          ? 'Chi (kể cả cố định chưa trả) nhiều hơn thu nhập'
          : dayOver && day.nextPerDay != null
            ? `Từ mai còn khoảng ${formatVND(roundK(day.nextPerDay))} mỗi ngày`
            : `Tháng này còn ${formatVND(now.left)} cho ${now.daysRemaining} ngày`}
      </span>
      <div className="hero-bar" role="meter" aria-label="Đã dùng trong tháng" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(100, pct)}>
        <div style={{ width: `${Math.min(100, pct)}%` }} />
      </div>
      <span className="hero-note">
        Đã dùng {pct}%{now.fixedDue > 0 && `, gồm ${formatVND(now.fixedDue)} cố định chưa trả`}
      </span>
      <a className="hero-foot" href="#/vi">
        <span>Số dư {walletCount} ví</span>
        <strong className="tabnum">{signed(balance)}</strong>
        <Icon name="chevronRight" size={18} />
      </a>
    </section>
  )
}
