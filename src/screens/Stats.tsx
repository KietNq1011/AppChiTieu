import { useMemo, useState, type FormEvent } from 'react'
import { CategorySheet } from '../components/CategorySheet'
import { CategoryBars, Legend, TrendChart, TrendTable } from '../components/Charts'
import { EmptyState, MonthPicker, Segmented, TopBar } from '../components/Controls'
import { StatusIcon } from '../components/Icon'
import { Sheet } from '../components/Sheet'
import { db, PREF_SPEND_CARRY, type Bill, type CategoryKind, type Transaction } from '../db'
import { useBillsOrEmpty, useBillTransactions, useLookup, useSpendableCarryFrom, useToday, useTransactionsBetween } from '../hooks'
import { splitFixedFlexible, spendable, spendableCarryIn, spendableChained, spendableStatuses, todayBudget, todayText, type TodayBudget } from '../lib/bills'
import { carryLoadFrom, inMonth, monthlySeries, totalsByCategory } from '../lib/finance'
import { currentMonth, formatSignedVND, formatVND, monthLabel, MONTH_RE, shiftMonth } from '../lib/format'
import { StatsTabs } from './Group'

const TREND_MONTHS = 6
const KIND_OPTIONS: { value: CategoryKind; label: string }[] = [
  { value: 'expense', label: 'Khoản chi' },
  { value: 'income', label: 'Khoản thu' },
]

export function Stats({ month, setMonth }: { month: string; setMonth: (m: string) => void }) {
  const { categoryById } = useLookup()
  const carryFrom = useSpendableCarryFrom()
  // Đủ cho biểu đồ 6 tháng và cho số dư đầu kỳ "Còn tiêu được" (nếu kết chuyển từ trước đó)
  const txs = useTransactionsBetween(carryLoadFrom([shiftMonth(month, -(TREND_MONTHS - 1)), carryFrom], month), month)
  const [kind, setKind] = useState<CategoryKind>('expense')
  const [showTable, setShowTable] = useState(false)
  /** Danh mục đang xem giao dịch */
  const [picked, setPicked] = useState<number | null>(null)

  const bills = useBillsOrEmpty()
  const billTxs = useBillTransactions()
  const monthTxs = useMemo(() => inMonth(txs, month), [txs, month])
  const rows = useMemo(() => totalsByCategory(monthTxs, kind), [monthTxs, kind])
  const sum = rows.reduce((s, r) => s + r.total, 0)
  const series = useMemo(() => monthlySeries(txs, month, TREND_MONTHS), [txs, month])
  const hasTrend = series.some((p) => p.income > 0 || p.expense > 0)

  return (
    <>
      <TopBar title="Thống kê" />
      <main>
        <StatsTabs value="personal" />
        <MonthPicker month={month} onChange={setMonth} />

        <section className="card" aria-labelledby="cat-title">
          <h2 id="cat-title" className="card-title">
            Theo danh mục
          </h2>
          <Segmented label="Loại" value={kind} options={KIND_OPTIONS} onChange={setKind} />
          <p className="stat-total">
            <span className="muted">Tổng {kind === 'expense' ? 'chi' : 'thu'}</span>
            <strong className="tabnum">{formatVND(sum)}</strong>
          </p>
          {rows.length === 0 ? (
            <EmptyState icon="📊" title={`Chưa có khoản ${kind === 'expense' ? 'chi' : 'thu'} trong tháng`} />
          ) : (
            <CategoryBars
              rows={rows}
              categoryById={categoryById}
              color={kind === 'expense' ? 'var(--series-expense)' : 'var(--series-income)'}
              onPick={setPicked}
            />
          )}
        </section>

        <FixedFlexCards month={month} txs={txs} monthTxs={monthTxs} bills={bills} billTxs={billTxs} carryFrom={carryFrom} />

        <section className="card" aria-labelledby="trend-title">
          <div className="card-title-row">
            <h2 id="trend-title" className="card-title">
              {TREND_MONTHS} tháng gần nhất
            </h2>
            <button type="button" className="link" onClick={() => setShowTable((s) => !s)} aria-pressed={showTable}>
              {showTable ? 'Xem biểu đồ' : 'Xem dạng bảng'}
            </button>
          </div>
          {!hasTrend ? (
            <EmptyState icon="📈" title="Chưa có dữ liệu" />
          ) : showTable ? (
            <TrendTable data={series} />
          ) : (
            <>
              <Legend
                items={[
                  { label: 'Thu', color: 'var(--series-income)' },
                  { label: 'Chi', color: 'var(--series-expense)' },
                ]}
              />
              <TrendChart data={series} selectedMonth={month} />
              <p className="hint">Chạm vào cột của một tháng để xem chi tiết.</p>
            </>
          )}
        </section>
      </main>
      {picked != null && <CategorySheet categoryId={picked} kind={kind} month={month} monthTxs={monthTxs} onClose={() => setPicked(null)} />}
    </>
  )
}

