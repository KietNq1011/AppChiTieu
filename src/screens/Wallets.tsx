import { useMemo, useState, type FormEvent } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { AmountInput, EmojiPicker, TopBar } from '../components/Controls'
import { Icon } from '../components/Icon'
import { Sheet } from '../components/Sheet'
import { Tile } from '../components/Tile'
import { db, WALLET_ICONS, WALLET_TYPES, type Wallet, type WalletType } from '../db'
import { useAllTransactions, useWallets } from '../hooks'
import { walletBalances } from '../lib/finance'
import { formatVND } from '../lib/format'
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
        <WalletForm wallet={editing === 'new' ? null : editing} activeCount={active.length} onClose={() => setEditing(null)} />
      )}
    </>
  )
}

function WalletForm({ wallet, activeCount, onClose }: { wallet: Wallet | null; activeCount: number; onClose: () => void }) {
  const [name, setName] = useState(wallet?.name ?? '')
  const [type, setType] = useState<WalletType>(wallet?.type ?? 'bank')
  const [icon, setIcon] = useState(wallet?.icon ?? '🏦')
  const [initialBalance, setInitialBalance] = useState(wallet?.initialBalance ?? 0)
  const [archived, setArchived] = useState(wallet?.archived ?? false)
  const [error, setError] = useState('')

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

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    const n = name.trim()
    if (!n) return setError('Nhập tên ví')
    if (archived && isLastActive) return setError('Phải còn ít nhất 1 ví đang dùng')
    const data = { name: n, type, icon, initialBalance, archived }
    if (wallet) await db.wallets.update(wallet.id, data)
    else await db.wallets.add({ ...data, createdAt: Date.now() })
    onClose()
  }

  async function onDelete() {
    if (!wallet || txCount > 0 || isLastActive) return
    if (!window.confirm(`Xóa ví “${wallet.name}”?`)) return
    await db.wallets.delete(wallet.id)
    onClose()
  }

  return (
    <Sheet title={wallet ? 'Sửa ví' : 'Thêm ví'} onClose={onClose}>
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
          <label htmlFor="w-init">Số dư ban đầu</label>
          <AmountInput id="w-init" size="md" value={initialBalance} onChange={setInitialBalance} />
        </div>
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
          <button type="submit" className="btn btn-primary">
            Lưu
          </button>
        </div>
      </form>
    </Sheet>
  )
}
