import { PDFArray, PDFDict, PDFDocument, PDFName, PDFString } from 'pdf-lib'
import { describe, expect, it } from 'vitest'
import { mergePdfs, outputName } from './logic'

async function sample(sizes: [number, number][]): Promise<Uint8Array> {
  const doc = await PDFDocument.create()
  for (const s of sizes) doc.addPage(s)
  return doc.save()
}

describe('mergePdfs', () => {
  it('渡した順にページが並ぶ', async () => {
    const out = await mergePdfs([
      { name: 'b.pdf', data: await sample([[200, 300]]) },
      { name: 'a.pdf', data: await sample([[400, 500], [600, 700]]) },
    ])
    const doc = await PDFDocument.load(out)
    expect(doc.getPages().map((p) => p.getWidth())).toEqual([200, 400, 600])
  })
  it('壊れたファイルは名前を添えて知らせる', async () => {
    await expect(mergePdfs([{ name: '壊れ.pdf', data: new Uint8Array([1, 2, 3]) }])).rejects.toThrow('壊れ.pdf')
  })
  it('空なら断る', async () => {
    await expect(mergePdfs([])).rejects.toThrow('PDF を選んでください')
  })
  it('2つ目の PDF の中のリンクが、つなげた後の正しいページを指す', async () => {
    const doc = await PDFDocument.create()
    for (const w of [100, 200, 300]) doc.addPage([w, 100])
    const annot = doc.context.register(doc.context.obj({ Type: 'Annot', Subtype: 'Link', Rect: [0, 0, 50, 50], Dest: [doc.getPage(2).ref, 'Fit'] }))
    doc.getPage(0).node.set(PDFName.of('Annots'), doc.context.obj([annot]))
    const out = await PDFDocument.load(await mergePdfs([{ name: 'a', data: await sample([[10, 10]]) }, { name: 'b', data: await doc.save() }]))
    const link = out.getPage(1).node.lookup(PDFName.of('Annots'), PDFArray).lookup(0, PDFDict)
    expect(link.lookup(PDFName.of('Dest'), PDFArray).get(0)).toBe(out.getPage(3).ref)
    expect(out.getPageCount()).toBe(4)
  })
  it('隠した層の設定を、どの PDF の分も引き継ぐ', async () => {
    const layered = async (name: string, state: (layers: unknown[]) => object) => {
      const doc = await PDFDocument.create()
      const page = doc.addPage([100, 100])
      const layers = ['隠す', '見せる'].map((n) => doc.context.register(doc.context.obj({ Type: 'OCG', Name: PDFString.of(name + (n === '隠す' ? '-off' : '-on')) })))
      page.node.set(PDFName.of('Resources'), doc.context.obj({ Properties: { A: layers[0]!, B: layers[1]! } }))
      doc.catalog.set(PDFName.of('OCProperties'), doc.context.obj({ OCGs: layers, D: state(layers) } as never))
      return { name, data: await doc.save() }
    }
    const out = await PDFDocument.load(
      await mergePdfs([await layered('a', ([off]) => ({ OFF: [off] })), { name: 'なし', data: await sample([[10, 10]]) }, await layered('b', ([, on]) => ({ BaseState: 'OFF', ON: [on] }))]),
    )
    const info = out.catalog.lookup(PDFName.of('OCProperties'), PDFDict)
    const names = (list: PDFArray) => list.asArray().map((r) => out.context.lookup(r, PDFDict).lookup(PDFName.of('Name'), PDFString).decodeText())
    expect(names(info.lookup(PDFName.of('OCGs'), PDFArray))).toEqual(['a-off', 'a-on', 'b-off', 'b-on'])
    const d = info.lookup(PDFName.of('D'), PDFDict)
    expect(names(d.lookup(PDFName.of('OFF'), PDFArray))).toEqual(['a-off', 'b-off'])
    // ページが使う層と、設定にある層が同じものを指していること
    const used = out.getPage(2).node.lookup(PDFName.of('Resources'), PDFDict).lookup(PDFName.of('Properties'), PDFDict).get(PDFName.of('A'))
    expect(info.lookup(PDFName.of('OCGs'), PDFArray).get(2)).toBe(used)
  })
})

it('保存名は末尾の .pdf だけを外す', () => {
  expect(['報告書 v1.2', '結合.pdf', 'a.PDF', '  ', '.pdf'].map(outputName)).toEqual(['報告書 v1.2.pdf', '結合.pdf', 'a.pdf', '結合.pdf', '結合.pdf'])
})
