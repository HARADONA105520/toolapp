import { inflateSync } from 'node:zlib'
import { degrees, PDFArray, PDFDocument, PDFName, PDFNumber, PDFRawStream } from 'pdf-lib'
import { describe, expect, it } from 'vitest'
import { balanceStates, numberOrigin, outputName, packText, pageLabels, parseStart, stampPdf, viewToPage, watermarkMatrix } from './logic'

/** ページに書かれている命令をつないで返す */
function operators(doc: PDFDocument, index: number): string {
  const contents = doc.getPage(index).node.Contents()
  const refs = contents instanceof PDFArray ? contents.asArray() : contents ? [contents] : []
  return refs
    .map((r) => {
      const s = doc.context.lookup(r) as PDFRawStream
      return s.dict.has(PDFName.of('Filter')) ? inflateSync(s.contents).toString('latin1') : Buffer.from(s.contents).toString('latin1')
    })
    .join('\n')
}
const texts = (doc: PDFDocument, index: number): string[] => [...operators(doc, index).matchAll(/<([0-9A-F]+)> Tj/g)].map((m) => Buffer.from(m[1]!, 'hex').toString('latin1'))

describe('番号', () => {
  it('3つの書き方と開始番号', () => {
    expect(pageLabels(3, { format: 'plain', start: 1, skipCover: false })).toEqual(['1', '2', '3'])
    expect(pageLabels(3, { format: 'total', start: 1, skipCover: false })).toEqual(['1 / 3', '2 / 3', '3 / 3'])
    expect(pageLabels(2, { format: 'dash', start: 9, skipCover: false })).toEqual(['- 9 -', '- 10 -'])
  })
  it('表紙を除くと2ページ目から数え、最後の番号とも合う', () => {
    expect(pageLabels(3, { format: 'total', start: 1, skipCover: true })).toEqual([null, '1 / 2', '2 / 2'])
    expect(pageLabels(3, { format: 'total', start: 5, skipCover: true })).toEqual([null, '5 / 6', '6 / 6'])
    expect(pageLabels(1, { format: 'plain', start: 1, skipCover: true })).toEqual([null])
  })
  it('開始番号を読む', () => {
    expect(parseStart(' １２ ')).toBe(12)
    expect(parseStart('0')).toBe(0)
    for (const bad of ['', '-1', '1.5', '100000', 'a']) expect(() => parseStart(bad)).toThrow('整数')
  })
  it('保存する名前', () => {
    expect(outputName('資料.v1.PDF', true, false)).toBe('資料.v1_番号入り.pdf')
    expect(outputName('資料.pdf', true, true)).toBe('資料_番号・透かし入り.pdf')
  })
})

describe('座標', () => {
  const box = { x: 100, y: 50, width: 400, height: 600 }
  const corner = (rotation: number, fx: number, fy: number) => {
    const { width, height, matrix: [a, b, c, d, e, f] } = viewToPage(box, rotation)
    const [x, y] = [width * fx, height * fy]
    return [a * x + c * y + e, b * x + d * y + f]
  }
  it('見たままの左下・右上が、回転ごとに正しい角になる', () => {
    expect([corner(0, 0, 0), corner(0, 1, 1)]).toEqual([[100, 50], [500, 650]])
    expect([corner(90, 0, 0), corner(90, 1, 1)]).toEqual([[500, 50], [100, 650]])
    expect([corner(180, 0, 0), corner(180, 1, 1)]).toEqual([[500, 650], [100, 50]])
    expect([corner(270, 0, 0), corner(270, 1, 1)]).toEqual([[100, 650], [500, 50]])
    expect(corner(-90, 0, 0)).toEqual(corner(270, 0, 0))
    expect(viewToPage(box, 90)).toMatchObject({ width: 600, height: 400 })
  })
  it('1 目盛りの長さが 2 のページでは、2 倍の大きさのページとして置く', () => {
    expect(viewToPage(box, 0, 2)).toEqual({ width: 800, height: 1200, matrix: [0.5, 0, 0, 0.5, 100, 50] })
  })
  it('透かしは最大でもはみ出さず、中央に来る', () => {
    for (const slanted of [true, false])
      for (const aspect of [0.2, 1, 3, 30])
        for (const page of [{ width: 595, height: 842 }, { width: 842, height: 595 }]) {
          const [a, b, c, d, e, f] = watermarkMatrix(page, aspect, slanted, 1)
          const xs = [e, a + e, c + e, a + c + e]
          const ys = [f, b + f, d + f, b + d + f]
          expect(Math.min(...xs)).toBeGreaterThan(0)
          expect(Math.min(...ys)).toBeGreaterThan(0)
          expect(Math.min(...xs) + Math.max(...xs)).toBeCloseTo(page.width)
          expect(Math.min(...ys) + Math.max(...ys)).toBeCloseTo(page.height)
        }
  })
  it('番号の位置', () => {
    const page = { width: 600, height: 800 }
    expect(numberOrigin(page, 20, 'bottom-left')).toEqual({ x: 30, y: 26 })
    expect(numberOrigin(page, 20, 'bottom-center')).toEqual({ x: 290, y: 26 })
    expect(numberOrigin(page, 20, 'top-right')).toEqual({ x: 550, y: 800 - 26 - 7.2 })
  })
})

