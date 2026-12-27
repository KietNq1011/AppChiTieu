import { useMemo, useState } from 'react'
import type { Bill, Transaction } from '../db'
import { BackupBanner } from '../components/BackupReminder'
import { BillRow, BillSheets, type BillSheetState } from '../components/Bills'
import { MonthPicker, TopBar, EmptyState } from '../components/Controls'
import { Icon, StatusIcon } from '../components/Icon'
import { SheetSyncBanner } from '../components/SheetSync'
import { TodayHero } from '../components/TodayHero'
import { TxRow } from '../components/TxList'
import { useAllTransactions, useAllTrips, useBills, useBudgets, useLookup, useSpendableCarryFrom, useToday } from '../hooks'
import { needsAttention, spendable, spendableCarryIn, spendableChained, spendableStatuses } from '../lib/bills'
import { budgetMonth, inMonth, sortNewestFirst, totals, walletBalances } from '../lib/finance'
import { formatSignedVND, formatVND, monthOf } from '../lib/format'
import { useInstallPrompt } from '../lib/install'
import { useTheme } from '../lib/theme'
import { TripCard } from './Group'

const NO_BILLS: Bill[] = []

export function Overview({ month, setMonth }: { month: string; setMonth: (m: string) => void }) {
  const lookup = useLookup()
  const all = useAllTransactions()
  const budgets = useBudgets()
  const openTrips = (useAllTrips() ?? []).filter((b) => !b.trip.closed).sort((a, b) => b.trip.createdAt - a.trip.createdAt)
  const install = useInstallPrompt()
  const [, theme, setTheme] = useTheme()
  const isDark = theme === 'dark'
  const today = useToday()
  const loadedBills = useBills()
  const bills = loadedBills ?? NO_BILLS
  const [billSheet, setBillSheet] = useState<BillSheetState | null>(null)
  const billTxs = useMemo(() => all.filter((t) => t.billId != null), [all])
  const attention = useMemo(() => needsAttention(bills, billTxs, today), [bills, billTxs, today])

  const totalBalance = useMemo(() => {
    const balances = walletBalances(lookup.wallets, all)
    return lookup.wallets.filter((w) => !w.archived).reduce((s, w) => s + (balances.get(w.id) ?? 0), 0)
  }, [lookup.wallets, all])

  const monthTx = useMemo(() => inMonth(all, month), [all, month])
  const { income, expense } = totals(monthTx)
  const net = income - expense
  const recent = sortNewestFirst(monthTx).slice(0, 5)
  const thisMonth = monthOf(today)

  // "Còn tiêu được" chỉ có ý nghĩa khi đã khai báo chi phí cố định (hoặc có số dư kết chuyển)
  const carryFrom = useSpendableCarryFrom()
  const chained = spendableChained(carryFrom, month)
  const [left, now, nowTx] = useMemo(() => {
    const of = (m: string, txs: Transaction[]) => {
      const statuses = spendableStatuses(bills, m, billTxs, today, carryFrom)
      if (!statuses.length && !spendableChained(carryFrom, m)) return null
      return spendable(txs, statuses, m, today, spendableCarryIn(carryFrom, m, all, bills, billTxs, today))
    }
    const viewed = of(month, monthTx)
    if (month === thisMonth) return [viewed, viewed, monthTx] as const
    // Thẻ "Hôm nay" luôn tính theo tháng hiện tại, dù đang xem tháng khác
    const txs = inMonth(all, thisMonth)
    return [viewed, of(thisMonth, txs), txs] as const
  }, [bills, month, thisMonth, billTxs, monthTx, today, carryFrom, all])

  // Hạn mức khả dụng = hạn mức + số dư đầu kỳ (nếu bật kết chuyển)
  const alerts = useMemo(() => {
    const ratio = (spent: number, limit: number) => (limit > 0 ? spent / limit : Infinity)
    return budgets
      .map((b) => ({ b, cat: lookup.categoryById.get(b.categoryId), ...budgetMonth(b, month, all) }))
      .filter((x) => x.cat && !x.cat.archived && x.level !== 'ok')
      .sort((a, b) => ratio(b.spent, b.available) - ratio(a.spent, a.available))
  }, [budgets, all, month, lookup.categoryById])

  return (
    <>
      <TopBar
        title="Sổ Chi Tiêu"
        right={
          <>
            <button
              type="button"
              className="icon-btn"
              aria-label={isDark ? 'Chuyển sang giao diện sáng' : 'Chuyển sang giao diện tối'}
              title={isDark ? 'Giao diện sáng' : 'Giao diện tối'}
              onClick={() => setTheme(isDark ? 'light' : 'dark')}
            >
              <Icon name={isDark ? 'sun' : 'moon'} />
            </button>
            <a className="icon-btn" href="#/cai-dat" aria-label="Cài đặt">
              <Icon name="settings" />
            </a>
          </>
        }
      />
      <main>
        <SheetSyncBanner />
        <BackupBanner />
        {install && (
          <div className="banner">
            <span>Cài ứng dụng vào màn hình chính để dùng offline.</span>
            <button type="button" className="btn btn-primary btn-sm" onClick={install}>
              Cài đặt
            </button>
          </div>
        )}

        <TodayHero
          now={loadedBills && lookup.wallets.length ? now : undefined}
          monthTxs={nowTx}
          today={today}
          balance={totalBalance}
          walletCount={lookup.wallets.filter((w) => !w.archived).length}
        />

        {attention.length > 0 && (
          <section className="card" aria-labelledby="due-title">
            <div className="card-title-row">
              <h2 id="due-title" className="card-title">
                Chi phí cố định cần trả
              </h2>
              <a href="#/co-dinh" className="link">
                Xem
              </a>
            </div>
            <ul className="plain-list">
              {attention.map((s) => (
                <BillRow
                  key={`${s.bill.id}-${s.month}`}
                  s={s}
                  category={lookup.categoryById.get(s.bill.categoryId)}
                  showMonth={s.month !== thisMonth}
                  onOpen={() => setBillSheet({ mode: 'detail', billId: s.bill.id, month: s.month })}
                  onPay={() => setBillSheet({ mode: 'pay', billId: s.bill.id, month: s.month })}
                />
              ))}
            </ul>
          </section>
        )}

        <MonthPicker month={month} onChange={setMonth} />

        <section className="card" aria-label="Thu chi trong tháng">
          <div className="kpi-row">
            <div className="kpi">
              <span className="kpi-label">
                <span className="swatch" style={{ background: 'var(--series-income)' }} aria-hidden="true" /> Thu
              </span>
              <span className={`kpi-value ${income > 0 ? 'amt-income' : ''}`}>
                {income > 0 ? '+' : ''}
                {formatVND(income)}
              </span>
            </div>
            <div className="kpi">
              <span className="kpi-label">
                <span className="swatch" style={{ background: 'var(--series-expense)' }} aria-hidden="true" /> Chi
              </span>
              <span className="kpi-value">
                {expense > 0 ? '−' : ''}
                {formatVND(expense)}
              </span>
            </div>
          </div>
          <div className="kpi-net">
            <span className="kpi-label">Chênh lệch</span>
            <span className={`kpi-value ${net > 0 ? 'amt-income' : ''}`}>
              {net > 0 ? '+' : net < 0 ? '−' : ''}
              {formatVND(Math.abs(net))}
            </span>
          </div>
          {left && (
            <div className="kpi-left">
              <div className="kpi-net">
                <span className="kpi-label">Còn tiêu được</span>
                <span className="kpi-value tabnum">
                  {left.left < 0 ? '−' : ''}
                  {formatVND(Math.abs(left.left))}
                </span>
              </div>
              {chained ? (
                <span className="carry-line">↻ Gồm số dư đầu kỳ {formatSignedVND(left.carryIn)} (kết chuyển từ tháng trước)</span>
              ) : (
                carryFrom === month && <span className="carry-line">↻ Bắt đầu kết chuyển từ tháng này</span>
              )}
              <p className="hint">
                {left.income === 0 ? (
                  'Chưa ghi khoản thu nào trong tháng — ghi lương/thu nhập để tính số còn tiêu được.'
                ) : left.left < 0 ? (
                  <span className="status-line">
                    <StatusIcon level="over" /> Chi (kể cả cố định chưa trả) vượt thu nhập tháng{chained ? ' + số dư đầu kỳ' : ''}
                  </span>
                ) : (
                  `Thu − chi cố định${left.fixedDue > 0 ? ` (gồm ${formatVND(left.fixedDue)} chưa trả)` : ''} − chi linh hoạt`
                )}
              </p>
            </div>
          )}
        </section>

        {alerts.length > 0 && (
          <section className="card" aria-labelledby="alerts-title">
            <div className="card-title-row">
              <h2 id="alerts-title" className="card-title">
                Cảnh báo ngân sách
              </h2>
              <a href="#/ngan-sach" className="link">
                Xem
              </a>
            </div>
            <ul className="plain-list">
              {alerts.map(({ b, cat, spent, available, level }) => (
                <li key={b.categoryId} className="status-line">
                  <StatusIcon level={level as 'warn' | 'over'} />
                  <span>
                    {cat!.icon} {cat!.name}:{' '}
                    {level === 'over'
                      ? `vượt ${formatVND(spent - available)}`
                      : `đã dùng ${Math.round((spent / available) * 100)}%, còn ${formatVND(available - spent)}`}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        )}

        {openTrips.length > 0 && (
          <section aria-labelledby="trips-title">
            <div className="card-title-row section-head">
              <h2 id="trips-title" className="card-title">
                Đang đi chung
              </h2>
              <a href="#/di-chung" className="link">
                Tất cả
              </a>
            </div>
            {openTrips.slice(0, 2).map((b) => (
              <TripCard key={b.trip.id} bundle={b} />
            ))}
          </section>
        )}

        <section className="card" aria-labelledby="recent-title">
          <div className="card-title-row">
            <h2 id="recent-title" className="card-title">
              Giao dịch gần đây
            </h2>
            {monthTx.length > 0 && (
              <a href="#/giao-dich" className="link">
                Xem tất cả
              </a>
            )}
          </div>
          {recent.length === 0 ? (
            <EmptyState icon="🧾" title="Chưa có giao dịch trong tháng">
              Bấm nút + để ghi khoản thu/chi đầu tiên.
            </EmptyState>
          ) : (
            <ul className="tx-list">
              {recent.map((tx) => (
                <TxRow key={tx.id} tx={tx} lookup={lookup} showDate />
              ))}
            </ul>
          )}
        </section>
      </main>
      <BillSheets state={billSheet} onChange={setBillSheet} bills={bills} billTxs={billTxs} today={today} />
    </>
  )
}
