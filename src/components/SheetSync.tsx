import { useEffect, useState, type FormEvent } from 'react'
import { CLIENT_ID_RE, ENV_CLIENT_ID, getClientId, loadGis, setClientId, sheetUrl, type GoogleOAuth2 } from '../lib/google'
import { connect, disconnect, getSheetSyncState, onSheetReceived, relogin, syncNow, useSheetSync, type SheetSyncState } from '../lib/sheetController'
import { useUI } from '../ui'
import { Icon, StatusIcon } from './Icon'

/** Tải sẵn thư viện đăng nhập Google để bấm nút là mở được cửa sổ đăng nhập ngay (không bị chặn popup) */
function useGis(need: boolean) {
  const [oauth2, setOauth2] = useState<GoogleOAuth2 | null>(() => window.google?.accounts?.oauth2 ?? null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    if (!need || oauth2) return
    let alive = true
    loadGis().then(
      (o) => alive && setOauth2(o),
      (e: unknown) => alive && setError(e instanceof Error ? e.message : String(e)),
    )
    return () => {
      alive = false
    }
  }, [need, oauth2])
  return { oauth2, error }
}

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e))

function timeLabel(ms: number) {
  const d = new Date(ms)
  const sameDay = d.toDateString() === new Date().toDateString()
  return sameDay
    ? d.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })
    : d.toLocaleString('vi-VN', { dateStyle: 'short', timeStyle: 'short' })
}

function StatusLine({ s }: { s: SheetSyncState }) {
  if (s.status === 'syncing')
    return (
      <p className="status-line" role="status">
        <Icon name="sync" size={16} /> Đang đồng bộ…
      </p>
    )
  if (s.status === 'needsLogin')
    return (
      <p className="status-line" role="status">
        <StatusIcon level="warn" /> Phiên đăng nhập Google đã hết hạn — đăng nhập lại để đồng bộ
      </p>
    )
  if (s.status === 'error')
    return (
      <p className="status-line" role="status">
        <StatusIcon level="over" /> Chưa đồng bộ được: {s.error}
      </p>
    )
  return (
    <p className="status-line" role="status">
      <StatusIcon level="good" /> {s.lastSyncAt ? `Đã đồng bộ lúc ${timeLabel(s.lastSyncAt)}` : 'Đã bật đồng bộ'}
      {s.dirty && ' · có thay đổi đang chờ gửi'}
    </p>
  )
}

/** Thẻ "Google Drive / Sheet" trong Cài đặt */
export function SheetSyncCard() {
  const ui = useUI()
  const s = useSheetSync()
  const [clientId, setId] = useState(getClientId)
  const [editId, setEditId] = useState(!clientId)
  const secure = window.isSecureContext
  const gis = useGis(secure && !!clientId && !editId)
  const [busy, setBusy] = useState(false)

  /** Báo kết quả sau lượt đồng bộ do bấm nút (lỗi thì đã hiện ở dòng trạng thái) */
  function report(okText: string) {
    const st = getSheetSyncState()
    if (st.status === 'idle') ui.toast(st.lastReceived ? `${okText} — nhận ${st.lastReceived} thay đổi từ Sheet` : okText)
  }

  async function run(fn: (o: GoogleOAuth2) => Promise<void>, okText: string) {
    if (!gis.oauth2 || busy) return
    setBusy(true)
    try {
      await fn(gis.oauth2)
      report(okText)
    } catch (e) {
      ui.toast(errText(e))
    } finally {
      setBusy(false)
    }
  }

  function onDisconnect() {
    if (!window.confirm('Tắt đồng bộ Google Sheet trên máy này?\nDữ liệu trên máy và trên Google Sheet vẫn giữ nguyên.')) return
    disconnect()
    ui.toast('Đã tắt đồng bộ Google Sheet')
  }

  return (
    <section className="card" aria-labelledby="gsync-title">
      <h2 id="gsync-title" className="card-title">
        Lưu trên Google Drive (Google Sheet)
      </h2>

      {!secure ? (
        <p className="hint">
          Cần mở app bằng địa chỉ <strong>https://</strong> (VD bản đưa lên Netlify) hoặc <strong>localhost</strong> thì mới đăng nhập Google
          được. Địa chỉ hiện tại: <code>{location.origin}</code>
        </p>
      ) : editId ? (
        <ClientIdForm
          initial={clientId}
          onSaved={(id) => {
            setId(id)
            setEditId(!id)
          }}
          onCancel={clientId ? () => setEditId(false) : undefined}
        />
      ) : !s.enabled ? (
        <>
          <p className="hint">
            Đăng nhập Gmail để tự đồng bộ: dữ liệu được lưu vào 1 file Google Sheet trên Drive của anh. Mở app trên máy khác, đăng nhập cùng
            Gmail là có dữ liệu.
          </p>
          <details className="fold">
            <summary>Đồng bộ hoạt động thế nào?</summary>
            <ul className="steps hint">
              <li>Tự đồng bộ khi mở app, khi có mạng lại và vài giây sau mỗi lần sửa.</li>
              <li>App chỉ được quyền với file do chính app tạo, không xem được file khác trên Drive.</li>
              <li>Sheet để xem/lọc/in. Sửa trên Sheet sẽ bị app ghi đè — hãy sửa trong app.</li>
            </ul>
          </details>
          <button type="button" className="btn btn-primary btn-block" onClick={() => run(connect, 'Đã bật đồng bộ Google Sheet')} disabled={!gis.oauth2 || busy}>
            {busy ? 'Đang kết nối…' : gis.oauth2 ? 'Đăng nhập Google & bật đồng bộ' : gis.error ? 'Không tải được Google' : 'Đang tải…'}
          </button>
          {gis.error && <p className="form-error">{gis.error}</p>}
          {!ENV_CLIENT_ID && (
            <button type="button" className="link" style={{ marginTop: 8 }} onClick={() => setEditId(true)}>
              Đổi Google Client ID
            </button>
          )}
        </>
      ) : (
        <>
          <StatusLine s={s} />
          <div className="stack">
            {s.status === 'needsLogin' ? (
              <button type="button" className="btn btn-primary btn-block" onClick={() => run(relogin, 'Đã đồng bộ')} disabled={!gis.oauth2 || busy}>
                {busy ? 'Đang đăng nhập…' : 'Đăng nhập Google'}
              </button>
            ) : (
              <button type="button" className="btn btn-primary btn-block" onClick={() => void syncNow().then(() => report('Đã đồng bộ'))} disabled={s.status === 'syncing'}>
                <Icon name="sync" size={18} /> Đồng bộ ngay
              </button>
            )}
            {s.sheetId && (
              <a className="btn btn-secondary btn-block" href={sheetUrl(s.sheetId)} target="_blank" rel="noopener noreferrer">
                <Icon name="external" size={18} /> Mở Google Sheet
              </a>
            )}
            <button type="button" className="btn btn-secondary btn-block" onClick={onDisconnect}>
              Tắt đồng bộ trên máy này
            </button>
          </div>
          <p className="hint" style={{ marginTop: 8 }}>
            Sheet chỉ để xem. Sửa trên Sheet sẽ bị app ghi đè — hãy sửa trong app.
          </p>
        </>
      )}
    </section>
  )
}

