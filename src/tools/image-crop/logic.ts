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
/** もとの画像を「左右反転 → 時計回りに90度を turns 回」の順に動かした向き */
export interface Orientation {
  turns: number
  flip: boolean
}
export type Handle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w'

export const RATIOS = [
  { value: 'free', label: '自由', ratio: null },
  { value: '1:1', label: '1:1（正方形）', ratio: 1 },
  { value: '4:3', label: '4:3', ratio: 4 / 3 },
  { value: '16:9', label: '16:9', ratio: 16 / 9 },
  { value: '3:2', label: '3:2', ratio: 3 / 2 },
  { value: '35:45', label: '証明写真 35:45', ratio: 35 / 45 },
] as const
export type RatioId = (typeof RATIOS)[number]['value']

/** 幅 ÷ 高さ。自由なら null。swap で縦と横を入れ替える */
export function ratioOf(id: RatioId, swap = false): number | null {
  const ratio = RATIOS.find((r) => r.value === id)!.ratio
  return ratio === null ? null : swap ? 1 / ratio : ratio
}

const clamp = (v: number, min: number, max: number): number => Math.min(Math.max(v, min), Math.max(min, max))
export const wholeRect = (size: Size): Rect => ({ x: 0, y: 0, w: size.w, h: size.h })
export const isWhole = (r: Rect, size: Size): boolean => r.w === size.w && r.h === size.h

export function moveRect(r: Rect, dx: number, dy: number, size: Size): Rect {
  return { ...r, x: clamp(Math.round(r.x + dx), 0, size.w - r.w), y: clamp(Math.round(r.y + dy), 0, size.h - r.h) }
}

/** 角 (ax, ay) を留めたまま、dirX・dirY の向きへ広げた四角。画像の外には出ない。比があるときは幅を基準にする */
function fromCorner(ax: number, ay: number, dirX: number, dirY: number, w: number, h: number, ratio: number | null, size: Size): Rect {
  const maxW = dirX > 0 ? size.w - ax : ax
  const maxH = dirY > 0 ? size.h - ay : ay
  let rw = w
  let rh = h
  if (ratio) {
    rw = clamp(w, 1, Math.min(maxW, maxH * ratio))
    rh = rw / ratio
  }
  rw = clamp(Math.round(rw), 1, maxW)
  rh = clamp(Math.round(rh), 1, maxH)
  return { x: dirX > 0 ? ax : ax - rw, y: dirY > 0 ? ay : ay - rh, w: rw, h: rh }
}

/** つまみを (dx, dy) だけ動かした四角。反対側の辺や角は動かない */
export function resizeRect(r: Rect, handle: Handle, dx: number, dy: number, ratio: number | null, size: Size): Rect {
  const hx = handle.includes('e') ? 1 : handle.includes('w') ? -1 : 0
  const hy = handle.includes('s') ? 1 : handle.includes('n') ? -1 : 0
  let w = r.w + dx * hx
  const h = r.h + dy * hy
  if (ratio) w = hx && hy ? (w + h * ratio) / 2 : hx ? w : h * ratio
  return fromCorner(hx < 0 ? r.x + r.w : r.x, hy < 0 ? r.y + r.h : r.y, hx < 0 ? -1 : 1, hy < 0 ? -1 : 1, w, h, ratio, size)
}

/** 2点を対角にした新しい四角。a が留まる側 */
export function drawRect(ax: number, ay: number, bx: number, by: number, ratio: number | null, size: Size): Rect {
  const x0 = clamp(Math.round(ax), 0, size.w)
  const y0 = clamp(Math.round(ay), 0, size.h)
  const dx = clamp(bx, 0, size.w) - x0
  const dy = clamp(by, 0, size.h) - y0
  const dirX = dx < 0 || x0 === size.w ? -1 : 1
  const dirY = dy < 0 || y0 === size.h ? -1 : 1
  const w = Math.abs(dx)
  const h = Math.abs(dy)
  return fromCorner(x0, y0, dirX, dirY, ratio ? Math.max(w, h * ratio) : w, h, ratio, size)
}

/** 中心と広さをなるべく保って、縦横比をそろえる。fill なら画像に収まる最大にする */
export function fitRatio(r: Rect, ratio: number | null, size: Size, fill = isWhole(r, size)): Rect {
  if (!ratio) return r
  const most = Math.min(size.w, size.h * ratio)
  const width = fill ? most : Math.min(Math.sqrt(r.w * r.h * ratio), most)
  const w = clamp(Math.round(width), 1, size.w)
  const h = clamp(Math.round(width / ratio), 1, size.h)
  return moveRect({ x: r.x + (r.w - w) / 2, y: r.y + (r.h - h) / 2, w, h }, 0, 0, size)
}

/** 数値の欄から1つ変える。はみ出すときは、大きさを優先して位置をずらす */
export function setValue(r: Rect, key: keyof Rect, value: number, ratio: number | null, size: Size): Rect {
  if (!Number.isFinite(value)) return r
  const v = Math.round(value)
  if (key === 'x') return moveRect({ ...r, x: v }, 0, 0, size)
  if (key === 'y') return moveRect({ ...r, y: v }, 0, 0, size)
  let { w, h } = r
  if (ratio) {
    const width = clamp(key === 'w' ? v : v * ratio, 1, Math.min(size.w, size.h * ratio))
    w = clamp(Math.round(width), 1, size.w)
    h = clamp(Math.round(width / ratio), 1, size.h)
  } else if (key === 'w') w = clamp(v, 1, size.w)
  else h = clamp(v, 1, size.h)
  return moveRect({ x: r.x, y: r.y, w, h }, 0, 0, size)
}

export const orientedSize = (source: Size, o: Orientation): Size => (o.turns % 2 ? { w: source.h, h: source.w } : { ...source })
export const turnRight = (o: Orientation): Orientation => ({ turns: (o.turns + 1) % 4, flip: o.flip })
export const turnLeft = (o: Orientation): Orientation => ({ turns: (o.turns + 3) % 4, flip: o.flip })
/** いま見えている向きのまま左右を反転する。回転の後の反転は、反転の後の逆回転と同じ */
export const mirror = (o: Orientation): Orientation => ({ turns: (4 - o.turns) % 4, flip: !o.flip })

/** 画像と一緒に枠を回す・反転する。size は動かす前の大きさ */
export const turnRectRight = (r: Rect, size: Size): Rect => ({ x: size.h - r.y - r.h, y: r.x, w: r.h, h: r.w })
export const turnRectLeft = (r: Rect, size: Size): Rect => ({ x: r.y, y: size.w - r.x - r.w, w: r.h, h: r.w })
export const mirrorRect = (r: Rect, size: Size): Rect => ({ ...r, x: size.w - r.x - r.w })

/** もとの画像の座標を、向きを変えた後の座標へ移す行列（canvas の setTransform と同じ並び） */
export function orientMatrix(source: Size, o: Orientation): [number, number, number, number, number, number] {
  let [a, b, c, d, e, f] = o.flip ? [-1, 0, 0, 1, source.w, 0] : [1, 0, 0, 1, 0, 0]
  let height = source.h
  let width = source.w
  for (let i = 0; i < o.turns; i++) {
    ;[a, b, c, d, e, f] = [0 - b, a, 0 - d, c, height - f, e]
    ;[width, height] = [height, width]
  }
  return [a, b, c, d, e, f]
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
export const outputName = (name: string, type: ImageMime): string => `${splitName(name).base}_切り抜き.${EXT[type]}`
