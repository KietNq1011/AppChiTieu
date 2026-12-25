import type { Category, WalletType } from '../db'

/** Số màu nền biểu tượng trong styles.css (--tint-0 … --tint-9) */
export const TINT_COUNT = 10

/**
 * Màu nền của biểu tượng danh mục. Tính từ uid (giống nhau trên mọi máy đã đồng bộ) nên không phải
 * lưu thêm dữ liệu. Màu chỉ để nhìn nhanh: luôn đi kèm biểu tượng + tên.
 */
export function categoryTint(c: Pick<Category, 'id' | 'uid'> | undefined): number | undefined {
  if (!c) return undefined
  const key = c.uid ?? `id:${c.id}`
  const def = /^default:categories:(\d+)$/.exec(key)
  if (def) return (Number(def[1]) - 1) % TINT_COUNT
  let h = 0
  for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) >>> 0
  return h % TINT_COUNT
}

export const WALLET_TINT: Record<WalletType, number> = { cash: 4, bank: 1, card: 5, ewallet: 2, saving: 8 }
