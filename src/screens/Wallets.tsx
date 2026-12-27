import { useMemo, useState, type FormEvent } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { AmountInput, EmojiPicker, Segmented, TopBar } from '../components/Controls'
import { Icon } from '../components/Icon'
import { Sheet, useDirty } from '../components/Sheet'
import { Tile } from '../components/Tile'
import { db, WALLET_ICONS, WALLET_TYPES, type Wallet, type WalletType } from '../db'
import { useAllTransactions, useCategories, useWallets } from '../hooks'
import { budgetAlert } from '../lib/budgetAlert'
import { walletBalances } from '../lib/finance'
import { fold, formatSignedVND, formatVND, todayISO } from '../lib/format'
import { WALLET_TINT } from '../lib/tint'
import { useUI } from '../ui'

export function Wallets() {
  const ui = useUI()
  const wallets = useWallets()
  const all = useAllTransactions()
  const [editing, setEditing] = useState<Wallet | 'new' | null>(null)
  const [showArchived, setShowArchived] = useState(false)

  const balances = useMemo(() => walletBalances(wallets, all), [wallets, all])
  const active = wallets.filter((w) => !w.archived)
  const archived = wallets.filter((w) => w.archived)
  const total = active.reduce((s, w) => s + (balances.get(w.id) ?? 0), 0)

  const renderRow = (w: Wallet) => {
    const bal = balances.get(w.id) ?? 0
    return (
      <li key={w.id}>
        <button type="button" className="tx-row" onClick={() => setEditing(w)}>
          <Tile icon={w.icon} tint={WALLET_TINT[w.type]} />
          <span className="tx-main">
            <span className="tx-title">{w.name}</span>
            <span className="tx-sub">{WALLET_TYPES[w.type]}</span>
          </span>
          <span className="tx-amount">
            {bal < 0 ? '−' : ''}
            {formatVND(Math.abs(bal))}
          </span>
        </button>
      </li>
    )
  }

  return (
    <>
      <TopBar
        title="Ví & tài khoản"
        left={
          <a className="icon-btn" href="#/" aria-label="Quay lại">
            <Icon name="chevronLeft" />
          </a>
        }
      />
      <main>
        <section className="hero" aria-label="Tổng số dư">
          <span className="hero-label">Tổng số dư ({active.length} ví)</span>
          <span className="hero-value">{formatVND(total)}</span>
        </section>

        <div className="row-2">
          <button type="button" className="btn btn-secondary" onClick={() => setEditing('new')}>
            <Icon name="plus" size={18} /> Thêm ví
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => ui.openTx({ kind: 'transfer' })}
            disabled={active.length < 2}
          >
            <Icon name="transfer" size={18} /> Chuyển tiền
          </button>
        </div>

        <section className="card" style={{ marginTop: 12 }}>
          <ul className="tx-list">{active.map(renderRow)}</ul>
        </section>

        {archived.length > 0 && (
          <section className="card">
            <button type="button" className="link" onClick={() => setShowArchived((s) => !s)} aria-expanded={showArchived}>
              {showArchived ? 'Ẩn' : 'Hiện'} {archived.length} ví đã ẩn (không tính vào tổng)
            </button>
            {showArchived && <ul className="tx-list">{archived.map(renderRow)}</ul>}
          </section>
        )}
      </main>

      {editing && (
        <WalletForm
          wallet={editing === 'new' ? null : editing}
          balance={editing === 'new' ? 0 : (balances.get(editing.id) ?? 0)}
          activeCount={active.length}
          onClose={() => setEditing(null)}
        />
      )}
    </>
  )
}

/** Cách khớp số dư: ghi phần lệch thành khoản chi / thu, hoặc chỉ sửa số dư ban đầu */
type FixMode = 'record' | 'only'

