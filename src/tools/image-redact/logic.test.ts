import { describe, expect, it } from 'vitest'
import { centerRect, coarsen, defaultType, gridFor, isTall, type Mark, moveRect, outputName, paintOrder, previewScale, rectFromPoints, resizeRect, scaleRect } from './logic'

const size = { w: 400, h: 300 }
const rect = { x: 100, y: 100, w: 100, h: 50 }

describe('囲み', () => {
  it('外側へ丸め、画像の中に収める', () => {
    expect(rectFromPoints(10.6, 20.9, 5.2, 8.1, size)).toEqual({ x: 5, y: 8, w: 6, h: 13 })
    expect(rectFromPoints(-50, -50, 999, 999, size)).toEqual({ x: 0, y: 0, w: 400, h: 300 })
    expect(rectFromPoints(400, 300, 500, 500, size)).toEqual({ x: 399, y: 299, w: 1, h: 1 })
    expect(rectFromPoints(7, 7, 7, 7, size)).toEqual({ x: 7, y: 7, w: 1, h: 1 })
  })
  it('動かしても端で止まる', () => {
    expect(moveRect(rect, 999, -999, size)).toEqual({ x: 300, y: 0, w: 100, h: 50 })
  })
  it('大きさを変えても反対側は動かず、1画素は残る', () => {
    expect(resizeRect(rect, 1, 1, 10, 20, size)).toEqual({ x: 100, y: 100, w: 110, h: 70 })
    expect(resizeRect(rect, -1, -1, 10, 20, size)).toEqual({ x: 110, y: 120, w: 90, h: 30 })
    expect(resizeRect(rect, 1, 0, -999, 50, size)).toEqual({ x: 100, y: 100, w: 1, h: 50 })
    expect(resizeRect(rect, -1, -1, 999, 999, size)).toEqual({ x: 199, y: 149, w: 1, h: 1 })
    expect(resizeRect(rect, 1, 1, 999, 999, size)).toEqual({ x: 100, y: 100, w: 300, h: 200 })
  })
  it('中央に足す。1画素の画像でも壊れない', () => {
    expect(centerRect(size)).toEqual({ x: 150, y: 113, w: 100, h: 75 })
    expect(centerRect({ w: 1, h: 1 })).toEqual({ x: 0, y: 0, w: 1, h: 1 })
  })
  it('縮めた画面でも、囲んだ範囲より狭くならない', () => {
    expect(scaleRect({ x: 5, y: 5, w: 6, h: 6 }, { w: 100, h: 100 }, { w: 30, h: 30 })).toEqual({ x: 1, y: 1, w: 3, h: 3 })
  })
})

/** 画素ごとに違う値を入れた、見分けのつく画像 */
function noise(w: number, h: number): Uint8ClampedArray {
  const d = new Uint8ClampedArray(w * h * 4)
  for (let i = 0; i < w * h; i++) d.set([(i * 97) % 256, (i * 57) % 256, (i * 31) % 256, 255], i * 4)
  return d
}
const colors = (d: Uint8ClampedArray) => new Set(Array.from({ length: d.length / 4 }, (_, i) => d.slice(i * 4, i * 4 + 4).join())).size

