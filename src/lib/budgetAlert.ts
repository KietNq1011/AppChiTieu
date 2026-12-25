import { db } from '../db'
import { budgetMonth } from './finance'
import { formatVND, monthOf } from './format'

/**
 * Thông báo khi khoản chi vừa ghi làm danh mục chạm 80% / vượt hạn mức khả dụng của tháng
 * (hạn mức + số dư đầu kỳ nếu bật kết chuyển). null = không cần báo.
 */
export async function budgetAlert(categoryId: number, isoDate: string, categoryName: string): Promise<string | null> {
  const budget = await db.budgets.get(categoryId)
  if (!budget) return null
  const txs = await db.transactions.where('categoryId').equals(categoryId).toArray()
  const { spent, available, level } = budgetMonth(budget, monthOf(isoDate), txs)
  if (level === 'over') return `⛔ ${categoryName}: vượt ngân sách ${formatVND(spent - available)}`
  if (level === 'warn') return `⚠️ ${categoryName}: đã dùng ${Math.round((spent / available) * 100)}% ngân sách tháng`
  return null
}
