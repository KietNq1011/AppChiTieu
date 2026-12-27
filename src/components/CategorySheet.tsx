import { useMemo } from 'react'
import type { CategoryKind, Transaction } from '../db'
import { useLookup } from '../hooks'
import { sortNewestFirst } from '../lib/finance'
import { formatVND, monthLabel } from '../lib/format'
import { EmptyState } from './Controls'
import { Sheet } from './Sheet'
import { TxGroupedList } from './TxList'

/** Giao dịch của 1 danh mục trong tháng (mở từ Thống kê). Chạm 1 giao dịch để sửa / xóa, đóng form thì quay lại đây. */
export function CategorySheet({
  categoryId,
  kind,
  month,
  monthTxs,
  onClose,
}: {
  categoryId: number
  kind: CategoryKind
  month: string
  monthTxs: Transaction[]
  onClose: () => void
}) {
  const lookup = useLookup()
  const category = lookup.categoryById.get(categoryId)
  // Cùng điều kiện với totalsByCategory -> tổng ở đây luôn bằng số trên thanh
  const txs = useMemo(() => sortNewestFirst(monthTxs.filter((t) => t.kind === kind && t.categoryId === categoryId)), [monthTxs, kind, categoryId])
  const total = txs.reduce((s, t) => s + t.amount, 0)

  return (
    <Sheet title={category ? `${category.icon} ${category.name}` : 'Không rõ danh mục'} onClose={onClose}>
      <p className="cat-sheet-sum">
        <span className="muted">
          {monthLabel(month)} · {txs.length} giao dịch
        </span>
        <strong className="tabnum">{formatVND(total)}</strong>
      </p>
      {txs.length === 0 ? <EmptyState icon="🗒️" title="Không còn giao dịch nào" /> : <TxGroupedList txs={txs} lookup={lookup} oneCategory />}
    </Sheet>
  )
}
