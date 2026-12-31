import { describe, expect, it } from 'vitest'
import { convert, convertAll, copyNumber, formatNumber, type KindId, KINDS, kindOf, parseNumber, unitOf } from './logic'

function conv(kind: KindId, value: number, from: string, to: string): number {
  const k = kindOf(kind)
  return convert(value, unitOf(k, from), unitOf(k, to))
}

describe('定義値', () => {
  it.each<[KindId, number, string, string, number]>([
    ['length', 33, 'shaku', 'm', 10],
    ['length', 1, 'shaku', 'cm', 30.303030303030303],
    ['length', 1, 'ken', 'shaku', 6],
    ['length', 1, 'cho', 'ken', 60],
    ['length', 1, 'ri', 'cho', 36],
    ['length', 1, 'ri', 'm', 3927.2727272727275],
    ['length', 1, 'kujira', 'shaku', 1.25],
    ['length', 1, 'shaku', 'sun', 10],
    ['length', 1, 'sun', 'bu', 10],
    ['length', 1, 'in', 'cm', 2.54],
    ['length', 1, 'ft', 'in', 12],
    ['length', 1, 'yd', 'ft', 3],
    ['length', 1, 'mi', 'yd', 1760],
    ['length', 1, 'nmi', 'm', 1852],
    ['area', 121, 'tsubo', 'm2', 400],
    ['area', 1, 'tsubo', 'sqshaku', 36],
    ['area', 1, 'se', 'tsubo', 30],
    ['area', 1, 'tan', 'tsubo', 300],
    ['area', 1, 'choarea', 'tan', 10],
    ['area', 1, 'jo-edo', 'm2', 1.76 * 0.88],
    ['area', 1, 'jo-kyo', 'm2', 1.91 * 0.955],
    ['area', 1, 'jo-chukyo', 'm2', 1.82 * 0.91],
    ['area', 1, 'jo-danchi', 'm2', 1.7 * 0.85],
    ['area', 1, 'jo-ad', 'm2', 1.62],
    ['area', 1, 'sqft', 'sqin', 144],
    ['area', 1, 'sqyd', 'sqft', 9],
    ['area', 1, 'acre', 'sqyd', 4840],
    ['area', 1, 'sqmi', 'acre', 640],
    ['weight', 1, 'kan', 'kg', 3.75],
    ['weight', 1, 'kan', 'monme', 1000],
    ['weight', 1, 'kin', 'monme', 160],
    ['weight', 1, 'ryo', 'monme', 10],
    ['weight', 1, 'lb', 'g', 453.59237],
    ['weight', 1, 'lb', 'oz', 16],
    ['weight', 1, 'st', 'lb', 14],
    ['weight', 1, 'ton-us', 'lb', 2000],
    ['weight', 1, 'ton-uk', 'lb', 2240],
    ['weight', 1, 'ct', 'mg', 200],
    ['weight', 1, 'ozt', 'g', 31.1034768],
    ['volume', 1331, 'sho', 'l', 2401],
    ['volume', 1, 'sho', 'go', 10],
    ['volume', 1, 'go', 'shakuv', 10],
    ['volume', 1, 'to', 'sho', 10],
    ['volume', 1, 'koku', 'to', 10],
    ['volume', 1, 'go', 'ml', 180.39068369646882],
    ['volume', 1, 'tbsp', 'tsp', 3],
    ['volume', 1, 'usgal', 'uspt', 8],
    ['volume', 1, 'usgal', 'floz', 128],
    ['volume', 1, 'uspt', 'uscup', 2],
    ['volume', 1, 'ukgal', 'ukpt', 8],
    ['volume', 1, 'bbl', 'usgal', 42],
    ['speed', 36, 'kmh', 'ms', 10],
    ['speed', 1, 'ms', 'mmin', 60],
    ['speed', 1, 'mph', 'kmh', 1.609344],
    ['speed', 1, 'kt', 'kmh', 1.852],
    ['data', 1, 'b', 'bit', 8],
    ['data', 1, 'gib', 'b', 1073741824],
    ['data', 1, 'tb', 'gb', 1000],
    ['data', 1, 'gbit', 'mb', 125],
    ['time', 1, 'week', 'h', 168],
    ['time', 1, 'year', 'day', 365.2425],
    ['time', 1, 'year', 'month', 12],
    ['pressure', 1, 'atm', 'mmhg', 760],
    ['pressure', 1, 'atm', 'hpa', 1013.25],
    ['pressure', 1, 'psi', 'pa', 6894.757293168361],
    ['pressure', 1, 'kgfcm2', 'mmh2o', 10000],
    ['energy', 1, 'kcal', 'kj', 4.184],
    ['energy', 1, 'kwh', 'mj', 3.6],
    ['energy', 1, 'btu', 'j', 1055.05585262],
  ])('%s: %d %s → %s', (kind, value, from, to, want) => {
    expect(Math.abs(conv(kind, value, from, to) / want - 1)).toBeLessThan(1e-14)
  })

  it('どの単位どうしでも、行って戻ると元の値になる', () => {
    for (const k of KINDS) {
      const units = k.groups.flatMap((g) => g.units)
      expect(new Set(units.map((x) => x.id)).size).toBe(units.length)
      expect(units.some((x) => x.id === k.initial.unit)).toBe(true)
      for (const a of units) for (const b of units) expect(convert(convert(300, a, b), b, a)).toBeCloseTo(300, 8)
    }
  })
})

