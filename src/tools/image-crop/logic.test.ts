import { describe, expect, it } from 'vitest'
import {
  defaultType,
  drawRect,
  fitRatio,
  keyStep,
  mirror,
  mirrorRect,
  moveRect,
  type Orientation,
  orientedSize,
  orientMatrix,
  isTall,
  outputName,
  previewScale,
  ratioOf,
  type Rect,
  resizeRect,
  setValue,
  turnLeft,
  turnRectLeft,
  turnRectRight,
  turnRight,
} from './logic'

const size = { w: 400, h: 300 }
const rect: Rect = { x: 100, y: 100, w: 100, h: 50 }
const inside = (r: Rect, s = size) => r.x >= 0 && r.y >= 0 && r.w >= 1 && r.h >= 1 && r.x + r.w <= s.w && r.y + r.h <= s.h && Object.values(r).every(Number.isInteger)

describe('枠の移動と大きさ', () => {
  it('画像の端で止まる', () => {
    expect(moveRect(rect, -999, 999, size)).toEqual({ x: 0, y: 250, w: 100, h: 50 })
    expect(moveRect(rect, 10.4, -10.6, size)).toEqual({ x: 110, y: 89, w: 100, h: 50 })
  })
  it('つまみの反対側は動かない', () => {
    expect(resizeRect(rect, 'se', 20, 30, null, size)).toEqual({ x: 100, y: 100, w: 120, h: 80 })
    expect(resizeRect(rect, 'nw', 20, 30, null, size)).toEqual({ x: 120, y: 130, w: 80, h: 20 })
    expect(resizeRect(rect, 'n', 99, -10, null, size)).toEqual({ x: 100, y: 90, w: 100, h: 60 })
    expect(resizeRect(rect, 'w', -999, 99, null, size)).toEqual({ x: 0, y: 100, w: 200, h: 50 })
  })
  it('反対側を越えても1画素は残る', () => {
    expect(resizeRect(rect, 'se', -999, -999, null, size)).toEqual({ x: 100, y: 100, w: 1, h: 1 })
    expect(resizeRect(rect, 'nw', 999, 999, null, size)).toEqual({ x: 199, y: 149, w: 1, h: 1 })
  })
  it('比を固定すると、端に当たっても比が崩れない', () => {
    expect(resizeRect({ x: 100, y: 100, w: 100, h: 100 }, 'se', 999, 999, 1, size)).toEqual({ x: 100, y: 100, w: 200, h: 200 })
    expect(resizeRect({ x: 100, y: 100, w: 100, h: 100 }, 'ne', 40, -40, 1, size)).toEqual({ x: 100, y: 60, w: 140, h: 140 })
    // キーボードの Shift＋矢印は辺を動かす
    expect(resizeRect({ x: 0, y: 0, w: 160, h: 90 }, 'e', 16, 0, 16 / 9, size)).toEqual({ x: 0, y: 0, w: 176, h: 99 })
    expect(resizeRect({ x: 0, y: 0, w: 160, h: 90 }, 's', 0, 9, 16 / 9, size)).toEqual({ x: 0, y: 0, w: 176, h: 99 })
  })
  it('どの向きへ引いても、画像の外や端からでも枠になる', () => {
    expect(drawRect(100, 100, 50, 40, null, size)).toEqual({ x: 50, y: 40, w: 50, h: 60 })
    expect(drawRect(100, 100, 150, 110, 1, size)).toEqual({ x: 100, y: 100, w: 50, h: 50 })
    for (const ratio of [null, 1, 16 / 9, 35 / 45]) {
      for (const [ax, ay] of [[0, 0], [400, 300], [400, 0], [-50, 500], [200.4, 150.5]] as const) {
        for (const [bx, by] of [[0, 0], [400, 300], [900, -900], [200, 150]] as const) {
          expect(inside(drawRect(ax, ay, bx, by, ratio, size)), `${ratio} ${ax},${ay} ${bx},${by}`).toBe(true)
        }
      }
    }
  })
  it('矢印キーの1回分は大きい画像ほど大きい', () => {
    expect([keyStep(size, false), keyStep({ w: 4000, h: 3000 }, false), keyStep({ w: 4000, h: 3000 }, true), keyStep({ w: 1, h: 1 }, false)]).toEqual([2, 20, 1, 1])
  })
})

describe('縦横比', () => {
  it('入れ替えられる', () => {
    expect(ratioOf('free', true)).toBeNull()
    expect(ratioOf('16:9', true)).toBe(9 / 16)
    expect(ratioOf('35:45')).toBeLessThan(1)
  })
  it('全体を選んでいるときは収まる最大になる', () => {
    expect(fitRatio({ x: 0, y: 0, w: 400, h: 300 }, 1, size)).toEqual({ x: 50, y: 0, w: 300, h: 300 })
    expect(fitRatio({ x: 0, y: 0, w: 400, h: 300 }, 16 / 9, size)).toEqual({ x: 0, y: 38, w: 400, h: 225 })
  })
  it('一部を選んでいるときは中心と広さを保つ', () => {
    expect(fitRatio({ x: 100, y: 100, w: 90, h: 40 }, 1, size)).toEqual({ x: 115, y: 90, w: 60, h: 60 })
    expect(fitRatio(rect, null, size)).toBe(rect)
  })
  it('1画素の画像や極端に細い画像でも壊れない', () => {
    for (const s of [{ w: 1, h: 1 }, { w: 5000, h: 1 }, { w: 1, h: 5000 }]) {
      for (const ratio of [1, 16 / 9, 35 / 45]) expect(inside(fitRatio({ x: 0, y: 0, ...s }, ratio, s), s)).toBe(true)
    }
  })
})

