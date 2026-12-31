import { inflateSync } from 'node:zlib'
import { PDFDict, PDFDocument, PDFName, PDFRawStream } from 'pdf-lib'
import { describe, expect, it } from 'vitest'
import { readJpeg, readOrientation } from './jpeg'
import { buildPdf, imageMatrix, isLossySource, layout, packPixels, uprightSize } from './logic'

const seg = (marker: number, body: number[]): number[] => [0xff, marker, (body.length + 2) >> 8, (body.length + 2) & 255, ...body]
const text = (s: string): number[] => [...s].map((c) => c.charCodeAt(0))
const exif = (value: number, little = false): number[] => {
  const n = (v: number, size: number) => {
    const b = Array.from({ length: size }, (_, i) => (v >> (8 * (size - 1 - i))) & 255)
    return little ? b.reverse() : b
  }
  return [...text('Exif\0\0'), ...text(little ? 'II' : 'MM'), ...n(42, 2), ...n(8, 4), ...n(2, 2), ...n(0x010f, 2), ...n(2, 2), ...n(1, 4), 0, 0, 0, 0, ...n(0x0112, 2), ...n(3, 2), ...n(1, 4), ...n(value, 2), 0, 0]
}
const APP0 = seg(0xe0, [...text('JFIF\0'), 1, 1, 0, 0, 1, 0, 1, 0, 0])
const sof = (w: number, h: number, n = 3) => seg(0xc0, [8, h >> 8, h & 255, w >> 8, w & 255, n, ...Array(n * 3).fill(1)])
const SCAN = [...seg(0xda, [1, 1, 0, 0, 63, 0]), 1, 2, 0xff, 0, 3, 0xff, 0xd0, 4]
const jpeg = (...parts: number[][]) => new Uint8Array([0xff, 0xd8, ...parts.flat(), 0xff, 0xd9])

describe('readJpeg', () => {
  it('付加情報のない JPEG は1バイトも変えない', () => {
    const bytes = jpeg(APP0, sof(300, 200), SCAN)
    const r = readJpeg(bytes)!
    expect([r.width, r.height, r.components, r.orientation]).toEqual([300, 200, 3, 1])
    expect(r.data).toEqual(bytes)
  })
  it('Exif・コメント・末尾の余分を除き、画像本体は残す', () => {
    const plain = jpeg(APP0, sof(300, 200), SCAN)
    const r = readJpeg(new Uint8Array([...jpeg(APP0, seg(0xe1, exif(6)), seg(0xfe, text('memo')), seg(0xe2, text('MPF\0')), sof(300, 200), SCAN), 9, 9, 9]))!
    expect(r.orientation).toBe(6)
    expect(r.data).toEqual(plain)
  })
  it('分かれた ICC プロファイルを番号順につなぐ。色の数と合わないものは使わない', () => {
    const profile = [...Array(16).fill(0), ...text('RGB '), 5, 6, 7]
    const part = (no: number, b: number[]) => seg(0xe2, [...text('ICC_PROFILE\0'), no, 2, ...b])
    const parts = [part(2, profile.slice(10)), part(1, profile.slice(0, 10))]
    expect([...readJpeg(jpeg(...parts, sof(3, 2), SCAN))!.icc!]).toEqual(profile)
    expect(readJpeg(jpeg(...parts, sof(3, 2, 1), SCAN))!.icc).toBeUndefined()
  })
  it('Exif が2つあれば、ブラウザと同じく最初の向きを使う。Exif でない付加情報は飛ばす', () => {
    const xmp = seg(0xe1, text('http://ns.adobe.com/xap/1.0/\0'))
    expect(readJpeg(jpeg(xmp, seg(0xe1, exif(1)), seg(0xe1, exif(6)), sof(3, 2), SCAN))!.orientation).toBe(1)
    expect(readJpeg(jpeg(xmp, seg(0xe1, exif(6)), seg(0xe1, exif(3)), sof(3, 2), SCAN))!.orientation).toBe(6)
  })
  it('JPEG でないもの・途中で切れたものは undefined', () => {
    expect(readJpeg(new Uint8Array())).toBeUndefined()
    expect(readJpeg(new Uint8Array([0x89, 0x50, 0x4e, 0x47]))).toBeUndefined()
    expect(readJpeg(new Uint8Array([0xff, 0xd8]))).toBeUndefined()
    expect(readJpeg(jpeg(APP0, sof(300, 200)).subarray(0, 25))).toBeUndefined()
    expect(readJpeg(jpeg(sof(0, 200), SCAN))).toBeUndefined()
  })
  it('画像本体の途中で切れていたら、終わりの印を足す', () => {
    const whole = jpeg(sof(3, 2), SCAN)
    expect(readJpeg(whole.subarray(0, whole.length - 2))!.data).toEqual(whole)
  })
})

describe('readOrientation', () => {
  it('どちらのバイト順でも読む', () => {
    for (let o = 1; o <= 8; o++) for (const little of [true, false]) expect(readOrientation(new Uint8Array(exif(o, little)))).toBe(o)
  })
  it('範囲の外や壊れた値は 1 と見なす', () => {
    expect(readOrientation(new Uint8Array(exif(0)))).toBe(1)
    expect(readOrientation(new Uint8Array(exif(9)))).toBe(1)
    expect(readOrientation(new Uint8Array(exif(6).slice(0, 30)))).toBe(1)
    expect(readOrientation(new Uint8Array(text('Exif\0\0MM')))).toBe(1)
    expect(readOrientation(new Uint8Array(text('http://ns.adobe.com/xap/1.0/')))).toBe(1)
  })
})

