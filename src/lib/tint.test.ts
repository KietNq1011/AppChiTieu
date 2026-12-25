import { describe, expect, it } from 'vitest'
import { categoryTint, TINT_COUNT } from './tint'

describe('categoryTint', () => {
  it('10 danh mục chi mặc định có 10 màu khác nhau', () => {
    const tints = Array.from({ length: 10 }, (_, i) => categoryTint({ id: i + 1, uid: `default:categories:${i + 1}` }))
    expect(new Set(tints).size).toBe(10)
  })
  it('theo uid, không theo id: 2 máy đã đồng bộ ra cùng màu', () => {
    expect(categoryTint({ id: 16, uid: 'abc-123' })).toBe(categoryTint({ id: 40, uid: 'abc-123' }))
  })
  it('luôn nằm trong bảng màu; không có danh mục -> không có màu', () => {
    for (let i = 0; i < 200; i++) {
      const t = categoryTint({ id: i, uid: `uid-${i}-${i * 7}` })!
      expect(Number.isInteger(t) && t >= 0 && t < TINT_COUNT).toBe(true)
    }
    expect(categoryTint({ id: 3 })).toBeTypeOf('number')
    expect(categoryTint(undefined)).toBeUndefined()
  })
})
