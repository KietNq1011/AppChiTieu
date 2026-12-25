import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { CategoryBars } from '../components/Charts'
import { AmountInput, EmptyState, Segmented, TopBar } from '../components/Controls'
import { Icon } from '../components/Icon'
import { Sheet } from '../components/Sheet'
import type { SettlementDirection, TripExpense, TripMember } from '../db'
import { useLookup, useTrip, type Lookup, type TripBundle } from '../hooks'
import { dateRangeLabel, dayLabel, formatCompact, formatVND, shortDate, todayISO } from '../lib/format'
import {
  computeTrip,
  memberTotals,
  splitEqual,
  tripCategoryTotals,
  tripDates,
  tripSummaryText,
  tripTotal,
  type MemberStatus,
} from '../lib/split'
import { addSettlement, deleteSettlement, deleteTripExpense, saveTripExpense } from '../lib/tripStore'
import { useUI, type TxDraft } from '../ui'
import { TripForm } from './Group'

type Tab = 'expenses' | 'stats' | 'settle'
const TABS: { value: Tab; label: string }[] = [
  { value: 'expenses', label: 'Khoản chi' },
  { value: 'stats', label: 'Thống kê' },
  { value: 'settle', label: 'Công nợ' },
]
const QUICK_AMOUNTS = [50_000, 100_000, 200_000, 500_000, 1_000_000]

export function TripDetail({ tripId }: { tripId: number }) {
  const data = useTrip(tripId)
  const lookup = useLookup()
  const [tab, setTab] = useState<Tab>('expenses')
  const [editingExpense, setEditingExpense] = useState<TripExpense | 'new' | null>(null)
  const [settleWith, setSettleWith] = useState<TripMember | null>(null)
  const [editingTrip, setEditingTrip] = useState(false)
  const [sharing, setSharing] = useState(false)

  const ledger = useMemo(
    () => (data ? computeTrip(data.trip, data.members, data.expenses, data.settlements) : null),
    [data],
  )

  const back = (
    <a className="icon-btn" href="#/di-chung" aria-label="Quay lại danh sách chuyến đi">
      <Icon name="chevronLeft" />
    </a>
  )
  if (data === undefined || !ledger) return <TopBar title="" left={back} />
  if (data === null)
    return (
      <>
        <TopBar title="Chuyến đi" left={back} />
        <main>
          <EmptyState icon="❔" title="Không tìm thấy chuyến đi" />
        </main>
      </>
    )

  const { trip, members, expenses } = data
  const total = tripTotal(expenses)
  const { from, to } = tripDates(expenses)
  const memberName = (id: number) => members.find((m) => m.id === id)?.name ?? '?'

  return (
    <>
      <TopBar
        title={trip.name}
        left={back}
        right={
          <>
            <button type="button" className="icon-btn" aria-label="Chia sẻ tổng kết" onClick={() => setSharing(true)} disabled={!expenses.length}>
              <Icon name="share" />
            </button>
            <button type="button" className="icon-btn" aria-label="Sửa chuyến đi" onClick={() => setEditingTrip(true)}>
              <Icon name="settings" />
            </button>
          </>
        }
      />
      <main>
        <section className="card hero" aria-label="Tổng chi chuyến đi">
          <span className="hero-label">
            Tổng chi · {members.length} người{from ? ` · ${dateRangeLabel(from, to)}` : ''}
          </span>
          <span className="hero-value">{formatVND(total)}</span>
          <span className="muted">TB {formatVND(members.length ? total / members.length : 0)}/người</span>
        </section>

        <Segmented label="Mục" value={tab} options={TABS} onChange={setTab} />
        <div style={{ height: 12 }} />

        {tab === 'expenses' && (
          <ExpenseList expenses={expenses} members={members} lookup={lookup} memberName={memberName} onOpen={setEditingExpense} />
        )}
        {tab === 'stats' && <TripStats bundle={data} lookup={lookup} onShare={() => setSharing(true)} />}
        {tab === 'settle' && (
          <SettlePanel bundle={data} status={ledger.status} lookup={lookup} memberName={memberName} onSettle={setSettleWith} />
        )}
      </main>

      <button type="button" className="fab" aria-label="Thêm khoản chi chung" onClick={() => setEditingExpense('new')}>
        <Icon name="plus" size={28} />
      </button>

      {editingExpense && (
        <TripExpenseForm bundle={data} expense={editingExpense === 'new' ? null : editingExpense} onClose={() => setEditingExpense(null)} />
      )}
      {settleWith && (
        <SettlementForm
          bundle={data}
          member={settleWith}
          status={ledger.status.find((s) => s.memberId === settleWith.id)!}
          onClose={() => setSettleWith(null)}
        />
      )}
      {editingTrip && <TripForm bundle={data} onClose={() => setEditingTrip(false)} />}
      {sharing && <ShareSheet bundle={data} status={ledger.status} lookup={lookup} onClose={() => setSharing(false)} />}
    </>
  )
}

