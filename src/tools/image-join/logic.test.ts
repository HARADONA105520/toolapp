import { describe, expect, it } from 'vitest'
import { layout, maxSideOf, type Options, outputName, readNumber } from './logic'

const base: Options = { direction: 'column', sizing: 'small', columns: 2, gap: 0, outer: false, cover: false }
const a = { w: 200, h: 100 }
const b = { w: 400, h: 400 }
const spots = (l: ReturnType<typeof layout>) => l.items.map(({ to }) => [to.x, to.y, to.w, to.h])

describe('縦と横', () => {
  it('縦は狭いほう・広いほうの幅にそろう', () => {
    const small = layout([a, b], base)
    expect([small.width, small.height, small.scale]).toEqual([200, 300, 1])
    expect(spots(small)).toEqual([[0, 0, 200, 100], [0, 100, 200, 200]])
    const large = layout([a, b], { ...base, sizing: 'large' })
    expect([large.width, large.height]).toEqual([400, 600])
  })
  it('横は高さにそろい、間隔とまわりの余白が入る', () => {
    const l = layout([a, b], { ...base, direction: 'row', gap: 10, outer: true })
    expect([l.width, l.height]).toEqual([10 + 200 + 10 + 100 + 10, 120])
    expect(spots(l)).toEqual([[10, 10, 200, 100], [220, 10, 100, 100]])
  })
  it('そろえないときは中央に置く', () => {
    expect(spots(layout([a, b], { ...base, sizing: 'none' }))).toEqual([[100, 0, 200, 100], [0, 100, 400, 400]])
    expect(spots(layout([a, b], { ...base, sizing: 'none', direction: 'row' }))).toEqual([[0, 150, 200, 100], [200, 0, 400, 400]])
  })
})

describe('格子', () => {
  const grid: Options = { ...base, direction: 'grid', gap: 10 }
  it('マスに収め、最後の行は左から詰める', () => {
    const l = layout([a, b, a], { ...grid, sizing: 'large' })
    expect([l.width, l.height]).toEqual([810, 810])
    expect(spots(l)).toEqual([[0, 100, 400, 200], [410, 0, 400, 400], [0, 510, 400, 200]])
  })
  it('そろえないときは、もとの大きさのままマスの中央に置く', () => {
    expect(spots(layout([a, b], { ...grid, sizing: 'none' }))[0]).toEqual([100, 150, 200, 100])
  })
  it('そろえないときは、端を切る設定が残っていても拡大も切り取りもしない', () => {
    const none: Options = { ...grid, sizing: 'none' }
    expect(layout([a, b], { ...none, cover: true })).toEqual(layout([a, b], none))
  })
  it('端を切るときは、もとの画像の中央を使い、マスを埋める', () => {
    const l = layout([a, b], { ...grid, cover: true })
    expect(spots(l)).toEqual([[0, 0, 200, 100], [210, 0, 200, 100]])
    expect(l.items[1]!.from).toEqual({ x: 0, y: 100, w: 400, h: 200 })
  })
  it('列の数が枚数より多くても、空の列を作らない', () => {
    expect(layout([a, a], { ...grid, columns: 9 }).width).toBe(410)
    expect(layout([a, a], { ...grid, columns: 0 }).height).toBe(210)
  })
})

describe('境目', () => {
  it('0枚と1枚', () => {
    expect(layout([], base)).toEqual({ width: 0, height: 0, scale: 1, items: [] })
    expect(spots(layout([a], { ...base, gap: 50 }))).toEqual([[0, 0, 200, 100]])
  })
  it('上限ちょうどは縮めず、超えたら比を保って縮める', () => {
    expect(layout([{ w: 100, h: 500 }, { w: 100, h: 500 }], base, 1000)).toMatchObject({ width: 100, height: 1000, scale: 1 })
    expect(layout([{ w: 100, h: 1000 }, { w: 100, h: 1000 }], base, 1000)).toMatchObject({ width: 50, height: 1000, scale: 0.5 })
    const l = layout([{ w: 1000, h: 1000 }, { w: 1000, h: 1000 }], base, 16384, 500_000)
    expect(l.width * l.height).toBeLessThanOrEqual(500_000)
  })
  it('間隔 0 なら、縮めても隙間や重なりができず、外にはみ出さない', () => {
    const sizes = [{ w: 333, h: 777 }, { w: 1001, h: 13 }, { w: 7, h: 5 }, { w: 640, h: 481 }, { w: 1, h: 3000 }]
    for (const sizing of ['small', 'large'] as const) {
      for (const max of [16384, 997, 400]) {
        const l = layout(sizes, { ...base, sizing }, max)
        let y = 0
        for (const { to } of l.items) {
          expect(to.y).toBeLessThanOrEqual(y)
          expect([to.x, to.w]).toEqual([0, l.width])
          expect(to.h).toBeGreaterThanOrEqual(1)
          y = to.y + to.h
        }
        expect(y).toBe(l.height)
        expect(l.height).toBeLessThanOrEqual(max)
      }
    }
  })
  it('WebP は上限が1画素小さい', () => {
    expect([maxSideOf('image/webp'), maxSideOf('image/png')]).toEqual([16383, 16384])
  })
})

it('数の欄は、全角も読み、範囲に収め、読めなければ前の値にする', () => {
  expect([' １２ ', '-5', '9999', '2.6', '', 'abc', 'Infinity'].map((t) => readNumber(t, 0, 1000, 7))).toEqual([12, 0, 1000, 3, 7, 7, 7])
})

it('保存の名前', () => {
  expect(outputName('旅行 2027.1.15', 'image/png')).toBe('旅行 2027.1.15.png')
  expect(outputName('比較.JPG', 'image/webp')).toBe('比較.webp')
  expect(outputName('  ', 'image/jpeg')).toBe('並べた画像.jpg')
})
