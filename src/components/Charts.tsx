import { useLayoutEffect, useRef, useState } from 'react'
import type { Category } from '../db'
import { niceScale, type CategoryTotal, type MonthPoint } from '../lib/finance'
import { formatCompact, formatVND, monthLabel, shortMonthLabel } from '../lib/format'
import { Icon } from './Icon'
import { CategoryTile } from './Tile'

/* Màu series lấy từ CSS vars (--series-income / --series-expense), có bản sáng & tối riêng. */

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null)
  const [width, setWidth] = useState(320)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    setWidth(el.clientWidth)
    const ro = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return [ref, width] as const
}

/** Cột bo tròn 4px ở đầu dữ liệu, chân cột bám đường đáy. */
function barPath(x: number, base: number, h: number, w: number): string {
  if (h <= 0 || w <= 0) return ''
  const r = Math.min(4, w / 2, h)
  const top = base - h
  return `M${x},${base}V${top + r}A${r},${r} 0 0 1 ${x + r},${top}H${x + w - r}A${r},${r} 0 0 1 ${x + w},${top + r}V${base}Z`
}

export function Legend({ items }: { items: { label: string; color: string }[] }) {
  return (
    <ul className="legend">
      {items.map((i) => (
        <li key={i.label}>
          <span className="swatch" style={{ background: i.color }} aria-hidden="true" />
          {i.label}
        </li>
      ))}
    </ul>
  )
}

/** Cột nhóm Thu/Chi theo tháng. Chạm/hover vào một tháng để xem số liệu ở ô chi tiết bên dưới. */
export function TrendChart({ data, selectedMonth }: { data: MonthPoint[]; selectedMonth: string }) {
  const [ref, width] = useWidth<HTMLDivElement>()
  const [picked, setPicked] = useState<number | null>(null)
  const active = picked ?? Math.max(0, data.findIndex((d) => d.month === selectedMonth))

  const height = 200
  const m = { top: 12, right: 4, bottom: 26, left: 44 }
  const plotW = Math.max(0, width - m.left - m.right)
  const plotH = height - m.top - m.bottom
  const base = m.top + plotH
  const { max, ticks } = niceScale(Math.max(0, ...data.flatMap((d) => [d.income, d.expense])), 4)
  const band = plotW / data.length
  const barW = Math.max(4, Math.min(20, (band * 0.62 - 2) / 2))
  const h = (v: number) => (v / max) * plotH

  const p = data[active]
  const net = p ? p.income - p.expense : 0

  return (
    <div className="chart" ref={ref} onPointerLeave={(e) => e.pointerType === 'mouse' && setPicked(null)}>
      <svg width={width} height={height} role="img" aria-label="Biểu đồ cột thu và chi 6 tháng gần nhất">
        {ticks.map((t) => (
          <g key={t}>
            <line x1={m.left} x2={width - m.right} y1={base - h(t)} y2={base - h(t)} className={t === 0 ? 'axis-line' : 'grid-line'} />
            <text x={m.left - 6} y={base - h(t)} dy="0.32em" textAnchor="end" className="axis-text">
              {formatCompact(t)}
            </text>
          </g>
        ))}
        {data.map((d, i) => {
          const cx = m.left + band * (i + 0.5)
          const isSel = d.month === selectedMonth
          return (
            <g key={d.month}>
              {active === i && <rect x={cx - band / 2} y={m.top} width={band} height={plotH} className="hover-band" />}
              <path d={barPath(cx - 1 - barW, base, h(d.income), barW)} fill="var(--series-income)" />
              <path d={barPath(cx + 1, base, h(d.expense), barW)} fill="var(--series-expense)" />
              <text x={cx} y={height - 8} textAnchor="middle" className={isSel ? 'axis-text axis-text-strong' : 'axis-text'}>
                {shortMonthLabel(d.month)}
              </text>
              {/* Vùng chạm rộng hơn cột */}
              <rect
                x={cx - band / 2}
                y={0}
                width={band}
                height={height}
                fill="transparent"
                tabIndex={0}
                role="button"
                aria-label={`${monthLabel(d.month)}: thu ${formatVND(d.income)}, chi ${formatVND(d.expense)}`}
                onPointerEnter={(e) => e.pointerType === 'mouse' && setPicked(i)}
                onClick={() => setPicked(i)}
                onFocus={() => setPicked(i)}
              />
            </g>
          )
        })}
      </svg>
      {p && (
        <div className="readout" role="status" aria-live="polite">
          <strong className="readout-title">{monthLabel(p.month)}</strong>
          <span>
            <span className="swatch" style={{ background: 'var(--series-income)' }} aria-hidden="true" /> Thu{' '}
            <b className="tabnum">{formatVND(p.income)}</b>
          </span>
          <span>
            <span className="swatch" style={{ background: 'var(--series-expense)' }} aria-hidden="true" /> Chi{' '}
            <b className="tabnum">{formatVND(p.expense)}</b>
          </span>
          <span className="readout-net muted">
            Chênh lệch{' '}
            <span className="tabnum">
              {net >= 0 ? '+' : '−'}
              {formatVND(Math.abs(net))}
            </span>
          </span>
        </div>
      )}
    </div>
  )
}

export function TrendTable({ data }: { data: MonthPoint[] }) {
  return (
    <table className="data-table">
      <thead>
        <tr>
          <th scope="col">Tháng</th>
          <th scope="col">Thu</th>
          <th scope="col">Chi</th>
          <th scope="col">Chênh lệch</th>
        </tr>
      </thead>
      <tbody>
        {data.map((d) => (
          <tr key={d.month}>
            <th scope="row">{monthLabel(d.month)}</th>
            <td>{formatVND(d.income)}</td>
            <td>{formatVND(d.expense)}</td>
            <td>{formatVND(d.income - d.expense)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

/** Thanh ngang xếp hạng, 1 màu; tên + số tiền + % ghi trực tiếp. Có onPick thì chạm vào dòng để xem chi tiết. */
export function CategoryBars({
  rows,
  categoryById,
  color,
  onPick,
}: {
  rows: CategoryTotal[]
  categoryById: Map<number, Category>
  color: string
  onPick?: (categoryId: number) => void
}) {
  const sum = rows.reduce((s, r) => s + r.total, 0)
  const max = rows[0]?.total ?? 0
  return (
    <ul className="rank-list">
      {rows.map((r) => {
        const c = categoryById.get(r.categoryId)
        const pct = sum ? (r.total / sum) * 100 : 0
        const body = (
          <>
            <CategoryTile category={c} small />
            <span className="tile-body">
              <span className="rank-head">
                <span className="rank-name">{c?.name ?? 'Không rõ'}</span>
                <span className="rank-value tabnum">
                  {formatVND(r.total)} <span className="muted">· {pct < 1 ? '<1' : Math.round(pct)}%</span>
                </span>
              </span>
              <span className="track" aria-hidden="true">
                <span className="fill" style={{ width: `${max ? (r.total / max) * 100 : 0}%`, background: color }} />
              </span>
            </span>
          </>
        )
        return onPick ? (
          <li key={r.categoryId}>
            <button type="button" className="tile-row rank-btn" aria-haspopup="dialog" onClick={() => onPick(r.categoryId)}>
              {body}
              <Icon name="chevronRight" size={18} />
            </button>
          </li>
        ) : (
          <li key={r.categoryId} className="tile-row">
            {body}
          </li>
        )
      })}
    </ul>
  )
}
