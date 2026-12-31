import { decodePDFRawStream, degrees, PDFArray, PDFDict, PDFDocument, PDFName, PDFRawStream, PDFRef, PDFString, StandardFonts } from 'pdf-lib'
import { describe, expect, it } from 'vitest'
import { copyPages, openSource } from '../../core/pdf-copy'
import { describePages, planSplit, type Settings, splitPdf, unusedPages } from './logic'

const settings = (s: Partial<Settings>): Settings => ({ mode: 'extract', ranges: '', every: '2', lines: '', ...s })

/** n ページの PDF。幅は 101, 102, …、本文に SECRET-n と書く */
async function sample(n: number, edit?: (doc: PDFDocument) => void | Promise<void>): Promise<Uint8Array> {
  const doc = await PDFDocument.create()
  const font = await doc.embedFont(StandardFonts.Helvetica)
  for (let i = 1; i <= n; i++) doc.addPage([100 + i, 200]).drawText(`SECRET-${i}`, { x: 5, y: 50, size: 10, font })
  await edit?.(doc)
  return doc.save()
}
const widths = (doc: PDFDocument) => doc.getPages().map((p) => p.getWidth())

/** 使われていないものも含め、ファイルに入っている本文をすべて取り出す（pdf-lib は文字を16進で書く） */
function allText(doc: PDFDocument): string {
  let text = ''
  for (const [, object] of doc.context.enumerateIndirectObjects()) {
    if (!(object instanceof PDFRawStream)) continue
    const raw = new TextDecoder('latin1').decode(decodePDFRawStream(object).decode())
    text += raw.replace(/<([0-9A-F]+)>/g, (_, hex: string) => Buffer.from(hex, 'hex').toString('latin1'))
  }
  return text
}
function link(doc: PDFDocument, from: number, to: number): void {
  const ref = doc.context.register(doc.context.obj({ Type: 'Annot', Subtype: 'Link', Rect: [0, 0, 50, 50], Dest: [doc.getPage(to).ref, 'Fit'] }))
  doc.getPage(from).node.addAnnot(ref)
}
const linkTargets = (doc: PDFDocument, page: number) =>
  doc
    .getPage(page)
    .node.Annots()!
    .asArray()
    .map((a) => doc.context.lookup(a, PDFDict).lookup(PDFName.of('Dest'), PDFArray).get(0))

describe('planSplit', () => {
  it('抜き出す', () => {
    expect(planSplit('資料.pdf', 9, settings({ ranges: '1-2, 5' }))).toEqual([{ name: '資料_抜き出し.pdf', pages: [0, 1, 4] }])
    expect(planSplit('資料.pdf', 9, settings({ ranges: ' ' }))).toBeNull()
    expect(() => planSplit('資料.pdf', 9, settings({ ranges: '10' }))).toThrow('9 ページ')
  })
  it('1ページずつは、並べたときに順番が崩れないよう桁をそろえる', () => {
    const plan = planSplit('v1.2.PDF', 10, settings({ mode: 'each' }))!
    expect(plan).toHaveLength(10)
    expect([plan[0]!.name, plan[9]!.name]).toEqual(['v1.2_01.pdf', 'v1.2_10.pdf'])
  })
  it('nページごと：余りは最後のファイルに入る', () => {
    const plan = planSplit('a.pdf', 7, settings({ mode: 'every', every: '３' }))!
    expect(plan.map((f) => [f.name, f.pages.length])).toEqual([['a_1-3.pdf', 3], ['a_4-6.pdf', 3], ['a_7.pdf', 1]])
    expect(planSplit('a.pdf', 7, settings({ mode: 'every', every: '7' }))).toHaveLength(1)
    expect(planSplit('a.pdf', 7, settings({ mode: 'every', every: '999' }))).toHaveLength(1)
    expect(planSplit('a.pdf', 7, settings({ mode: 'every', every: '' }))).toBeNull()
    for (const every of ['0', '-1', '1.5', '1e2', 'abc']) expect(() => planSplit('a.pdf', 7, settings({ mode: 'every', every }))).toThrow('1 以上の整数')
  })
  it('指定した区切り：1行1ファイル。空の行は飛ばし、同じ名前には番号を付ける', () => {
    const plan = planSplit('a.pdf', 9, settings({ mode: 'custom', lines: '1-3\r\n\n4-8, 1\n1-3\n' }))!
    expect(plan.map((f) => f.name)).toEqual(['a_1-3.pdf', 'a_4-8,1.pdf', 'a_1-3 (2).pdf'])
    expect(plan[1]!.pages).toEqual([3, 4, 5, 6, 7, 0])
    expect(planSplit('a.pdf', 9, settings({ mode: 'custom', lines: '1-3 / 4-8' }))).toHaveLength(2)
    expect(planSplit('a.pdf', 9, settings({ mode: 'custom', lines: '\n \n' }))).toBeNull()
    expect(() => planSplit('a.pdf', 9, settings({ mode: 'custom', lines: '1-3\n\n4-x' }))).toThrow('3 行目')
  })
  it('数字の間が空白だけのとき、つなげて別のページと読まない', () => {
    // 「1 3」を 13 ページ、「1-3 5」を 1-35 ページと読むと、気づかないまま違うページが入る
    for (const text of ['1 3', '1-3 5', '１　３']) {
      expect(() => planSplit('a.pdf', 50, settings({ ranges: text }))).toThrow('「,」')
      expect(() => planSplit('a.pdf', 50, settings({ mode: 'custom', lines: `1\n${text}` }))).toThrow('2 行目')
    }
    expect(planSplit('a.pdf', 50, settings({ ranges: ' 1 - 3 , 5 ' }))![0]!.pages).toEqual([0, 1, 2, 4])
  })
  it('長い指定は名前を途中で切る', () => {
    const plan = planSplit('a.pdf', 99, settings({ mode: 'custom', lines: '1,3,5,7,9,11,13,15,17,19,21,23,25,27,29' }))!
    expect(plan[0]!.name).toBe('a_1,3,5,7,9,11,13,15,17,19,21,23ほか.pdf')
  })
})

