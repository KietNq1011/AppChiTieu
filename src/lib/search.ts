import { fold, readAmount } from './format'

/** Số tiền mà 1 từ khóa có thể chỉ tới: "45k", "45.000", và "45" (hiểu là 45 hoặc 45 nghìn) */
function amountsOf(word: string): number[] {
  const n = readAmount(word)
  if (!n) return []
  return n < 10_000 ? [n, n * 1000] : [n]
}

/**
 * Bộ so khớp giao dịch theo từ khóa: không phân biệt dấu và hoa thường, đủ mọi từ nhưng không cần đúng thứ tự,
 * mỗi từ là chữ (ghi chú, danh mục) hoặc số tiền. null = từ khóa trống.
 */
export function txMatcher(query: string): ((text: string, amount: number) => boolean) | null {
  const q = fold(query).trim()
  if (!q) return null
  const whole = amountsOf(q) // "45 000" gõ có dấu cách
  const words = q.split(/\s+/).map((w) => ({ w, amounts: amountsOf(w) }))
  return (text, amount) => {
    if (whole.includes(amount)) return true
    const t = fold(text)
    return words.every(({ w, amounts }) => t.includes(w) || amounts.includes(amount))
  }
}
