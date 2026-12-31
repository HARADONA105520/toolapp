/**
 * ページを別の PDF へ写す。分ける・並べ替える・つなげる道具が使う。
 *
 * pdf-lib の copyPages をそのまま使うと、写すページの中にほかのページへのリンクや入力欄があるとき、
 * 選んでいないページの中身まで、見えない形で新しいファイルに入ってしまう。それを防ぎ、リンクの行き先も直す。
 * 全ページで1つの部品表を共有する PDFで、ほかのページの画像が入るのも防ぐ。
 */
import type { PDFDict, PDFDocument, PDFObject, PDFRef } from 'pdf-lib'
import { UserError } from './files'
import { openPdfForEdit } from './pdf'

const MARK = 'DougubakoPage'
const LAYERS = 'DougubakoLayers'
/** 入力欄が親から受け継ぐ項目 */
const FIELD_KEYS = ['FT', 'Ff', 'V', 'DV', 'DA', 'Q', 'MaxLen', 'Opt', 'T']

/** 写し元として開く。ページを数えられないほど壊れたファイルもここで断る */
export async function openSource(data: ArrayBuffer | Uint8Array): Promise<PDFDocument> {
  const src = await openPdfForEdit(data)
  let count = 0
  try {
    count = src.getPageCount()
  } catch {
    // 目次にあたる部分が壊れていると、開けてもページをたどれない
  }
  if (count === 0) throw new UserError('PDF のページを読み取れませんでした。ファイルが壊れているかもしれません。')
  await detachFields(src)
  await resolveNamedLinks(src)
  await trimSharedImages(src)
  return src
}

/** 入力欄を親から切り離す。親をたどると、ほかのページの入力欄とその値まで写ってしまうため */
async function detachFields(src: PDFDocument): Promise<void> {
  const { PDFArray, PDFDict, PDFName } = await import('pdf-lib')
  const PARENT = PDFName.of('Parent')
  for (const page of src.getPages()) {
    const annots = src.context.lookup(page.node.get(PDFName.of('Annots')))
    if (!(annots instanceof PDFArray)) continue
    for (const item of annots.asArray()) {
      const widget = src.context.lookup(item)
      if (!(widget instanceof PDFDict) || widget.get(PDFName.of('Subtype')) !== PDFName.of('Widget')) continue
      const seen = new Set<PDFDict>([widget])
      let parent = src.context.lookup(widget.get(PARENT))
      while (parent instanceof PDFDict && !seen.has(parent)) {
        seen.add(parent)
        for (const key of FIELD_KEYS.map((k) => PDFName.of(k))) {
          const value = parent.get(key)
          if (value && !widget.get(key)) widget.set(key, value)
        }
        parent = src.context.lookup(parent.get(PARENT))
      }
      widget.delete(PARENT)
    }
  }
}

/**
 * 「第2章」のような名前で行き先を指すリンクを、ページを直接指す形に直す。
 * 名前の対応表は文書側にあって写らないので、そのままだと押しても動かないリンクになる。
 */
