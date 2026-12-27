import { describe, expect, it } from 'vitest'
import { txMatcher } from './search'

const hit = (query: string, text: string, amount = 45_000) => txMatcher(query)!(text, amount)

describe('txMatcher', () => {
  it('từ khóa trống -> null', () => {
    expect(txMatcher('')).toBeNull()
    expect(txMatcher('   ')).toBeNull()
  })
  it('không phân biệt dấu, hoa thường', () => {
    for (const q of ['phở', 'pho', 'PHO', 'Phở bò', 'an uong']) expect(hit(q, 'Phở bò Ăn uống')).toBe(true)
    expect(hit('bun', 'Phở bò Ăn uống')).toBe(false)
  })
  it('đủ mọi từ, không cần đúng thứ tự', () => {
    expect(hit('khach ca phe', 'Cà phê với khách')).toBe(true)
    expect(hit('ca phe sep', 'Cà phê với khách')).toBe(false)
  })
  it('theo số tiền, nhiều cách gõ', () => {
    for (const q of ['45000', '45.000', '45 000', '45k', '45', '45.000đ']) expect(hit(q, 'Phở')).toBe(true)
    expect(hit('45k', 'Phở', 450_000)).toBe(false)
    expect(hit('1,5tr', 'Nhà', 1_500_000)).toBe(true)
  })
  it('chữ + số tiền cùng lúc', () => {
    expect(hit('pho 45k', 'Phở bò')).toBe(true)
    expect(hit('pho 45k', 'Phở bò', 50_000)).toBe(false)
    expect(hit('t11', 'Internet – T11', 260_000)).toBe(true)
  })
})