it('describePages と unusedPages', () => {
  expect(describePages([0, 1, 2, 4])).toBe('1-3,5')
  expect(describePages([2, 1, 0, 0])).toBe('3-1,1')
  expect(describePages([])).toBe('')
  expect(unusedPages([{ name: '', pages: [0, 2] }], 4)).toEqual([1, 3])
})

describe('splitPdf', () => {
  it('決めたページが決めた順に入る。もとの文書は何度でも使える', async () => {
    const src = await openSource(await sample(4))
    const files = [{ name: 'x', pages: [3, 0] }, { name: 'y', pages: [1] }, { name: 'z', pages: [0, 0] }]
    const done: number[] = []
    const out = (await splitPdf(src, files, (n) => (done.push(n), true)))!
    const docs = await Promise.all(out.map((f) => PDFDocument.load(f.bytes)))
    expect(docs.map(widths)).toEqual([[104, 101], [102], [101, 101]])
    expect(done).toEqual([1, 2, 3])
    expect(allText(docs[0]!)).toContain('SECRET-4')
  })
  it('途中でやめられる', async () => {
    const src = await openSource(await sample(3))
    expect(await splitPdf(src, planSplit('a.pdf', 3, settings({ mode: 'each' }))!, (n) => n < 2)).toBeNull()
  })
})

