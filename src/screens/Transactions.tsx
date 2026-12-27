import { useMemo, useState } from 'react'
import { EmptyState, MonthPicker, Segmented, TopBar } from '../components/Controls'
import { Icon } from '../components/Icon'
import { TxGroupedList } from '../components/TxList'
import type { TxKind } from '../db'
import { useAllTransactionsWhen, useLookup, useMonthTransactions } from '../hooks'
import { sortNewestFirst, totals } from '../lib/finance'
import { formatVND } from '../lib/format'
import { txMatcher } from '../lib/search'

type KindFilter = 'all' | TxKind

/** Tìm trong mọi tháng có thể ra rất nhiều dòng: chỉ hiện chừng này dòng mới nhất */
const MAX_FOUND = 200

const KIND_FILTERS: { value: KindFilter; label: string }[] = [
  { value: 'all', label: 'Tất cả' },
  { value: 'expense', label: 'Chi' },
  { value: 'income', label: 'Thu' },
  { value: 'transfer', label: 'Chuyển' },
]

export function Transactions({ month, setMonth }: { month: string; setMonth: (m: string) => void }) {
  const lookup = useLookup()
  const monthTx = useMonthTransactions(month)
  const [kind, setKind] = useState<KindFilter>('all')
  const [walletId, setWalletId] = useState<number | 'all'>('all')
  const [query, setQuery] = useState('')
  const [showFilter, setShowFilter] = useState(false)
  const match = useMemo(() => txMatcher(query), [query])
  const allTx = useAllTransactionsWhen(!!match)

  /** Đóng = bỏ lọc, để không có bộ lọc nào đang chạy mà không nhìn thấy */
  function toggleFilter() {
    setWalletId('all')
    setQuery('')
    setShowFilter((s) => !s)
  }

  const filtered = useMemo(() => {
    return sortNewestFirst(
      (match ? (allTx ?? []) : monthTx).filter((t) => {
        if (kind !== 'all' && t.kind !== kind) return false
        if (walletId !== 'all' && t.walletId !== walletId && t.toWalletId !== walletId) return false
        if (!match) return true
        const cat = t.kind === 'transfer' ? 'Chuyển tiền' : t.categoryId != null ? lookup.categoryById.get(t.categoryId)?.name : ''
        return match(`${t.note} ${cat ?? ''}`, t.amount)
      }),
    )
  }, [monthTx, allTx, kind, walletId, match, lookup.categoryById])

  const { income, expense } = totals(filtered)

  return (
    <>
      <TopBar
        title="Giao dịch"
        right={
          <button type="button" className="icon-btn" aria-label="Tìm và lọc theo ví" aria-expanded={showFilter} onClick={toggleFilter}>
            <Icon name={showFilter ? 'close' : 'search'} />
          </button>
        }
      />
      <main>
        {showFilter && (
          <div className="row-2 filter-row">
            <input
              className="input"
              type="search"
              placeholder="Ghi chú, số tiền…"
              aria-label="Tìm theo ghi chú, danh mục hoặc số tiền, trong mọi tháng"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <select
              className="input"
              aria-label="Lọc theo ví"
              value={walletId}
              onChange={(e) => setWalletId(e.target.value === 'all' ? 'all' : Number(e.target.value))}
            >
              <option value="all">Tất cả ví</option>
              {lookup.wallets.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.icon} {w.name}
                </option>
              ))}
            </select>
          </div>
        )}
        {match ? <p className="search-scope">Kết quả trong mọi tháng</p> : <MonthPicker month={month} onChange={setMonth} />}
        <Segmented label="Lọc theo loại" value={kind} options={KIND_FILTERS} onChange={setKind} />

        <p className="summary-line">
          {filtered.length} giao dịch · Thu{' '}
          <span className={`tabnum ${income > 0 ? 'amt-income' : ''}`}>
            {income > 0 ? '+' : ''}
            {formatVND(income)}
          </span>{' '}
          · Chi{' '}
          <span className="tabnum">
            {expense > 0 ? '−' : ''}
            {formatVND(expense)}
          </span>
        </p>

        <section className="card">
          {match && !allTx ? null : filtered.length === 0 ? (
            <EmptyState icon="🔍" title={match || monthTx.length ? 'Không có giao dịch khớp bộ lọc' : 'Chưa có giao dịch trong tháng'} />
          ) : (
            <TxGroupedList txs={match ? filtered.slice(0, MAX_FOUND) : filtered} lookup={lookup} />
          )}
          {match && filtered.length > MAX_FOUND && <p className="hint center">Đang hiện {MAX_FOUND} giao dịch mới nhất. Gõ thêm chữ để thu hẹp.</p>}
        </section>
      </main>
    </>
  )
}
