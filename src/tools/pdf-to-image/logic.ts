import { splitName, UserError } from '../../core/files'
import { EXT, type ImageMime, MAX_PIXELS, MAX_SIDE } from '../../core/image'
import { parsePageRanges } from '../../core/pdf'

export interface Size {
  width: number
  height: number
}

/** 空欄なら全ページ。同じページを2回書いても画像は1枚だけにする */
export function choosePages(input: string, pageCount: number): number[] {
  if (!input.trim()) return Array.from({ length: pageCount }, (_, i) => i)
  return [...new Set(parsePageRanges(input, pageCount))]
}

/** ページの大きさ（1/72 インチ単位）と細かさから、画像の大きさを出す */
export function pixelSize(page: Size, dpi: number): Size {
  const side = (pt: number) => Math.max(1, Math.round((pt * dpi) / 72))
  return { width: side(page.width), height: side(page.height) }
}

/** ブラウザで描ける大きさを超えるページがあれば断る。index は0から */
export function assertDrawable(index: number, page: Size, dpi: number): Size {
  const size = pixelSize(page, dpi)
  if (size.width > MAX_SIDE || size.height > MAX_SIDE || size.width * size.height > MAX_PIXELS) {
    throw new UserError(`${index + 1} ページ目は ${dpi}dpi だと ${size.width} × ${size.height} px になり、大きすぎて画像にできません。細かさを下げるか、このページを外してください。`)
  }
  return size
}

/** 「資料_03.png」。番号はページ番号で、名前順に並ぶように桁をそろえる */
export function imageName(pdfName: string, index: number, pageCount: number, type: ImageMime): string {
  return `${splitName(pdfName).base}_${String(index + 1).padStart(String(pageCount).length, '0')}.${EXT[type]}`
}

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff
  for (const b of bytes) {
    c ^= b
    for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1
  }
  return (c ^ 0xffffffff) >>> 0
}

/**
 * 画像に細かさ（dpi）を書き込む。canvas の画像には正しい値が入らず、
 * 文書に貼ったり印刷したりすると、もとのページと違う大きさになるため。
 */
export async function withDpi(blob: Blob, dpi: number): Promise<Blob> {
  const head = new Uint8Array(await blob.slice(0, 33).arrayBuffer())
  const text = (from: number, to: number) => String.fromCharCode(...head.subarray(from, to))
  if (text(1, 4) === 'PNG' && text(12, 16) === 'IHDR') {
    const chunk = new Uint8Array(21)
    const view = new DataView(chunk.buffer)
    const perMeter = Math.round(dpi / 0.0254)
    view.setUint32(0, 9)
    chunk.set([0x70, 0x48, 0x59, 0x73], 4) // pHYs
    view.setUint32(8, perMeter)
    view.setUint32(12, perMeter)
    chunk[16] = 1
    view.setUint32(17, crc32(chunk.subarray(4, 17)))
    return new Blob([head, chunk, blob.slice(33)], { type: blob.type })
  }
  if (head[0] === 0xff && head[1] === 0xd8 && text(6, 10) === 'JFIF') {
    head.set([1, dpi >> 8, dpi & 255, dpi >> 8, dpi & 255], 13)
    return new Blob([head, blob.slice(33)], { type: blob.type })
  }
  return blob
}
