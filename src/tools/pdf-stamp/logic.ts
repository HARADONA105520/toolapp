import type { PDFArray, PDFPage } from 'pdf-lib'
import { splitName, UserError } from '../../core/files'
import { openPdfForEdit } from '../../core/pdf'

export type Position = 'top-left' | 'top-center' | 'top-right' | 'bottom-left' | 'bottom-center' | 'bottom-right'
export type NumberFormat = 'plain' | 'total' | 'dash'

export interface NumberOptions {
  format: NumberFormat
  start: number
  /** 1ページ目（表紙）には書かず、2ページ目から数え始める */
  skipCover: boolean
}

/** 文字を描いた画像。1色なので、色と「どこに描くか」（不透明さ）に分けて持つ。どちらも圧縮済み */
export interface TextImage {
  width: number
  height: number
  color: Uint8Array
  alpha: Uint8Array
}

export interface Watermark {
  image: TextImage
  slanted: boolean
  /** 濃さ。0〜1 */
  opacity: number
  /** ページに収まる最大の大きさに対する割合。0〜1 */
  size: number
}

export interface Stamp {
  /** ページごとの番号。null のページには書かない */
  labels?: (string | null)[]
  position: Position
  watermark?: Watermark
}

type Matrix = [number, number, number, number, number, number]
export interface Box {
  x: number
  y: number
  width: number
  height: number
}

/** 入力欄の文字を開始番号にする。全角の数字も受ける */
export function parseStart(text: string): number {
  const t = text.normalize('NFKC').trim()
  if (!/^\d{1,5}$/.test(t)) throw new UserError('開始番号は 0〜99999 の整数で入れてください。例: 1')
  return Number(t)
}

export function pageLabels(count: number, o: NumberOptions): (string | null)[] {
  const skipped = o.skipCover ? 1 : 0
  const last = o.start + count - skipped - 1
  return Array.from({ length: count }, (_, i) => {
    if (i < skipped) return null
    const n = o.start + i - skipped
    return o.format === 'total' ? `${n} / ${last}` : o.format === 'dash' ? `- ${n} -` : `${n}`
  })
}

/** 「資料_番号入り.pdf」 */
export function outputName(name: string, numbers: boolean, watermark: boolean): string {
  return `${splitName(name).base}_${[numbers && '番号', watermark && '透かし'].filter(Boolean).join('・')}入り.pdf`
}

const FALLBACK: Box = { x: 0, y: 0, width: 612, height: 792 }

/** 書かれていない・壊れているときは undefined */
function readBox(read: () => PDFArray | undefined): Box | undefined {
  try {
    const b = read()?.asRectangle()
    if (!b || !b.width || !b.height) return undefined
    // 右上と左下が逆に書かれていることもある
    return { x: Math.min(b.x, b.x + b.width), y: Math.min(b.y, b.y + b.height), width: Math.abs(b.width), height: Math.abs(b.height) }
  } catch {
    return undefined
  }
}

/** 実際に見える範囲。CropBox が用紙からはみ出していれば、重なる部分だけになる */
function visibleBox(page: PDFPage): Box {
  const media = readBox(() => page.node.MediaBox()) ?? FALLBACK
  const crop = readBox(() => page.node.CropBox()) ?? media
  const x = Math.max(media.x, crop.x)
  const y = Math.max(media.y, crop.y)
  const width = Math.min(media.x + media.width, crop.x + crop.width) - x
  const height = Math.min(media.y + media.height, crop.y + crop.height) - y
  return width > 0 && height > 0 ? { x, y, width, height } : media
}

/**
 * 「画面で見たままのページ」（左下が原点、右と上が正）から、PDF の中の座標へ直す行列。
 * rotation は時計回りの度数。unit は PDF の 1 目盛りの長さ（ふつうは 1）。
 */
export function viewToPage(box: Box, rotation: number, unit = 1): { width: number; height: number; matrix: Matrix } {
  const { x, y, width: w, height: h } = box
  const k = 1 / unit
  const upright = { width: w * unit, height: h * unit }
  const sideways = { width: h * unit, height: w * unit }
  switch (((rotation % 360) + 360) % 360) {
    case 90:
      return { ...sideways, matrix: [0, k, -k, 0, x + w, y] }
    case 180:
      return { ...upright, matrix: [-k, 0, 0, -k, x + w, y + h] }
    case 270:
      return { ...sideways, matrix: [0, -k, k, 0, x, y + h] }
    default:
      return { ...upright, matrix: [k, 0, 0, k, x, y] }
  }
}

