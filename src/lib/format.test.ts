import { describe, expect, it } from 'vitest'
import { dayLabel, formatCompact, formatNumber, formatVND, monthLabel, parseAmount, shiftMonth, toISODate, fullDayLabel, monthGrid, WEEKDAYS, fold, readAmount } from './format'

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

describe('lịch chọn ngày', () => {
  it('nhãn đủ thứ, ngày, năm', () => {
    expect(fullDayLabel('2026-12-25', '2026-12-25')).toBe('Hôm nay, 25/12/2026')
    expect(fullDayLabel('2026-12-24', '2026-12-25')).toBe('Hôm qua, 24/12/2026')
    expect(fullDayLabel('2026-12-21', '2026-12-25')).toBe('Thứ Hai, 21/12/2026')
  })

  it('ngày nằm đúng cột thứ, tuần bắt đầu từ thứ Hai', () => {
    const col = (month: string, iso: string) => WEEKDAYS[monthGrid(month).indexOf(iso) % 7]
    expect(col('2026-12', '2026-12-01')).toBe('T3')
    expect(col('2026-12', '2026-12-25')).toBe('T6')
    expect(col('2026-11', '2026-11-01')).toBe('CN') // ngày 1 rơi vào Chủ Nhật
    expect(col('2027-02', '2027-02-01')).toBe('T2') // ngày 1 rơi vào thứ Hai
  })

  it('đủ số ngày, kể cả tháng 2 năm nhuận', () => {
    const days = (month: string) => monthGrid(month).filter(Boolean).length
    expect([days('2026-12'), days('2026-11'), days('2026-02'), days('2028-02')]).toEqual([31, 30, 28, 29])
  })
})

describe('readAmount: số tiền gõ tắt', () => {
  it.each([
    ['50k', 50_000],
    ['50K', 50_000],
    ['50 nghìn', 50_000],
    ['50 ngàn', 50_000],
    ['1,5tr', 1_500_000],
    ['1.5tr', 1_500_000],
    ['1tr5', 1_500_000],
    ['1tr250', 1_250_000],
    ['2 triệu', 2_000_000],
    ['1.250tr', 1_250_000_000],
    ['1,250tr', 1_250_000],
    ['1.250,5tr', 1_250_500_000],
    ['2tỷ', 2_000_000_000],
    ['1,2 tỉ', 1_200_000_000],
    ['50.000đ', 50_000],
    ['50,000 VND', 50_000],
    ['+1.250.000 ₫', 1_250_000],
    ['50 000', 50_000],
    ['', 0],
  ])('%s', (text, amount) => expect(readAmount(text)).toBe(amount))

  it.each(['1,5', '1.5', '50,', '5t', '45000+30000', 'abc', 'k', '1,5tr5', '1.50.00', '99999 tỷ'])('không đoán: %s', (text) => expect(readAmount(text)).toBeNull())
})

describe('fold', () => {
  it('bỏ dấu, chữ thường, đ -> d', () => expect(fold('Phở Bò ĐẶC BIỆT')).toBe('pho bo dac biet'))
  it('dấu dựng sẵn và dấu tổ hợp như nhau', () => expect(fold('Phở'.normalize('NFD'))).toBe(fold('Phở'.normalize('NFC'))))
})
