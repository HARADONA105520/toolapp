import { describe, expect, it } from 'vitest'
import { extractPalette, formatShare, inkOn, sampleSize, toHex, toPixel, toRgbText } from './logic'

const fill = (...runs: [number, [number, number, number, number?]][]): number[] => runs.flatMap(([n, [r, g, b, a = 255]]) => Array.from({ length: n }, () => [r, g, b, a]).flat())

describe('extractPalette', () => {
  it('平らな色は、値を変えずに割合の多い順に返す', () => {
    const out = extractPalette(fill([60, [208, 0, 0]], [30, [0, 0, 208]], [10, [250, 250, 250]]), 5)
    expect(out.map((c) => [toHex(c), c.share])).toEqual([['#d00000', 0.6], ['#0000d0', 0.3], ['#fafafa', 0.1]])
  })
  it('色が少なければ、その数だけ返す', () => {
    expect(extractPalette(fill([4, [10, 20, 30]]), 10)).toEqual([{ r: 10, g: 20, b: 30, share: 1 }])
  })
  it('透明な所は数えず、全部透明なら断る', () => {
    expect(extractPalette(fill([50, [0, 0, 0, 0]], [50, [255, 0, 0]]), 5)).toEqual([{ r: 255, g: 0, b: 0, share: 1 }])
    expect(() => extractPalette(fill([5, [0, 0, 0, 127]]), 5)).toThrow('透明')
    expect(() => extractPalette([], 5)).toThrow('透明')
  })
  it('何度やっても、画素の並びが逆でも、同じ結果になる', () => {
    let seed = 7
    const next = () => (seed = (seed * 1103515245 + 12345) % 2147483648) >> 16 & 255
    const pixels = Array.from({ length: 5000 }, () => [next(), next(), next(), 255])
    const a = extractPalette(pixels.flat(), 8)
    expect(a).toHaveLength(8)
    expect(extractPalette(pixels.flat(), 8)).toEqual(a)
    expect(extractPalette(pixels.toReversed().flat(), 8)).toEqual(a)
    expect(a.reduce((n, c) => n + c.share, 0)).toBeCloseTo(1, 10)
  })
  it('境目のにじみがあっても、主な色の値は動かない', () => {
    const blur = Array.from({ length: 20 }, (_, i): [number, [number, number, number]] => [1, [200 - i * 9, 20 + i * 9, 40]])
    const out = extractPalette(fill([500, [200, 20, 40]], [400, [20, 200, 40]], ...blur), 5)
    expect(out.slice(0, 2).map(toHex)).toEqual(['#c81428', '#14c828'])
  })
  it('広い面のわずかな濃淡を、別の色として数えない', () => {
    // 127 と 128 の灰色は見分けが付かない。少しだけある赤と青を先に拾う
    const out = extractPalette(fill([45_000, [127, 127, 127]], [44_000, [128, 128, 128]], [3, [150, 110, 110]], [3, [110, 110, 150]]), 5)
    expect(out.map(toHex)).toEqual(['#7f7f7f', '#6e6e96', '#966e6e'])
  })
  it('小さな差し色も拾う', () => {
    const gray = Array.from({ length: 60 }, (_, i): [number, [number, number, number]] => [160, [100 + i, 100 + i, 100 + i]])
    expect(extractPalette(fill(...gray, [60, [230, 30, 30]]), 5).map(toHex)).toContain('#e61e1e')
  })
})

describe('表示と位置', () => {
  it('割合の境目', () => {
    expect(formatShare(1)).toBe('100.0%')
    expect(formatShare(0.99996)).toBe('99.9%')
    expect(formatShare(0.0004)).toBe('0.1% 未満')
    expect(formatShare(0.123)).toBe('12.3%')
  })
  it('文字色の選び分けと表記', () => {
    expect(inkOn({ r: 255, g: 255, b: 255 })).toBe('#000')
    expect(inkOn({ r: 0, g: 0, b: 200 })).toBe('#fff')
    expect(toRgbText({ r: 1, g: 2, b: 3 })).toBe('rgb(1, 2, 3)')
  })
  it('押した位置を画素にし、端からはみ出さない', () => {
    expect(toPixel(0, 100, 1000)).toBe(0)
    expect(toPixel(50, 100, 1000)).toBe(500)
    expect(toPixel(100, 100, 1000)).toBe(999)
    expect(toPixel(-3, 100, 1000)).toBe(0)
    expect(toPixel(5, 0, 1000)).toBe(0)
  })
  it('数えるための大きさは、もとより大きくせず、細長くても 1 を下回らない', () => {
    expect(sampleSize(100, 50)).toEqual({ width: 100, height: 50 })
    const s = sampleSize(6000, 4000)
    expect(s.width * s.height).toBeLessThanOrEqual(90_000)
    expect(sampleSize(16000, 1).height).toBe(1)
  })
})
