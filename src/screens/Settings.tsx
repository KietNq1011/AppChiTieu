import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { EmojiPicker, Segmented, TopBar } from '../components/Controls'
import { Icon } from '../components/Icon'
import { Sheet } from '../components/Sheet'
import { SheetSyncCard } from '../components/SheetSync'
import { SyncCard } from '../components/SyncCard'
import { db, EXPENSE_ICONS, INCOME_ICONS, type Category, type CategoryKind } from '../db'
import { useLookup } from '../hooks'
import { downloadFile, exportBackup, parseBackup, restoreBackup, transactionsToCSV } from '../lib/backup'
import { todayISO } from '../lib/format'
import { isIOS, isStandalone, useInstallPrompt } from '../lib/install'
import { disconnect, getSheetSyncState, syncNow, useSheetSync } from '../lib/sheetController'
import { useTheme, type ThemePref } from '../lib/theme'
import { useUI } from '../ui'

const THEME_OPTIONS: { value: ThemePref; label: string }[] = [
  { value: 'light', label: 'Sáng' },
  { value: 'dark', label: 'Tối' },
  { value: 'system', label: 'Theo máy' },
]

const KIND_OPTIONS: { value: CategoryKind; label: string }[] = [
  { value: 'expense', label: 'Danh mục chi' },
  { value: 'income', label: 'Danh mục thu' },
]