describe('数値の入力', () => {
  it('はみ出す大きさは画像に収め、位置をずらす', () => {
    expect(setValue(rect, 'w', 350, null, size)).toEqual({ x: 50, y: 100, w: 350, h: 50 })
    expect(setValue(rect, 'w', 99999, null, size)).toEqual({ x: 0, y: 100, w: 400, h: 50 })
    expect(setValue(rect, 'h', 0, null, size).h).toBe(1)
    expect(setValue(rect, 'x', -5, null, size).x).toBe(0)
    expect(setValue(rect, 'y', 299, null, size).y).toBe(250)
  })
  it('比を固定していると、もう片方も変わる', () => {
    expect(setValue(rect, 'h', 90, 16 / 9, size)).toEqual({ x: 100, y: 100, w: 160, h: 90 })
    expect(setValue(rect, 'w', 9999, 1, size)).toMatchObject({ w: 300, h: 300 })
  })
  it('数でなければ変えない', () => {
    expect(setValue(rect, 'w', NaN, null, size)).toBe(rect)
    expect(setValue(rect, 'x', Infinity, null, size)).toBe(rect)
  })
})

describe('向き', () => {
  const at = (m: readonly number[], x: number, y: number) => [m[0]! * x + m[2]! * y + m[4]!, m[1]! * x + m[3]! * y + m[5]!]
  const start: Orientation = { turns: 0, flip: false }
  it('右に回すと左上の角が右上へ行く', () => {
    const o = turnRight(start)
    expect(orientedSize(size, o)).toEqual({ w: 300, h: 400 })
    expect(at(orientMatrix(size, o), 0, 0)).toEqual([300, 0])
    expect(at(orientMatrix(size, o), 0, 300)).toEqual([0, 0])
  })
  it('回した後の反転は、見えている向きの左右になる', () => {
    const o = mirror(turnRight(start)) // 左上 → 右上 → 左上
    expect(at(orientMatrix(size, o), 0, 0)).toEqual([0, 0])
    expect(at(orientMatrix(size, o), 400, 0)).toEqual([0, 400])
  })
  it('枠は、画像の同じ場所を指したまま動く', () => {
    // どの順に操作しても、行列で動かした角と枠の角が合う
    const steps = [
      { o: turnRight, r: turnRectRight },
      { o: mirror, r: mirrorRect },
      { o: turnLeft, r: turnRectLeft },
      { o: turnRight, r: turnRectRight },
      { o: turnRight, r: turnRectRight },
      { o: mirror, r: mirrorRect },
      { o: turnRight, r: turnRectRight },
    ]
    let o = start
    let r = rect
    for (const s of steps) {
      r = s.r(r, orientedSize(size, o))
      o = s.o(o)
      const m = orientMatrix(size, o)
      const [ax, ay] = at(m, rect.x, rect.y)
      const [bx, by] = at(m, rect.x + rect.w, rect.y + rect.h)
      expect({ x: Math.min(ax!, bx!), y: Math.min(ay!, by!), w: Math.abs(ax! - bx!), h: Math.abs(ay! - by!) }).toEqual(r)
    }
  })
  it('4回回すと、2回反転すると元に戻る', () => {
    expect([1, 2, 3, 4].reduce(turnRight, start)).toEqual(start)
    expect(turnLeft(turnRight(start))).toEqual(start)
    expect(mirror(mirror({ turns: 3, flip: false }))).toEqual({ turns: 3, flip: false })
  })
})

it('保存の形式と名前', () => {
  expect(['image/jpeg', 'image/webp', 'image/gif', ''].map(defaultType)).toEqual(['image/jpeg', 'image/webp', 'image/png', 'image/png'])
  expect(outputName('旅行.2026.JPG', 'image/jpeg')).toBe('旅行.2026_切り抜き.jpg')
})

it('見本は、縦に長い画像だけ幅が足りるように細かくする', () => {
  expect(previewScale({ w: 800, h: 600 })).toBe(1)
  expect(previewScale({ w: 6000, h: 4000 })).toBeCloseTo(1600 / 6000)
  expect(previewScale({ w: 4000, h: 6000 })).toBeCloseTo(1600 / 6000)
  expect(1080 * previewScale({ w: 1080, h: 12000 })).toBeCloseTo(720)
  expect(60000 * previewScale({ w: 1080, h: 60000 })).toBeCloseTo(8000)
  expect([isTall({ w: 1080, h: 2400 }), isTall({ w: 1080, h: 12000 }), isTall({ w: 12000, h: 1080 })]).toEqual([false, true, false])
})