/** ページの中央に、はみ出さないように透かしを置く行列。aspect は 幅 ÷ 高さ */
export function watermarkMatrix(page: { width: number; height: number }, aspect: number, slanted: boolean, size: number): Matrix {
  const angle = slanted ? Math.PI / 4 : 0
  const cos = Math.cos(angle)
  const sin = Math.sin(angle)
  // 高さを 1 としたときの、傾けた文字を囲む四角の大きさ
  const height = Math.min(page.width / (aspect * cos + sin), page.height / (aspect * sin + cos)) * 0.95 * size
  const width = height * aspect
  return [
    width * cos,
    width * sin,
    -height * sin,
    height * cos,
    page.width / 2 - (width * cos - height * sin) / 2,
    page.height / 2 - (width * sin + height * cos) / 2,
  ]
}

const SPACE = new Set([0, 9, 10, 12, 13, 32])
const DELIMITER = new Set([...'()<>[]{}/%'].map((c) => c.charCodeAt(0)))
const isRegular = (b: number): boolean => !SPACE.has(b) && !DELIMITER.has(b)

/**
 * ページの命令の中で、図の状態の保存（q）と復元（Q）の数をそろえる。
 * 釣り合っていないと、後から書き足す番号や透かしの位置と大きさがずれるため。
 * 相手のない Q は、表示するときに無視されるので空白にし、足りない Q は末尾に足す。
 * 釣り合っているときと、命令として読めないときは undefined。
 */
export function balanceStates(bytes: Uint8Array): Uint8Array | undefined {
  const n = bytes.length
  const extra: number[] = []
  let depth = 0
  let i = 0
  while (i < n) {
    const b = bytes[i]!
    if (b === 0x25) {
      // % から行末までは注釈
      while (i < n && bytes[i] !== 10 && bytes[i] !== 13) i++
    } else if (b === 0x28) {
      // ( ) の文字列。かっこは入れ子にでき、\ の次の1文字は区切りと見なさない
      let nest = 0
      do {
        if (bytes[i] === 0x5c) i++
        else if (bytes[i] === 0x28) nest++
        else if (bytes[i] === 0x29) nest--
        i++
      } while (nest > 0 && i < n)
      if (nest > 0) return undefined
    } else if (b === 0x2f) {
      i++
      while (i < n && isRegular(bytes[i]!)) i++
    } else if (!isRegular(b)) {
      i++
    } else {
      const from = i
      while (i < n && isRegular(bytes[i]!)) i++
      if (i - from === 1) {
        if (b === 0x71) depth++
        else if (b === 0x51) {
          if (depth > 0) depth--
          else extra.push(from)
        }
      } else if (i - from === 2 && b === 0x49 && bytes[from + 1] === 0x44) {
        // ID から EI までは、ページに直接書かれた画像のデータ
        for (i++; ; i++) {
          if (i + 1 >= n) return undefined
          const ends = bytes[i] === 0x45 && bytes[i + 1] === 0x49 && SPACE.has(bytes[i - 1]!) && (i + 2 >= n || SPACE.has(bytes[i + 2]!))
          // データの中に偶然「EI」が現れることがあるので、続きが文字かどうかも見る
          if (ends && bytes.subarray(i + 2, i + 12).every((c) => SPACE.has(c) || (c > 32 && c < 127))) break
        }
        i += 2
      }
    }
  }
  if (depth === 0 && extra.length === 0) return undefined
  const out = new Uint8Array(n + depth * 2)
  out.set(bytes)
  for (const at of extra) out[at] = 32
  for (let k = 0; k < depth; k++) out.set([10, 0x51], n + k * 2)
  return out
}

const deflate = async (bytes: Uint8Array<ArrayBuffer>): Promise<Uint8Array> =>
  new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer())

/**
 * 実際に色の付いた範囲。文字の大きさを測る機能は、左の余白の扱いがブラウザで違い、そのままだと中央からずれる。
 * 何も描かれていなければ全体を返す
 */
export function inkBox(rgba: ArrayLike<number>, width: number, height: number): { x: number; y: number; width: number; height: number } {
  let [left, top, right, bottom] = [width, height, -1, -1]
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      if (!rgba[(y * width + x) * 4 + 3]) continue
      if (x < left) left = x
      if (x > right) right = x
      if (y < top) top = y
      bottom = y
    }
  return right < 0 ? { x: 0, y: 0, width, height } : { x: left, y: top, width: right - left + 1, height: bottom - top + 1 }
}

