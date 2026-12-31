import { splitName, UserError } from '../../core/files'
import type { Jpeg } from './jpeg'

export type Paper = 'fit' | 'a4' | 'a3' | 'b5' | 'letter'
export type Direction = 'auto' | 'portrait' | 'landscape'

export interface PageOptions {
  paper: Paper
  direction: Direction
  /** 余白（mm） */
  margin: number
}

export interface Box {
  x: number
  y: number
  width: number
  height: number
}

/** 縦向きのときの幅と高さ（mm） */
const PAPER_MM: Record<Exclude<Paper, 'fit'>, readonly [number, number]> = {
  a4: [210, 297],
  a3: [297, 420],
  b5: [182, 257], // 日本で使う JIS の B5
  letter: [215.9, 279.4],
}
const MM = 72 / 25.4
/** 画像の大きさに合わせるときの 1 px の長さ（96dpi 相当） */
const PX = 72 / 96
/** これより大きいページは、開けないソフトがある */
const MAX_PAGE = 14400

/** 用紙の大きさと、その中で画像を置く場所を決める。画像の大きさは EXIF の向きを反映したもの。単位は 1/72 インチ、原点は左下 */
export function layout(image: { width: number; height: number }, o: PageOptions): { page: { width: number; height: number }; box: Box } {
  const margin = o.margin * MM
  if (o.paper === 'fit') {
    const k = Math.min(PX, (MAX_PAGE - margin * 2) / Math.max(image.width, image.height))
    // 小さすぎるページも開けないことがあるので、短い辺を 3 以上にする
    const width = Math.max(image.width * k, 3)
    const height = Math.max(image.height * k, 3)
    return { page: { width: width + margin * 2, height: height + margin * 2 }, box: { x: margin, y: margin, width, height } }
  }
  const [short, long] = PAPER_MM[o.paper]
  const landscape = o.direction === 'landscape' || (o.direction === 'auto' && image.width > image.height)
  const page = { width: (landscape ? long : short) * MM, height: (landscape ? short : long) * MM }
  const k = Math.min((page.width - margin * 2) / image.width, (page.height - margin * 2) / image.height)
  const width = image.width * k
  const height = image.height * k
  return { page, box: { x: (page.width - width) / 2, y: (page.height - height) / 2, width, height } }
}

/** EXIF の向き 5〜8 は縦と横が入れ替わる */
export const uprightSize = (width: number, height: number, orientation: number): { width: number; height: number } =>
  orientation >= 5 ? { width: height, height: width } : { width, height }

/**
 * PDF の画像は 1 × 1 の四角に描かれる。それを、向きを直しながら box に置く行列。
 * 記録のままの画像の右向き・上向きが、正しい向きで見たときにどちらを向くかで決まる。
 */
export function imageMatrix(orientation: number, { x, y, width: w, height: h }: Box): [number, number, number, number, number, number] {
  switch (orientation) {
    case 2:
      return [-w, 0, 0, h, x + w, y]
    case 3:
      return [-w, 0, 0, -h, x + w, y + h]
    case 4:
      return [w, 0, 0, -h, x, y + h]
    case 5:
      return [0, -h, -w, 0, x + w, y + h]
    case 6:
      return [0, -h, w, 0, x, y + h]
    case 7:
      return [0, h, w, 0, x, y]
    case 8:
      return [0, h, -w, 0, x + w, y]
    default:
      return [w, 0, 0, h, x, y]
  }
}

/** 劣化なしで縮めた RGB の画像（PNG と同じ方式） */
export interface Packed {
  width: number
  height: number
  packed: Uint8Array
}

const BAND = 256

