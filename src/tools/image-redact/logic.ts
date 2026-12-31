import { splitName } from '../../core/files'
import { EXT, type ImageMime } from '../../core/image'

/** 画像の画素を単位にした四角。値はすべて整数 */
export interface Rect {
  x: number
  y: number
  w: number
  h: number
}
export interface Size {
  w: number
  h: number
}
export type Kind = 'fill' | 'mosaic' | 'blur'
export interface Mark {
  id: number
  kind: Kind
  rect: Rect
}

export const KINDS: readonly { value: Kind; label: string }[] = [
  { value: 'fill', label: '黒塗り' },
  { value: 'mosaic', label: 'モザイク' },
  { value: 'blur', label: 'ぼかし' },
]
export const kindLabel = (kind: Kind): string => KINDS.find((k) => k.value === kind)!.label

const clamp = (v: number, min: number, max: number): number => Math.min(Math.max(v, min), Math.max(min, max))

/** 2点を対角にした四角。囲んだ所が端の1画素も残らないよう、外側へ丸める */
export function rectFromPoints(ax: number, ay: number, bx: number, by: number, size: Size): Rect {
  const x = clamp(Math.floor(Math.min(ax, bx)), 0, size.w - 1)
  const y = clamp(Math.floor(Math.min(ay, by)), 0, size.h - 1)
  const right = clamp(Math.ceil(Math.max(ax, bx)), x + 1, size.w)
  const bottom = clamp(Math.ceil(Math.max(ay, by)), y + 1, size.h)
  return { x, y, w: right - x, h: bottom - y }
}

export function moveRect(r: Rect, dx: number, dy: number, size: Size): Rect {
  return { ...r, x: clamp(Math.round(r.x + dx), 0, size.w - r.w), y: clamp(Math.round(r.y + dy), 0, size.h - r.h) }
}

/** hx・hy は動かす辺（-1 = 左・上、1 = 右・下、0 = 動かさない） */
export function resizeRect(r: Rect, hx: number, hy: number, dx: number, dy: number, size: Size): Rect {
  let [left, top, right, bottom] = [r.x, r.y, r.x + r.w, r.y + r.h]
  if (hx < 0) left = clamp(Math.floor(left + dx), 0, right - 1)
  if (hx > 0) right = clamp(Math.ceil(right + dx), left + 1, size.w)
  if (hy < 0) top = clamp(Math.floor(top + dy), 0, bottom - 1)
  if (hy > 0) bottom = clamp(Math.ceil(bottom + dy), top + 1, size.h)
  return { x: left, y: top, w: right - left, h: bottom - top }
}

/** キーボードで足す囲みの最初の場所。画像の中央に、幅と高さの4分の1 */
export function centerRect(size: Size): Rect {
  const w = Math.max(1, Math.round(size.w / 4))
  const h = Math.max(1, Math.round(size.h / 4))
  return moveRect({ x: (size.w - w) / 2, y: (size.h - h) / 2, w, h }, 0, 0, size)
}

/** 縮めた画面に描くときの四角。もとの範囲を必ず覆うよう外側へ丸める */
export function scaleRect(r: Rect, from: Size, to: Size): Rect {
  const kx = to.w / from.w
  const ky = to.h / from.h
  return rectFromPoints(r.x * kx, r.y * ky, (r.x + r.w) * kx, (r.y + r.h) * ky, to)
}

/**
 * モザイク・ぼかしのマスの数。囲みの短い辺を6つほどに分け、文字1つの形が残らない粗さにする。
 * もとの画像の大きさから決めるので、画面の見本と保存する画像で同じ粗さになる。
 */
export function gridFor(r: Rect, size: Size): { cols: number; rows: number } {
  const cell = Math.max(8, Math.min(r.w, r.h) / 6, Math.max(size.w, size.h) / 100)
  return { cols: Math.max(1, Math.round(r.w / cell)), rows: Math.max(1, Math.round(r.h / cell)) }
}

/**
 * RGBA の画素をマスごとの平均に置き換える。もとの画素は1つも残らない。
 * smooth ならマスの間をなめらかにつなぐ（ぼかし）。平均だけから作るので、読み取れる量はモザイクと変わらない。
 */
