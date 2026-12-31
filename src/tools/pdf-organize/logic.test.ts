import { decodePDFRawStream, degrees, PDFDocument, PDFName, PDFNumber, PDFRawStream, StandardFonts } from 'pdf-lib'
import { describe, expect, it } from 'vitest'
import { openSource } from '../../core/pdf-copy'
import { buildPdf, initialPages, moveBefore, moveTo, normalizeAngle, type Pages, remove, rotate, samePages, shift } from './logic'

const order = (pages: Pages) => pages.map((p) => p.source).join('')
const five = initialPages(5)
const pick = (...n: number[]) => new Set(n)

describe('並べ替え', () => {
  it('moveBefore：離れたページもまとめて動く', () => {
    expect(order(moveBefore(five, pick(0, 3), 2))).toBe('10324')
    expect(order(moveBefore(five, pick(1), 5))).toBe('02341')
    expect(order(moveBefore(five, pick(4), 0))).toBe('40123')
    expect(order(moveBefore(five, pick(2), 2))).toBe('01234')
    expect(order(moveBefore(five, pick(2), 3))).toBe('01234')
    expect(order(moveBefore(five, pick(0, 1, 2, 3, 4), 2))).toBe('01234')
  })
  it('moveTo：動かしたあとの番号で指定し、範囲の外は端に寄せる', () => {
    expect(order(moveTo(five, pick(0), 3))).toBe('12034')
    expect(order(moveTo(five, pick(3, 4), 1))).toBe('34012')
    expect(order(moveTo(five, pick(0, 1), 5))).toBe('23401')
    expect(order(moveTo(five, pick(2), -9))).toBe('20134')
  })
  it('shift：端で止まり、選んだものどうしは追い越さない', () => {
    expect(order(shift(five, pick(2), -1))).toBe('02134')
    expect(order(shift(five, pick(0, 1), -1))).toBe('01234')
    expect(order(shift(five, pick(0, 2), -1))).toBe('02134')
    expect(order(shift(five, pick(3, 4), 1))).toBe('01234')
    expect(order(shift(five, pick(0, 1), 2))).toBe('23014')
    expect(order(shift(five, pick(1), 99))).toBe('02341')
    expect(order(shift([], pick(1), 1))).toBe('')
  })
  it('もとの並びを書き換えない（元に戻すため）', () => {
    shift(five, pick(1), 2)
    rotate(five, pick(1), 90)
    expect(five).toEqual(initialPages(5))
  })
})

it('回転・削除・比べる', () => {
  expect([-90, 0, 360, 450, -450, 89, NaN].map(normalizeAngle)).toEqual([270, 0, 0, 90, 270, 90, 0])
  const turned = rotate(rotate(five, pick(1), -90), pick(1), -90)
  expect(turned.map((p) => p.turn)).toEqual([0, 180, 0, 0, 0])
  expect(samePages(five, turned)).toBe(false)
  expect(samePages(five, rotate(turned, pick(1), 180))).toBe(true)
  expect(order(remove(five, pick(0, 4)))).toBe('123')
  expect(samePages(five, remove(five, pick(4)))).toBe(false)
})

describe('buildPdf', () => {
  async function sample(): Promise<Uint8Array> {
    const doc = await PDFDocument.create()
    const font = await doc.embedFont(StandardFonts.Helvetica)
    for (const [i, angle] of [0, 90, 270].entries()) {
      const page = doc.addPage([101 + i, 200])
      page.drawText(`PAGE-${i}`, { font, size: 10 })
      page.setRotation(degrees(angle))
    }
    return doc.save()
  }
  it('並びと向きが反映され、もとの回転に足される', async () => {
    const src = await openSource(await sample())
    const pages: Pages = [{ source: 2, turn: 180 }, { source: 0, turn: 0 }, { source: 1, turn: 90 }]
    const doc = await PDFDocument.load(await buildPdf(src, pages))
    expect(doc.getPages().map((p) => [p.getWidth(), p.getRotation().angle])).toEqual([[103, 90], [101, 0], [102, 180]])
    // 続けて保存しても、前の回転が積み重ならない
    const again = await PDFDocument.load(await buildPdf(src, pages))
    expect(again.getPages().map((p) => p.getRotation().angle)).toEqual([90, 0, 180])
  })
  it('文字を文字のまま残す', async () => {
    const doc = await PDFDocument.load(await buildPdf(await openSource(await sample()), [{ source: 1, turn: 0 }]))
    const streams = doc.context.enumerateIndirectObjects().flatMap(([, o]) => (o instanceof PDFRawStream ? [Buffer.from(decodePDFRawStream(o).decode()).toString('latin1')] : []))
    expect(streams.join()).toContain(`<${Buffer.from('PAGE-1').toString('hex').toUpperCase()}> Tj`)
    expect(streams.join()).not.toContain(Buffer.from('PAGE-0').toString('hex').toUpperCase())
  })
  it('親から受け継いだ回転にも足す', async () => {
    const made = await PDFDocument.create()
    made.addPage([100, 200])
    made.catalog.Pages().set(PDFName.of('Rotate'), PDFNumber.of(90))
    const doc = await PDFDocument.load(await buildPdf(await openSource(await made.save()), [{ source: 0, turn: 90 }]))
    expect(doc.getPage(0).getRotation().angle).toBe(180)
  })
  it('空の並びと壊れたファイルを断る', async () => {
    await expect(buildPdf(await openSource(await sample()), [])).rejects.toThrow('1つ以上')
    await expect(openSource(new Uint8Array([1, 2, 3]))).rejects.toThrow('PDF')
  })
})