export function Settings() {
  const ui = useUI()
  const { categories, wallets } = useLookup()
  const install = useInstallPrompt()
  const [themePref, , setThemePref] = useTheme()
  const [kind, setKind] = useState<CategoryKind>('expense')
  const [editing, setEditing] = useState<Category | 'new' | null>(null)
  const [persisted, setPersisted] = useState<boolean | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const sheetSync = useSheetSync().enabled

  useEffect(() => {
    navigator.storage?.persisted?.().then(setPersisted, () => setPersisted(null))
  }, [])

  const list = categories.filter((c) => c.kind === kind).sort((a, b) => Number(a.archived) - Number(b.archived))

  async function onExportJSON() {
    const data = await exportBackup()
    downloadFile(`so-chi-tieu-${todayISO()}.json`, JSON.stringify(data, null, 2), 'application/json')
  }

  async function onExportCSV() {
    const [txs, bills] = await Promise.all([db.transactions.toArray(), db.bills.toArray()])
    downloadFile(`giao-dich-${todayISO()}.csv`, transactionsToCSV(txs, categories, wallets, bills), 'text/csv;charset=utf-8')
  }

  async function onImport(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    try {
      const data = parseBackup(await file.text())
      const ok = window.confirm(
        `Khôi phục ${data.transactions.length} giao dịch, ${data.wallets.length} ví từ bản sao lưu?\n\nToàn bộ dữ liệu hiện tại sẽ bị THAY THẾ.` +
          (getSheetSyncState().enabled
            ? '\n\nĐang bật đồng bộ Google Sheet: sau khi khôi phục, dữ liệu trên Sheet sẽ được gộp lại vào máy này (khoản sửa sau cùng được giữ).'
            : ''),
      )
      if (!ok) return
      await restoreBackup(data)
      ui.toast('Đã khôi phục dữ liệu')
      if (getSheetSyncState().enabled) void syncNow()
    } catch (err) {
      window.alert(`Không nhập được: ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  async function onRequestPersist() {
    const granted = (await navigator.storage?.persist?.()) ?? false
    setPersisted(granted)
    ui.toast(granted ? 'Trình duyệt sẽ giữ dữ liệu lâu dài' : 'Trình duyệt chưa cho phép — hãy cài app vào màn hình chính')
  }

  async function onWipe() {
    const synced = getSheetSyncState().enabled
    const msg =
      'XÓA TOÀN BỘ dữ liệu trên máy này (ví, giao dịch, ngân sách, chi phí cố định, chuyến đi chung, danh mục)?\nNên xuất sao lưu trước.' +
      (synced ? '\n\nMáy này sẽ tắt đồng bộ Google Sheet. File Sheet trên Drive vẫn giữ nguyên.' : '')
    if (!window.confirm(msg)) return
    if (!window.confirm('Chắc chắn xóa? Không thể hoàn tác.')) return
    // Tắt đồng bộ trước, nếu không lần mở app sau sẽ lấy lại dữ liệu từ Sheet
    if (synced) disconnect()
    await db.delete()
    location.reload()
  }

  return (
    <>
      <TopBar
        title="Cài đặt"
        left={
          <a className="icon-btn" href="#/" aria-label="Quay lại">
            <Icon name="chevronLeft" />
          </a>
        }
      />
      <main>
        <section className="card" aria-labelledby="theme-title">
          <h2 id="theme-title" className="card-title">
            Giao diện
          </h2>
          <Segmented label="Giao diện" value={themePref} options={THEME_OPTIONS} onChange={setThemePref} />
          {themePref === 'system' && <p className="hint">Tự đổi sáng/tối theo cài đặt của điện thoại.</p>}
        </section>

        <section className="card" aria-labelledby="cat-mgr-title">
          <h2 id="cat-mgr-title" className="card-title">
            Danh mục
          </h2>
          <Segmented label="Loại danh mục" value={kind} options={KIND_OPTIONS} onChange={setKind} />
          <ul className="plain-list" style={{ marginTop: 8 }}>
            {list.map((c) => (
              <li key={c.id}>
                <button type="button" className="list-row" onClick={() => setEditing(c)}>
                  <span className={c.archived ? 'muted' : undefined}>
                    <span aria-hidden="true">{c.icon}</span> {c.name}
                  </span>
                  {c.archived && <span className="muted">đã ẩn</span>}
                  <Icon name="chevronRight" size={18} />
                </button>
              </li>
            ))}
          </ul>
          <button type="button" className="btn btn-secondary btn-block" onClick={() => setEditing('new')}>
            <Icon name="plus" size={18} /> Thêm danh mục
          </button>
        </section>

        <SheetSyncCard />

        <SyncCard />

        <section className="card" aria-labelledby="data-title">
          <h2 id="data-title" className="card-title">
            Dữ liệu
          </h2>
          <p className="hint">
            {sheetSync
              ? 'Dữ liệu nằm trên máy này và được đồng bộ lên Google Sheet. Vẫn nên xuất sao lưu định kỳ.'
              : 'Dữ liệu chỉ nằm trên thiết bị này. Hãy xuất sao lưu định kỳ — xóa dữ liệu trình duyệt hoặc gỡ app sẽ mất hết.'}
          </p>
          <div className="stack">
            <button type="button" className="btn btn-secondary btn-block" onClick={onExportJSON}>
              <Icon name="download" size={18} /> Xuất sao lưu (.json)
            </button>
            <button type="button" className="btn btn-secondary btn-block" onClick={() => fileRef.current?.click()}>
              <Icon name="upload" size={18} /> Khôi phục từ sao lưu
            </button>
            <input ref={fileRef} type="file" accept="application/json,.json" hidden onChange={onImport} />
            <button type="button" className="btn btn-secondary btn-block" onClick={onExportCSV}>
              <Icon name="download" size={18} /> Xuất giao dịch (.csv cho Excel)
            </button>
          </div>
        </section>

        <section className="card" aria-labelledby="app-title">
          <h2 id="app-title" className="card-title">
            Ứng dụng
          </h2>
          {isStandalone() ? (
            <p className="hint">✅ Đang chạy như app đã cài.</p>
          ) : install ? (
            <button type="button" className="btn btn-primary btn-block" onClick={install}>
              Cài vào màn hình chính
            </button>
          ) : isIOS() ? (
            <p className="hint">Trên iPhone: mở bằng Safari → nút Chia sẻ → “Thêm vào MH chính”.</p>
          ) : (
            <p className="hint">Mở menu trình duyệt → “Cài đặt ứng dụng” / “Thêm vào màn hình chính”.</p>
          )}
          <div className="list-row static">
            <span>Lưu trữ lâu dài</span>
            {persisted ? (
              <span className="muted">Đã bật</span>
            ) : (
              <button type="button" className="link" onClick={onRequestPersist}>
                Yêu cầu
              </button>
            )}
          </div>
        </section>

        <section className="card" aria-labelledby="danger-title">
          <h2 id="danger-title" className="card-title">
            Vùng nguy hiểm
          </h2>
          <button type="button" className="btn btn-danger btn-block" onClick={onWipe}>
            Xóa toàn bộ dữ liệu
          </button>
        </section>
        <p className="hint center">Sổ Chi Tiêu v{__APP_VERSION__}</p>
      </main>

      {editing && (
        <CategoryForm category={editing === 'new' ? null : editing} kind={kind} onClose={() => setEditing(null)} />
      )}
    </>
  )
}

function CategoryForm({ category, kind, onClose }: { category: Category | null; kind: CategoryKind; onClose: () => void }) {
  const k = category?.kind ?? kind
  const icons = k === 'expense' ? EXPENSE_ICONS : INCOME_ICONS
  const [name, setName] = useState(category?.name ?? '')
  const [icon, setIcon] = useState(category?.icon ?? icons[0])
  const [archived, setArchived] = useState(category?.archived ?? false)
  const [error, setError] = useState('')

  const txCount = useLiveQuery(
    async () => {
      if (!category) return 0
      const [txs, tripExps, bills] = await Promise.all([
        db.transactions.where('categoryId').equals(category.id).count(),
        db.tripExpenses.filter((e) => e.categoryId === category.id).count(),
        db.bills.filter((b) => b.categoryId === category.id).count(),
      ])
      return txs + tripExps + bills
    },
    [category?.id],
    0,
  )

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    const n = name.trim()
    if (!n) return setError('Nhập tên danh mục')
    if (category) await db.categories.update(category.id, { name: n, icon, archived })
    else await db.categories.add({ name: n, icon, kind: k, archived: false })
    onClose()
  }

  async function onDelete() {
    if (!category || txCount > 0) return
    if (!window.confirm(`Xóa danh mục “${category.name}”?`)) return
    await db.transaction('rw', db.categories, db.budgets, async () => {
      await db.categories.delete(category.id)
      await db.budgets.delete(category.id)
    })
    onClose()
  }

  return (
    <Sheet title={category ? 'Sửa danh mục' : `Thêm danh mục ${k === 'expense' ? 'chi' : 'thu'}`} onClose={onClose}>
      <form onSubmit={onSubmit} noValidate>
        <div className="field">
          <label htmlFor="c-name">Tên</label>
          <input
            id="c-name"
            className="input"
            value={name}
            maxLength={30}
            onChange={(e) => setName(e.target.value)}
            autoFocus={!category}
          />
        </div>
        <div className="field">
          <span className="field-label">Biểu tượng</span>
          <EmojiPicker label="Biểu tượng danh mục" value={icon} options={icons.includes(icon) ? icons : [icon, ...icons]} onChange={setIcon} />
        </div>
        {category && (
          <label className="check-row">
            <input type="checkbox" checked={archived} onChange={(e) => setArchived(e.target.checked)} />
            Ẩn danh mục (không hiện khi thêm giao dịch)
          </label>
        )}
        {category && txCount > 0 && <p className="hint">Có {txCount} giao dịch / khoản cố định dùng danh mục này nên không xóa được — có thể ẩn.</p>}
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <div className="form-actions">
          {category && (
            <button type="button" className="btn btn-danger" onClick={onDelete} disabled={txCount > 0}>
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
