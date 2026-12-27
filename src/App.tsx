import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Icon, type IconName } from './components/Icon'
import { SheetSyncNotifier } from './components/SheetSync'
import { TransactionForm } from './components/TransactionForm'
import { useToday } from './hooks'
import { monthOf } from './lib/format'
import { Budgets } from './screens/Budgets'
import { GroupList } from './screens/Group'
import { Overview } from './screens/Overview'
import { Settings } from './screens/Settings'
import { Stats } from './screens/Stats'
import { Transactions } from './screens/Transactions'
import { TripDetail, TripTxNotice } from './screens/Trip'
import { Wallets } from './screens/Wallets'
import { UIContext, type ToastOptions, type TxDraft, type UIApi } from './ui'

const TABS: { path: string; label: string; icon: IconName }[] = [
  { path: '/', label: 'Tổng quan', icon: 'home' },
  { path: '/giao-dich', label: 'Giao dịch', icon: 'list' },
  { path: '/thong-ke', label: 'Thống kê', icon: 'chart' },
  { path: '/ngan-sach', label: 'Ngân sách', icon: 'budget' },
]
const ROUTES = new Set([...TABS.map((t) => t.path), '/vi', '/cai-dat', '/di-chung', '/co-dinh'])
const TRIP_ROUTE = /^\/chuyen-di\/(\d+)$/
/** Màn có nút + "Thêm giao dịch" chung (màn Đi chung, Cố định có nút + riêng). Nút + luôn nằm giữa thanh điều hướng. */
const GLOBAL_FAB = new Set([...TABS.map((t) => t.path), '/vi', '/cai-dat'])

/** Router tối giản bằng hash (#/...) — chạy được trên mọi static host, không cần cấu hình server. */
function useHashRoute(): string {
  const read = () => {
    const p = location.hash.slice(1) || '/'
    return ROUTES.has(p) || TRIP_ROUTE.test(p) ? p : '/'
  }
  const [route, setRoute] = useState(read)
  useEffect(() => {
    const onChange = () => setRoute(read())
    window.addEventListener('hashchange', onChange)
    return () => window.removeEventListener('hashchange', onChange)
  }, [])
  return route
}

interface ToastData {
  id: number
  text: string
  action?: ToastOptions['action']
  /** Thông báo nền đang chờ */
  next?: ToastData
}
let toastSeq = 0

function Toast({ text, action, onDone }: { text: string; action?: ToastOptions['action']; onDone: () => void }) {
  const hasAction = !!action
  useEffect(() => {
    const t = setTimeout(onDone, hasAction ? 8000 : 3500)
    return () => clearTimeout(t)
  }, [onDone, hasAction])
  if (!action)
    return (
      <div className="toast" role="status" aria-live="polite" onClick={onDone}>
        {text}
      </div>
    )
  // Có nút: chạm trượt ra ngoài nút không làm mất thông báo
  return (
    <div className="toast toast-with-action" role="status" aria-live="polite">
      <span>{text}</span>
      <button
        type="button"
        className="toast-action"
        onClick={() => {
          onDone()
          action.run()
        }}
      >
        {action.label}
      </button>
    </div>
  )
}

export default function App() {
  const route = useHashRoute()
  const thisMonth = monthOf(useToday())
  const [month, setMonth] = useState(thisMonth)
  const lastThisMonth = useRef(thisMonth)
  // Sang tháng mới khi app vẫn mở: nếu đang xem tháng hiện tại thì chuyển theo
  useEffect(() => {
    const prev = lastThisMonth.current
    if (prev === thisMonth) return
    lastThisMonth.current = thisMonth
    setMonth((m) => (m === prev ? thisMonth : m))
  }, [thisMonth])
  const [txDraft, setTxDraft] = useState<TxDraft | null>(null)
  const [toast, setToast] = useState<ToastData | null>(null)

  const ui = useMemo<UIApi>(
    () => ({
      openTx: (draft = {}) => setTxDraft(draft),
      toast: (text, { action, background } = {}) => {
        const t: ToastData = { id: ++toastSeq, text, action }
        setToast((cur) => (background && cur?.action ? { ...cur, next: t } : t))
      },
    }),
    [],
  )
  const closeTx = useCallback(() => setTxDraft(null), [])
  const viewMonth = useCallback((m: string) => {
    setMonth(m)
    location.hash = '#/giao-dich'
  }, [])
  const clearToast = useCallback(() => setToast((cur) => cur?.next ?? null), [])

  useEffect(() => {
    window.scrollTo(0, 0)
  }, [route])

  const tripMatch = TRIP_ROUTE.exec(route)
  // Đi chung nằm trong mục Thống kê, Cố định trong mục Ngân sách, Ví mở từ Tổng quan
  const navRoute = tripMatch || route === '/di-chung' ? '/thong-ke' : route === '/co-dinh' ? '/ngan-sach' : route === '/vi' ? '/' : route

  let screen
  switch (tripMatch ? '/chuyen-di' : route) {
    case '/chuyen-di':
      screen = <TripDetail key={tripMatch![1]} tripId={Number(tripMatch![1])} />
      break
    case '/di-chung':
      screen = <GroupList />
      break
    case '/giao-dich':
      screen = <Transactions month={month} setMonth={setMonth} />
      break
    case '/thong-ke':
      screen = <Stats month={month} setMonth={setMonth} />
      break
    case '/ngan-sach':
      screen = <Budgets month={month} setMonth={setMonth} tab="limits" />
      break
    case '/co-dinh':
      screen = <Budgets month={month} setMonth={setMonth} tab="fixed" />
      break
    case '/vi':
      screen = <Wallets />
      break
    case '/cai-dat':
      screen = <Settings />
      break
    default:
      screen = <Overview month={month} setMonth={setMonth} />
  }

  return (
    <UIContext.Provider value={ui}>
      <div className="app">{screen}</div>

      {GLOBAL_FAB.has(route) && (
        <button type="button" className="fab" aria-label="Thêm giao dịch" onClick={() => ui.openTx()}>
          <Icon name="plus" size={28} />
        </button>
      )}

      <nav className="bottom-nav" aria-label="Điều hướng chính">
        <div className="bottom-nav-inner">
          {TABS.map((t, i) => (
            <Fragment key={t.path}>
              {i === TABS.length / 2 && <span className="nav-gap" aria-hidden="true" />}
              <a href={`#${t.path}`} className="nav-item" aria-current={navRoute === t.path ? 'page' : undefined}>
                <Icon name={t.icon} size={22} />
                <span>{t.label}</span>
              </a>
            </Fragment>
          ))}
        </div>
      </nav>

      {txDraft &&
        (txDraft.tripId != null ? (
          <TripTxNotice draft={txDraft} onClose={closeTx} />
        ) : (
          <TransactionForm key={`tx-${txDraft.id ?? 'new'}`} draft={txDraft} onClose={closeTx} month={month} onViewMonth={viewMonth} />
        ))}
      {toast && <Toast key={toast.id} text={toast.text} action={toast.action} onDone={clearToast} />}
      <SheetSyncNotifier />
    </UIContext.Provider>
  )
}
