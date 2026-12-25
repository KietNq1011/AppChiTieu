import { useEffect, useState, type FormEvent } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, monthRange, type Bill, type Category, type Transaction } from '../db'
import { useLookup } from '../hooks'
import {
  billHistory,
  billStatus,
  carryStart,
  dueDateOf,
  dueLabel,
  isUnpaid,
  lastPayment,
  linkCandidates,
  type BillState,
  type BillStatus,
} from '../lib/bills'
import { changeAmount, nextAmount } from '../lib/amounts'
import { budgetAlert } from '../lib/budgetAlert'
import { currentMonth, formatCompact, formatVND, monthLabel, monthOf, shiftMonth, shortDate, shortMonthLabel, todayISO } from '../lib/format'
import { deleteTransactions, toastDeleted } from '../lib/undo'
import { useUI } from '../ui'
import { ALL_MONTHS, AmountFrom } from './AmountFrom'
import { DateField } from './DateField'
import { AmountInput } from './Controls'
import { StatusIcon } from './Icon'
import { Sheet } from './Sheet'
import { CategoryPicker, CategoryTile } from './Tile'

const LAST_WALLET_KEY = 'sct:lastWalletId'
const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/
const DAYS = Array.from({ length: 31 }, (_, i) => i + 1)
/** Gợi ý tên nhanh; danh mục theo id mặc định (chỉ dùng nếu danh mục đó còn) */
const SUGGESTIONS: { name: string; categoryId: number }[] = [
  { name: 'Tiền nhà', categoryId: 5 },
  { name: 'Tiền điện', categoryId: 4 },
  { name: 'Tiền nước', categoryId: 4 },
  { name: 'Internet', categoryId: 4 },
  { name: 'Điện thoại', categoryId: 4 },
  { name: 'Gửi xe', categoryId: 2 },
  { name: 'Học phí', categoryId: 8 },
  { name: 'Bảo hiểm', categoryId: 7 },
]
const HISTORY_LABEL: Record<BillState, string> = {
  overdue: 'Quá hạn',
  dueSoon: 'Sắp đến hạn',
  upcoming: 'Chưa đến hạn',
  paid: 'Đã trả',
  carried: 'Đã kết chuyển',
  skipped: 'Bỏ qua',
}

const lower = (month: string) => monthLabel(month).toLowerCase()

/** Trạng thái: luôn có icon + chữ, không chỉ dựa vào màu. */
export function BillStateText({ s }: { s: BillStatus }) {
  switch (s.state) {
    case 'overdue':
      return (
        <span className="status-line">
          <StatusIcon level="over" /> {dueLabel(s)}
        </span>
      )
    case 'dueSoon':
      return (
        <span className="status-line">
          <StatusIcon level="warn" /> {dueLabel(s)}
        </span>
      )
    case 'paid': {
      if (!s.payments.length)
        return (
          <span className="status-line">
            <StatusIcon level="good" /> Đã đủ (dư tháng trước)
          </span>
        )
      const last = s.payments.reduce((a, b) => (a.date >= b.date ? a : b))
      return (
        <span className="status-line">
          <StatusIcon level="good" /> Đã trả {shortDate(last.date)}
        </span>
      )
    }
    case 'carried':
      return (
        <span className="muted">
          ↪ Chuyển {formatVND(s.balance)} sang {shortMonthLabel(shiftMonth(s.month, 1))}
        </span>
      )
    case 'skipped':
      return <span className="muted">Bỏ qua tháng này</span>
    default:
      return <span className="muted">{dueLabel(s)}</span>
  }
}

/** Số tiền hiện bên phải: chưa trả = còn phải trả, đã trả = số đã trả, đã kết chuyển = phần chuyển đi */
export const billAmount = (s: BillStatus) =>
  isUnpaid(s) ? s.remaining : s.state === 'carried' ? s.balance : s.state === 'skipped' ? s.amount : s.paid