function WalletForm({
  wallet,
  balance,
  activeCount,
  onClose,
}: {
  wallet: Wallet | null
  /** Số dư app đang tính (ví mới = 0) */
  balance: number
  activeCount: number
  onClose: () => void
}) {
  const ui = useUI()
  const categories = useCategories()
  const [name, setName] = useState(wallet?.name ?? '')
  const [type, setType] = useState<WalletType>(wallet?.type ?? 'bank')
  const [icon, setIcon] = useState(wallet?.icon ?? '🏦')
  // Số dư thật người dùng nhập; null = chưa đụng tới, đi theo số app tính
  const [entered, setEntered] = useState<number | null>(null)
  const [owing, setOwing] = useState<boolean | null>(null)
  const [clear, setClear] = useState(true)
  const [mode, setMode] = useState<FixMode>('record')
  const [fixCategory, setFixCategory] = useState<number>()
  const [archived, setArchived] = useState(wallet?.archived ?? false)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const dirty = useDirty([name, type, icon, archived, entered, owing])

  const isOwing = owing ?? balance < 0
  const target = (isOwing ? -1 : 1) * (entered ?? Math.abs(balance)) || 0 // || 0: tránh -0
  const diff = target - balance

  const txCount = useLiveQuery(
    async () => {
      if (!wallet) return 0
      const [txs, tripExps, tripPays, bills] = await Promise.all([
        db.transactions.where('walletId').equals(wallet.id).or('toWalletId').equals(wallet.id).count(),
        db.tripExpenses.filter((e) => e.walletId === wallet.id).count(),
        db.tripSettlements.filter((s) => s.walletId === wallet.id).count(),
        db.bills.filter((b) => b.walletId === wallet.id).count(),
      ])
      return txs + tripExps + tripPays + bills
    },
    [wallet?.id],
    0,
  )
  const isLastActive = !!wallet && !wallet.archived && activeCount <= 1

  const fixKind = diff < 0 ? 'expense' : 'income'
  const fixCategories = categories.filter((c) => c.kind === fixKind && !c.archived)
  const fixCat = fixCategories.find((c) => c.id === fixCategory) ?? fixCategories.find((c) => /\bkhac$/.test(fold(c.name))) ?? fixCategories.at(-1)
  // Ví chưa có giao dịch: số dư lệch là do nhập số ban đầu sai, không phải quên ghi
  const canRecord = !!wallet && txCount > 0 && !!fixCat
  const record = canRecord && mode === 'record'

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    const n = name.trim()
    if (!n) return setError('Nhập tên ví')
    if (archived && isLastActive) return setError('Phải còn ít nhất 1 ví đang dùng')
    if (!clear) return setError('Chưa rõ số dư. Gõ như 50k, 1,5tr hoặc 2tỷ.')
    if (saving) return
    setSaving(true)
    const data = { name: n, type, icon, archived }
    try {
      if (!wallet) {
        await db.wallets.add({ ...data, initialBalance: target, createdAt: Date.now() })
        return onClose()
      }
      const message = await saveWallet(wallet.id, data)
      onClose()
      if (message) ui.toast(message)
    } catch (err) {
      setError(`Không lưu được: ${err instanceof Error ? err.message : String(err)}`)
      setSaving(false)
    }
  }

  /** Lưu ví và khớp số dư. Trả về thông báo nếu số dư có đổi. */
  async function saveWallet(id: number, data: Pick<Wallet, 'name' | 'type' | 'icon' | 'archived'>): Promise<string | undefined> {
    if (diff === 0) {
      await db.wallets.update(id, data)
      return
    }
    const today = todayISO()
    const done = await db.transaction('rw', db.wallets, db.transactions, async () => {
      const w = await db.wallets.get(id)
      if (!w) throw new Error('ví đã bị xóa')
      // Tính lại từ dữ liệu mới nhất: đồng bộ có thể vừa thêm giao dịch trong lúc form đang mở
      const txs = await db.transactions.where('walletId').equals(id).or('toWalletId').equals(id).toArray()
      const delta = target - walletBalances([w], txs).get(id)!
      if (!record || !fixCat) await db.wallets.update(id, { ...data, initialBalance: w.initialBalance + delta })
      else {
        await db.wallets.update(id, data)
        if (Math.sign(delta) !== Math.sign(diff)) throw new Error('số dư vừa thay đổi, hãy kiểm tra lại')
        await db.transactions.add({
          kind: fixKind,
          amount: Math.abs(delta),
          walletId: id,
          categoryId: fixCat.id,
          date: today,
          note: 'Điều chỉnh số dư',
          createdAt: Date.now(),
        })
      }
      return delta
    })
    const balanceText = `Số dư ${data.name}: ${target < 0 ? '−' : ''}${formatVND(Math.abs(target))}`
    if (!record || !fixCat) return balanceText
    const alert = fixKind === 'expense' ? await budgetAlert(fixCat.id, today, fixCat.name) : null
    return [`Đã ghi ${fixKind === 'expense' ? 'chi' : 'thu'} ${formatVND(Math.abs(done))}. ${balanceText}`, alert].filter(Boolean).join('\n')
  }

  async function onDelete() {
    if (!wallet || txCount > 0 || isLastActive) return
    if (!window.confirm(`Xóa ví “${wallet.name}”?`)) return
    await db.wallets.delete(wallet.id)
    onClose()
  }

  return (
    <Sheet title={wallet ? 'Sửa ví' : 'Thêm ví'} onClose={onClose} dirty={dirty}>
      <form onSubmit={onSubmit} noValidate>
        <div className="field">
          <label htmlFor="w-name">Tên ví</label>
          <input
            id="w-name"
            className="input"
            value={name}
            maxLength={40}
            placeholder="VD: Vietcombank, MoMo…"
            onChange={(e) => setName(e.target.value)}
            autoFocus={!wallet}
          />
        </div>
        <div className="field">
          <label htmlFor="w-type">Loại</label>
          <select id="w-type" className="input" value={type} onChange={(e) => setType(e.target.value as WalletType)}>
            {Object.entries(WALLET_TYPES).map(([v, label]) => (
              <option key={v} value={v}>
                {label}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <span className="field-label">Biểu tượng</span>
          <EmojiPicker label="Biểu tượng ví" value={icon} options={WALLET_ICONS} onChange={setIcon} />
        </div>
        <div className="field">
          <label htmlFor="w-balance">{wallet ? 'Số dư hiện tại' : 'Số dư ban đầu'}</label>
          <AmountInput
            id="w-balance"
            size="md"
            value={entered ?? Math.abs(balance)}
            onChange={(v, ok) => {
              setEntered(v)
              setClear(ok)
            }}
          />
          {wallet && diff === 0 && <p className="hint">Lệch với tiền thật? Nhập số đang có, app sẽ tự khớp.</p>}
          {(type === 'card' || isOwing) && (
            <label className="check-row" style={{ marginTop: 10 }}>
              <input type="checkbox" checked={isOwing} onChange={(e) => setOwing(e.target.checked)} />
              Đang nợ (số dư âm)
            </label>
          )}
        </div>
        {wallet && clear && diff !== 0 && (
          <div className="notice-note" id="w-fix">
            <p>
              Lệch <strong>{formatSignedVND(diff)}</strong> so với app ({balance < 0 ? '−' : ''}
              {formatVND(Math.abs(balance))}).
            </p>
            {canRecord && (
              <Segmented
                label="Cách khớp số dư"
                value={mode}
                options={[
                  { value: 'record', label: fixKind === 'expense' ? 'Ghi khoản chi' : 'Ghi khoản thu' },
                  { value: 'only', label: 'Chỉ sửa số dư' },
                ]}
                onChange={setMode}
              />
            )}
            {record ? (
              <>
                <select className="input" aria-label="Danh mục của phần lệch" value={fixCat!.id} onChange={(e) => setFixCategory(Number(e.target.value))}>
                  {fixCategories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.icon} {c.name}
                    </option>
                  ))}
                </select>
                <p className="muted">Dùng khi quên ghi. Tính vào {fixKind === 'expense' ? 'chi' : 'thu'} tháng này, ghi chú “Điều chỉnh số dư”.</p>
              </>
            ) : (
              <p className="muted">Không tính vào thu chi. Dùng khi số dư ban đầu nhập sai.</p>
            )}
          </div>
        )}
        {wallet && (
          <label className="check-row">
            <input type="checkbox" checked={archived} onChange={(e) => setArchived(e.target.checked)} disabled={isLastActive} />
            Ẩn ví này (giữ lịch sử giao dịch, không tính vào tổng)
          </label>
        )}
        {wallet && txCount > 0 && <p className="hint">Ví có {txCount} giao dịch / khoản cố định nên không xóa được — có thể ẩn ví.</p>}
        <div className="form-actions">
          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}
          {wallet && (
            <button type="button" className="btn btn-danger" onClick={onDelete} disabled={txCount > 0 || isLastActive}>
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