async function resolveNamedLinks(src: PDFDocument): Promise<void> {
  const { PDFArray, PDFDict, PDFHexString, PDFName, PDFString } = await import('pdf-lib')
  const look = (object: PDFObject | undefined) => src.context.lookup(object)
  const key = (name: string) => PDFName.of(name)
  const textOf = (object: PDFObject | undefined) =>
    object instanceof PDFName || object instanceof PDFString || object instanceof PDFHexString ? object.decodeText() : undefined
  const table = new Map<string, PDFObject>()

  const old = look(src.catalog.get(key('Dests')))
  if (old instanceof PDFDict) for (const [name, value] of old.entries()) table.set(name.decodeText(), value)
  const names = look(src.catalog.get(key('Names')))
  const nodes = [names instanceof PDFDict ? look(names.get(key('Dests'))) : undefined]
  const seen = new Set<PDFObject>()
  for (let node = nodes.pop(); node || nodes.length; node = nodes.pop()) {
    if (!(node instanceof PDFDict) || seen.has(node)) continue
    seen.add(node)
    const pairs = look(node.get(key('Names')))
    if (pairs instanceof PDFArray) {
      for (let i = 0; i + 1 < pairs.size(); i += 2) {
        const name = textOf(look(pairs.get(i)))
        if (name !== undefined) table.set(name, pairs.get(i + 1))
      }
    }
    const kids = look(node.get(key('Kids')))
    if (kids instanceof PDFArray) nodes.push(...kids.asArray().map(look))
  }
  if (table.size === 0) return

  const resolve = (holder: PDFObject | undefined, name: string) => {
    if (!(holder instanceof PDFDict)) return
    const text = textOf(look(holder.get(key(name))))
    const found = text === undefined ? undefined : look(table.get(text))
    const dest = found instanceof PDFDict ? look(found.get(key('D'))) : found
    if (dest instanceof PDFArray) holder.set(key(name), dest)
  }
  for (const page of src.getPages()) {
    const annots = look(page.node.get(key('Annots')))
    if (!(annots instanceof PDFArray)) continue
    for (const annot of annots.asArray().map(look)) {
      if (!(annot instanceof PDFDict)) continue
      resolve(annot, 'Dest')
      const action = look(annot.get(key('A')))
      if (action instanceof PDFDict && action.get(key('S')) === key('GoTo')) resolve(action, 'D')
    }
  }
}

/** 1バイトを1文字にする。TextDecoder の latin1 は実際には windows-1252 で、0x80〜0x9F が別の文字に変わってしまう */
function byteText(bytes: Uint8Array): string {
  const parts: string[] = []
  for (let i = 0; i < bytes.length; i += 8192) parts.push(String.fromCharCode(...bytes.subarray(i, i + 8192)))
  return parts.join('')
}

