import { describe, expect, it } from 'vitest'
import { dayLabel, formatCompact, formatNumber, formatVND, monthLabel, parseAmount, shiftMonth, toISODate } from './format'

// Intl dùng khoảng trắng không ngắt (U+00A0) trước ₫
const norm = (s: string) => s.replace(/\s/g, ' ')

describe('định dạng tiền', () => {
  it('formatVND', () => {
    expect(norm(formatVND(1_250_000))).toBe('1.250.000 ₫')
    expect(norm(formatVND(0))).toBe('0 ₫')
  })
  it('formatNumber', () => {
    expect(formatNumber(1_250_000)).toBe('1.250.000')
  })
  it('formatCompact', () => {
    expect(formatCompact(0)).toBe('0')
    expect(formatCompact(50_000)).toBe('50k')
    expect(formatCompact(1_500_000)).toBe('1,5 tr')
    expect(formatCompact(2_000_000_000)).toBe('2 tỷ')
  })
  it('parseAmount chỉ giữ chữ số', () => {
    expect(parseAmount('1.250.000')).toBe(1_250_000)
    expect(parseAmount('abc')).toBe(0)
    expect(parseAmount('00012')).toBe(12)
    expect(parseAmount('9'.repeat(20))).toBe(9_999_999_999_999)
  })
})

describe('ngày tháng', () => {
  it('toISODate dùng giờ địa phương', () => {
    expect(toISODate(new Date(2026, 0, 5, 23, 59))).toBe('2026-01-05')
  })
  it('shiftMonth qua năm', () => {
    expect(shiftMonth('2026-12', 1)).toBe('2027-01')
    expect(shiftMonth('2026-01', -1)).toBe('2025-12')
    expect(shiftMonth('2026-03', -14)).toBe('2025-01')
  })
  it('monthLabel', () => {
    expect(monthLabel('2026-03')).toBe('Tháng 3/2026')
  })
  it('dayLabel', () => {
    expect(dayLabel('2026-12-23', '2026-12-23')).toBe('Hôm nay')
    expect(dayLabel('2026-12-22', '2026-12-23')).toBe('Hôm qua')
    expect(dayLabel('2027-01-01', '2027-01-01')).toBe('Hôm nay')
    expect(dayLabel('2026-12-31', '2027-01-01')).toBe('Hôm qua')
    expect(dayLabel('2026-12-20', '2026-12-23')).toMatch(/, 20\/12$/)
  })
})
