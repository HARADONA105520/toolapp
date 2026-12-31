import { crc32 } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { assertDrawable, choosePages, imageName, pixelSize, withDpi } from './logic'

describe('choosePages', () => {
  it('空欄は全ページ、重なりは1枚にする', () => {
    expect(choosePages(' ', 3)).toEqual([0, 1, 2])
    expect(choosePages('3, 1-3, 1', 3)).toEqual([2, 0, 1])
  })
  it('範囲の外は断る', () => {
    expect(() => choosePages('4', 3)).toThrow('3 ページです')
    expect(() => choosePages('あ', 3)).toThrow('読めません')
  })
})

describe('大きさ', () => {
  it('A4 の画素数', () => {
    expect(pixelSize({ width: 595.28, height: 841.89 }, 96)).toEqual({ width: 794, height: 1123 })
    expect(pixelSize({ width: 595.28, height: 841.89 }, 300)).toEqual({ width: 2480, height: 3508 })
    expect(pixelSize({ width: 0.1, height: 10 }, 96).width).toBe(1)
  })
  it('一辺の上限ちょうどは通し、1 px 超えたら断る', () => {
    const pt = (px: number) => (px * 72) / 96
    expect(assertDrawable(0, { width: pt(16384), height: 72 }, 96).width).toBe(16384)
    expect(() => assertDrawable(2, { width: pt(16385), height: 72 }, 96)).toThrow('3 ページ目は 96dpi だと 16385 × 96 px')
  })
  it('一辺は収まっても面積が大きすぎれば断る', () => {
    expect(() => assertDrawable(0, { width: 3931, height: 3931 }, 300)).toThrow('大きすぎて')
    expect(() => assertDrawable(0, { width: 3931, height: 3931 }, 150)).not.toThrow()
  })
})

it('番号は桁をそろえる', () => {
  expect(imageName('資料.v2.PDF', 2, 9, 'image/png')).toBe('資料.v2_3.png')
  expect(imageName('資料.pdf', 2, 120, 'image/jpeg')).toBe('資料_003.jpg')
})

describe('withDpi', () => {
  it('PNG には pHYs を IHDR の直後に足す', async () => {
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
    const out = Buffer.from(await (await withDpi(new Blob([png], { type: 'image/png' }), 300)).arrayBuffer())
    expect(out.length).toBe(png.length + 21)
    expect(out.toString('latin1', 37, 41)).toBe('pHYs')
    expect([out.readUInt32BE(41), out.readUInt32BE(45), out[49]]).toEqual([11811, 11811, 1])
    expect(out.readUInt32BE(50)).toBe(crc32(out.subarray(37, 50)))
    expect(out.subarray(54).equals(png.subarray(33))).toBe(true)
  })
  it('JPEG は JFIF の値だけを書き換える', async () => {
    const jpg = Buffer.alloc(40, 7)
    jpg.set([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1], 0)
    const out = Buffer.from(await (await withDpi(new Blob([jpg]), 300)).arrayBuffer())
    expect([...out.subarray(13, 18)]).toEqual([1, 1, 44, 1, 44])
    expect(out.length).toBe(40)
    expect(out.subarray(18).equals(jpg.subarray(18))).toBe(true)
  })
  it('知らない形式はそのまま返す', async () => {
    const blob = new Blob(['abc'])
    expect(await withDpi(blob, 300)).toBe(blob)
  })
})