export function coarsen(data: Uint8ClampedArray, w: number, h: number, wantCols: number, wantRows: number, smooth: boolean): void {
  const cols = clamp(Math.round(wantCols), 1, w)
  const rows = clamp(Math.round(wantRows), 1, h)
  const colOf = new Uint32Array(w)
  for (let c = 0; c < cols; c++) colOf.fill(c, Math.floor((c * w) / cols), Math.floor(((c + 1) * w) / cols))
  // 透明な所の色が混ざらないよう、色は不透明度を掛けて足す
  let grid = new Float64Array(cols * rows * 4)
  for (let r = 0; r < rows; r++) {
    const y0 = Math.floor((r * h) / rows)
    const y1 = Math.floor(((r + 1) * h) / rows)
    for (let y = y0; y < y1; y++) {
      for (let x = 0, i = y * w * 4; x < w; x++, i += 4) {
        const g = (r * cols + colOf[x]!) * 4
        const a = data[i + 3]!
        grid[g]! += data[i]! * a
        grid[g + 1]! += data[i + 1]! * a
        grid[g + 2]! += data[i + 2]! * a
        grid[g + 3]! += a
      }
    }
    for (let c = 0; c < cols; c++) {
      const n = (y1 - y0) * (Math.floor(((c + 1) * w) / cols) - Math.floor((c * w) / cols))
      for (let k = 0; k < 4; k++) grid[(r * cols + c) * 4 + k]! /= n
    }
  }
  const put = (i: number, r: number, g: number, b: number, a: number) => {
    data[i] = a ? r / a : 0
    data[i + 1] = a ? g / a : 0
    data[i + 2] = a ? b / a : 0
    data[i + 3] = a
  }
  if (!smooth) {
    for (let r = 0; r < rows; r++) {
      for (let y = Math.floor((r * h) / rows); y < Math.floor(((r + 1) * h) / rows); y++) {
        for (let x = 0, i = y * w * 4; x < w; x++, i += 4) {
          const g = (r * cols + colOf[x]!) * 4
          put(i, grid[g]!, grid[g + 1]!, grid[g + 2]!, grid[g + 3]!)
        }
      }
    }
    return
  }
  grid = soften(grid, cols, rows)
  // 横の位置ごとの、左のマスの番号と混ぜる割合。どの行でも同じなので先に出しておく
  const leftOf = new Uint32Array(w)
  const rightOf = new Uint32Array(w)
  const mixOf = new Float64Array(w)
  for (let x = 0; x < w; x++) {
    const gx = clamp(((x + 0.5) * cols) / w - 0.5, 0, cols - 1)
    const c = Math.floor(gx)
    leftOf[x] = c * 4
    rightOf[x] = Math.min(c + 1, cols - 1) * 4
    mixOf[x] = gx - c
  }
  const line = new Float64Array(cols * 4)
  for (let y = 0; y < h; y++) {
    const gy = clamp(((y + 0.5) * rows) / h - 0.5, 0, rows - 1)
    const r = Math.floor(gy)
    const f = gy - r
    const top = r * cols * 4
    const low = Math.min(r + 1, rows - 1) * cols * 4
    for (let k = 0; k < line.length; k++) line[k] = grid[top + k]! * (1 - f) + grid[low + k]! * f
    for (let x = 0, i = y * w * 4; x < w; x++, i += 4) {
      const a = leftOf[x]!
      const b = rightOf[x]!
      const t = mixOf[x]!
      put(i, line[a]! * (1 - t) + line[b]! * t, line[a + 1]! * (1 - t) + line[b + 1]! * t, line[a + 2]! * (1 - t) + line[b + 2]! * t, line[a + 3]! * (1 - t) + line[b + 3]! * t)
    }
  }
}

/** 隣のマスと 1:2:1 で混ぜる。端は自分自身で補う */
function soften(grid: Float64Array, cols: number, rows: number): Float64Array<ArrayBuffer> {
  const pass = (src: Float64Array, step: number, length: number, index: (i: number) => number) => {
    const out = new Float64Array(src.length)
    for (let i = 0; i < cols * rows; i++) {
      const at = index(i)
      const before = at > 0 ? i - step : i
      const after = at < length - 1 ? i + step : i
      for (let k = 0; k < 4; k++) out[i * 4 + k] = (src[before * 4 + k]! + 2 * src[i * 4 + k]! + src[after * 4 + k]!) / 4
    }
    return out
  }
  const across = pass(grid, 1, cols, (i) => i % cols)
  return pass(across, cols, rows, (i) => Math.floor(i / cols))
}

/**
 * 描く順番。黒塗りを先に済ませ、最後にもう一度塗る。
 * 先に塗らないと、重なったモザイクやぼかしに黒塗りの下の色が混ざる。後で塗らないと、黒が薄まる。
 */
export function paintOrder(marks: readonly Mark[]): Mark[] {
  const fills = marks.filter((m) => m.kind === 'fill')
  const others = marks.filter((m) => m.kind !== 'fill')
  return others.length ? [...fills, ...others, ...fills] : fills
}

/** 画面に収めると細くて見えなくなるほど縦に長いか（ページ全体のスクリーンショットなど） */
export const isTall = (size: Size): boolean => size.h > size.w * 3

/** 画面の見本を描くときの縮める割合。縦に長い画像は幅を広く見せるので、そのぶん細かく描く */
export function previewScale(size: Size): number {
  const long = Math.max(size.w, size.h)
  return Math.min(1, Math.max(1600 / long, isTall(size) ? Math.min(720 / size.w, 8000 / size.h) : 0))
}

/** 矢印キー1回で動く量。大きい写真でも画面上でほぼ同じだけ動く */
export const keyStep = (size: Size, fine: boolean): number => (fine ? 1 : Math.max(1, Math.round(Math.max(size.w, size.h) / 200)))

/** 開いたファイルと同じ形式で保存する。書き出せない形式は PNG にする */
export const defaultType = (fileType: string): ImageMime => (fileType === 'image/jpeg' || fileType === 'image/webp' ? fileType : 'image/png')
export const outputName = (name: string, type: ImageMime): string => `${splitName(name).base}_隠した画像.${EXT[type]}`