/** Ghi chú kết chuyển / trả 1 phần: "gồm 500.000 ₫ còn thiếu T11 · đã trả 1.000.000 ₫" */
export function carryNote(s: BillStatus): string {
  const parts: string[] = []
  const prev = shortMonthLabel(shiftMonth(s.month, -1))
  if (s.carriedIn > 0 && s.state !== 'carried') parts.push(`gồm ${formatVND(s.carriedIn)} còn thiếu ${prev}`)
  if (s.carriedIn < 0) parts.push(`đã trừ ${formatVND(-s.carriedIn)} trả dư ${prev}`)
  if (isUnpaid(s) && s.paid > 0) parts.push(`đã trả ${formatVND(s.paid)}`)
  return parts.join(' · ')
}

export function BillRow({
  s,
  category,
  onOpen,
  onPay,
  showMonth,
}: {
  s: BillStatus
  category: Category | undefined
  onOpen: () => void
  onPay: () => void
  showMonth?: boolean
}) {
  return (
    <li className="bill-row">
      <button type="button" className="bill-main" onClick={onOpen}>
        <CategoryTile category={category} fallback="🧾" />
        <span className="tx-main">
          <span className="tx-title">{s.bill.name}</span>
          <span className="bill-sub">
            <BillStateText s={s} />
            {showMonth && <span className="muted bill-month">{monthLabel(s.month)}</span>}
          </span>
          {carryNote(s) && <span className="carry-line">{carryNote(s)}</span>}
        </span>
      </button>
      <div className="bill-side">
        <span className={`tx-amount ${s.state === 'skipped' || s.state === 'carried' ? 'muted' : ''}`}>{formatVND(billAmount(s))}</span>
        {isUnpaid(s) && (
          <button type="button" className="btn btn-sm btn-primary" onClick={onPay} aria-label={`Đã trả ${s.bill.name}`}>
            Đã trả
          </button>
        )}
      </div>
    </li>
  )
}

export type BillSheetState = { mode: 'detail' | 'pay'; billId: number; month: string } | { mode: 'form'; billId?: number; month: string }

/** Mở đúng sheet; trạng thái luôn tính lại từ dữ liệu sống để không bị cũ sau khi thao tác. */
export function BillSheets({
  state,
  onChange,
  bills,
  billTxs,
  today,
}: {
  state: BillSheetState | null
  onChange: (s: BillSheetState | null) => void
  bills: Bill[]
  billTxs: Transaction[]
  today: string
}) {
  if (!state) return null
  const close = () => onChange(null)
  const bill = state.billId != null ? bills.find((b) => b.id === state.billId) : undefined
  if (state.mode === 'form') return <BillForm key={state.billId ?? 'new'} bill={bill} month={state.month} onClose={close} />
  if (!bill) return null
  const status = billStatus(bill, state.month, billTxs, today)
  if (!status) return <BillForm bill={bill} month={state.month} onClose={close} />
  if (state.mode === 'pay') return <PayBillSheet status={status} billTxs={billTxs} onClose={close} />
  return (
    <BillDetail
      status={status}
      billTxs={billTxs}
      today={today}
      onClose={close}
      onPay={() => onChange({ mode: 'pay', billId: bill.id, month: state.month })}
      onEdit={() => onChange({ mode: 'form', billId: bill.id, month: state.month })}
    />
  )
}

