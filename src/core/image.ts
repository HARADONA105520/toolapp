/** 画像の読み書きの共通部品。 */
import { UserError } from './files'

export type ImageMime = 'image/jpeg' | 'image/png' | 'image/webp'
export const IMAGE_ACCEPT = 'image/*,.jpg,.jpeg,.png,.webp,.gif,.bmp,.avif'
export const EXT: Record<ImageMime, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }

/** ブラウザの canvas で安全に扱える目安。超えると真っ白になったり落ちたりする */
export const MAX_SIDE = 16384
export const MAX_PIXELS = 268_000_000
/** WebP という形式そのものの上限 */
const MAX_WEBP_SIDE = 16383

/** 画像を開く。写真の向き（EXIF）は反映済みになる。使い終わったら close() する */
export async function openImage(blob: Blob): Promise<ImageBitmap> {
  try {
    return await createImageBitmap(blob, { imageOrientation: 'from-image' })
  } catch {
    // SVG などは createImageBitmap で直接開けないことがある
    const url = URL.createObjectURL(blob)
    try {
      const img = new Image()
      img.src = url
      await img.decode()
      const size = blob.type === 'image/svg+xml' ? svgSize(await blob.text()) : null
      return await (size ? createImageBitmap(img, { resizeWidth: size.width, resizeHeight: size.height }) : createImageBitmap(img))
    } catch {
      throw new UserError('画像として読めませんでした。HEIC など、このブラウザが対応していない形式かもしれません。')
    } finally {
      URL.revokeObjectURL(url)
    }
  }
}

/** 大きさが書かれていない SVG（アイコンに多い）は、viewBox の縦横比で長い辺を 1024px にする。書かれていれば null */
function svgSize(source: string): { width: number; height: number } | null {
  const svg = new DOMParser().parseFromString(source, 'image/svg+xml').documentElement
  if (svg.hasAttribute('width') && svg.hasAttribute('height')) return null
  const box = (svg.getAttribute('viewBox') ?? '').trim().split(/[\s,]+/).map(Number)
  const [w, h] = [box[2] ?? 0, box[3] ?? 0]
  if (!(w > 0 && h > 0)) return null
  const scale = 1024 / Math.max(w, h)
  return { width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(h * scale)) }
}

export function makeCanvas(width: number, height: number): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
  const w = Math.max(1, Math.round(width))
  const h = Math.max(1, Math.round(height))
  if (w > MAX_SIDE || h > MAX_SIDE || w * h > MAX_PIXELS) throw new UserError(`画像が大きすぎます（${w} × ${h}）。小さくしてから使ってください。`)
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new UserError('画像を描く準備ができませんでした。ほかのタブを閉じてから試してください。')
  ctx.imageSmoothingQuality = 'high'
  return { canvas, ctx }
}

/** canvas を画像ファイルにする。quality は 0〜1（PNG では無視される） */
export function canvasToBlob(canvas: HTMLCanvasElement, type: ImageMime, quality = 0.85): Promise<Blob> {
  if (type === 'image/webp' && Math.max(canvas.width, canvas.height) > MAX_WEBP_SIDE) {
    return Promise.reject(new UserError(`WebP で保存できるのは、1辺 ${MAX_WEBP_SIDE} px までです。別の形式を選ぶか、小さくしてください。`))
  }
  return new Promise((resolve, reject) => {
    canvas.toBlob((b) => (b && b.type === type ? resolve(b) : reject(new UserError('画像を書き出せませんでした。別の形式を選んでください。'))), type, quality)
  })
}