/** Cố định vs linh hoạt + Còn tiêu được (thu − cố định kể cả chưa trả − linh hoạt) */
function FixedFlexCards({
  month,
  txs,
  monthTxs,
  bills,
  billTxs,
  carryFrom,
}: {
  month: string
  /** Giao dịch từ tháng bắt đầu kết chuyển (nếu có) đến tháng đang xem */
  txs: Transaction[]
  monthTxs: Transaction[]
  bills: Bill[]
  billTxs: Transaction[]
  carryFrom?: string
}) {
  const today = useToday()
  const [editCarry, setEditCarry] = useState(false)
  const chained = spendableChained(carryFrom, month)
  const statuses = useMemo(() => spendableStatuses(bills, month, billTxs, today, carryFrom), [bills, month, billTxs, today, carryFrom])
  const { fixed, flexible } = useMemo(() => splitFixedFlexible(monthTxs), [monthTxs])
  const carryIn = useMemo(() => spendableCarryIn(carryFrom, month, txs, bills, billTxs, today), [carryFrom, month, txs, bills, billTxs, today])
  const left = useMemo(() => spendable(monthTxs, statuses, month, today, carryIn), [monthTxs, statuses, month, today, carryIn])
  // Cùng số với thẻ đầu trang Tổng quan; null = không phải tháng hiện tại
  const day = useMemo(() => todayBudget(left, monthTxs, today), [left, monthTxs, today])

  if (!bills.length && fixed === 0)
    return (
      <section className="card" aria-labelledby="ff-title">
        <h2 id="ff-title" className="card-title">
          Cố định vs linh hoạt
        </h2>
        <EmptyState icon="🗓️" title="Chưa khai báo chi phí cố định">
          Thêm tiền nhà, điện, nước… ở <a href="#/co-dinh">Ngân sách → Cố định</a> để xem tỷ lệ và số tiền còn tiêu được.
        </EmptyState>
      </section>
    )

  const total = fixed + flexible
  const fixedPct = total ? Math.round((fixed / total) * 100) : 0
  const parts = [
    { key: 'fixed', label: 'Cố định', value: fixed, pct: fixedPct, color: 'var(--series-fixed)' },
    { key: 'flex', label: 'Linh hoạt', value: flexible, pct: total ? 100 - fixedPct : 0, color: 'var(--series-flex)' },
  ]

  return (
    <>
      <section className="card" aria-labelledby="ff-title">
        <h2 id="ff-title" className="card-title">
          Cố định vs linh hoạt
        </h2>
        {total === 0 ? (
          <EmptyState icon="🧮" title="Chưa có khoản chi trong tháng" />
        ) : (
          <>
            <div className="stack-bar" role="img" aria-label={parts.map((x) => `${x.label} ${x.pct}%`).join(', ')}>
              {parts
                .filter((x) => x.value > 0)
                .map((x) => (
                  <span key={x.key} style={{ flexGrow: x.value, background: x.color }} title={`${x.label}: ${formatVND(x.value)}`} />
                ))}
            </div>
            <ul className="part-list">
              {parts.map((x) => (
                <li key={x.key}>
                  <span className="swatch" style={{ background: x.color }} aria-hidden="true" />
                  <span className="part-name">{x.label}</span>
                  <span className="tabnum">{formatVND(x.value)}</span>
                  <strong className="part-pct tabnum">{x.pct}%</strong>
                </li>
              ))}
            </ul>
          </>
        )}
        <p className="hint">Cố định = khoản chi đã đánh dấu trả cho chi phí cố định (ghi qua “Đã trả” hoặc “Gắn”), tính theo ngày trả. Linh hoạt = mọi khoản chi còn lại.</p>
      </section>

      <section className="card" aria-labelledby="left-title">
        <div className="card-title-row">
          <h2 id="left-title" className="card-title">
            Còn tiêu được
          </h2>
          <button type="button" className="link" aria-haspopup="dialog" onClick={() => setEditCarry(true)}>
            Kết chuyển: {carryFrom ? 'Bật' : 'Tắt'}
          </button>
        </div>
        <table className="calc-table tabnum">
          <tbody>
            {chained && (
              <tr>
                <th scope="row">Số dư đầu kỳ</th>
                <td>{formatSignedVND(left.carryIn)}</td>
              </tr>
            )}
            <tr>
              <th scope="row">Thu nhập</th>
              <td>{left.income > 0 ? '+' : ''}{formatVND(left.income)}</td>
            </tr>
            <tr>
              <th scope="row">Chi cố định đã trả</th>
              <td>{left.fixedPaid > 0 ? '−' : ''}{formatVND(left.fixedPaid)}</td>
            </tr>
            <tr>
              <th scope="row">Chi cố định chưa trả</th>
              <td>{left.fixedDue > 0 ? '−' : ''}{formatVND(left.fixedDue)}</td>
            </tr>
            <tr>
              <th scope="row">Chi linh hoạt</th>
              <td>{left.flexible > 0 ? '−' : ''}{formatVND(left.flexible)}</td>
            </tr>
          </tbody>
          <tfoot>
            <tr>
              <th scope="row">Còn tiêu được</th>
              <td>
                {left.left < 0 ? '−' : ''}
                {formatVND(Math.abs(left.left))}
              </td>
            </tr>
          </tfoot>
        </table>
        {chained ? (
          <p className="hint">
            ↻ Số dư đầu kỳ = thu − chi − cố định chưa trả, cộng dồn từ {monthLabel(carryFrom!).toLowerCase()} đến tháng trước.
          </p>
        ) : (
          carryFrom === month && <p className="hint">↻ Bắt đầu kết chuyển từ tháng này: cuối tháng còn dư sẽ cộng vào tháng sau, tiêu vượt thì tháng sau bị trừ.</p>
        )}
        {left.left < 0 && (left.income > 0 || left.carryIn !== 0) ? (
          <p className="status-line">
            <StatusIcon level="over" /> Chi đã vượt thu nhập tháng{chained ? ' + số dư đầu kỳ' : ''} {formatVND(-left.left)}
          </p>
        ) : left.income === 0 && left.carryIn <= 0 ? (
          <p className="hint">Chưa ghi khoản thu nào trong tháng.</p>
        ) : (
          day && <TodayLine day={day} daysRemaining={left.daysRemaining} />
        )}
      </section>
      {editCarry && <SpendCarrySheet carryFrom={carryFrom} onClose={() => setEditCarry(false)} />}
    </>
  )
}

