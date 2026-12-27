import { useMemo, useState, type FormEvent, type KeyboardEvent } from 'react'
import { EmptyState, Segmented, TopBar } from '../components/Controls'
import { Icon } from '../components/Icon'
import { Sheet, useDirty } from '../components/Sheet'
import { useAllTrips, type TripBundle } from '../hooks'
import { formatVND, dateRangeLabel } from '../lib/format'
import { computeTrip, isMemberUsed, myBalance, tripDates, tripTotal } from '../lib/split'
import { createTrip, deleteTrip, updateTrip, type MemberEdit } from '../lib/tripStore'
import { useUI } from '../ui'

/** Chuyển giữa Thống kê cá nhân và Đi chung. */
export function StatsTabs({ value }: { value: 'personal' | 'group' }) {
  return (
    <Segmented
      label="Loại thống kê"
      value={value}
      options={[
        { value: 'personal', label: 'Cá nhân' },
        { value: 'group', label: 'Đi chung' },
      ]}
      onChange={(v) => {
        location.hash = v === 'personal' ? '#/thong-ke' : '#/di-chung'
      }}
    />
  )
}

/** Dòng trạng thái "còn nhận về / còn phải trả" của tôi trong 1 chuyến. */
export function MyTripStatus({ bundle }: { bundle: TripBundle }) {
  const { owedToMe, iOwe } = myBalance(computeTrip(bundle.trip, bundle.members, bundle.expenses, bundle.settlements).status)
  if (!bundle.expenses.length) return <span className="muted">Chưa có khoản chi</span>
  if (!owedToMe && !iOwe) return <span className="muted">Đã thanh toán xong ✓</span>
  return (
    <span>
      {owedToMe > 0 && (
        <>
          Còn nhận về <b className="amt-income tabnum">{formatVND(owedToMe)}</b>
        </>
      )}
      {owedToMe > 0 && iOwe > 0 && ' · '}
      {iOwe > 0 && (
        <>
          Còn phải trả <b className="tabnum">{formatVND(iOwe)}</b>
        </>
      )}
    </span>
  )
}

export function TripCard({ bundle }: { bundle: TripBundle }) {
  const { trip, members, expenses } = bundle
  const { from, to } = tripDates(expenses)
  return (
    <a className="card trip-card" href={`#/chuyen-di/${trip.id}`}>
      <div className="trip-card-head">
        <span className="trip-name">🧳 {trip.name}</span>
        {trip.closed && <span className="badge">Đã kết thúc</span>}
      </div>
      <div className="tx-sub">
        {[`${members.length} người`, `${expenses.length} khoản`, dateRangeLabel(from, to)].filter(Boolean).join(' · ')}
      </div>
      <div className="trip-card-foot">
        <MyTripStatus bundle={bundle} />
        <b className="tabnum">{formatVND(tripTotal(expenses))}</b>
      </div>
    </a>
  )
}

export function GroupList() {
  const bundles = useAllTrips()
  const [creating, setCreating] = useState(false)

  const sorted = useMemo(
    () => [...(bundles ?? [])].sort((a, b) => Number(a.trip.closed) - Number(b.trip.closed) || b.trip.createdAt - a.trip.createdAt),
    [bundles],
  )

  return (
    <>
      <TopBar title="Thống kê" />
      <main>
        <StatsTabs value="group" />
        <div style={{ height: 12 }} />
        {bundles && sorted.length === 0 && (
          <section className="card">
            <EmptyState icon="🧳" title="Chưa có chuyến đi chung">
              Tạo chuyến đi, thêm bạn bè, ghi ai trả khoản nào — app tự chia đều, tổng kết ai trả / ai chịu và ghi phần của bạn vào sổ.
            </EmptyState>
            <button type="button" className="btn btn-primary btn-block" onClick={() => setCreating(true)}>
              <Icon name="plus" size={18} /> Tạo chuyến đi
            </button>
          </section>
        )}
        {sorted.map((b) => (
          <TripCard key={b.trip.id} bundle={b} />
        ))}
      </main>
      <button type="button" className="fab" aria-label="Tạo chuyến đi" onClick={() => setCreating(true)}>
        <Icon name="plus" size={28} />
      </button>
      {creating && <TripForm onClose={() => setCreating(false)} />}
    </>
  )
}

interface MemberRow extends MemberEdit {
  key: string
  locked: boolean
}

let keySeq = 0
const newKey = () => `m${++keySeq}`