describe('coarsen', () => {
  it('モザイクはマスの数だけの色になる', () => {
    const d = noise(40, 20)
    coarsen(d, 40, 20, 4, 2, false)
    expect(colors(d)).toBeLessThanOrEqual(8)
    expect(d.slice(0, 4)).toEqual(d.slice(9 * 4, 10 * 4))
  })
  it('平均の色になる', () => {
    const d = new Uint8ClampedArray([0, 0, 0, 255, 200, 100, 50, 255])
    coarsen(d, 2, 1, 1, 1, false)
    expect([...d]).toEqual([100, 50, 25, 255, 100, 50, 25, 255])
  })
  it('ぼかしは、平均が同じなら細かい模様が違っても同じ結果になる', () => {
    // 1画素ごとの白黒の縞と、その反転。もとが違うのに結果が同じなら、縞の情報は残っていない
    const stripes = (first: number) => {
      const d = new Uint8ClampedArray(32 * 32 * 4)
      for (let i = 0; i < 32 * 32; i++) d.set([...Array(3).fill((i + first) % 2 ? 255 : 0), 255], i * 4)
      coarsen(d, 32, 32, 4, 4, true)
      return d
    }
    expect(stripes(0)).toEqual(stripes(1))
  })
  it('ぼかしは段差を作らず、囲みの外の値も使わない', () => {
    const d = new Uint8ClampedArray(60 * 4)
    for (let i = 0; i < 60; i++) d.set([i < 30 ? 0 : 240, 0, 0, 255], i * 4)
    coarsen(d, 60, 1, 6, 1, true)
    const reds = Array.from({ length: 60 }, (_, i) => d[i * 4]!)
    expect(Math.max(...reds.slice(1).map((v, i) => Math.abs(v - reds[i]!)))).toBeLessThan(20)
    expect([reds[0], reds[59]]).toEqual([0, 240])
  })
  it('透明な所の色は混ざらない', () => {
    for (const smooth of [false, true]) {
      const d = new Uint8ClampedArray([200, 0, 0, 255, 0, 255, 0, 0])
      coarsen(d, 2, 1, 1, 1, smooth)
      expect([d[0], d[1], d[3]]).toEqual([200, 0, 128])
      const clear = new Uint8ClampedArray([9, 9, 9, 0])
      coarsen(clear, 1, 1, 5, 5, smooth)
      expect([...clear]).toEqual([0, 0, 0, 0])
    }
  })
  it('マスの数が画素より多くても、割り切れなくても、もとの画素を残さない大きさで動く', () => {
    const d = noise(7, 5)
    coarsen(d, 7, 5, 3, 2, false)
    expect(colors(d)).toBeLessThanOrEqual(6)
  })
})

describe('gridFor', () => {
  it('マスは8画素より細かくならない。小さい囲みは1色になる', () => {
    expect(gridFor({ x: 0, y: 0, w: 5, h: 5 }, size)).toEqual({ cols: 1, rows: 1 })
    expect(gridFor({ x: 0, y: 0, w: 160, h: 16 }, size)).toEqual({ cols: 20, rows: 2 })
  })
  it('大きい写真ほど粗くなる', () => {
    expect(gridFor({ x: 0, y: 0, w: 400, h: 40 }, { w: 4000, h: 3000 })).toEqual({ cols: 10, rows: 1 })
    expect(gridFor({ x: 0, y: 0, w: 600, h: 600 }, { w: 4000, h: 3000 })).toEqual({ cols: 6, rows: 6 })
  })
})

it('黒塗りはほかの隠し方の前と後の両方で塗る', () => {
  const m = (id: number, kind: Mark['kind']): Mark => ({ id, kind, rect })
  expect(paintOrder([m(1, 'blur'), m(2, 'fill'), m(3, 'mosaic')]).map((x) => x.id)).toEqual([2, 1, 3, 2])
  expect(paintOrder([m(1, 'fill')]).map((x) => x.id)).toEqual([1])
  expect(paintOrder([])).toEqual([])
})

it('保存の形式と名前', () => {
  expect(['image/jpeg', 'image/webp', 'image/bmp', ''].map(defaultType)).toEqual(['image/jpeg', 'image/webp', 'image/png', 'image/png'])
  expect(outputName('画面.png', 'image/png')).toBe('画面_隠した画像.png')
})

it('見本は、縦に長い画像だけ幅が足りるように細かくする', () => {
  expect(previewScale({ w: 800, h: 600 })).toBe(1)
  expect(previewScale({ w: 6000, h: 4000 })).toBeCloseTo(1600 / 6000)
  expect(previewScale({ w: 4000, h: 6000 })).toBeCloseTo(1600 / 6000)
  expect(1080 * previewScale({ w: 1080, h: 12000 })).toBeCloseTo(720)
  expect(60000 * previewScale({ w: 1080, h: 60000 })).toBeCloseTo(8000)
  expect([isTall({ w: 1080, h: 2400 }), isTall({ w: 1080, h: 12000 }), isTall({ w: 12000, h: 1080 })]).toEqual([false, true, false])
})
