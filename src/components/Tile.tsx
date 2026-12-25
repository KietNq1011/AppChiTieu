import type { Category } from '../db'
import { categoryTint } from '../lib/tint'

/** Ô biểu tượng có màu nền (tint 0–9, bỏ trống = xám) */
export function Tile({ icon, tint, small }: { icon: string; tint?: number; small?: boolean }) {
  return (
    <span className={small ? 'tx-icon tile-sm' : 'tx-icon'} data-tint={tint} aria-hidden="true">
      {icon}
    </span>
  )
}

export function CategoryTile({ category, fallback = '❔', small }: { category: Category | undefined; fallback?: string; small?: boolean }) {
  return <Tile icon={category?.icon ?? fallback} tint={categoryTint(category)} small={small} />
}

/** Lưới chọn danh mục trong các form */
export function CategoryPicker({
  labelledBy,
  options,
  value,
  onChange,
}: {
  labelledBy: string
  options: Category[]
  value: number | undefined
  onChange: (id: number) => void
}) {
  return (
    <div className="cat-grid" role="radiogroup" aria-labelledby={labelledBy}>
      {options.map((c) => (
        <button key={c.id} type="button" role="radio" aria-checked={c.id === value} className="cat-btn" onClick={() => onChange(c.id)}>
          <CategoryTile category={c} />
          <span className="cat-name">{c.name}</span>
        </button>
      ))}
    </div>
  )
}
