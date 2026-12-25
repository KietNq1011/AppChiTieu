import { useMemo, useState, type FormEvent } from 'react'
import { BillRow, BillSheets, type BillSheetState } from '../components/Bills'
import { ALL_MONTHS, AmountFrom } from '../components/AmountFrom'
import { AmountInput, EmptyState, MonthPicker, Segmented, TopBar } from '../components/Controls'
import { Icon, StatusIcon } from '../components/Icon'
import { Sheet } from '../components/Sheet'
import { CategoryTile } from '../components/Tile'
import { db, type Budget, type Category } from '../db'
import { useBills, useBillTransactions, useBudgets, useLookup, useToday, useTransactionsBetween } from '../hooks'
import { amountAt, changeAmount, nextAmount } from '../lib/amounts'
import { fixedSummary, monthBills } from '../lib/bills'
import { budgetLevel, budgetMonth, carryLoadFrom, inMonth, totalsByCategory, type BudgetLevel } from '../lib/finance'
import { currentMonth, formatVND, monthLabel, shiftMonth } from '../lib/format'

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/

export type BudgetTab = 'limits' | 'fixed'
const TAB_OPTIONS: { value: BudgetTab; label: string }[] = [
  { value: 'limits', label: 'Hạn mức' },
  { value: 'fixed', label: 'Cố định' },
]

function Meter({ spent, limit, level }: { spent: number; limit: number; level: BudgetLevel }) {
  // limit ≤ 0 khi tháng trước tiêu vượt (kết chuyển) -> đã vượt sẵn, thanh đầy
  const pct = limit > 0 ? Math.min(100, (spent / limit) * 100) : level === 'over' ? 100 : 0
  return (
    <div className="track" role="meter" aria-valuemin={0} aria-valuemax={limit} aria-valuenow={spent}>
      <div className={`fill level-${level}`} style={{ width: `${pct}%` }} />
    </div>
  )
}

function BudgetFoot({ spent, limit, level }: { spent: number; limit: number; level: BudgetLevel }) {
  const pct = limit > 0 ? Math.round((spent / limit) * 100) : null
  if (level === 'over')
    return (
      <span className="status-line">
        <StatusIcon level="over" /> Vượt {formatVND(spent - limit)}
        {pct != null && ` (${pct}%)`}
      </span>
    )
  if (level === 'warn')
    return (
      <span className="status-line">
        <StatusIcon level="warn" /> Sắp hết · còn {formatVND(limit - spent)} ({pct}%)
      </span>
    )
  return (
    <span className="muted">
      Còn {formatVND(limit - spent)} ({pct}%)
    </span>
  )
}

export function Budgets({ month, setMonth, tab }: { month: string; setMonth: (m: string) => void; tab: BudgetTab }) {
  return (
    <>
      <TopBar title="Ngân sách" />
      <main>
        <Segmented
          label="Loại ngân sách"
          value={tab}
          options={TAB_OPTIONS}
          onChange={(v) => {
            location.hash = v === 'fixed' ? '#/co-dinh' : '#/ngan-sach'
          }}
        />
        <MonthPicker month={month} onChange={setMonth} />
        {tab === 'fixed' ? <FixedBills month={month} /> : <Limits month={month} />}
      </main>
    </>
  )
}

/** "Hạn mức 3.000.000 ₫ + dư tháng trước 500.000 ₫" — chỉ khi bật kết chuyển */
function CarryLine({ budget, carryIn, month }: { budget: Budget; carryIn: number; month: string }) {
  if (!budget.carryOver) return null
  const started = !!budget.carryFrom && month > budget.carryFrom
  return (
    <span className="carry-line">
      ↻ Hạn mức {formatVND(amountAt(budget, month))}
      {!started
        ? ' · bắt đầu kết chuyển từ tháng này'
        : carryIn > 0
          ? ` + dư tháng trước ${formatVND(carryIn)}`
          : carryIn < 0
            ? ` − vượt tháng trước ${formatVND(-carryIn)}`
            : ' · số dư đầu kỳ 0 ₫'}
    </span>
  )
}

