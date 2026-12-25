import { useMemo, useState } from 'react'
import { EmptyState, MonthPicker, Segmented, TopBar } from '../components/Controls'
import { Icon } from '../components/Icon'
import { TxGroupedList } from '../components/TxList'
import type { TxKind } from '../db'
import { useLookup, useMonthTransactions } from '../hooks'
import { sortNewestFirst, totals } from '../lib/finance'
import { formatVND } from '../lib/format'

type KindFilter = 'all' | TxKind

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

  /** Đóng = bỏ lọc, để không có bộ lọc nào đang chạy mà không nhìn thấy */
  function toggleFilter() {
    setWalletId('all')
    setQuery('')
    setShowFilter((s) => !s)
  }

  const filtered = useMemo(() => {
    const q = query.trim().toLocaleLowerCase('vi')
    return sortNewestFirst(
      monthTx.filter((t) => {
        if (kind !== 'all' && t.kind !== kind) return false
        if (walletId !== 'all' && t.walletId !== walletId && t.toWalletId !== walletId) return false
        if (q) {
          const cat = t.categoryId != null ? lookup.categoryById.get(t.categoryId)?.name : ''
          if (!`${t.note} ${cat ?? ''}`.toLocaleLowerCase('vi').includes(q)) return false
        }
        return true
      }),
    )
  }, [monthTx, kind, walletId, query, lookup.categoryById])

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
        <MonthPicker month={month} onChange={setMonth} />
        <Segmented label="Lọc theo loại" value={kind} options={KIND_FILTERS} onChange={setKind} />
        {showFilter && (
          <div className="row-2 filter-row">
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
            <input
              className="input"
              type="search"
              placeholder="Tìm ghi chú…"
              aria-label="Tìm theo ghi chú hoặc danh mục"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
        )}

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
          {filtered.length === 0 ? (
            <EmptyState icon="🔍" title={monthTx.length ? 'Không có giao dịch khớp bộ lọc' : 'Chưa có giao dịch trong tháng'} />
          ) : (
            <TxGroupedList txs={filtered} lookup={lookup} />
          )}
        </section>
      </main>
    </>
  )
}