describe('layout', () => {
  it('画像の大きさに合わせる', () => {
    expect(layout({ width: 400, height: 200 }, { paper: 'fit', direction: 'auto', margin: 0 })).toEqual({ page: { width: 300, height: 150 }, box: { x: 0, y: 0, width: 300, height: 150 } })
    const wide = layout({ width: 60000, height: 100 }, { paper: 'fit', direction: 'auto', margin: 10 })
    expect(wide.page.width).toBeCloseTo(14400)
    expect(layout({ width: 1, height: 1 }, { paper: 'fit', direction: 'auto', margin: 0 }).page.width).toBe(3)
  })
  it('A4 に縦横比を保って中央に置く', () => {
    const o = { paper: 'a4', direction: 'auto', margin: 10 } as const
    const { page, box } = layout({ width: 1000, height: 500 }, o)
    expect(page.width).toBeCloseTo(841.89, 1)
    expect(box.x).toBeCloseTo(28.35, 1)
    expect(box.width / box.height).toBeCloseTo(2)
    expect(box.y * 2 + box.height).toBeCloseTo(page.height)
    expect(layout({ width: 500, height: 500 }, o).page.width).toBeCloseTo(595.28, 1)
    expect(layout({ width: 1000, height: 500 }, { ...o, direction: 'portrait' }).page.width).toBeCloseTo(595.28, 1)
    expect(layout({ width: 500, height: 1000 }, { ...o, direction: 'landscape' }).page.width).toBeCloseTo(841.89, 1)
  })
})

it('どの向きでも、画像はちょうど箱に収まる', () => {
  const box = { x: 10, y: 20, width: 30, height: 50 }
  for (let o = 1; o <= 8; o++) {
    const [a, b, c, d, e, f] = imageMatrix(o, box)
    const xs = [e, a + e, c + e, a + c + e]
    const ys = [f, b + f, d + f, b + d + f]
    expect([Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]).toEqual([10, 40, 20, 70])
  }
  expect(uprightSize(3, 2, 4)).toEqual({ width: 3, height: 2 })
  expect(uprightSize(3, 2, 5)).toEqual({ width: 2, height: 3 })
})

describe('packPixels', () => {
  it('もとの画素に戻せる（帯の境目をまたぐ高さ）', async () => {
    const [w, h] = [5, 300]
    const rgba = Uint8Array.from({ length: w * h * 4 }, (_, i) => (i % 4 === 3 ? 255 : (i * i * 7 + (i >> 5)) & 255))
    const { packed } = await packPixels(w, h, (y, rows) => rgba.subarray(y * w * 4, (y + rows) * w * 4))
    const raw = inflateSync(packed)
    const px = new Uint8Array(w * h * 3)
    for (let y = 0; y < h; y++)
      for (let i = 0; i < w * 3; i++) {
        const kind = raw[y * (w * 3 + 1)]!
        const base = kind === 1 ? (i >= 3 ? px[y * w * 3 + i - 3]! : 0) : kind === 2 && y ? px[(y - 1) * w * 3 + i]! : 0
        px[y * w * 3 + i] = raw[y * (w * 3 + 1) + 1 + i]! + base
      }
    expect(px).toEqual(rgba.filter((_, i) => i % 4 !== 3))
  })
})

describe('buildPdf', () => {
  it('順番どおりに1枚1ページで入り、JPEG のデータは変わらない', async () => {
    const pic = readJpeg(jpeg(APP0, seg(0xe1, exif(6)), sof(400, 200), SCAN))!
    const flat = await packPixels(100, 40, (_, rows) => new Uint8Array(100 * rows * 4))
    const done: number[] = []
    const doc = await PDFDocument.load(await buildPdf(2, async (i) => [pic, flat][i]!, { paper: 'fit', direction: 'auto', margin: 0 }, (n) => done.push(n)))
    expect(doc.getPages().map((p) => [p.getWidth(), p.getHeight()])).toEqual([[150, 300], [75, 30]])
    expect(done).toEqual([1, 2])
    const xobjects = doc.getPage(0).node.Resources()!.lookup(PDFName.of('XObject'), PDFDict)
    const stream = doc.context.lookup(xobjects.values()[0]) as PDFRawStream
    expect(stream.contents).toEqual(pic.data)
  })
  it('0枚は断る', async () => {
    await expect(buildPdf(0, async () => Promise.reject(), { paper: 'fit', direction: 'auto', margin: 0 })).rejects.toThrow('画像を選んでください')
  })
})

it('WebP と AVIF だけを劣化のある形式と見なす', () => {
  expect(isLossySource({ name: 'a.WEBP', type: '' })).toBe(true)
  expect(isLossySource({ name: 'a', type: 'image/avif' })).toBe(true)
  expect(isLossySource({ name: 'a.png', type: 'image/png' })).toBe(false)
})
