/**
 * Số tiền theo tháng của khoản cố định / hạn mức — hàm thuần, dễ test.
 * `amount` luôn là số mới nhất; số cũ nằm trong `pastAmounts`, mỗi số dùng đến hết tháng `until`.
 * Nhờ vậy đổi số tiền không làm tính lại các tháng đã qua (kết chuyển cộng dồn theo số của từng tháng).
 */
import type { PastAmount } from '../db'
import { shiftMonth } from './format'

export interface HasAmount {
  amount: number
  /** Tăng dần theo `until`. Không có = một số cho mọi tháng. */
  pastAmounts?: PastAmount[]
}

/** Số tiền áp dụng cho tháng `month` */
export function amountAt(item: HasAmount, month: string): number {
  return item.pastAmounts?.find((p) => month <= p.until)?.amount ?? item.amount
}

/** Lần đổi số tiền gần nhất sau tháng `month`; null = không còn đổi nữa */
export function nextAmount(item: HasAmount, month: string): { from: string; amount: number } | null {
  const past = item.pastAmounts ?? []
  const i = past.findIndex((p) => month <= p.until)
  return i < 0 ? null : { from: shiftMonth(past[i].until, 1), amount: past[i + 1]?.amount ?? item.amount }
}

/**
 * Đổi số tiền từ tháng `from` trở đi, các tháng trước giữ nguyên. Không có `from` = áp cho mọi tháng (xóa số cũ).
 * `start` = tháng bắt đầu của khoản: đổi từ tháng đó hoặc sớm hơn cũng là mọi tháng.
 */
export function changeAmount(item: HasAmount, amount: number, from?: string, start?: string): HasAmount {
  if (!from || (start && from <= start)) return { amount }
  const last = shiftMonth(from, -1)
  const all = [...(item.pastAmounts ?? []).filter((p) => p.until < last), { until: last, amount: amountAt(item, last) }]
  const pastAmounts: PastAmount[] = []
  for (const p of all) {
    const prev = pastAmounts[pastAmounts.length - 1]
    if (prev?.amount === p.amount) prev.until = p.until
    else pastAmounts.push({ ...p })
  }
  if (pastAmounts[pastAmounts.length - 1].amount === amount) pastAmounts.pop()
  return pastAmounts.length ? { amount, pastAmounts } : { amount }
}
