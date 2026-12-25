import type { Transaction } from '../db'
import type { Lookup } from '../hooks'
import { totals } from '../lib/finance'
import { dayLabel, formatVND } from '../lib/format'
import { useUI } from '../ui'
import { CategoryTile, Tile } from './Tile'

export function TxAmount({ tx }: { tx: Transaction }) {
  if (tx.kind === 'income') return <span className="tx-amount amt-income">+{formatVND(tx.amount)}</span>
  if (tx.kind === 'expense') return <span className="tx-amount">−{formatVND(tx.amount)}</span>
  return <span className="tx-amount amt-transfer">{formatVND(tx.amount)}</span>
}

/** noteFirst: danh sách chỉ có 1 danh mục nên lấy ghi chú làm dòng chính */
export function TxRow({ tx, lookup, showDate, noteFirst }: { tx: Transaction; lookup: Lookup; showDate?: boolean; noteFirst?: boolean }) {
  const ui = useUI()
  const cat = tx.categoryId != null ? lookup.categoryById.get(tx.categoryId) : undefined
  const wallet = lookup.walletById.get(tx.walletId)
  const toWallet = tx.toWalletId != null ? lookup.walletById.get(tx.toWalletId) : undefined

  const isTransfer = tx.kind === 'transfer'
  const noteAsTitle = noteFirst && !!tx.note
  const title = noteAsTitle ? tx.note : isTransfer ? 'Chuyển tiền' : (cat?.name ?? 'Không rõ')
  const walletText = isTransfer ? `${wallet?.name ?? '?'} → ${toWallet?.name ?? '?'}` : wallet?.name
  const sub = [showDate ? dayLabel(tx.date) : null, walletText, noteAsTitle ? null : tx.note].filter(Boolean).join(' · ')

  return (
    <li>
      <button type="button" className="tx-row" onClick={() => ui.openTx({ ...tx })}>
        {isTransfer ? <Tile icon="🔁" /> : <CategoryTile category={cat} />}
        <span className="tx-main">
          <span className="tx-title">{title}</span>
          <span className="tx-sub">{sub}</span>
        </span>
        <TxAmount tx={tx} />
      </button>
    </li>
  )
}

/** Danh sách nhóm theo ngày; `txs` phải được sắp mới nhất trước. */
export function TxGroupedList({ txs, lookup, noteFirst }: { txs: Transaction[]; lookup: Lookup; noteFirst?: boolean }) {
  const groups: { date: string; items: Transaction[] }[] = []
  for (const t of txs) {
    const last = groups.at(-1)
    if (last?.date === t.date) last.items.push(t)
    else groups.push({ date: t.date, items: [t] })
  }
  return (
    <div>
      {groups.map((g) => {
        const t = totals(g.items)
        const net = t.income - t.expense
        return (
          <section key={g.date} className="day-group" aria-label={dayLabel(g.date)}>
            <header>
              <span>{dayLabel(g.date)}</span>
              {(t.income > 0 || t.expense > 0) && (
                <span className="tabnum">
                  {net >= 0 ? '+' : '−'}
                  {formatVND(Math.abs(net))}
                </span>
              )}
            </header>
            <ul className="tx-list">
              {g.items.map((tx) => (
                <TxRow key={tx.id} tx={tx} lookup={lookup} noteFirst={noteFirst} />
              ))}
            </ul>
          </section>
        )
      })}
    </div>
  )
}
