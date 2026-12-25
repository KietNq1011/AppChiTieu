import { describe, expect, it } from 'vitest'
import { DEFAULT_THEME, resolveTheme } from './theme'

describe('resolveTheme', () => {
  it('mặc định là giao diện sáng', () => {
    expect(DEFAULT_THEME).toBe('light')
  })
  it('chọn cố định thì bỏ qua cài đặt của máy', () => {
    expect(resolveTheme('light', true)).toBe('light')
    expect(resolveTheme('dark', false)).toBe('dark')
  })
  it('"Theo hệ thống" thì đi theo máy', () => {
    expect(resolveTheme('system', true)).toBe('dark')
    expect(resolveTheme('system', false)).toBe('light')
  })
})