/** 不透明な RGBA を帯ごとに読み、劣化なしで縮める。帯に分けるのは、大きい画像でメモリを使いすぎないため */
export async function packPixels(width: number, height: number, read: (y: number, rows: number) => ArrayLike<number>): Promise<Packed> {
  const zip = new CompressionStream('deflate')
  const writer = zip.writable.getWriter()
  const result = new Response(zip.readable).arrayBuffer()
  const stride = width * 3
  let above = new Uint8Array(stride)
  let line = new Uint8Array(stride)
  for (let y = 0; y < height; y += BAND) {
    const rows = Math.min(BAND, height - y)
    const rgba = read(y, rows)
    const out = new Uint8Array(rows * (stride + 1))
    for (let r = 0; r < rows; r++) {
      let costNone = 0
      let costLeft = 0
      let costAbove = 0
      for (let i = 0, p = r * width * 4; i < stride; p += 4) {
        for (let c = 0; c < 3; c++, i++) {
          const v = rgba[p + c]!
          line[i] = v
          costNone += v < 128 ? v : 256 - v
          const left = (v - (i >= 3 ? line[i - 3]! : 0)) & 255
          costLeft += left < 128 ? left : 256 - left
          const up = (v - above[i]!) & 255
          costAbove += up < 128 ? up : 256 - up
        }
      }
      // 隣との差で書くとよく縮む。行ごとに、いちばん小さくなりそうな書き方を選ぶ
      const at = r * (stride + 1)
      const kind = costNone <= costLeft && costNone <= costAbove ? 0 : costLeft <= costAbove ? 1 : 2
      out[at] = kind
      for (let i = 0; i < stride; i++) out[at + 1 + i] = line[i]! - (kind === 0 ? 0 : kind === 1 ? (i >= 3 ? line[i - 3]! : 0) : above[i]!)
      ;[above, line] = [line, above]
    }
    await writer.write(out)
  }
  await writer.close()
  return { width, height, packed: new Uint8Array(await result) }
}

export type Picture = Jpeg | Packed

/** 画像1枚を1ページにして PDF を作る。load は i 番目の画像を読む関数で、1枚ずつ順に呼ばれる */
export async function buildPdf(count: number, load: (i: number) => Promise<Picture>, options: PageOptions, onProgress?: (done: number) => void): Promise<Uint8Array> {
  if (count === 0) throw new UserError('画像を選んでください。')
  const { concatTransformationMatrix, drawObject, PDFDocument, popGraphicsState, pushGraphicsState } = await import('pdf-lib')
  const doc = await PDFDocument.create()
  const { context } = doc
  for (let i = 0; i < count; i++) {
    const p = await load(i)
    const common = { Type: 'XObject', Subtype: 'Image', Width: p.width, Height: p.height, BitsPerComponent: 8 }
    let image
    let orientation = 1
    if ('data' in p) {
      orientation = p.orientation
      const space = p.components === 4 ? 'DeviceCMYK' : p.components === 3 ? 'DeviceRGB' : 'DeviceGray'
      image = context.stream(p.data, {
        ...common,
        Filter: 'DCTDecode',
        ColorSpace: p.icc ? ['ICCBased', context.register(context.flateStream(p.icc, { N: p.components, Alternate: space }))] : space,
        // CMYK の JPEG は、濃さを逆さにして記録するのが慣例
        ...(p.components === 4 ? { Decode: [1, 0, 1, 0, 1, 0, 1, 0] } : {}),
      })
    } else {
      image = context.stream(p.packed, { ...common, ColorSpace: 'DeviceRGB', Filter: 'FlateDecode', DecodeParms: { Predictor: 15, Colors: 3, BitsPerComponent: 8, Columns: p.width } })
    }
    const { page: size, box } = layout(uprightSize(p.width, p.height, orientation), options)
    const page = doc.addPage([size.width, size.height])
    const name = page.node.newXObject('Image', context.register(image))
    page.pushOperators(pushGraphicsState(), concatTransformationMatrix(...imageMatrix(orientation, box)), drawObject(name), popGraphicsState())
    onProgress?.(i + 1)
  }
  return doc.save()
}

/** もともと劣化のある形式。劣化なしで入れると何倍にもふくらむので、高い画質の JPEG に変える */
export const isLossySource = (file: { name: string; type: string }): boolean => /^(webp|avif)$/.test(splitName(file.name).ext) || /^image\/(webp|avif)$/.test(file.type)