describe('温度', () => {
  it('0の位置が違う単位', () => {
    expect(conv('temperature', 0, 'c', 'f')).toBeCloseTo(32, 10)
    expect(conv('temperature', 100, 'c', 'f')).toBeCloseTo(212, 10)
    expect(conv('temperature', -40, 'c', 'f')).toBeCloseTo(-40, 10)
    expect(conv('temperature', 98.6, 'f', 'c')).toBeCloseTo(37, 10)
    expect(conv('temperature', 0, 'k', 'c')).toBeCloseTo(-273.15, 10)
    const shown = convertAll(32, kindOf('temperature'), 'f')[0]!.rows.map((r) => formatNumber(r.value))
    expect(shown).toEqual(['0', '32', '273.15'])
  })
  it('絶対零度ちょうどは通し、それより下は断る', () => {
    expect(conv('temperature', -273.15, 'c', 'k')).toBeCloseTo(0, 10)
    expect(conv('temperature', -459.67, 'f', 'k')).toBeCloseTo(0, 10)
    expect(() => conv('temperature', -273.16, 'c', 'k')).toThrow('絶対零度')
    expect(() => convertAll(-1, kindOf('temperature'), 'k')).toThrow('絶対零度')
  })
})

describe('数の読み書き', () => {
  it('読む', () => {
    expect(['1,234.5', '１２．５', '1.5e3', '－40', '−40', '.5', '5.', '+3', ' 7 ', '1,234,567'].map(parseNumber)).toEqual([1234.5, 12.5, 1500, -40, -40, 0.5, 5, 3, 7, 1234567])
    expect(parseNumber('  ')).toBeNull()
  })
  it.each(['abc', '1.2.3', '12,34', '1/2', '-', '.', '5cm', '1e999', 'Infinity', '0x10'])('読めない: %s', (s) => {
    expect(() => parseNumber(s)).toThrow()
  })
  it('コピーする値は、表計算でも数として読める形にする', () => {
    const list = [-40, 1234567.891, 1e15, 1.5e-7, 2.6114474e24, 0.1 + 0.2, 0]
    expect(list.map(copyNumber)).toEqual(['-40', '1234567.9', '1000000000000000', '1.5e-7', '2.6114474e+24', '0.3', '0'])
    for (const n of list) expect(Number(copyNumber(n))).toBeCloseTo(parseNumber(copyNumber(n))!, 10)
  })
  it('書く', () => {
    expect([0, 1234567.891, 0.1 + 0.2, 1 / 3, -40, 1e14, 1e15, 1.5e-7, 0.000001, 123456789].map((n) => formatNumber(n))).toEqual([
      '0', '1,234,567.9', '0.3', '0.33333333', '−40', '100,000,000,000,000', '1 × 10¹⁵', '1.5 × 10⁻⁷', '0.000001', '123,456,789',
    ])
    expect(formatNumber(1099511.627776)).toBe('1,099,511.6')
    expect(formatNumber(1073741824)).toBe('1,073,741,824')
    expect(formatNumber(2.9999999999999996)).toBe('3')
    expect(formatNumber(Infinity)).toBe('大きすぎます')
    expect(formatNumber(1.602176634e-19)).toBe('1.6021766 × 10⁻¹⁹')
  })
})
