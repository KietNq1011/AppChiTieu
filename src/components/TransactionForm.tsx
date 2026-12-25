import { useEffect, useState, type FormEvent } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, type TxKind } from '../db'
import { useLookup } from '../hooks'
import { budgetAlert } from '../lib/budgetAlert'
import { formatCompact, monthLabel, todayISO } from '../lib/format'
import { useUI, type TxDraft } from '../ui'
import { AmountInput, Segmented } from './Controls'
import { Sheet } from './Sheet'

const LAST_WALLET_KEY = 'sct:lastWalletId'
const QUICK_AMOUNTS = [10_000, 20_000, 50_000, 100_000, 200_000, 500_000]
const KIND_OPTIONS: { value: TxKind; label: string }[] = [
  { value: 'expense', label: 'Chi tiền' },
  { value: 'income', label: 'Thu tiền' },
  { value: 'transfer', label: 'Chuyển ví' },
]

export function TransactionForm({ draft, onClose }: { draft: TxDraft; onClose: () => void }) {
  const ui = useUI()
  const { wallets, categories, categoryById } = useLookup()
  const isEdit = draft.id != null
  /** Giao dịch trả chi phí cố định: giữ loại "Chi tiền", hiện tên khoản */
  const isBillPayment = draft.billId != null
  const bill = useLiveQuery(() => (draft.billId != null ? db.bills.get(draft.billId) : undefined), [draft.billId])

  const [kind, setKind] = useState<TxKind>(draft.kind ?? 'expense')
  const [amount, setAmount] = useState(draft.amount ?? 0)
  const [categoryId, setCategoryId] = useState(draft.categoryId)
  const [walletId, setWalletId] = useState(draft.walletId)
  const [toWalletId, setToWalletId] = useState(draft.toWalletId)
  const [date, setDate] = useState(draft.date ?? todayISO())
  const [note, setNote] = useState(draft.note ?? '')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)

  const walletOptions = wallets.filter((w) => !w.archived || w.id === walletId || w.id === toWalletId)
  const categoryOptions = categories.filter((c) => c.kind === kind && (!c.archived || c.id === categoryId))

  // Chọn ví mặc định (ví dùng lần trước) khi dữ liệu ví tải xong
  useEffect(() => {
    if (walletId != null || wallets.length === 0) return
    const last = Number(localStorage.getItem(LAST_WALLET_KEY))
    const pick = wallets.find((w) => w.id === last && !w.archived) ?? wallets.find((w) => !w.archived)
    if (pick) setWalletId(pick.id)
  }, [wallets, walletId])

  function changeKind(k: TxKind) {
    setKind(k)
    setError('')
    if (k !== 'transfer' && categoryId != null && categoryById.get(categoryId)?.kind !== k) setCategoryId(undefined)
    if (k === 'transfer' && toWalletId == null) {
      setToWalletId(walletOptions.find((w) => w.id !== walletId && !w.archived)?.id)
    }
  }

  function validate(): string {
    if (amount <= 0) return 'Nhập số tiền lớn hơn 0'
    if (walletId == null) return 'Chọn ví'
    if (!date) return 'Chọn ngày'
    if (kind === 'transfer') {
      if (toWalletId == null) return 'Chọn ví nhận'
      if (toWalletId === walletId) return 'Ví nhận phải khác ví chuyển'
    } else if (categoryId == null) {
      return 'Chọn danh mục'
    }
    return ''
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    const msg = validate()
    if (msg) return setError(msg)
    if (saving) return
    setSaving(true)
    try {
      const data = {
        kind,
        amount,
        walletId: walletId!,
        date,
        note: note.trim(),
        categoryId: kind === 'transfer' ? undefined : categoryId,
        toWalletId: kind === 'transfer' ? toWalletId : undefined,
      }
      if (isEdit) await db.transactions.update(draft.id!, data)
      else await db.transactions.add({ ...data, createdAt: Date.now() })
      localStorage.setItem(LAST_WALLET_KEY, String(walletId))
      onClose()
      if (kind === 'expense' && categoryId != null) await warnBudget(categoryId, date)
    } catch (err) {
      setError(`Không lưu được: ${err instanceof Error ? err.message : String(err)}`)
      setSaving(false)
    }
  }

  async function warnBudget(catId: number, isoDate: string) {
    const msg = await budgetAlert(catId, isoDate, categoryById.get(catId)?.name ?? 'Danh mục')
    if (msg) ui.toast(msg)
  }

  /** Giữ khoản chi, chỉ bỏ liên kết với khoản cố định */
  async function onUnlink() {
    if (!isEdit) return
    await db.transactions.update(draft.id!, { billId: undefined, billMonth: undefined })
    onClose()
    ui.toast(bill ? `Đã bỏ gắn — ${bill.name} ${monthLabel(draft.billMonth!).toLowerCase()} trở về “chưa trả”` : 'Đã bỏ gắn')
  }

  async function onDelete() {
    const ask = bill ? `Xóa giao dịch này? “${bill.name}” ${monthLabel(draft.billMonth!).toLowerCase()} sẽ trở lại “chưa trả”.` : 'Xóa giao dịch này?'
    if (!isEdit || !window.confirm(ask)) return
    await db.transactions.delete(draft.id!)
    onClose()
    ui.toast(bill ? `Đã xóa — ${bill.name} chuyển về “chưa trả”` : 'Đã xóa giao dịch')
  }

  const activeWalletCount = wallets.filter((w) => !w.archived).length

  return (
    <Sheet title={isEdit ? 'Sửa giao dịch' : 'Thêm giao dịch'} onClose={onClose}>
      <form onSubmit={onSubmit} noValidate>
        {isBillPayment ? (
          <p className="notice-note">
            🗓️ Trả chi phí cố định: <strong>{bill?.name ?? '(khoản đã xóa)'}</strong> · {monthLabel(draft.billMonth ?? '')}
            <br />
            <span className="muted">
              Xóa = xóa khoản chi. Bỏ gắn = giữ khoản chi, {bill ? 'khoản cố định' : 'khoản'} trở về “chưa trả”.
            </span>
            <br />
            <button type="button" className="link" onClick={onUnlink}>
              Bỏ gắn
            </button>
          </p>
        ) : (
          <Segmented label="Loại giao dịch" value={kind} options={KIND_OPTIONS} onChange={changeKind} />
        )}

        <div className="field" style={{ marginTop: 16 }}>
          <label htmlFor="tx-amount">Số tiền</label>
          <AmountInput id="tx-amount" value={amount} onChange={setAmount} autoFocus={!isEdit} />
          <div className="chips" aria-label="Cộng nhanh">
            {QUICK_AMOUNTS.map((v) => (
              <button key={v} type="button" className="chip" onClick={() => setAmount((a) => a + v)}>
                +{formatCompact(v)}
              </button>
            ))}
          </div>
        </div>

        {kind !== 'transfer' && (
          <div className="field">
            <span className="field-label" id="tx-cat-label">
              Danh mục
            </span>
            <div className="cat-grid" role="radiogroup" aria-labelledby="tx-cat-label">
              {categoryOptions.map((c) => (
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
        )}

        <div className={kind === 'transfer' ? 'row-2' : undefined}>
          <div className="field">
            <label htmlFor="tx-wallet">{kind === 'transfer' ? 'Từ ví' : 'Ví'}</label>
            <select
              id="tx-wallet"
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
          {kind === 'transfer' && (
            <div className="field">
              <label htmlFor="tx-to-wallet">Đến ví</label>
              <select
                id="tx-to-wallet"
                className="input"
                value={toWalletId ?? ''}
                onChange={(e) => setToWalletId(e.target.value ? Number(e.target.value) : undefined)}
              >
                <option value="" disabled>
                  Chọn ví nhận
                </option>
                {walletOptions
                  .filter((w) => w.id !== walletId)
                  .map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.icon} {w.name}
                    </option>
                  ))}
              </select>
            </div>
          )}
        </div>
        {kind === 'transfer' && activeWalletCount < 2 && (
          <p className="hint">Cần ít nhất 2 ví để chuyển tiền. Thêm ví ở tab “Ví”.</p>
        )}

        <div className="field">
          <label htmlFor="tx-date">Ngày</label>
          <input id="tx-date" type="date" className="input" value={date} onChange={(e) => setDate(e.target.value)} required />
        </div>

        <div className="field">
          <label htmlFor="tx-note">Ghi chú</label>
          <input
            id="tx-note"
            className="input"
            value={note}
            maxLength={200}
            placeholder="VD: Cà phê với khách"
            onChange={(e) => setNote(e.target.value)}
          />
        </div>

        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}

        <div className="form-actions">
          {isEdit && (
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