function BillDetail({
  status,
  billTxs,
  today,
  onClose,
  onPay,
  onEdit,
}: {
  status: BillStatus
  billTxs: Transaction[]
  today: string
  onClose: () => void
  onPay: () => void
  onEdit: () => void
}) {
  const ui = useUI()
  const { walletById, categoryById } = useLookup()
  const { bill, month } = status
  const next = nextAmount(bill, month)
  const cat = categoryById.get(bill.categoryId)
  const wallet = walletById.get(bill.walletId)
  const history = billHistory(bill, month, billTxs, 6, today)
  const skipped = status.state === 'skipped'

  async function toggleSkip() {
    const skippedMonths = skipped ? bill.skippedMonths.filter((m) => m !== month) : [...bill.skippedMonths, month].sort()
    await db.bills.update(bill.id, { skippedMonths })
    ui.toast(skipped ? `${bill.name}: bỏ đánh dấu “bỏ qua” ${lower(month)}` : `Đã bỏ qua ${bill.name} ${lower(month)}`)
  }

  async function unpay() {
    const n = status.payments.length
    if (!window.confirm(`Hủy “đã trả” ${bill.name} ${lower(month)}? Sẽ xóa ${n} giao dịch (${formatVND(status.paid)}).`)) return
    const deleted = await deleteTransactions(status.payments.map((t) => t.id))
    toastDeleted(ui, `${bill.name}: đã chuyển về “chưa trả”`, deleted)
  }

  return (
    <Sheet title={bill.name} onClose={onClose}>
      <div className="bill-detail-head">
        <CategoryTile category={cat} fallback="🧾" />
        <div className="tx-main">
          <strong className="notice-amount tabnum">{formatVND(billAmount(status))}</strong>
          <span className="muted">{monthLabel(month)}</span>
        </div>
      </div>
      <p className="bill-detail-state">
        <BillStateText s={status} />
      </p>

      {status.payments.length > 0 && (
        <ul className="plain-list" aria-label="Giao dịch đã trả">
          {status.payments.map((t) => (
            <li key={t.id}>
              <button
                type="button"
                className="list-row"
                onClick={() => {
                  onClose()
                  ui.openTx({ ...t })
                }}
              >
                <span>
                  {shortDate(t.date)} · {walletById.get(t.walletId)?.name ?? '?'}
                </span>
                <span className="tabnum">−{formatVND(t.amount)}</span>
                <span className="link">Sửa</span>
              </button>
            </li>
          ))}
        </ul>
      )}

      {bill.carryOver && month >= carryStart(bill) && (
        <table className="calc-table tabnum carry-table">
          <caption className="field-label">Kết chuyển</caption>
          <tbody>
            <tr>
              <th scope="row">Số dư đầu kỳ ({status.carriedIn >= 0 ? 'còn thiếu' : 'trả dư'})</th>
              <td>{status.carriedIn < 0 ? '−' : ''}{formatVND(Math.abs(status.carriedIn))}</td>
            </tr>
            <tr>
              <th scope="row">Phát sinh tháng này</th>
              <td>{formatVND(status.state === 'skipped' || bill.skippedMonths.includes(month) ? 0 : status.amount)}</td>
            </tr>
            <tr>
              <th scope="row">Đã trả</th>
              <td>{status.paid > 0 ? '−' : ''}{formatVND(status.paid)}</td>
            </tr>
          </tbody>
          <tfoot>
            <tr>
              <th scope="row">{status.balance > 0 ? (status.state === 'carried' ? 'Đã chuyển sang tháng sau' : 'Còn thiếu') : status.balance < 0 ? 'Trả dư (trừ tháng sau)' : 'Còn thiếu'}</th>
              <td>{formatVND(Math.abs(status.balance))}</td>
            </tr>
          </tfoot>
        </table>
      )}

      <dl className="facts">
        <div>
          <dt>Dự kiến mỗi tháng</dt>
          <dd className="tabnum">{formatVND(status.amount)}</dd>
        </div>
        {next && (
          <div>
            <dt>Từ {lower(next.from)}</dt>
            <dd className="tabnum">{formatVND(next.amount)}</dd>
          </div>
        )}
        <div>
          <dt>Đến hạn</dt>
          <dd>Ngày {bill.dueDay} hằng tháng</dd>
        </div>
        <div>
          <dt>Danh mục</dt>
          <dd>
            {cat?.icon} {cat?.name ?? '?'}
          </dd>
        </div>
        <div>
          <dt>Ví trả</dt>
          <dd>
            {wallet?.icon} {wallet?.name ?? '?'}
          </dd>
        </div>
        <div>
          <dt>Kết chuyển</dt>
          <dd>{bill.carryOver ? `Bật, từ ${monthLabel(carryStart(bill)).toLowerCase()}` : 'Tắt'}</dd>
        </div>
      </dl>

      {history.length > 1 && (
        <table className="data-table history-table">
          <caption className="field-label">Các tháng gần đây</caption>
          <thead>
            <tr>
              <th scope="col">Tháng</th>
              <th scope="col">Trạng thái</th>
              <th scope="col">Đã trả</th>
            </tr>
          </thead>
          <tbody>
            {history.map((h) => (
              <tr key={h.month}>
                <th scope="row">{monthLabel(h.month)}</th>
                <td>{HISTORY_LABEL[h.state]}</td>
                <td>{h.paid > 0 ? formatVND(h.paid) : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <div className="sheet-actions">
        {isUnpaid(status) && (
          <button type="button" className="btn btn-primary span-2" onClick={onPay}>
            Đã trả
          </button>
        )}
        {status.state === 'carried' ? (
          <p className="hint span-2">Phần còn thiếu đã cộng vào khoản {lower(shiftMonth(month, 1))} — trả ở tháng đó.</p>
        ) : status.state === 'paid' ? (
          status.payments.length > 0 && (
            <button type="button" className="btn btn-danger" onClick={unpay}>
              Hủy “đã trả”
            </button>
          )
        ) : (
          <button type="button" className="btn btn-secondary" onClick={toggleSkip}>
            {skipped ? 'Không bỏ qua nữa' : 'Bỏ qua tháng này'}
          </button>
        )}
        <button type="button" className="btn btn-secondary" onClick={onEdit}>
          Sửa khoản
        </button>
      </div>
    </Sheet>
  )
}

function PayBillSheet({ status, billTxs, onClose }: { status: BillStatus; billTxs: Transaction[]; onClose: () => void }) {
  const ui = useUI()
  const { wallets, categoryById, walletById } = useLookup()
  const { bill, month } = status
  const last = lastPayment(bill, billTxs, month)
  // Khoản chi đã ghi tay (tháng trước .. tháng sau) có thể chính là lần trả này
  const candidates = useLiveQuery(
    async () =>
      linkCandidates(
        bill,
        month,
        await db.transactions.where('date').between(monthRange(shiftMonth(month, -1))[0], monthRange(shiftMonth(month, 1))[1], true, true).toArray(),
      ),
    [bill, month],
    [],
  )

  const [amount, setAmount] = useState(status.remaining || status.amount)
  const [walletId, setWalletId] = useState<number | undefined>(bill.walletId)
  const [date, setDate] = useState(todayISO)
  const [note, setNote] = useState(`${bill.name} – ${lower(month)}`)
  const [updateDefault, setUpdateDefault] = useState(false)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)

  // Ví mặc định của khoản đã bị ẩn/xóa -> chọn ví đang dùng
  useEffect(() => {
    if (!wallets.length || wallets.some((w) => w.id === walletId && !w.archived)) return
    setWalletId(wallets.find((w) => !w.archived)?.id)
  }, [wallets, walletId])

  const walletOptions = wallets.filter((w) => !w.archived || w.id === walletId)
  /** Gắn giao dịch có sẵn thay vì ghi thêm 1 khoản chi mới */
  async function link(t: Transaction) {
    if (saving) return
    setSaving(true)
    try {
      await db.transaction('rw', db.transactions, db.bills, async () => {
        await db.transactions.update(t.id, { billId: bill.id, billMonth: month })
        if (bill.skippedMonths.includes(month)) await db.bills.update(bill.id, { skippedMonths: bill.skippedMonths.filter((m) => m !== month) })
      })
      onClose()
      ui.toast(`✓ Đã gắn khoản ${formatVND(t.amount)} (${shortDate(t.date)}) vào ${bill.name}`)
    } catch (err) {
      setError(`Không gắn được: ${err instanceof Error ? err.message : String(err)}`)
      setSaving(false)
    }
  }

  const quick = [
    ...(bill.carryOver && status.remaining !== status.amount && status.remaining > 0
      ? [{ label: `Còn thiếu ${formatCompact(status.remaining)}`, value: status.remaining }]
      : []),
    { label: `Dự kiến ${formatCompact(status.amount)}`, value: status.amount },
    ...(last && last.amount !== status.amount ? [{ label: `Lần trước ${formatCompact(last.amount)}`, value: last.amount }] : []),
  ]

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    if (amount <= 0) return setError('Nhập số tiền lớn hơn 0')
    if (walletId == null) return setError('Chọn ví')
    if (!date) return setError('Chọn ngày trả')
    if (saving) return
    setSaving(true)
    try {
      await db.transaction('rw', db.transactions, db.bills, async () => {
        await db.transactions.add({
          kind: 'expense',
          amount,
          walletId,
          categoryId: bill.categoryId,
          date,
          note: note.trim(),
          createdAt: Date.now(),
          billId: bill.id,
          billMonth: month,
        })
        const changes: Partial<Pick<Bill, 'skippedMonths' | 'amount' | 'pastAmounts'>> = {}
        if (bill.skippedMonths.includes(month)) changes.skippedMonths = bill.skippedMonths.filter((m) => m !== month)
        // Từ tháng đang trả trở đi; các tháng trước giữ số cũ. pastAmounts: undefined = xóa trường
        if (updateDefault && amount !== status.amount) Object.assign(changes, { pastAmounts: undefined }, changeAmount(bill, amount, month, bill.startMonth))
        if (Object.keys(changes).length) await db.bills.update(bill.id, changes)
      })
      onClose()
      const alert = await budgetAlert(bill.categoryId, date, categoryById.get(bill.categoryId)?.name ?? 'Danh mục')
      ui.toast(alert ?? `✓ Đã trả ${bill.name}: ${formatVND(amount)}`)
    } catch (err) {
      setError(`Không lưu được: ${err instanceof Error ? err.message : String(err)}`)
      setSaving(false)
    }
  }

  return (
    <Sheet title={`Trả: ${bill.name}`} onClose={onClose}>
      <form onSubmit={onSubmit} noValidate>
        <p className="muted bill-pay-sub">
          {monthLabel(month)} · hạn {shortDate(status.dueDate)}
          {carryNote(status) && <> · {carryNote(status)}</>}
        </p>
        {candidates.length > 0 && (
          <section className="link-box" aria-labelledby="link-title">
            <h3 id="link-title" className="link-box-title">
              Đã ghi khoản này rồi? Gắn vào để không bị tính 2 lần:
            </h3>
            <ul className="plain-list">
              {candidates.map((t) => {
                const cat = t.categoryId != null ? categoryById.get(t.categoryId) : undefined
                return (
                  <li key={t.id} className="link-row">
                    <span className="tx-main">
                      <span className="link-row-title">
                        <span aria-hidden="true">{cat?.icon}</span> {t.note || cat?.name || 'Khoản chi'}
                      </span>
                      <span className="tx-sub">
                        {shortDate(t.date)} · {walletById.get(t.walletId)?.name ?? '?'}
                        {cat && t.note ? ` · ${cat.name}` : ''}
                      </span>
                    </span>
                    <span className="tx-amount">{formatVND(t.amount)}</span>
                    <button
                      type="button"
                      className="btn btn-sm btn-secondary"
                      disabled={saving}
                      onClick={() => link(t)}
                      aria-label={`Gắn khoản ${formatVND(t.amount)} ngày ${shortDate(t.date)}`}
                    >
                      Gắn
                    </button>
                  </li>
                )
              })}
            </ul>
            <p className="hint">Hoặc ghi khoản mới bên dưới nếu đây là lần trả khác.</p>
          </section>
        )}
        <div className="field">
          <label htmlFor="pay-amount">Số tiền đã trả</label>
          <AmountInput id="pay-amount" value={amount} onChange={setAmount} autoFocus />
          <div className="chips" aria-label="Chọn nhanh số tiền">
            {quick.map((q) => (
              <button key={q.label} type="button" className="chip" onClick={() => setAmount(q.value)}>
                {q.label}
              </button>
            ))}
          </div>
        </div>
        {bill.carryOver && amount > 0 && amount !== status.remaining && (
          <p className="hint">
            {amount < status.remaining
              ? `Trả thiếu ${formatVND(status.remaining - amount)} — phần này vẫn chờ trả, hết tháng sẽ cộng vào tháng sau.`
              : `Trả dư ${formatVND(amount - status.remaining)} — sẽ trừ vào khoản tháng sau.`}
          </p>
        )}
        {!bill.carryOver && amount > 0 && amount !== status.amount && (
          <label className="check-row">
            <input type="checkbox" checked={updateDefault} onChange={(e) => setUpdateDefault(e.target.checked)} />
            Dùng số này làm số dự kiến cho các tháng sau
          </label>
        )}
        <div className="row-2">
          <div className="field">
            <label htmlFor="pay-wallet">Trả từ ví</label>
            <select
              id="pay-wallet"
              className="input"
              value={walletId ?? ''}
              onChange={(e) => setWalletId(e.target.value ? Number(e.target.value) : undefined)}
            >
              <option value="" disabled>
                Chọn ví
              </option>
              {walletOptions.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.icon} {w.name}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="pay-date">Ngày trả</label>
            <DateField id="pay-date" label="Ngày trả" value={date} onChange={setDate} />
          </div>
        </div>
        <div className="field">
          <label htmlFor="pay-note">Ghi chú</label>
          <input id="pay-note" className="input" value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} />
        </div>
        <p className="hint">Sẽ ghi 1 khoản chi vào danh mục “{categoryById.get(bill.categoryId)?.name ?? '?'}”.</p>
        <div className="form-actions">
          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}
          <button type="submit" className="btn btn-primary" disabled={saving}>
            {saving ? 'Đang lưu…' : 'Xác nhận đã trả'}
          </button>
        </div>
      </form>
    </Sheet>
  )
}

function BillForm({ bill, month, onClose }: { bill?: Bill; month: string; onClose: () => void }) {
  const ui = useUI()
  const { wallets, categories } = useLookup()
  const [name, setName] = useState(bill?.name ?? '')
  const [amount, setAmount] = useState(bill?.amount ?? 0)
  /** Đổi số tiền: áp dụng từ tháng nào; '' = chưa chọn, dùng mặc định */
  const [amountFrom, setAmountFrom] = useState('')
  const [dueDay, setDueDay] = useState(bill?.dueDay ?? Number(todayISO().slice(8, 10)))
  const [categoryId, setCategoryId] = useState(bill?.categoryId)
  const [walletId, setWalletId] = useState(bill?.walletId)
  const [startMonth, setStartMonth] = useState(bill?.startMonth ?? month)
  const [paused, setPaused] = useState(bill ? !bill.active : false)
  const [carryOver, setCarryOver] = useState(bill?.carryOver ?? false)
  // Mặc định: tính từ tháng trước (không sớm hơn tháng bắt đầu) -> phần thiếu tháng trước cộng vào tháng này
  const [carryFrom, setCarryFrom] = useState(bill?.carryFrom ?? '')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const prevMonth = shiftMonth(currentMonth(), -1)
  const carryFromShown = carryFrom || (startMonth > prevMonth ? startMonth : prevMonth)
  const today = todayISO()
  const dueThisMonthPassed = !bill && startMonth === monthOf(today) && dueDateOf(startMonth, dueDay) < today

  const catOptions = categories.filter((c) => c.kind === 'expense' && (!c.archived || c.id === categoryId))
  const walletOptions = wallets.filter((w) => !w.archived || w.id === walletId)
  const payments = useLiveQuery(() => (bill ? db.transactions.where('billId').equals(bill.id).toArray() : []), [bill?.id], [])
  const payCount = payments.length
  // Tháng này đã trả (hoặc bỏ qua) thì số mới mặc định tính từ tháng sau
  const nowState = bill && billStatus(bill, currentMonth(), payments)?.state
  const defaultFrom = nowState === 'paid' || nowState === 'skipped' ? shiftMonth(currentMonth(), 1) : currentMonth()
  const amountFromShown = amountFrom || (startMonth > defaultFrom ? startMonth : defaultFrom)

  // Mặc định khi tạo mới: danh mục "Hóa đơn" (nếu còn), ví dùng lần trước
  useEffect(() => {
    if (categoryId != null || !categories.length) return
    const usable = categories.filter((c) => c.kind === 'expense' && !c.archived)
    setCategoryId((usable.find((c) => c.id === 4) ?? usable[0])?.id)
  }, [categories, categoryId])
  useEffect(() => {
    if (walletId != null || !wallets.length) return
    const lastId = Number(localStorage.getItem(LAST_WALLET_KEY))
    setWalletId((wallets.find((w) => w.id === lastId && !w.archived) ?? wallets.find((w) => !w.archived))?.id)
  }, [wallets, walletId])

  function pick(s: (typeof SUGGESTIONS)[number]) {
    setName(s.name)
    if (categories.some((c) => c.id === s.categoryId && c.kind === 'expense' && !c.archived)) setCategoryId(s.categoryId)
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    const n = name.trim()
    if (!n) return setError('Nhập tên khoản chi')
    if (amount <= 0) return setError('Nhập số tiền dự kiến lớn hơn 0')
    if (categoryId == null) return setError('Chọn danh mục')
    if (walletId == null) return setError('Chọn ví')
    if (!MONTH_RE.test(startMonth)) return setError('Chọn tháng bắt đầu')
    if (carryOver && !MONTH_RE.test(carryFromShown)) return setError('Chọn tháng bắt đầu kết chuyển')
    if (saving) return
    setSaving(true)
    // Bật lại sau khi tạm dừng: không tính nợ cho các tháng đã tạm dừng
    let cf = carryFromShown
    if (carryOver && bill && !bill.active && !paused && cf < currentMonth()) cf = currentMonth()
    // pastAmounts: undefined = xóa trường (Dexie update)
    const changed = bill && amount !== bill.amount && { pastAmounts: undefined, ...changeAmount(bill, amount, amountFromShown === ALL_MONTHS ? undefined : amountFromShown, startMonth) }
    const data = {
      name: n,
      amount,
      ...changed,
      dueDay,
      categoryId,
      walletId,
      startMonth,
      active: !paused,
      carryOver: carryOver || undefined,
      carryFrom: carryOver ? cf : undefined,
    }
    try {
      if (bill) await db.bills.update(bill.id, data)
      else await db.bills.add({ ...data, skippedMonths: [], createdAt: Date.now() })
    } catch (err) {
      setSaving(false)
      return setError(`Không lưu được: ${err instanceof Error ? err.message : String(err)}`)
    }
    onClose()
    const later = changed && nextAmount(changed, currentMonth())
    ui.toast(!bill ? `Đã thêm “${n}”` : later ? `Đã lưu. Từ ${lower(later.from)}: ${formatVND(later.amount)}` : 'Đã lưu khoản cố định')
  }

  async function onDelete() {
    if (!bill) return
    const ask =
      payCount > 0
        ? `Xóa “${bill.name}”? ${payCount} giao dịch đã trả vẫn giữ trong lịch sử. (Muốn ngừng nhắc mà giữ khoản này thì chọn “Tạm dừng”.)`
        : `Xóa “${bill.name}”?`
    if (!window.confirm(ask)) return
    await db.bills.delete(bill.id)
    onClose()
    ui.toast('Đã xóa khoản cố định')
  }

  return (
    <Sheet title={bill ? 'Sửa chi phí cố định' : 'Thêm chi phí cố định'} onClose={onClose}>
      <form onSubmit={onSubmit} noValidate>
        <div className="field">
          <label htmlFor="bill-name">Tên khoản</label>
          <input
            id="bill-name"
            className="input"
            value={name}
            maxLength={60}
            placeholder="VD: Tiền nhà"
            onChange={(e) => setName(e.target.value)}
            autoFocus={!bill}
          />
          {!bill && (
            <div className="chips" aria-label="Gợi ý">
              {SUGGESTIONS.map((s) => (
                <button key={s.name} type="button" className="chip" onClick={() => pick(s)}>
                  {s.name}
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="field">
          <label htmlFor="bill-amount">Số tiền dự kiến mỗi tháng</label>
          <AmountInput id="bill-amount" value={amount} onChange={setAmount} size="md" />
          <p className="hint">Khoản thay đổi theo tháng (điện, nước…) thì nhập số ước tính — khi bấm “Đã trả” sửa lại số thực tế.</p>
        </div>
        {bill && <AmountFrom id="bill-amount-from" item={bill} amount={amount} value={amountFromShown} onChange={setAmountFrom} start={startMonth} />}

        <div className="row-2">
          <div className="field">
            <label htmlFor="bill-due">Ngày đến hạn</label>
            <select id="bill-due" className="input" value={dueDay} onChange={(e) => setDueDay(Number(e.target.value))}>
              {DAYS.map((d) => (
                <option key={d} value={d}>
                  Ngày {d}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="bill-start">Bắt đầu từ tháng</label>
            <input id="bill-start" type="month" className="input" value={startMonth} onChange={(e) => setStartMonth(e.target.value)} />
          </div>
        </div>
        {dueDay > 28 && <p className="hint">Tháng không có ngày {dueDay} sẽ tính hạn vào ngày cuối tháng.</p>}
        {dueThisMonthPassed && (
          <p className="hint">
            Hạn tháng này ({shortDate(dueDateOf(startMonth, dueDay))}) đã qua nên khoản sẽ hiện “quá hạn”. Nếu đã trả rồi, sau khi lưu bấm
            “Đã trả” để ghi hoặc gắn giao dịch đã có; nếu tháng này không cần theo dõi, chọn tháng bắt đầu là tháng sau.
          </p>
        )}

        <div className="field">
          <span className="field-label" id="bill-cat-label">
            Danh mục
          </span>
          <CategoryPicker labelledBy="bill-cat-label" options={catOptions} value={categoryId} onChange={setCategoryId} />
        </div>

        <div className="field">
          <label htmlFor="bill-wallet">Ví thường dùng để trả</label>
          <select
            id="bill-wallet"
            className="input"
            value={walletId ?? ''}
            onChange={(e) => setWalletId(e.target.value ? Number(e.target.value) : undefined)}
          >
            <option value="" disabled>
              Chọn ví
            </option>
            {walletOptions.map((w) => (
              <option key={w.id} value={w.id}>
                {w.icon} {w.name}
              </option>
            ))}
          </select>
        </div>

        <label className="check-row">
          <input type="checkbox" checked={carryOver} onChange={(e) => setCarryOver(e.target.checked)} />
          Kết chuyển sang tháng sau
        </label>
        {carryOver && (
          <>
            <p className="hint">
              Trả thiếu hoặc chưa trả thì phần còn thiếu cộng vào khoản tháng sau; trả dư thì trừ vào tháng sau. Nên bật cho khoản có số tiền
              cố định (tiền nhà, trả góp, học phí…), không nên bật cho điện, nước vì số tiền mỗi tháng khác nhau.
            </p>
            <div className="field">
              <label htmlFor="bill-carry-from">Tính kết chuyển từ tháng</label>
              <input
                id="bill-carry-from"
                type="month"
                className="input"
                value={carryFromShown}
                onChange={(e) => setCarryFrom(e.target.value)}
              />
            </div>
          </>
        )}

        {bill && (
          <label className="check-row">
            <input type="checkbox" checked={paused} onChange={(e) => setPaused(e.target.checked)} />
            Tạm dừng (không hiện và không nhắc nữa)
          </label>
        )}

        <div className="form-actions">
          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}
          {bill && (
            <button type="button" className="btn btn-danger" onClick={onDelete}>
              Xóa
            </button>
          )}
          <button type="submit" className="btn btn-primary" disabled={saving}>
            Lưu
          </button>
        </div>
      </form>
    </Sheet>
  )
}
