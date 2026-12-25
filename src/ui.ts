import { createContext, useContext } from 'react'
import type { Transaction } from './db'

/** Dữ liệu khởi tạo form giao dịch. Có `id` = sửa, không có = thêm mới. */
export type TxDraft = Partial<Omit<Transaction, 'id'>> & { id?: number }

export interface UIApi {
  openTx(draft?: TxDraft): void
  toast(message: string): void
}

export const UIContext = createContext<UIApi | null>(null)

export function useUI(): UIApi {
  const ui = useContext(UIContext)
  if (!ui) throw new Error('useUI phải nằm trong <UIContext.Provider>')
  return ui
}
