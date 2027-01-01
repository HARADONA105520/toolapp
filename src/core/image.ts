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

let webp: boolean | undefined
/** 保存の形式の選択肢から、このブラウザが書き出せないもの（Safari の WebP）を除く */
export function writable<T extends { value: ImageMime }>(formats: readonly T[]): T[] {
  webp ??= document.createElement('canvas').toDataURL('image/webp').startsWith('data:image/webp')
  return formats.filter((f) => f.value !== 'image/webp' || webp)
}
/** もとのファイルと同じ形式。書き出せなければ PNG */
export const defaultType = (fileType: string): ImageMime => writable([{ value: 'image/jpeg' }, { value: 'image/webp' }] as const).find((f) => f.value === fileType)?.value ?? 'image/png'

/**
 * iPhone などは上限がずっと小さく（約1,600万画素）、超えてもエラーを出さずに何も描かれない。
 * そのまま保存すると真っ白な画像になるので、隅に1点描けるかを確かめる。
 */
export function checkCanvas(canvas: HTMLCanvasElement, ctx: CanvasRenderingContext2D): void {
  const { width, height } = canvas
  if (width * height <= 16_000_000) return
  // 透明を使わない canvas でも見分けられるよう、透明度ではなく色で確かめる（初めは黒）
  ctx.save()
  ctx.fillStyle = '#fff'
  ctx.fillRect(width - 1, height - 1, 1, 1)
  const drawn = ctx.getImageData(width - 1, height - 1, 1, 1).data[0]
  ctx.clearRect(width - 1, height - 1, 1, 1)
  ctx.restore()
  if (!drawn) throw new UserError(`この端末のブラウザでは大きすぎて扱えません（${width} × ${height}）。小さくするか、パソコンで使ってください。`)
}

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
  checkCanvas(canvas, ctx)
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
