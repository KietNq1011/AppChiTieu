import { createContext, useContext } from 'react'
import type { Transaction } from './db'

/** Dữ liệu khởi tạo form giao dịch. Có `id` = sửa, không có = thêm mới. copiedFrom = ghi lại từ khoản của ngày này. */
export type TxDraft = Partial<Omit<Transaction, 'id'>> & { id?: number; copiedFrom?: string }

export interface ToastOptions {
  /** Nút trên thông báo (VD "Hoàn tác"); thông báo có nút hiện lâu hơn */
  action?: { label: string; run: () => void }
  /** Thông báo không do người dùng vừa bấm: chờ thông báo có nút hiện xong, không chen ngang làm mất nút */
  background?: boolean
}

export interface UIApi {
  openTx(draft?: TxDraft): void
  toast(message: string, options?: ToastOptions): void
}

export const UIContext = createContext<UIApi | null>(null)

export function useUI(): UIApi {
  const ui = useContext(UIContext)
  if (!ui) throw new Error('useUI phải nằm trong <UIContext.Provider>')
  return ui
}