function ClientIdForm({ initial, onSaved, onCancel }: { initial: string; onSaved: (id: string) => void; onCancel?: () => void }) {
  const [value, setValue] = useState(initial)
  const [error, setError] = useState('')

  function onSubmit(e: FormEvent) {
    e.preventDefault()
    const id = value.trim()
    if (!CLIENT_ID_RE.test(id)) return setError('Client ID có dạng ….apps.googleusercontent.com')
    setClientId(id)
    onSaved(id)
  }

  return (
    <form onSubmit={onSubmit} noValidate>
      <p className="hint">Làm 1 lần (miễn phí, xem chi tiết trong GOOGLE_SETUP.md):</p>
      <ol className="steps hint">
        <li>Google Cloud Console → tạo project, bật Google Sheets API và Google Drive API.</li>
        <li>
          Tạo OAuth Client ID loại <strong>Web application</strong>, mục <em>Authorized JavaScript origins</em> thêm: <code>{location.origin}</code>
        </li>
        <li>Dán Client ID vào đây.</li>
      </ol>
      <div className="field">
        <label htmlFor="g-client">Google Client ID</label>
        <input
          id="g-client"
          className="input"
          value={value}
          onChange={(e) => {
            setValue(e.target.value)
            setError('')
          }}
          placeholder="123….apps.googleusercontent.com"
          autoComplete="off"
          spellCheck={false}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? 'g-client-err' : undefined}
        />
        {error && (
          <p id="g-client-err" className="form-error">
            {error}
          </p>
        )}
      </div>
      <div className="form-actions">
        {onCancel && (
          <button type="button" className="btn btn-secondary" onClick={onCancel}>
            Hủy
          </button>
        )}
        <button type="submit" className="btn btn-primary">
          Lưu
        </button>
      </div>
    </form>
  )
}

/** Thanh nhắc ở Tổng quan: cần đăng nhập lại / lỗi đồng bộ */
export function SheetSyncBanner() {
  const ui = useUI()
  const s = useSheetSync()
  const needsLogin = s.enabled && s.status === 'needsLogin'
  const gis = useGis(needsLogin && window.isSecureContext)
  const [busy, setBusy] = useState(false)
  if (!s.enabled || (s.status !== 'needsLogin' && s.status !== 'error')) return null

  function onLogin() {
    if (!gis.oauth2 || busy) return
    setBusy(true)
    relogin(gis.oauth2)
      .catch((e: unknown) => ui.toast(errText(e)))
      .finally(() => setBusy(false))
  }

  return needsLogin ? (
    <div className="banner" role="status">
      <span>
        Đăng nhập Google để lấy dữ liệu mới từ Sheet{s.dirty ? ' và gửi thay đổi của máy này lên' : ''}.
      </span>
      <button type="button" className="btn btn-primary btn-sm" onClick={onLogin} disabled={!gis.oauth2 || busy}>
        Đăng nhập
      </button>
    </div>
  ) : (
    <div className="banner banner-warn" role="status">
      <span>Chưa đồng bộ được Google Sheet: {s.error}</span>
      <button type="button" className="btn btn-secondary btn-sm" onClick={() => void syncNow()}>
        Thử lại
      </button>
    </div>
  )
}

/** Hiện thông báo khi có dữ liệu mới từ máy khác */
export function SheetSyncNotifier() {
  const ui = useUI()
  useEffect(() => onSheetReceived((n) => ui.toast(`Đã nhận ${n} thay đổi từ Google Sheet`, { background: true })), [ui])
  return null
}
