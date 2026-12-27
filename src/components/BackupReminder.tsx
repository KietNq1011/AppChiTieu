import { useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { useToday } from '../hooks'
import { exportBackup, readSnapshot, shareOrDownload } from '../lib/backup'
import {
  daysSince,
  isBackupDue,
  markBackedUp,
  setRemindEvery,
  SNOOZE_DAYS,
  snoozeBackup,
  unsavedOf,
  useBackupState,
  type RemindEvery,
} from '../lib/backupReminder'
import { fullDayLabel, toISODate, todayISO } from '../lib/format'
import { useSheetSync } from '../lib/sheetController'
import { useUI, type UIApi } from '../ui'
import { Segmented } from './Controls'

/** Xuất file sao lưu (điện thoại: mở bảng chia sẻ, máy tính: tải về) và ghi nhớ lần sao lưu */
export async function backupNow(ui: UIApi): Promise<void> {
  try {
    const data = await exportBackup()
    const res = await shareOrDownload(`so-chi-tieu-${todayISO()}.json`, JSON.stringify(data, null, 2), 'Sao lưu Sổ Chi Tiêu')
    if (res === 'cancelled') return
    markBackedUp(data.exportedAt)
    ui.toast(res === 'shared' ? 'Đã sao lưu' : 'Đã tải file sao lưu. Nên cất thêm 1 bản ngoài máy này (Drive, email…).')
  } catch (err) {
    ui.toast(`Không sao lưu được: ${err instanceof Error ? err.message : String(err)}`)
  }
}

/** undefined = đang tải */
const useUnsaved = (lastAt: number | null) => useLiveQuery(async () => unsavedOf(await readSnapshot(), lastAt), [lastAt])

/** Thanh nhắc ở Tổng quan */
export function BackupBanner() {
  const synced = useSheetSync().enabled
  const { every } = useBackupState()
  return synced || !every ? null : <DueBanner />
}

function DueBanner() {
  const ui = useUI()
  const today = useToday()
  const state = useBackupState()
  const unsaved = useUnsaved(state.lastAt)
  const [busy, setBusy] = useState(false)
  if (!unsaved || !isBackupDue(state, unsaved, today)) return null

  function onLater() {
    snoozeBackup(today)
    ui.toast(`Sẽ nhắc lại sau ${SNOOZE_DAYS} ngày. Đổi lịch nhắc: Cài đặt → Dữ liệu.`)
  }

  return (
    <section className="banner banner-stack" aria-label="Nhắc sao lưu">
      <span>
        💾{' '}
        {state.lastAt == null ? (
          <>
            Chưa ghi nhận lần sao lưu nào cho <strong>{unsaved.items} khoản</strong> trên máy này. Mất máy hoặc xóa app là mất dữ liệu.
          </>
        ) : (
          <>
            Đã <strong>{daysSince(state.lastAt, today)} ngày</strong> chưa sao lưu,{' '}
            {unsaved.items > 0 ? `có ${unsaved.items} khoản mới hoặc vừa sửa.` : 'dữ liệu đã có thay đổi.'}
          </>
        )}
      </span>
      <div className="banner-actions">
        <button type="button" className="btn btn-secondary btn-sm" onClick={onLater}>
          Để sau
        </button>
        <button
          type="button"
          className="btn btn-primary btn-sm"
          disabled={busy}
          onClick={() => {
            setBusy(true)
            void backupNow(ui).finally(() => setBusy(false))
          }}
        >
          Sao lưu ngay
        </button>
      </div>
    </section>
  )
}

const EVERY_OPTIONS: { value: string; label: string }[] = [
  { value: '7', label: 'Mỗi tuần' },
  { value: '30', label: 'Mỗi tháng' },
  { value: '0', label: 'Tắt' },
]

/** Trong Cài đặt → Dữ liệu: lần sao lưu gần nhất + lịch nhắc */
export function BackupSettings() {
  const today = useToday()
  const synced = useSheetSync().enabled
  const state = useBackupState()
  const unsaved = useUnsaved(state.lastAt)
  return (
    <div className="backup-info">
      <p>
        Sao lưu gần nhất: <strong>{state.lastAt == null ? 'chưa ghi nhận' : fullDayLabel(toISODate(new Date(state.lastAt)), today)}</strong>
        {unsaved && <span className="muted"> · {unsaved.items > 0 ? `${unsaved.items} khoản chưa sao lưu` : unsaved.changed ? 'có thay đổi chưa sao lưu' : 'không có gì mới'}</span>}
      </p>
      {synced ? (
        <p className="hint">Đang đồng bộ Google Sheet nên app không nhắc sao lưu.</p>
      ) : (
        <>
          <span className="field-label">Nhắc sao lưu</span>
          <Segmented label="Nhắc sao lưu" value={String(state.every)} options={EVERY_OPTIONS} onChange={(v) => setRemindEvery(Number(v) as RemindEvery)} />
          <p className="hint">Nhắc ở Tổng quan khi mở app, chỉ khi có thay đổi chưa sao lưu.</p>
        </>
      )}
    </div>
  )
}