it('文字の画像は、不透明さと1色に分かれる', async () => {
  const image = await packText([0, 0, 0, 10, 0, 0, 0, 200], 2, 1, 51)
  expect([...inflateSync(image.alpha)]).toEqual([10, 200])
  expect([...inflateSync(image.color)]).toEqual([51, 51])
})

describe('stampPdf', () => {
  it('番号を書き、null のページには触らない', async () => {
    const src = await PDFDocument.create()
    for (let i = 0; i < 3; i++) src.addPage([200, 300]).drawText(`p${i}`)
    const out = await PDFDocument.load(await stampPdf(await src.save(), { labels: [null, '1 / 2', '2 / 2'], position: 'bottom-center' }))
    expect([0, 1, 2].map((i) => texts(out, i))).toEqual([['p0'], ['p1', '1 / 2'], ['p2', '2 / 2']])
  })
  it('内容の一覧を使い回しているページでも、番号が重ならない', async () => {
    const src = await PDFDocument.create()
    const a = src.addPage([200, 300])
    const b = src.addPage([200, 300])
    a.drawText('same')
    const shared = src.context.register(a.node.Contents()!)
    a.node.set(PDFName.Contents, shared)
    b.node.set(PDFName.Contents, shared)
    b.node.set(PDFName.Resources, a.node.Resources()!)
    const out = await PDFDocument.load(await stampPdf(await src.save(), { labels: ['1', '2'], position: 'top-left' }))
    expect([texts(out, 0), texts(out, 1)]).toEqual([['same', '1'], ['same', '2']])
  })
  it('中身のないページ、逆さの MediaBox、はみ出した CropBox、1 目盛りの指定があっても書ける', async () => {
    const src = await PDFDocument.create()
    const a = src.addPage([200, 300])
    a.node.set(PDFName.MediaBox, src.context.obj([200, 300, 0, 0]))
    a.setCropBox(-50, -50, 150, 1000)
    a.setRotation(degrees(90))
    a.node.set(PDFName.of('UserUnit'), PDFNumber.of(2))
    const out = await PDFDocument.load(await stampPdf(await src.save(), { labels: ['1'], position: 'bottom-left', watermark: { image: await packText(new Uint8Array(30 * 10 * 4), 30, 10, 0), slanted: true, opacity: 0.3, size: 1 } }))
    // 見える範囲は (0, 0)〜(100, 300)
    expect(operators(out, 0)).toContain('0 0.5 -0.5 0 100 0 cm')
    expect(texts(out, 0)).toEqual(['1'])
    expect(operators(out, 0)).toMatch(/Watermark-\d+ gs/)
    expect(operators(out, 0)).toMatch(/Watermark-\d+ Do/)
  })
  it('壊れたファイルは断る', async () => {
    await expect(stampPdf(new Uint8Array([1, 2, 3]), { labels: ['1'], position: 'bottom-left' })).rejects.toThrow('PDF として読めませんでした')
  })
})

describe('balanceStates', () => {
  const run = (s: string) => {
    const out = balanceStates(new Uint8Array(Buffer.from(s, 'latin1')))
    return out && Buffer.from(out).toString('latin1')
  }
  it('釣り合っていれば何もしない', () => {
    expect(run('')).toBeUndefined()
    expect(run('q 1 0 0 1 5 5 cm q Q Q')).toBeUndefined()
  })
  it('相手のない Q は空白にし、足りない Q は末尾に足す', () => {
    expect(run('Q 2 0 0 2 0 0 cm')).toBe('  2 0 0 2 0 0 cm')
    expect(run('2 0 0 2 0 0 cm q q')).toBe('2 0 0 2 0 0 cm q q\nQ\nQ')
    expect(run('q Q Q 1 w q')).toBe('q Q   1 w q\nQ')
  })
  it('文字列・名前・注釈・画像データの中の q と Q は数えない', () => {
    expect(run('q (Q \\) Q (Q) Q) Tj /Q gs [(q)-3(q)] TJ <</q 1>> % Q\nQ')).toBeUndefined()
    expect(run('q BI /W 1 ID \x80 Q EI \x90 Q EI Q')).toBeUndefined()
    expect(run('/q gs[q]Q')).toBeUndefined()
  })
  it('途中で切れた文字列や画像は、触らない', () => {
    expect(run('q (abc')).toBeUndefined()
    expect(run('q BI ID xxxx')).toBeUndefined()
  })
})

it('用紙の大きさが無い、または読めない PDF では、レターとして扱う', async () => {
  const src = await PDFDocument.create()
  const a = src.addPage([200, 300])
  a.node.delete(PDFName.MediaBox)
  a.node.set(PDFName.CropBox, PDFNumber.of(3))
  const out = await PDFDocument.load(await stampPdf(await src.save(), { labels: ['1'], position: 'bottom-left', watermark: undefined }))
  expect(texts(out, 0)).toEqual(['1'])
  expect(operators(out, 0)).toContain('1 0 0 1 30 26 Tm')
})