function TodayLine({ day, daysRemaining }: { day: TodayBudget; daysRemaining?: number }) {
  const { label, value, next } = todayText(day)
  return (
    <p className="hint">
      {label} <strong className="tabnum">{formatVND(value)}</strong>
      {day.spentToday > 0 && day.left >= 0 && ` (đã tiêu ${formatVND(day.spentToday)})`}. {next ? `${next}.` : `Tháng còn ${daysRemaining} ngày.`}
    </p>
  )
}

/** Bật/tắt kết chuyển "Còn tiêu được" sang tháng sau (số dư đầu kỳ) */
function SpendCarrySheet({ carryFrom, onClose }: { carryFrom?: string; onClose: () => void }) {
  const [on, setOn] = useState(!!carryFrom)
  // Mặc định tính từ tháng trước -> phần dư/vượt tháng trước thành số dư đầu kỳ tháng này
  const [from, setFrom] = useState(carryFrom ?? shiftMonth(currentMonth(), -1))
  const [error, setError] = useState('')

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    if (on && !MONTH_RE.test(from)) return setError('Chọn tháng bắt đầu kết chuyển')
    if (on) await db.prefs.put({ key: PREF_SPEND_CARRY, value: from })
    else await db.prefs.delete(PREF_SPEND_CARRY)
    onClose()
  }

  return (
    <Sheet title="Kết chuyển “Còn tiêu được”" onClose={onClose}>
      <form onSubmit={onSubmit} noValidate>
        <label className="check-row">
          <input type="checkbox" checked={on} onChange={(e) => setOn(e.target.checked)} />
          Kết chuyển sang tháng sau
        </label>
        <p className="hint">
          Cuối tháng, số còn tiêu được (thu − chi − cố định chưa trả) còn dư thì cộng vào tháng sau, tiêu vượt thì tháng sau bị trừ (số dư
          đầu kỳ). Cộng dồn qua các tháng.
        </p>
        {on && (
          <div className="field">
            <label htmlFor="spend-carry-from">Tính từ tháng</label>
            <input id="spend-carry-from" type="month" className="input" value={from} onChange={(e) => setFrom(e.target.value)} />
            <p className="hint">Nên chọn tháng đã ghi đủ thu nhập và chi tiêu, nếu không số dư đầu kỳ sẽ bị âm.</p>
          </div>
        )}
        <div className="form-actions">
          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}
          <button type="submit" className="btn btn-primary">
            Lưu
          </button>
        </div>
      </form>
    </Sheet>
  )
}
