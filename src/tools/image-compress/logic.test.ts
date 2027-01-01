import { describe, expect, it } from 'vitest'
import { describeChange, fitWithin, isPointless, outputName } from './logic'

describe('image-compress', () => {
  it('縦横比を保って縮め、大きくはしない', () => {
    expect(fitWithin(4000, 3000, 2000)).toEqual({ width: 2000, height: 1500 })
    expect(fitWithin(3000, 4000, 2000)).toEqual({ width: 1500, height: 2000 })
    expect(fitWithin(100, 50, 2000)).toEqual({ width: 100, height: 50 })
    expect(fitWithin(10000, 1, 100)).toEqual({ width: 100, height: 1 })
    expect(fitWithin(4000, 3000, 0)).toEqual({ width: 4000, height: 3000 })
  })
  it('印を付け、拡張子を取り替える', () => {
    expect(outputName('旅行.2026.PNG', 'image/jpeg')).toBe('旅行.2026_軽量.jpg')
  })
  it('形式も縦横も同じで軽くならなかったときだけ、元のファイルを使う', () => {
    const before = { type: 'image/jpeg', width: 100, height: 50, bytes: 1000 }
    expect(isPointless(before, { ...before, bytes: 1300 })).toBe(true)
    expect(isPointless(before, before)).toBe(true)
    expect(isPointless(before, { ...before, bytes: 999 })).toBe(false)
    expect(isPointless(before, { ...before, type: 'image/png', bytes: 5000 })).toBe(false)
    expect(isPointless(before, { ...before, width: 50, height: 25, bytes: 1300 })).toBe(false)
  })
  it('増減を言葉にする', () => {
    expect(describeChange(100, 38)).toBe('62% 減')
    expect(describeChange(100, 112)).toBe('12% 増')
    expect(describeChange(100, 100)).toBe('変化なし')
  })
})
