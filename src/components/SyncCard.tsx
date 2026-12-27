import { useRef, useState, type ChangeEvent } from 'react'
import { db } from '../db'
import { exportBackup, mergeIntoLocal, parseBackup, readSnapshot, shareOrDownload, type BackupFile } from '../lib/backup'
import { getBackupState, markBackedUp } from '../lib/backupReminder'
import { todayISO } from '../lib/format'
import { mergeSnapshots, type MergeGroup, type MergeResult } from '../lib/sync'
import { useUI } from '../ui'
import { Icon } from './Icon'
import { Sheet } from './Sheet'

const GROUP_LABEL: Record<MergeGroup, string> = {
  transactions: 'Giao dịch',
  wallets: 'Ví',
  categories: 'Danh mục',
  budgets: 'Hạn mức',
  bills: 'Chi phí cố định',
  trips: 'Đi chung',
  prefs: 'Cài đặt',
}

const timeLabel = (iso: string) => {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('vi-VN', { dateStyle: 'short', timeStyle: 'short' })
}

/** Đồng bộ thủ công giữa điện thoại và máy tính bằng file */
export function SyncCard() {
  const ui = useUI()
  const fileRef = useRef<HTMLInputElement>(null)
  const [preview, setPreview] = useState<{ file: BackupFile; result: MergeResult } | null>(null)
  const [busy, setBusy] = useState(false)

  async function onSend() {
    const data = await exportBackup()
    const stamp = new Date().toTimeString().slice(0, 5).replace(':', '')
    const res = await shareOrDownload(`so-chi-tieu-dong-bo-${todayISO()}-${stamp}.json`, JSON.stringify(data), 'Dữ liệu Sổ Chi Tiêu')
    // File gửi đi chứa toàn bộ dữ liệu nên cũng là 1 bản sao lưu
    if (res !== 'cancelled') markBackedUp(data.exportedAt)
    if (res === 'downloaded') ui.toast('Đã tải file — gửi file này sang máy kia rồi bấm “Nhận & gộp”')
  }

  async function onPick(e: ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0]
    e.target.value = ''
    if (!f) return
    try {
      const file = parseBackup(await f.text())
      const result = mergeSnapshots(await readSnapshot(), file)
      if (!result.changed) return ui.toast('Không có gì mới — dữ liệu máy này đã có đủ')
      setPreview({ file, result })
    } catch (err) {
      window.alert(`Không đọc được file: ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  async function onConfirm() {
    if (!preview || busy) return
    setBusy(true)
    try {
      // Máy mới chưa ghi gì: sau khi gộp, dữ liệu máy này chính là file đó
      const fresh = getBackupState().lastAt == null && (await db.transactions.count()) === 0
      // Tính lại với dữ liệu mới nhất của máy này rồi ghi (atomic)
      await mergeIntoLocal(preview.file)
      if (fresh) markBackedUp(preview.file.exportedAt)
      setPreview(null)
      ui.toast('Đã gộp. Nhớ gửi ngược lại cho máy kia để 2 máy giống nhau.')
    } catch (err) {
      window.alert(`Không gộp được: ${err instanceof Error ? err.message : String(err)}`)
    } finally {
      setBusy(false)
    }
  }

  const rows = preview
    ? (Object.keys(GROUP_LABEL) as MergeGroup[])
        .map((g) => ({ g, ...preview.result.stats[g] }))
        .filter((r) => r.added || r.updated || r.removed)
    : []

  return (
    <section className="card" aria-labelledby="sync-title">
      <h2 id="sync-title" className="card-title">
        Đồng bộ bằng file
      </h2>
      <p className="hint">Không muốn dùng Google? Gộp dữ liệu giữa điện thoại và máy tính bằng file:</p>
      <details className="fold">
        <summary>Cách làm</summary>
        <ol className="steps hint">
          <li>
            Máy đang có dữ liệu mới: bấm <strong>Gửi dữ liệu</strong> → gửi file qua Zalo, email, Drive…
          </li>
          <li>
            Máy kia: bấm <strong>Nhận &amp; gộp</strong> → chọn file đó.
          </li>
          <li>Làm ngược lại một lần để 2 máy giống nhau.</li>
        </ol>
      </details>
      <div className="stack">
        <button type="button" className="btn btn-primary btn-block" onClick={onSend}>
          <Icon name="share" size={18} /> Gửi dữ liệu sang máy khác
        </button>
        <button type="button" className="btn btn-secondary btn-block" onClick={() => fileRef.current?.click()}>
          <Icon name="upload" size={18} /> Nhận &amp; gộp dữ liệu từ máy khác
        </button>
        <input ref={fileRef} type="file" accept="application/json,.json" hidden onChange={onPick} aria-label="Chọn file dữ liệu để gộp" />
      </div>

      {preview && (
        <Sheet title="Gộp dữ liệu từ máy khác" onClose={() => setPreview(null)}>
          {preview.file.exportedAt && <p className="muted">File tạo lúc {timeLabel(preview.file.exportedAt)}</p>}
          {rows.length > 0 ? (
            <table className="data-table sync-table">
              <caption className="sr-only">Thay đổi trên máy này sau khi gộp</caption>
              <thead>
                <tr>
                  <th scope="col">Máy này sẽ</th>
                  <th scope="col">Thêm</th>
                  <th scope="col">Sửa</th>
                  <th scope="col">Xóa</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.g}>
                    <th scope="row">{GROUP_LABEL[r.g]}</th>
                    <td>{r.added || '–'}</td>
                    <td>{r.updated || '–'}</td>
                    <td>{r.removed || '–'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="hint">Không thay đổi dữ liệu đang thấy, chỉ cập nhật thông tin đồng bộ.</p>
          )}
          <p className="hint">
            Khoản sửa ở cả 2 máy: giữ bản sửa sau cùng. Khoản đã xóa ở máy kia sẽ bị xóa ở máy này (trừ khi vẫn đang được dùng, VD ví còn
            giao dịch).
          </p>
          <div className="form-actions">
            <button type="button" className="btn btn-primary" onClick={onConfirm} disabled={busy}>
              {busy ? 'Đang gộp…' : 'Gộp vào máy này'}
            </button>
          </div>
        </Sheet>
      )}
    </section>
  )
}
