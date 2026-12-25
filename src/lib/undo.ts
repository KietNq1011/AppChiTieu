import { db, type Transaction } from '../db'
import type { UIApi } from '../ui'

/** Xóa giao dịch, trả về bản ghi đầy đủ (kể cả uid) để hoàn tác. Khoản không còn thì bỏ qua. */
export function deleteTransactions(ids: number[]): Promise<Transaction[]> {
  return db.transaction('rw', db.transactions, async () => {
    const found = (await db.transactions.bulkGet(ids)).filter((t) => t !== undefined)
    await db.transactions.bulkDelete(found.map((t) => t.id))
    return found
  })
}

/**
 * Đưa giao dịch vừa xóa trở lại. Giữ uid cũ và đặt updatedAt mới hơn dấu xóa: nếu lệnh xóa đã đồng bộ
 * sang Google Sheet / máy khác thì lần gộp sau vẫn giữ giao dịch này.
 */
export function restoreTransactions(txs: Transaction[]): Promise<void> {
  return db.transaction('rw', [db.transactions, db.tombstones, db.wallets, db.categories], async () => {
    const wallets = new Set(await db.wallets.toCollection().primaryKeys())
    const categories = new Set(await db.categories.toCollection().primaryKeys())
    const uids = new Set(txs.map((t) => t.uid))
    const present = new Set((await db.transactions.filter((t) => uids.has(t.uid)).toArray()).map((t) => t.uid))
    for (const t of txs) {
      if (present.has(t.uid)) continue // máy khác đã đưa trở lại qua đồng bộ
      if (!wallets.has(t.walletId) || (t.toWalletId != null && !wallets.has(t.toWalletId))) throw new Error('ví của giao dịch đã bị xóa')
      if (t.categoryId != null && !categories.has(t.categoryId)) throw new Error('danh mục của giao dịch đã bị xóa')
      const key = `transactions:${t.uid}`
      const deletedAt = (await db.tombstones.get(key))?.deletedAt ?? 0
      const { id, ...rest } = t
      const data = { ...rest, updatedAt: Math.max(Date.now(), deletedAt + 1) }
      // Trong lúc chờ, đồng bộ có thể đã nhận khoản mới và dùng mất id này -> lấy id khác
      await db.transactions.add((await db.transactions.get(id)) ? data : { ...data, id })
      await db.tombstones.delete(key)
    }
  })
}

/** Thông báo "đã xóa" kèm nút Hoàn tác */
export function toastDeleted(ui: UIApi, message: string, deleted: Transaction[]): void {
  if (!deleted.length) return ui.toast(message)
  const undo = async () => {
    try {
      await restoreTransactions(deleted)
      ui.toast(deleted.length > 1 ? `Đã khôi phục ${deleted.length} giao dịch` : 'Đã khôi phục giao dịch')
    } catch (err) {
      ui.toast(`Không hoàn tác được: ${err instanceof Error ? err.message : String(err)}`)
    }
  }
  ui.toast(message, { action: { label: 'Hoàn tác', run: () => void undo() } })
}