/** canvas の画素（RGBA）から文字の画像を作る。gray は文字の明るさ（0 = 黒） */
export async function packText(rgba: ArrayLike<number>, width: number, height: number, gray: number): Promise<TextImage> {
  const alpha = new Uint8Array(width * height)
  for (let i = 0; i < alpha.length; i++) alpha[i] = rgba[i * 4 + 3]!
  return { width, height, color: await deflate(new Uint8Array(width * height).fill(gray)), alpha: await deflate(alpha) }
}

const FONT_SIZE = 10

/** 番号の左下の位置 */
export function numberOrigin(page: { width: number; height: number }, textWidth: number, position: Position): { x: number; y: number } {
  const mx = Math.min(30, page.width * 0.06)
  const my = Math.min(26, page.height * 0.06)
  return {
    x: position.endsWith('left') ? mx : position.endsWith('right') ? page.width - mx - textWidth : (page.width - textWidth) / 2,
    y: position.startsWith('top') ? page.height - my - FONT_SIZE * 0.72 : my,
  }
}

/** ページの命令をつないで返す。読めない部分があれば空にする */
function readContents(lib: typeof import('pdf-lib'), streams: unknown[]): Uint8Array {
  try {
    const parts = streams.flatMap((s) => (s instanceof lib.PDFRawStream ? [lib.decodePDFRawStream(s).decode()] : []))
    const out = new Uint8Array(parts.reduce((n, p) => n + p.length + 1, 0)).fill(10)
    let at = 0
    for (const p of parts) {
      out.set(p, at)
      at += p.length + 1
    }
    return out
  } catch {
    return new Uint8Array()
  }
}

/** 番号と透かしを書き込んだ PDF を返す */
export async function stampPdf(data: ArrayBuffer | Uint8Array, stamp: Stamp): Promise<Uint8Array> {
  const lib = await import('pdf-lib')
  const doc = await openPdfForEdit(data)
  const font = stamp.labels && (await doc.embedFont(lib.StandardFonts.Helvetica))
  const mark = stamp.watermark
  const plane = { Type: 'XObject', Subtype: 'Image', Width: mark?.image.width, Height: mark?.image.height, ColorSpace: 'DeviceGray', BitsPerComponent: 8, Filter: 'FlateDecode' }
  const image = mark && doc.context.register(doc.context.stream(mark.image.color, { ...plane, SMask: doc.context.register(doc.context.stream(mark.image.alpha, plane)) }))
  for (const [i, page] of doc.getPages().entries()) {
    const label = stamp.labels?.[i]
    if (!label && !image) continue
    const node = page.node
    // 複数のページが同じ「内容の一覧」を使い回していると、書き足したものが全部に出てしまう
    const contents = node.Contents()
    const list = contents instanceof lib.PDFArray
    if (list) node.set(lib.PDFName.Contents, contents.clone())
    const balanced = balanceStates(readContents(lib, list ? contents.asArray().map((c) => doc.context.lookup(c)) : [contents]))
    if (balanced) node.set(lib.PDFName.Contents, doc.context.register(doc.context.flateStream(balanced)))

    const unit = node.lookupMaybe(lib.PDFName.of('UserUnit'), lib.PDFNumber)?.asNumber() || 1
    const view = viewToPage(visibleBox(page), node.Rotate()?.asNumber() ?? 0, unit)
    page.pushOperators(lib.pushGraphicsState(), lib.concatTransformationMatrix(...view.matrix))
    if (mark && image) {
      const state = node.newExtGState('Watermark', doc.context.obj({ Type: 'ExtGState', ca: mark.opacity, CA: mark.opacity }))
      page.pushOperators(
        lib.pushGraphicsState(),
        lib.setGraphicsState(state),
        lib.concatTransformationMatrix(...watermarkMatrix(view, mark.image.width / mark.image.height, mark.slanted, mark.size)),
        lib.drawObject(node.newXObject('Watermark', image)),
        lib.popGraphicsState(),
      )
    }
    if (label && font) page.drawText(label, { ...numberOrigin(view, font.widthOfTextAtSize(label, FONT_SIZE), stamp.position), size: FONT_SIZE, font, color: lib.grayscale(0) })
    page.pushOperators(lib.popGraphicsState())
  }
  return doc.save()
}