/** Tạo mới (bundle = undefined) hoặc sửa chuyến đi. */
export function TripForm({ bundle, onClose }: { bundle?: TripBundle; onClose: () => void }) {
  const ui = useUI()
  const isEdit = !!bundle
  const [name, setName] = useState(bundle?.trip.name ?? '')
  const [closed, setClosed] = useState(bundle?.trip.closed ?? false)
  const [members, setMembers] = useState<MemberRow[]>(() =>
    bundle
      ? [...bundle.members]
          .sort((a, b) => Number(b.isMe) - Number(a.isMe) || a.id - b.id)
          .map((m) => ({ key: newKey(), id: m.id, name: m.name, isMe: m.isMe, locked: isMemberUsed(m.id, bundle.expenses, bundle.settlements) }))
      : [{ key: newKey(), name: 'Tôi', isMe: true, locked: true }],
  )
  const [newName, setNewName] = useState('')
  const dirty = useDirty([name, closed, newName, members.map((m) => [m.id, m.name])])
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)

  function addMember() {
    const n = newName.trim()
    if (!n) return
    setMembers((ms) => [...ms, { key: newKey(), name: n, isMe: false, locked: false }])
    setNewName('')
  }

  function onNewKey(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Enter') {
      e.preventDefault()
      addMember()
    }
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    const n = name.trim()
    const list = members.map((m) => ({ ...m, name: m.name.trim() }))
    if (!n) return setError('Nhập tên chuyến đi')
    if (list.some((m) => !m.name)) return setError('Tên thành viên không được để trống')
    if (new Set(list.map((m) => m.name.toLocaleLowerCase('vi'))).size !== list.length) return setError('Tên thành viên bị trùng')
    if (list.length < 2) return setError('Thêm ít nhất 1 người đi cùng')
    setSaving(true)
    try {
      if (bundle) {
        await updateTrip(bundle.trip.id, { name: n, closed }, list)
        onClose()
      } else {
        const me = list.find((m) => m.isMe)!
        const id = await createTrip(n, me.name, list.filter((m) => !m.isMe).map((m) => m.name))
        location.hash = `#/chuyen-di/${id}` // Sheet tự đóng khi đổi trang
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      setSaving(false)
    }
  }

  async function onDelete() {
    if (!bundle) return
    const ok = window.confirm(
      `Xóa chuyến “${bundle.trip.name}”?\n\nCác giao dịch tự động của chuyến này trong sổ cá nhân cũng bị xóa.`,
    )
    if (!ok) return
    setSaving(true)
    await deleteTrip(bundle.trip.id)
    location.hash = '#/di-chung'
    ui.toast('Đã xóa chuyến đi')
  }

  return (
    <Sheet title={isEdit ? 'Sửa chuyến đi' : 'Tạo chuyến đi'} onClose={onClose} dirty={dirty && !saving}>
      <form onSubmit={onSubmit} noValidate>
        <div className="field">
          <label htmlFor="trip-name">Tên chuyến đi</label>
          <input
            id="trip-name"
            className="input"
            value={name}
            maxLength={40}
            placeholder="VD: Đà Lạt cuối tuần"
            onChange={(e) => setName(e.target.value)}
            autoFocus={!isEdit}
          />
        </div>

        <div className="field">
          <span className="field-label">Thành viên ({members.length})</span>
          <ul className="plain-list member-edit-list">
            {members.map((m) => (
              <li key={m.key} className="member-edit-row">
                <span className="avatar" aria-hidden="true">
                  {(m.name.trim()[0] ?? '?').toUpperCase()}
                </span>
                <input
                  className="input"
                  aria-label={m.isMe ? 'Tên của bạn' : 'Tên thành viên'}
                  value={m.name}
                  maxLength={20}
                  onChange={(e) => setMembers((ms) => ms.map((x) => (x.key === m.key ? { ...x, name: e.target.value } : x)))}
                />
                {m.isMe ? (
                  <span className="badge">Bạn</span>
                ) : (
                  <button
                    type="button"
                    className="icon-btn"
                    aria-label={`Xóa ${m.name}`}
                    title={m.locked ? 'Đã có khoản chi, không xóa được' : undefined}
                    disabled={m.locked}
                    onClick={() => setMembers((ms) => ms.filter((x) => x.key !== m.key))}
                  >
                    <Icon name="close" size={18} />
                  </button>
                )}
              </li>
            ))}
          </ul>
          <div className="inline-add">
            <input
              className="input"
              placeholder="Tên người đi cùng"
              aria-label="Tên người đi cùng"
              value={newName}
              maxLength={20}
              enterKeyHint="done"
              onChange={(e) => setNewName(e.target.value)}
              onKeyDown={onNewKey}
            />
            <button type="button" className="btn btn-secondary" onClick={addMember} disabled={!newName.trim()}>
              Thêm
            </button>
          </div>
        </div>

        {isEdit && (
          <label className="check-row">
            <input type="checkbox" checked={closed} onChange={(e) => setClosed(e.target.checked)} />
            Đã kết thúc (ẩn khỏi màn Tổng quan)
          </label>
        )}

        <div className="form-actions">
          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}
          {isEdit && (
            <button type="button" className="btn btn-danger" onClick={onDelete}>
              Xóa
            </button>
          )}
          <button type="submit" className="btn btn-primary" disabled={saving}>
            {isEdit ? 'Lưu' : 'Tạo chuyến đi'}
          </button>
        </div>
      </form>
    </Sheet>
  )
}