describe('copyPages', () => {
  it('リンクがあっても、選んでいないページの中身を残さない', async () => {
    const src = await openSource(await sample(3, (doc) => (link(doc, 0, 1), link(doc, 0, 2))))
    const doc = await PDFDocument.load(await (await copyPages(src, [2, 0])).save())
    expect(allText(doc)).toContain('SECRET-1')
    expect(allText(doc)).toContain('SECRET-3')
    expect(allText(doc)).not.toContain('SECRET-2')
    // 残したページへのリンクは、新しい並びのページを指す
    const targets = linkTargets(doc, 1)
    expect(targets[1]).toBe(doc.getPage(0).ref)
    expect(doc.context.lookup(targets[0] as PDFRef)?.toString() ?? 'null').toBe('null')
  })
  it('名前で行き先を指すリンクも、新しいページを指すように直す', async () => {
    const bytes = await sample(3, (doc) => {
      const add = (entry: Record<string, unknown>) =>
        doc.getPage(0).node.addAnnot(doc.context.register(doc.context.obj({ Type: 'Annot', Subtype: 'Link', Rect: [0, 0, 9, 9], ...entry } as never)))
      add({ Dest: PDFString.of('chapter') })
      add({ Dest: 'old' })
      add({ A: { S: 'GoTo', D: PDFString.of('chapter') } })
      add({ Dest: PDFString.of('missing') })
      const leaf = doc.context.register(doc.context.obj({ Names: [PDFString.of('chapter'), { D: [doc.getPage(2).ref, 'Fit'] }] }))
      doc.catalog.set(PDFName.of('Names'), doc.context.obj({ Dests: { Kids: [leaf] } }))
      doc.catalog.set(PDFName.of('Dests'), doc.context.obj({ old: [doc.getPage(1).ref, 'Fit'] }))
    })
    const doc = await PDFDocument.load(await (await copyPages(await openSource(bytes), [2, 1, 0])).save())
    const annots = doc.getPage(2).node.Annots()!.asArray().map((a) => doc.context.lookup(a, PDFDict))
    const at = (dict: PDFDict, key: string) => dict.lookup(PDFName.of(key), PDFArray).get(0)
    expect(at(annots[0]!, 'Dest')).toBe(doc.getPage(0).ref)
    expect(at(annots[1]!, 'Dest')).toBe(doc.getPage(1).ref)
    expect(at(annots[2]!.lookup(PDFName.of('A'), PDFDict), 'D')).toBe(doc.getPage(0).ref)
    expect(annots[3]!.get(PDFName.of('Dest'))).toBeInstanceOf(PDFString)
  })
  it('入力欄の親をたどって、ほかのページの値が入らない', async () => {
    const bytes = await sample(2, (doc) => {
      const form = doc.getForm()
      for (const i of [0, 1]) {
        const field = form.createTextField(`group.name${i + 1}`)
        field.addToPage(doc.getPage(i), { x: 5, y: 5, width: 60, height: 20 })
        field.setText(`VALUE-${i + 1}`)
      }
    })
    const doc = await PDFDocument.load(await (await copyPages(await openSource(bytes), [0])).save())
    expect(allText(doc)).toContain('VALUE-1')
    expect(allText(doc)).not.toContain('VALUE-2')
    const names = doc.context.enumerateIndirectObjects().filter(([, o]) => o instanceof PDFDict && o.has(PDFName.of('FT')))
    expect(names).toHaveLength(1)
  })
  it('全ページで1つの部品表を共有する PDF でも、そのページで使う画像だけを入れる', async () => {
    const bytes = await sample(4, (doc) => {
      const { context } = doc
      const form = (text: string, extra = {}) => context.register(context.stream(`% ${text}`, { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 9, 9], ...extra }))
      const images = context.obj({ Im1: form('IMAGE-1'), Im2: form('IMAGE-2'), Im3: form('IMAGE-3\n/Im4 Do'), Im4: form('IMAGE-4') })
      const shared = context.register(context.obj({ XObject: images }))
      // 「#6D」は m の別の書き方。同じ名前として扱う。4ページ目は何も使わない
      for (const [i, text] of ['/Im1 Do', '/I#6D2 Do', '/Im3 Do', 'q Q'].entries()) {
        doc.getPage(i).node.set(PDFName.of('Resources'), shared)
        doc.getPage(i).node.set(PDFName.of('Contents'), context.obj([context.register(context.flateStream('q')), context.register(context.flateStream(text))]))
      }
    })
    const src = await openSource(bytes)
    const images = async (page: number) => allText(await PDFDocument.load(await (await copyPages(src, [page])).save())).match(/IMAGE-\d/g) ?? []
    expect(await images(0)).toEqual(['IMAGE-1'])
    expect(await images(1)).toEqual(['IMAGE-2'])
    // 部品が自分の部品表を持たず、ページのものを借りているとき
    expect((await images(2)).sort()).toEqual(['IMAGE-3', 'IMAGE-4'])
    expect(await images(3)).toEqual([])
    expect((await PDFDocument.load(await (await copyPages(src, [0, 1])).save())).getPageCount()).toBe(2)
  })
  it('部品が全ページ共通の部品表を自分のものとして指す PDF でも、使わない画像を入れない', async () => {
    const bytes = await sample(2, (doc) => {
      const { context } = doc
      const shared = context.obj({})
      const table = context.register(shared)
      const form = (text: string) => context.register(context.flateStream(text, { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 9, 9], Resources: table }))
      const plain = (text: string) => context.register(context.stream(`% ${text}`, { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 9, 9] }))
      shared.set(PDFName.of('XObject'), context.obj({ Fm1: form('/Im1 Do'), Fm2: form('/Im2 Do'), Im1: plain('IMAGE-1'), Im2: plain('IMAGE-2') }))
      for (const [i, page] of doc.getPages().entries()) {
        page.node.set(PDFName.of('Resources'), table)
        page.node.set(PDFName.of('Contents'), context.register(context.flateStream(`/Fm${i + 1} Do`)))
      }
    })
    const src = await openSource(bytes)
    for (const page of [0, 1]) expect(allText(await PDFDocument.load(await (await copyPages(src, [page])).save())).match(/IMAGE-\d/g)).toEqual([`IMAGE-${page + 1}`])
  })
  it('ページごとに別の一覧でも、中身が共通なら使うものだけにする。名前が ASCII でなくても欠けない', async () => {
    const bytes = await sample(2, (doc) => {
      const { context } = doc
      const plain = (text: string) => context.register(context.stream(`% ${text}`, { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 9, 9] }))
      const [one, two] = [plain('IMAGE-1'), plain('IMAGE-2')]
      for (const [i, page] of doc.getPages().entries()) {
        const images = context.obj({})
        images.set(PDFName.of('#82#94'), one)
        images.set(PDFName.of('#E7#94#BB'), two)
        page.node.set(PDFName.of('Resources'), context.obj({ XObject: images }))
        // 名前のバイトを「#」で書き直さず、そのまま置く
        page.node.set(PDFName.of('Contents'), context.register(context.flateStream(new Uint8Array([0x2f, ...(i ? [0xe7, 0x94, 0xbb] : [0x82, 0x94]), 0x20, 0x44, 0x6f]))))
      }
    })
    const src = await openSource(bytes)
    for (const page of [0, 1]) expect(allText(await PDFDocument.load(await (await copyPages(src, [page])).save())).match(/IMAGE-\d/g)).toEqual([`IMAGE-${page + 1}`])
  })
  it('中身を読み解けないページでは、画像を減らさずすべて残す', async () => {
    const bytes = await sample(2, (doc) => {
      const { context } = doc
      const shared = context.register(context.obj({ XObject: { Im1: context.register(context.stream('IMAGE-1', { Subtype: 'Form' })) } }))
      for (const page of doc.getPages()) {
        page.node.set(PDFName.of('Resources'), shared)
        page.node.set(PDFName.of('Contents'), context.register(context.stream('??', { Filter: 'Unknown' })))
      }
    })
    const doc = await copyPages(await openSource(bytes), [0])
    expect(doc.getPage(0).node.Resources()!.lookup(PDFName.of('XObject'), PDFDict).keys()).toHaveLength(1)
  })
  it('回転と、表示しない層の設定を引き継ぐ', async () => {
    const bytes = await sample(2, (doc) => {
      doc.getPage(1).setRotation(degrees(270))
      const layer = doc.context.register(doc.context.obj({ Type: 'OCG', Name: PDFString.of('draft') }))
      doc.catalog.set(PDFName.of('OCProperties'), doc.context.obj({ OCGs: [layer], D: { OFF: [layer] } }))
    })
    const doc = await PDFDocument.load(await (await copyPages(await openSource(bytes), [1])).save())
    expect(doc.getPage(0).getRotation().angle).toBe(270)
    expect(doc.catalog.lookup(PDFName.of('OCProperties'), PDFDict).lookup(PDFName.of('OCGs'), PDFArray).size()).toBe(1)
    expect(doc.getPage(0).node.keys().map(String).filter((k) => k.includes('Dougubako'))).toEqual([])
  })
  it('空の指定と壊れたファイルを断る', async () => {
    await expect(copyPages(await openSource(await sample(1)), [])).rejects.toThrow('1つ以上')
    await expect(openSource(new Uint8Array())).rejects.toThrow('読めませんでした')
    await expect(openSource(new TextEncoder().encode('%PDF-1.7\nこわれた中身\n%%EOF'))).rejects.toThrow(/PDF/)
    const whole = await sample(3)
    await expect(openSource(whole.slice(0, 40))).rejects.toThrow(/PDF/)
  })
})