/** 「#6D」のような書き方をふつうの文字に直す。pdf-lib が「#」を書き直した名前もそろうよう、2回通す */
const plainName = (name: string): string => {
  const once = (text: string) => text.replace(/#([0-9a-f]{2})/gi, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)))
  return once(once(name))
}

/**
 * 画像の一覧（XObject）に、ほかのページと共通のものが並んでいるとき、ページごとに、実際に使うものだけの一覧へ分ける。
 * そのまま写すと、どのページを抜き出しても全ページの画像が入り、中身がもれるうえ大きさも何十倍になる。
 * 部品（Form・模様・Type3 フォント）が自分の一覧を持つときも同じようにする。
 * 減らすのは画像と Form だけ。使っていないフォントや模様は残る。
 */
async function trimSharedImages(src: PDFDocument): Promise<void> {
  const { decodePDFRawStream, PDFArray, PDFDict, PDFName, PDFRawStream, PDFStream } = await import('pdf-lib')
  const look = (object: PDFObject | undefined) => src.context.lookup(object)
  const key = (name: string) => PDFName.of(name)
  const RESOURCES = key('Resources')
  const XOBJECT = key('XObject')

  /** 一覧の持ち主。holder はページか部品、contents は描く手順 */
  interface Owner {
    holder: PDFDict
    resources: PDFDict
    images: PDFDict
    contents: () => (PDFObject | undefined)[]
  }
  const owners: Owner[] = []
  const add = (holder: PDFDict, table: PDFObject | undefined, contents: Owner['contents']) => {
    const resources = look(table)
    const images = resources instanceof PDFDict ? look(resources.get(XOBJECT)) : undefined
    if (resources instanceof PDFDict && images instanceof PDFDict) owners.push({ holder, resources, images, contents })
  }
  for (const { node } of src.getPages()) {
    add(node, node.getInheritableAttribute(RESOURCES), () => {
      const contents = look(node.get(key('Contents')))
      return contents instanceof PDFArray ? contents.asArray().map(look) : contents ? [contents] : []
    })
  }
  for (const [, object] of src.context.enumerateIndirectObjects()) {
    if (object instanceof PDFStream) add(object.dict, object.dict.get(RESOURCES), () => [object])
    else if (object instanceof PDFDict && object.get(key('Subtype')) === key('Type3')) {
      add(object, object.get(RESOURCES), () => {
        const glyphs = look(object.get(key('CharProcs')))
        return glyphs instanceof PDFDict ? glyphs.values().map(look) : []
      })
    }
  }
  const lists = new Map<PDFDict, number>()
  for (const { images } of owners) lists.set(images, (lists.get(images) ?? 0) + 1)
  const entries = new Map<PDFObject, number>()
  for (const images of lists.keys()) for (const image of new Set(images.values())) entries.set(image, (entries.get(image) ?? 0) + 1)
  const isShared = (images: PDFDict) => lists.get(images)! > 1 || images.values().some((image) => entries.get(image)! > 1)

  /** 描く手順の中に出てくる名前をすべて拾う。多めに拾う分には、画像が余るだけで表示は変わらない */
  const namesIn = (streams: (PDFObject | undefined)[]): string[] =>
    streams.flatMap((stream) => {
      if (!(stream instanceof PDFRawStream)) throw new Error('読み解けない中身')
      const text = byteText(decodePDFRawStream(stream).decode())
      return Array.from(text.matchAll(/\/([^\0\t\n\f\r ()<>[\]{}/%]+)/g), (m) => plainName(m[1]!))
    })
  /** 自分の一覧を持たない Type3 フォントや模様は、使う側の画像を借りて描くことがある */
  const borrows = (resources: PDFDict) => {
    const parts = (name: string) => {
      const table = look(resources.get(key(name)))
      return table instanceof PDFDict ? table.values().map(look) : []
    }
    return (
      parts('Font').some((f) => f instanceof PDFDict && f.get(key('Subtype')) === key('Type3') && !f.has(RESOURCES)) ||
      parts('Pattern').some((p) => p instanceof PDFStream && !p.dict.has(RESOURCES))
    )
  }
  for (const { holder, resources, images, contents } of owners) {
    if (!isShared(images) || borrows(resources)) continue
    const byName = new Map(images.keys().map((k) => [plainName(k.asString().slice(1)), k]))
    const keep = new Set<string>()
    try {
      const queue = namesIn(contents())
      for (let name = queue.pop(); name !== undefined; name = queue.pop()) {
        if (keep.has(name) || !byName.has(name)) continue
        keep.add(name)
        const part = look(images.get(byName.get(name)!))
        if (part instanceof PDFStream && part.dict.get(key('Subtype')) === key('Form') && !part.dict.has(RESOURCES)) queue.push(...namesIn([part]))
      }
    } catch {
      continue // 読み解けないものは、画像が欠けないよう全部残す
    }
    const mine = images.clone()
    for (const [name, k] of byName) if (!keep.has(name)) mine.delete(k)
    const table = resources.clone()
    table.set(XOBJECT, mine)
    holder.set(RESOURCES, table)
  }
}

/** 層の設定を文書に足す。すでにあるとき（いくつもの PDF をつなげるとき）は、後ろに加える */
async function addLayers(out: PDFDocument, added: PDFObject): Promise<void> {
  const { PDFArray, PDFDict, PDFName } = await import('pdf-lib')
  const key = (name: string) => PDFName.of(name)
  const look = (object: PDFObject | undefined) => out.context.lookup(object)
  const list = (dict: PDFDict, name: string) => {
    const value = look(dict.get(key(name)))
    return value instanceof PDFArray ? value.asArray() : []
  }
  const append = (dict: PDFDict, name: string, more: PDFObject[]) => {
    if (more.length) dict.set(key(name), out.context.obj([...list(dict, name), ...more]))
  }
  const now = look(out.catalog.get(key('OCProperties')))
  const next = look(added)
  if (!(next instanceof PDFDict)) return // 壊れた設定で、先に入れた PDF の設定を消さない
  if (!(now instanceof PDFDict)) {
    out.catalog.set(key('OCProperties'), added)
    return
  }
  const defaults = (dict: PDFDict) => {
    const d = look(dict.get(key('D')))
    if (d instanceof PDFDict) return d
    const made = out.context.obj({})
    dict.set(key('D'), made)
    return made
  }
  // 「はじめは全部隠す」という書き方は文書に1つしか持てないので、層ごとの指定に直してから合わせる
  const spell = (dict: PDFDict) => {
    const d = defaults(dict)
    if (d.get(key('BaseState')) !== key('OFF')) return
    const on = new Set(list(d, 'ON'))
    d.set(key('OFF'), out.context.obj(list(dict, 'OCGs').filter((g) => !on.has(g))))
    d.delete(key('BaseState'))
  }
  spell(now)
  spell(next)
  append(now, 'OCGs', list(next, 'OCGs'))
  for (const name of ['ON', 'OFF', 'Order', 'AS', 'RBGroups', 'Locked']) append(defaults(now), name, list(defaults(next), name))
}

/** src の pages 番目（0 から）のページを、その順で into の後ろに足す。into がなければ新しい PDF を作る。src は元の状態に戻す */
export async function copyPages(src: PDFDocument, pages: number[], into?: PDFDocument): Promise<PDFDocument> {
  if (pages.length === 0) throw new UserError('ページを1つ以上選んでください。')
  const { PDFArray, PDFDict, PDFDocument, PDFName, PDFNull, PDFNumber, PDFRef, PDFStream } = await import('pdf-lib')
  const mark = PDFName.of(MARK)
  const layers = PDFName.of(LAYERS)
  const all = src.getPages()
  const wanted = new Set(pages)
  const out = into ?? (await PDFDocument.create())
  const first = all[pages[0]!]!.node
  const layerInfo = src.catalog.get(PDFName.of('OCProperties'))

  // 写す間だけ、ページへの参照の先を目印に置き換える。選んでいないページは空にする
  let copied
  try {
    for (const [i, page] of all.entries()) src.context.assign(page.ref, wanted.has(i) ? src.context.obj({ [MARK]: i }) : PDFNull)
    // 表示・非表示の層の設定は文書側にある。失うと隠した層が見えてしまうので、1ページ目に預けて一緒に写す
    if (layerInfo) first.set(layers, layerInfo)
    copied = await out.copyPages(src, pages)
  } finally {
    first.delete(layers)
    for (const page of all) src.context.assign(page.ref, page.node)
  }
  for (const page of copied) out.addPage(page)

  const carried = copied[0]!.node.get(layers)
  for (const page of copied) page.node.delete(layers)
  if (carried) await addLayers(out, carried)

  // 目印を指しているリンクを、新しいページへつなぎ直す
  const target = new Map<number, PDFRef>()
  for (const [n, i] of pages.entries()) if (!target.has(i)) target.set(i, copied[n]!.ref)
  const alias = new Map<PDFRef, PDFRef>()
  const objects = out.context.enumerateIndirectObjects()
  for (const [ref, object] of objects) {
    const index = object instanceof PDFDict ? object.get(mark) : undefined
    if (index instanceof PDFNumber) alias.set(ref, target.get(index.asNumber())!)
  }
  if (alias.size > 0) {
    const walk = (object: PDFObject): void => {
      if (object instanceof PDFStream) return walk(object.dict)
      const entries: [PDFObject, (ref: PDFRef) => void][] =
        object instanceof PDFDict
          ? object.entries().map(([key, value]) => [value, (ref) => object.set(key, ref)])
          : object instanceof PDFArray
            ? object.asArray().map((value, i) => [value, (ref) => object.set(i, ref)])
            : []
      for (const [value, replace] of entries) {
        if (!(value instanceof PDFRef)) walk(value)
        else if (alias.has(value)) replace(alias.get(value)!)
      }
    }
    for (const [ref, object] of objects) if (!alias.has(ref)) walk(object)
    for (const ref of alias.keys()) out.context.delete(ref)
  }
  return out
}