// ---------- Khoản chi ----------

function ExpenseList({
  expenses,
  members,
  lookup,
  memberName,
  onOpen,
}: {
  expenses: TripExpense[]
  members: TripMember[]
  lookup: Lookup
  memberName: (id: number) => string
  onOpen: (e: TripExpense) => void
}) {
  const sorted = [...expenses].sort((a, b) => (a.date === b.date ? b.createdAt - a.createdAt : a.date < b.date ? 1 : -1))
  if (!sorted.length)
    return (
      <section className="card">
        <EmptyState icon="🧾" title="Chưa có khoản chi">
          Bấm nút + để ghi khoản chi đầu tiên (ai trả, chia cho những ai).
        </EmptyState>
      </section>
    )
  return (
    <section className="card">
      <ul className="tx-list">
        {sorted.map((e) => {
          const cat = lookup.categoryById.get(e.categoryId)
          const who = e.participantIds.length === members.length ? 'cả nhóm' : `${e.participantIds.length} người`
          return (
            <li key={e.id}>
              <button type="button" className="tx-row" onClick={() => onOpen(e)}>
                <span className="tx-icon" aria-hidden="true">
                  {cat?.icon ?? '❔'}
                </span>
                <span className="tx-main">
                  <span className="tx-title">{e.desc}</span>
                  <span className="tx-sub">
                    {dayLabel(e.date)} · {memberName(e.paidBy)} trả · chia {who}
                  </span>
                </span>
                <span className="tx-amount">{formatVND(e.amount)}</span>
              </button>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

function TripExpenseForm({ bundle, expense, onClose }: { bundle: TripBundle; expense: TripExpense | null; onClose: () => void }) {
  const { trip, members } = bundle
  const { wallets, categories, categoryById } = useLookup()
  const me = members.find((m) => m.isMe)!
  const sortedMembers = [...members].sort((a, b) => Number(b.isMe) - Number(a.isMe) || a.id - b.id)

  const [desc, setDesc] = useState(expense?.desc ?? '')
  const [amount, setAmount] = useState(expense?.amount ?? 0)
  const [categoryId, setCategoryId] = useState<number | undefined>(expense?.categoryId)
  const [paidBy, setPaidBy] = useState(expense?.paidBy ?? me.id)
  const [participantIds, setParticipantIds] = useState<number[]>(expense?.participantIds ?? members.map((m) => m.id))
  const [walletId, setWalletId] = useState<number | undefined>(expense?.walletId)
  const [date, setDate] = useState(expense?.date ?? todayISO())
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)

  const activeWallets = wallets.filter((w) => !w.archived || w.id === walletId)
  const catOptions = categories.filter((c) => c.kind === 'expense' && (!c.archived || c.id === categoryId))
  const perHead = participantIds.length ? Math.max(...splitEqual(amount, participantIds).values()) : 0
  const allSelected = participantIds.length === members.length

  useEffect(() => {
    if (walletId == null && wallets.length) setWalletId(wallets.find((w) => !w.archived)?.id)
  }, [wallets, walletId])

  const toggle = (id: number) =>
    setParticipantIds((ids) => (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]))

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    if (amount <= 0) return setError('Nhập số tiền lớn hơn 0')
    if (categoryId == null) return setError('Chọn danh mục')
    if (!participantIds.length) return setError('Chọn ít nhất 1 người cùng chịu')
    if (paidBy === me.id && walletId == null) return setError('Chọn ví bạn đã dùng để trả')
    if (!date) return setError('Chọn ngày')
    setSaving(true)
    try {
      await saveTripExpense(
        {
          tripId: trip.id,
          desc: desc.trim() || categoryById.get(categoryId)?.name || 'Khoản chi',
          amount,
          categoryId,
          paidBy,
          participantIds: [...participantIds].sort((a, b) => a - b),
          walletId: paidBy === me.id ? walletId : undefined,
          date,
        },
        expense?.id,
      )
      onClose()
    } catch (err) {
      setError(`Không lưu được: ${err instanceof Error ? err.message : String(err)}`)
      setSaving(false)
    }
  }

  async function onDelete() {
    if (!expense || !window.confirm(`Xóa khoản “${expense.desc}”?`)) return
    await deleteTripExpense(expense)
    onClose()
  }

  return (
    <Sheet title={expense ? 'Sửa khoản chi chung' : 'Thêm khoản chi chung'} onClose={onClose}>
      <form onSubmit={onSubmit} noValidate>
        <div className="field">
          <label htmlFor="te-amount">Số tiền</label>
          <AmountInput id="te-amount" value={amount} onChange={setAmount} autoFocus={!expense} />
          <div className="chips" aria-label="Cộng nhanh">
            {QUICK_AMOUNTS.map((v) => (
              <button key={v} type="button" className="chip" onClick={() => setAmount((a) => a + v)}>
                +{formatCompact(v)}
              </button>
            ))}
          </div>
        </div>

        <div className="field">
          <label htmlFor="te-desc">Mô tả</label>
          <input
            id="te-desc"
            className="input"
            value={desc}
            maxLength={60}
            placeholder="VD: Ăn tối, Khách sạn, Xăng xe"
            onChange={(e) => setDesc(e.target.value)}
          />
        </div>

        <div className="field">
          <span className="field-label" id="te-cat">
            Danh mục
          </span>
          <div className="cat-grid" role="radiogroup" aria-labelledby="te-cat">
            {catOptions.map((c) => (
              <button
                key={c.id}
                type="button"
                role="radio"
                aria-checked={c.id === categoryId}
                className="cat-btn"
                onClick={() => setCategoryId(c.id)}
              >
                <span className="emoji" aria-hidden="true">
                  {c.icon}
                </span>
                <span className="cat-name">{c.name}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="field">
          <span className="field-label" id="te-payer">
            Ai trả?
          </span>
          <div className="member-chips" role="radiogroup" aria-labelledby="te-payer">
            {sortedMembers.map((m) => (
              <button key={m.id} type="button" role="radio" aria-checked={paidBy === m.id} className="member-chip" onClick={() => setPaidBy(m.id)}>
                {m.name}
              </button>
            ))}
          </div>
        </div>

        {paidBy === me.id && (
          <div className="field">
            <label htmlFor="te-wallet">Bạn trả từ ví</label>
            <select
              id="te-wallet"
              className="input"
              value={walletId ?? ''}
              onChange={(e) => setWalletId(e.target.value ? Number(e.target.value) : undefined)}
            >
              {activeWallets.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.icon} {w.name}
                </option>
              ))}
            </select>
            <p className="hint">Toàn bộ số tiền được ghi vào sổ của bạn. Khi mọi người trả lại sẽ tự cấn trừ.</p>
          </div>
        )}

        <div className="field">
          <div className="card-title-row">
            <span className="field-label" id="te-part">
              Chia đều cho ({participantIds.length})
            </span>
            <button
              type="button"
              className="link"
              onClick={() => setParticipantIds(allSelected ? [] : members.map((m) => m.id))}
            >
              {allSelected ? 'Bỏ chọn tất cả' : 'Chọn tất cả'}
            </button>
          </div>
          <div className="member-chips" role="group" aria-labelledby="te-part">
            {sortedMembers.map((m) => (
              <button
                key={m.id}
                type="button"
                role="checkbox"
                aria-checked={participantIds.includes(m.id)}
                className="member-chip"
                onClick={() => toggle(m.id)}
              >
                {participantIds.includes(m.id) ? '✓ ' : ''}
                {m.name}
              </button>
            ))}
          </div>
          {amount > 0 && participantIds.length > 0 && (
            <p className="hint">≈ {formatVND(perHead)} / người</p>
          )}
        </div>

        <div className="field">
          <label htmlFor="te-date">Ngày</label>
          <input id="te-date" type="date" className="input" value={date} onChange={(e) => setDate(e.target.value)} />
        </div>

        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <div className="form-actions">
          {expense && (
            <button type="button" className="btn btn-danger" onClick={onDelete}>
              Xóa
            </button>
          )}
          <button type="submit" className="btn btn-primary" disabled={saving}>
            {saving ? 'Đang lưu…' : 'Lưu'}
          </button>
        </div>
      </form>
    </Sheet>
  )
}

// ---------- Thống kê ----------

function TripStats({ bundle, lookup, onShare }: { bundle: TripBundle; lookup: Lookup; onShare: () => void }) {
  const { members, expenses } = bundle
  const totals = memberTotals(members, expenses).sort((a, b) => b.net - a.net)
  const maxAbs = Math.max(1, ...totals.map((t) => Math.abs(t.net)))
  const cats = tripCategoryTotals(expenses)
  const name = (id: number) => members.find((m) => m.id === id)?.name ?? '?'

  if (!expenses.length)
    return (
      <section className="card">
        <EmptyState icon="📊" title="Chưa có dữ liệu" />
      </section>
    )

  return (
    <>
      <section className="card" aria-labelledby="who-title">
        <h2 id="who-title" className="card-title">
          Ai trả / ai chịu
        </h2>
        <ul className="plain-list">
          {totals.map((t) => (
            <li key={t.memberId} className="member-row">
              <div className="member-head">
                <span className="member-name">{name(t.memberId)}</span>
                <span className={`tabnum ${t.net > 0 ? 'amt-income' : ''}`}>
                  {t.net > 0 ? `+${formatVND(t.net)}` : t.net < 0 ? `−${formatVND(-t.net)}` : formatVND(0)}
                </span>
              </div>
              <div className="member-sub">
                <span>
                  Đã trả {formatVND(t.paid)} · Chịu {formatVND(t.share)}
                </span>
                <span>{t.net > 0 ? 'được nhận lại' : t.net < 0 ? 'cần trả thêm' : 'cân bằng'}</span>
              </div>
              <div className="div-track" aria-hidden="true">
                {t.net !== 0 && (
                  <div
                    className={`div-fill ${t.net > 0 ? 'div-pos' : 'div-neg'}`}
                    style={{ width: `${(Math.abs(t.net) / maxAbs) * 50}%` }}
                  />
                )}
              </div>
            </li>
          ))}
        </ul>
        <p className="hint">Thanh bên phải: được nhận lại · bên trái: cần trả thêm.</p>
      </section>

      <section className="card" aria-labelledby="trip-cat-title">
        <h2 id="trip-cat-title" className="card-title">
          Chi theo danh mục
        </h2>
        <CategoryBars rows={cats} categoryById={lookup.categoryById} color="var(--series-expense)" />
      </section>

      <button type="button" className="btn btn-primary btn-block" onClick={onShare}>
        <Icon name="share" size={18} /> Chia sẻ bản tổng kết
      </button>
    </>
  )
}

// ---------- Công nợ với tôi ----------

function SettlePanel({
  bundle,
  status,
  lookup,
  memberName,
  onSettle,
}: {
  bundle: TripBundle
  status: MemberStatus[]
  lookup: Lookup
  memberName: (id: number) => string
  onSettle: (m: TripMember) => void
}) {
  const others = bundle.members.filter((m) => !m.isMe)
  const history = [...bundle.settlements].sort((a, b) => (a.date === b.date ? b.createdAt - a.createdAt : a.date < b.date ? 1 : -1))

  async function onRemove(id: number) {
    const s = bundle.settlements.find((x) => x.id === id)
    if (!s || !window.confirm('Xóa lần thanh toán này? Sổ cá nhân sẽ được tính lại.')) return
    await deleteSettlement(s)
  }

  return (
    <>
      <section className="card" aria-labelledby="settle-title">
        <h2 id="settle-title" className="card-title">
          Công nợ với bạn
        </h2>
        <ul className="plain-list">
          {others.map((m) => {
            const s = status.find((x) => x.memberId === m.id)
            const done = !s || (s.owesMe === 0 && s.iOwe === 0)
            return (
              <li key={m.id} className="settle-row">
                <span className="avatar" aria-hidden="true">
                  {(m.name[0] ?? '?').toUpperCase()}
                </span>
                <span className="tx-main">
                  <span className="tx-title">{m.name}</span>
                  <span className="tx-sub">
                    {done && 'Đã xong ✓'}
                    {s && s.owesMe > 0 && (
                      <>
                        Còn nợ bạn <b className="amt-income">{formatVND(s.owesMe)}</b>
                      </>
                    )}
                    {s && s.iOwe > 0 && (
                      <>
                        Bạn còn nợ <b>{formatVND(s.iOwe)}</b>
                      </>
                    )}
                    {s && s.offset > 0 && ` · đã cấn trừ ${formatVND(s.offset)}`}
                  </span>
                  {s && s.excess > 0 && (
                    <span className="tx-sub">⚠️ Đã ghi nhận dư {formatVND(s.excess)} — kiểm tra lại</span>
                  )}
                </span>
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => onSettle(m)} disabled={done}>
                  Ghi nhận
                </button>
              </li>
            )
          })}
        </ul>
        <p className="hint">Chỉ tính các khoản liên quan trực tiếp giữa bạn và từng người.</p>
      </section>

      {history.length > 0 && (
        <section className="card" aria-labelledby="history-title">
          <h2 id="history-title" className="card-title">
            Lịch sử thanh toán
          </h2>
          <ul className="plain-list">
            {history.map((s) => (
              <li key={s.id} className="list-row static-row">
                <span>
                  {s.direction === 'in' ? `${memberName(s.memberId)} → bạn` : `Bạn → ${memberName(s.memberId)}`}
                  <span className="tx-sub">
                    {shortDate(s.date)} · {lookup.walletById.get(s.walletId)?.name ?? '?'}
                  </span>
                </span>
                <b className={`tabnum ${s.direction === 'in' ? 'amt-income' : ''}`}>{formatVND(s.amount)}</b>
                <button type="button" className="icon-btn" aria-label="Xóa lần thanh toán" onClick={() => onRemove(s.id)}>
                  <Icon name="close" size={18} />
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  )
}

function SettlementForm({
  bundle,
  member,
  status,
  onClose,
}: {
  bundle: TripBundle
  member: TripMember
  status: MemberStatus
  onClose: () => void
}) {
  const ui = useUI()
  const { wallets } = useLookup()
  const initialDir: SettlementDirection = status.owesMe > 0 ? 'in' : 'out'
  const [direction, setDirection] = useState<SettlementDirection>(initialDir)
  const max = direction === 'in' ? status.owesMe : status.iOwe
  const [amount, setAmount] = useState(initialDir === 'in' ? status.owesMe : status.iOwe)
  const [walletId, setWalletId] = useState<number | undefined>(wallets.find((w) => !w.archived)?.id)
  const [date, setDate] = useState(todayISO())
  const [error, setError] = useState('')

  useEffect(() => {
    if (walletId == null && wallets.length) setWalletId(wallets.find((w) => !w.archived)?.id)
  }, [wallets, walletId])

  const options: { value: SettlementDirection; label: string }[] = []
  if (status.owesMe > 0) options.push({ value: 'in', label: `${member.name} trả bạn` })
  if (status.iOwe > 0) options.push({ value: 'out', label: `Bạn trả ${member.name}` })

  function changeDir(d: SettlementDirection) {
    setDirection(d)
    setAmount(d === 'in' ? status.owesMe : status.iOwe)
    setError('')
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    if (amount <= 0) return setError('Nhập số tiền lớn hơn 0')
    if (amount > max) return setError(`Tối đa ${formatVND(max)}`)
    if (walletId == null) return setError('Chọn ví')
    await addSettlement({ tripId: bundle.trip.id, memberId: member.id, direction, amount, walletId, date })
    onClose()
    ui.toast(direction === 'in' ? `Đã cấn trừ ${formatVND(amount)} vào khoản bạn trả hộ` : `Đã ghi chi ${formatVND(amount)} trả ${member.name}`)
  }

  return (
    <Sheet title={`Thanh toán với ${member.name}`} onClose={onClose}>
      <form onSubmit={onSubmit} noValidate>
        {options.length > 1 && <Segmented label="Chiều thanh toán" value={direction} options={options} onChange={changeDir} />}
        <p className="hint" style={{ marginTop: 12 }}>
          {direction === 'in'
            ? `${member.name} còn nợ bạn ${formatVND(status.owesMe)}. Số tiền nhận sẽ được cấn trừ vào các khoản bạn đã trả, kèm ghi chú.`
            : `Bạn còn nợ ${member.name} ${formatVND(status.iOwe)}. Số tiền trả sẽ được ghi chi theo danh mục của các khoản ${member.name} đã trả.`}
        </p>
        <div className="field">
          <label htmlFor="st-amount">Số tiền</label>
          <AmountInput id="st-amount" value={amount} onChange={setAmount} />
          <div className="chips">
            <button type="button" className="chip" onClick={() => setAmount(max)}>
              Toàn bộ {formatVND(max)}
            </button>
          </div>
        </div>
        <div className="field">
          <label htmlFor="st-wallet">{direction === 'in' ? 'Nhận vào ví' : 'Trả từ ví'}</label>
          <select
            id="st-wallet"
            className="input"
            value={walletId ?? ''}
            onChange={(e) => setWalletId(e.target.value ? Number(e.target.value) : undefined)}
          >
            {wallets
              .filter((w) => !w.archived)
              .map((w) => (
                <option key={w.id} value={w.id}>
                  {w.icon} {w.name}
                </option>
              ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="st-date">Ngày</label>
          <input id="st-date" type="date" className="input" value={date} onChange={(e) => setDate(e.target.value)} />
        </div>
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <div className="form-actions">
          <button type="submit" className="btn btn-primary">
            Lưu
          </button>
        </div>
      </form>
    </Sheet>
  )
}

// ---------- Chia sẻ ----------

function ShareSheet({ bundle, status, lookup, onClose }: { bundle: TripBundle; status: MemberStatus[]; lookup: Lookup; onClose: () => void }) {
  const ui = useUI()
  const text = tripSummaryText({
    ...bundle,
    status,
    categoryLabel: (id) => {
      const c = lookup.categoryById.get(id)
      return c ? `${c.icon} ${c.name}` : 'Không rõ'
    },
  })
  const canShare = typeof navigator.share === 'function'

  async function onCopy() {
    try {
      await navigator.clipboard.writeText(text)
      ui.toast('Đã sao chép — dán vào Zalo/Messenger')
    } catch {
      ui.toast('Không sao chép được, hãy chọn và copy thủ công')
    }
  }

  async function onShare() {
    try {
      await navigator.share({ title: bundle.trip.name, text })
    } catch {
      /* người dùng hủy */
    }
  }

  return (
    <Sheet title="Tổng kết chuyến đi" onClose={onClose}>
      <textarea className="input share-text" readOnly value={text} aria-label="Nội dung tổng kết" onFocus={(e) => e.currentTarget.select()} />
      <div className="form-actions">
        <button type="button" className="btn btn-secondary" onClick={onCopy}>
          Sao chép
        </button>
        {canShare && (
          <button type="button" className="btn btn-primary" onClick={onShare}>
            <Icon name="share" size={18} /> Chia sẻ…
          </button>
        )}
      </div>
    </Sheet>
  )
}

// ---------- Giao dịch tự động trong sổ cá nhân ----------

/** Hiện khi mở 1 giao dịch được tạo từ chuyến đi (không cho sửa trực tiếp). */
export function TripTxNotice({ draft, onClose }: { draft: TxDraft; onClose: () => void }) {
  const { categoryById, walletById } = useLookup()
  const cat = draft.categoryId != null ? categoryById.get(draft.categoryId) : undefined
  return (
    <Sheet title="Giao dịch từ chuyến đi" onClose={onClose}>
      <p className="notice-amount">
        {draft.kind === 'transfer' ? '🔁 Chuyển ví' : `${cat?.icon ?? ''} ${cat?.name ?? ''}`} ·{' '}
        <b className="tabnum">{formatVND(draft.amount ?? 0)}</b>
      </p>
      <p className="muted">
        {draft.date && dayLabel(draft.date)} · {draft.walletId != null ? walletById.get(draft.walletId)?.name : ''}
        {draft.toWalletId != null ? ` → ${walletById.get(draft.toWalletId)?.name ?? ''}` : ''}
      </p>
      <p className="notice-note">{draft.note}</p>
      <p className="hint">Giao dịch này được tạo và cập nhật tự động từ chuyến đi chung. Muốn thay đổi, hãy sửa khoản chi hoặc thanh toán trong chuyến đi.</p>
      <div className="form-actions">
        <a className="btn btn-primary" href={`#/chuyen-di/${draft.tripId}`}>
          Mở chuyến đi
        </a>
      </div>
    </Sheet>
  )
}
