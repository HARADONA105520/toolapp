import { describe, expect, it } from 'vitest'
import { contrast, formatRatio, fromHsl, luminance, parseColor, type Rgb, suggest, toHex, toHsl } from './logic'

const c = parseColor
const ratio = (a: string, b: string) => contrast(c(a), c(b))

describe('色を読む', () => {
  it('いろいろな書き方を受ける', () => {
    for (const s of ['#1a73e8', '1A73E8', '＃１ａ７３ｅ８', 'rgb(26, 115, 232)', 'rgb(26 115 232)', '26,115,232']) expect(toHex(c(s))).toBe('#1a73e8')
    expect(toHex(c('#0f8'))).toBe('#00ff88')
  })
  it('読めないものは理由を伝える', () => {
    for (const s of ['#12', '#1234567', 'red', 'rgb(1,2)', '#ggg']) expect(() => c(s)).toThrow('色として読めません')
    expect(() => c('  ')).toThrow('入れてください')
    expect(() => c('rgb(256,0,0)')).toThrow('0〜255')
    expect(() => c('#11223344')).toThrow('透けた色')
  })
})

describe('コントラスト比', () => {
  it('知られている値と合う', () => {
    expect(ratio('#000', '#fff')).toBeCloseTo(21, 10)
    expect(ratio('#fff', '#fff')).toBe(1)
    expect(luminance(c('#fff'))).toBeCloseTo(1, 10)
    // #767676 は白の上で AA に届く最も明るい灰色、#777777 は届かない
    expect(ratio('#767676', '#fff')).toBeCloseTo(4.54, 2)
    expect(ratio('#777', '#fff')).toBeCloseTo(4.478, 3)
    expect(ratio('#f00', '#fff')).toBeCloseTo(3.998, 3)
    expect(ratio('#fff', '#767676')).toBe(ratio('#767676', '#fff'))
  })
  it('切り捨てて見せ、届いていない値を届いたように見せない', () => {
    expect(formatRatio(4.4999)).toBe('4.49')
    expect(formatRatio(4.5)).toBe('4.50')
    expect(formatRatio(21)).toBe('21.00')
    expect(formatRatio(1.15)).toBe('1.15')
  })
})

describe('近い色を挙げる', () => {
  it('HSL との行き来で色が変わらない', () => {
    for (let r = 0; r < 256; r += 15) for (let g = 0; g < 256; g += 15) for (let b = 0; b < 256; b += 15) expect(fromHsl(toHsl({ r, g, b }))).toEqual({ r, g, b })
  })
  it('灰色では、境目の色にちょうど届く', () => {
    expect(toHex(suggest(c('#999'), c('#fff'), 4.5)!)).toBe('#767676')
    expect(toHex(suggest(c('#777'), c('#fff'), 4.5)!)).toBe('#767676')
  })
  it('足りているときは変えない', () => {
    expect(suggest(c('#000'), c('#fff'), 7)).toEqual(c('#000'))
  })
  it('どちらへ動かしても届かなければ null。端の白・黒でなら届くときは、その色を返す', () => {
    expect(suggest(c('#888'), c('#777'), 7)).toBeNull()
    expect(toHex(suggest(c('#888'), c('#000'), 21)!)).toBe('#ffffff')
    expect(toHex(suggest(c('#888'), c('#fff'), 21)!)).toBe('#000000')
  })
  it('明るくする方が近ければ明るくする', () => {
    const out = suggest(c('#6688cc'), c('#222222'), 7)!
    expect(luminance(out)).toBeGreaterThan(luminance(c('#6688cc')))
  })
  it('いろいろな組で、基準を満たし、色相がほぼ同じで、それより手前の明るさでは届かない', () => {
    const levels = [0x10, 0x58, 0x90, 0xd8]
    const colors: Rgb[] = levels.flatMap((r) => levels.flatMap((g) => levels.map((b) => ({ r, g, b }))))
    for (const fg of colors) {
      for (const bg of [c('#fff'), c('#101418'), c('#f3e9d2'), c('#808080')]) {
        for (const target of [3, 4.5, 7]) {
          const out = suggest(fg, bg, target)
          const base = toHsl(fg)
          const at = (l: number) => contrast(fromHsl({ ...base, l }), bg)
          if (!out) {
            for (let l = 0; l <= 1; l += 0.01) expect(at(l)).toBeLessThan(target)
            continue
          }
          expect(contrast(out, bg)).toBeGreaterThanOrEqual(target)
          const after = toHsl(out)
          // 8bit に丸めるため、暗い色・淡い色では色相が少し揺れる
          if (after.s > 0.2 && after.l > 0.15 && after.l < 0.85) expect(Math.abs(((after.h - base.h + 540) % 360) - 180)).toBeLessThan(6)
          const moved = Math.abs(after.l - base.l) - 0.006
          for (let d = 0; d < moved; d += 0.003) for (const l of [base.l - d, base.l + d]) if (l >= 0 && l <= 1) expect(at(l)).toBeLessThan(target)
        }
      }
    }
  })
})