/** "Từ tháng 1/2027: 4.000.000 ₫" — đã đặt hạn mức mới cho tháng sau */
function NextLine({ budget, month }: { budget: Budget; month: string }) {
  const next = month >= currentMonth() ? nextAmount(budget, month) : null
  if (!next) return null
  return (
    <span className="carry-line">
      Từ {monthLabel(next.from).toLowerCase()}: hạn mức {formatVND(next.amount)}
    </span>
  )
}

/** Hạn mức chi theo danh mục (có kết chuyển: hạn mức khả dụng = hạn mức + số dư đầu kỳ) */
function Limits({ month }: { month: string }) {
  const { categories } = useLookup()
  const budgets = useBudgets()
  // Kết chuyển cần chi tiêu các tháng trước, từ tháng bắt đầu kết chuyển sớm nhất
  const loadFrom = carryLoadFrom(budgets.map((b) => (b.carryOver ? b.carryFrom : undefined)), month)
  const txs = useTransactionsBetween(loadFrom, month)
  const [editing, setEditing] = useState<Category | null>(null)

  const { withBudget, without, totalLimit, totalSpent } = useMemo(() => {
    const spentMap = new Map(totalsByCategory(inMonth(txs, month), 'expense').map((r) => [r.categoryId, r.total]))
    const budgetMap = new Map(budgets.map((b) => [b.categoryId, b]))
    const expenseCats = categories.filter((c) => c.kind === 'expense' && !c.archived)
    const ratio = (spent: number, limit: number) => (limit > 0 ? spent / limit : spent > limit || limit < 0 ? Infinity : 0)
    const withBudget = expenseCats
      .filter((c) => budgetMap.has(c.id))
      .map((c) => {
        const budget = budgetMap.get(c.id)!
        const m = budgetMonth(budget, month, txs)
        return { cat: c, budget, limit: m.available, carryIn: m.carryIn, spent: m.spent, level: m.level }
      })
      .sort((a, b) => ratio(b.spent, b.limit) - ratio(a.spent, a.limit))
    return {
      withBudget,
      without: expenseCats.filter((c) => !budgetMap.has(c.id)).map((c) => ({ cat: c, spent: spentMap.get(c.id) ?? 0 })),
      totalLimit: withBudget.reduce((s, x) => s + x.limit, 0),
      totalSpent: withBudget.reduce((s, x) => s + x.spent, 0),
    }
  }, [categories, budgets, txs, month])

  const totalLevel = budgetLevel(totalSpent, totalLimit)

  return (
    <>
      {withBudget.length > 0 && (
        <section className="card" aria-label="Tổng ngân sách">
          <div className="meter-head">
            <span className="card-title">Tổng ngân sách tháng</span>
            <span className="tabnum">
              {formatVND(totalSpent)} / {formatVND(totalLimit)}
            </span>
          </div>
          <Meter spent={totalSpent} limit={totalLimit} level={totalLevel} />
          <div className="meter-foot">
            <BudgetFoot spent={totalSpent} limit={totalLimit} level={totalLevel} />
          </div>
        </section>
      )}

      <section className="card" aria-labelledby="budget-list-title">
        <h2 id="budget-list-title" className="card-title">
          Hạn mức theo danh mục
        </h2>
        {withBudget.length === 0 ? (
          <EmptyState icon="🎯" title="Chưa đặt ngân sách">
            Chọn một danh mục bên dưới để đặt hạn mức chi mỗi tháng.
          </EmptyState>
        ) : (
          <ul className="plain-list">
            {withBudget.map(({ cat, budget, limit, carryIn, spent, level }) => (
              <li key={cat.id}>
                <button type="button" className="meter-row tile-row" onClick={() => setEditing(cat)}>
                  <CategoryTile category={cat} small />
                  <span className="tile-body">
                    <span className="meter-head">
                      <span>{cat.name}</span>
                      <span className="tabnum">
                        {formatVND(spent)} / {formatVND(limit)}
                      </span>
                    </span>
                    <Meter spent={spent} limit={limit} level={level} />
                    <span className="meter-foot">
                      <BudgetFoot spent={spent} limit={limit} level={level} />
                    </span>
                    <CarryLine budget={budget} carryIn={carryIn} month={month} />
                    <NextLine budget={budget} month={month} />
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      {without.length > 0 && (
        <section className="card" aria-labelledby="no-budget-title">
          <h2 id="no-budget-title" className="card-title">
            Chưa đặt hạn mức
          </h2>
          <ul className="plain-list">
            {without.map(({ cat, spent }) => (
              <li key={cat.id}>
                <button type="button" className="list-row" onClick={() => setEditing(cat)}>
                  <span className="row-name">
                    <CategoryTile category={cat} small /> {cat.name}
                  </span>
                  <span className="muted tabnum">{spent ? `đã chi ${formatVND(spent)}` : ''}</span>
                  <span className="link">Đặt</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {editing && (
        <BudgetForm category={editing} budget={budgets.find((b) => b.categoryId === editing.id)} onClose={() => setEditing(null)} />
      )}
    </>
  )
}

/** Chi phí cố định hằng tháng: nhắc hạn + bấm "Đã trả" */
function FixedBills({ month }: { month: string }) {
  const bills = useBills()
  const billTxs = useBillTransactions()
  const { categoryById } = useLookup()
  const [sheet, setSheet] = useState<BillSheetState | null>(null)
  const today = useToday()

  const statuses = useMemo(() => monthBills(bills ?? [], month, billTxs, today), [bills, month, billTxs, today])
  if (bills === undefined) return null

  const sum = fixedSummary(statuses)
  const total = sum.paid + sum.due + sum.carried
  const overdue = statuses.filter((s) => s.state === 'overdue').length
  const shown = new Set(statuses.map((s) => s.bill.id))
  const others = bills.filter((b) => !shown.has(b.id))
  const add = () => setSheet({ mode: 'form', month })

  return (
    <>
      {sum.count > 0 && (
        <section className="card" aria-label="Tổng chi phí cố định">
          <div className="meter-head">
            <span className="card-title">Chi phí cố định tháng</span>
            <span className="tabnum">
              {formatVND(sum.paid)} / {formatVND(total)}
            </span>
          </div>
          <div className="track" role="meter" aria-label="Đã trả" aria-valuemin={0} aria-valuemax={total} aria-valuenow={sum.paid}>
            <div className="fill level-ok" style={{ width: `${total ? Math.min(100, (sum.paid / total) * 100) : 0}%` }} />
          </div>
          <div className="meter-foot split-foot">
            <span className="muted">
              Đã trả {sum.paidCount}/{sum.count} khoản
            </span>
            <span>
              Còn phải trả <strong className="tabnum">{formatVND(sum.due)}</strong>
            </span>
          </div>
          {sum.carried > 0 && (
            <p className="carry-line">
              ↪ Đã kết chuyển {formatVND(sum.carried)} còn thiếu sang {monthLabel(shiftMonth(month, 1)).toLowerCase()}
            </p>
          )}
          {overdue > 0 && (
            <p className="status-line">
              <StatusIcon level="over" /> {overdue} khoản quá hạn chưa trả
            </p>
          )}
        </section>
      )}

      <section className="card" aria-labelledby="fixed-title">
        <div className="card-title-row">
          <h2 id="fixed-title" className="card-title">
            Khoản cố định
          </h2>
          <button type="button" className="link" onClick={add}>
            + Thêm
          </button>
        </div>
        {statuses.length === 0 ? (
          <EmptyState icon="🗓️" title={bills.length ? 'Không có khoản nào trong tháng này' : 'Chưa có chi phí cố định'}>
            Thêm các khoản trả hằng tháng như tiền nhà, điện, nước, internet… App sẽ nhắc khi sắp đến hạn và quá hạn.
          </EmptyState>
        ) : (
          <ul className="plain-list">
            {statuses.map((s) => (
              <BillRow
                key={s.bill.id}
                s={s}
                category={categoryById.get(s.bill.categoryId)}
                onOpen={() => setSheet({ mode: 'detail', billId: s.bill.id, month })}
                onPay={() => setSheet({ mode: 'pay', billId: s.bill.id, month })}
              />
            ))}
          </ul>
        )}
      </section>

      {others.length > 0 && (
        <section className="card" aria-labelledby="fixed-other-title">
          <h2 id="fixed-other-title" className="card-title">
            Tạm dừng / chưa bắt đầu
          </h2>
          <ul className="plain-list">
            {others.map((b) => (
              <li key={b.id}>
                <button type="button" className="list-row" onClick={() => setSheet({ mode: 'form', billId: b.id, month })}>
                  <span className="row-name">
                    <CategoryTile category={categoryById.get(b.categoryId)} fallback="🧾" small />
                    <span>
                      {b.name}
                      <span className="muted"> · {!b.active ? 'Tạm dừng' : `Từ ${monthLabel(b.startMonth).toLowerCase()}`}</span>
                    </span>
                  </span>
                  <span className="muted tabnum">{formatVND(amountAt(b, month > b.startMonth ? month : b.startMonth))}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <button type="button" className="fab" aria-label="Thêm chi phí cố định" onClick={add}>
        <Icon name="plus" size={28} />
      </button>
      <BillSheets state={sheet} onChange={setSheet} bills={bills} billTxs={billTxs} today={today} />
    </>
  )
}

function BudgetForm({ category, budget, onClose }: { category: Category; budget?: Budget; onClose: () => void }) {
  const [amount, setAmount] = useState(budget?.amount ?? 0)
  // Đổi hạn mức: áp dụng từ tháng nào (tháng trước đó giữ hạn mức cũ)
  const [amountFrom, setAmountFrom] = useState(currentMonth)
  const [carryOver, setCarryOver] = useState(budget?.carryOver ?? false)
  // Mặc định: tính từ tháng trước -> phần dư/vượt tháng trước thành số dư đầu kỳ tháng này
  const [carryFrom, setCarryFrom] = useState(budget?.carryFrom ?? shiftMonth(currentMonth(), -1))
  const [error, setError] = useState('')

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    if (amount <= 0) return setError('Nhập hạn mức lớn hơn 0')
    if (carryOver && !MONTH_RE.test(carryFrom)) return setError('Chọn tháng bắt đầu kết chuyển')
    const limit = !budget
      ? { amount }
      : amount === budget.amount
        ? { amount, ...(budget.pastAmounts ? { pastAmounts: budget.pastAmounts } : {}) }
        : changeAmount(budget, amount, amountFrom === ALL_MONTHS ? undefined : amountFrom)
    await db.budgets.put({ categoryId: category.id, uid: category.uid, ...limit, ...(carryOver ? { carryOver: true, carryFrom } : {}) })
    onClose()
  }

  async function onRemove() {
    await db.budgets.delete(category.id)
    onClose()
  }

  return (
    <Sheet title={`Ngân sách: ${category.icon} ${category.name}`} onClose={onClose}>
      <form onSubmit={onSubmit} noValidate>
        <div className="field">
          <label htmlFor="budget-amount">Hạn mức chi mỗi tháng</label>
          <AmountInput id="budget-amount" value={amount} onChange={setAmount} autoFocus />
          <p className="hint">Cảnh báo khi dùng từ 80% và khi vượt hạn mức.</p>
        </div>
        {budget && <AmountFrom id="budget-amount-from" item={budget} amount={amount} value={amountFrom} onChange={setAmountFrom} />}
        <label className="check-row">
          <input type="checkbox" checked={carryOver} onChange={(e) => setCarryOver(e.target.checked)} />
          Kết chuyển sang tháng sau
        </label>
        {carryOver && (
          <>
            <p className="hint">
              Cuối tháng còn dư thì cộng vào hạn mức tháng sau, tiêu vượt thì tháng sau bị trừ (số dư đầu kỳ). Cộng dồn qua các tháng.
            </p>
            <div className="field">
              <label htmlFor="budget-carry-from">Tính từ tháng</label>
              <input
                id="budget-carry-from"
                type="month"
                className="input"
                value={carryFrom}
                onChange={(e) => setCarryFrom(e.target.value)}
              />
            </div>
          </>
        )}
        <div className="form-actions">
          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}
          {budget && (
            <button type="button" className="btn btn-danger" onClick={onRemove}>
              Bỏ hạn mức
            </button>
          )}
          <button type="submit" className="btn btn-primary">
            Lưu
          </button>
        </div>
      </form>
    </Sheet>
  )
}
