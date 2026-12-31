import { splitName } from '../../core/files'
import { EXT, type ImageMime, MAX_PIXELS, MAX_SIDE } from '../../core/image'

export type Direction = 'column' | 'row' | 'grid'
/** small・large は一番小さい・大きい画像にそろえる。none はそのままの大きさで置く */
export type Sizing = 'small' | 'large' | 'none'

export interface Size {
  w: number
  h: number
}
export interface Rect extends Size {
  x: number
  y: number
}
export interface Options {
  direction: Direction
  sizing: Sizing
  /** 格子の列の数 */
  columns: number
  /** 画像と画像の間（px） */
  gap: number
  /** まわりにも間隔をあけるか */
  outer: boolean
  /** 格子で、マスいっぱいに広げて端を切るか。そろえない（none）ときは使わない */
  cover: boolean
}
export interface Placed {
  /** もとの画像のどこを使うか（画素） */
  from: Rect
  /** 仕上がりのどこに置くか（画素、整数） */
  to: Rect
}
export interface Layout {
  width: number
  height: number
  /** 大きすぎるので全体を縮めた割合。縮めていなければ 1 */
  scale: number
  items: Placed[]
}

/** 仕上がりの長い辺の上限。WebP は形式の決まりで 16383 px まで */
export const maxSideOf = (type: ImageMime): number => (type === 'image/webp' ? 16383 : MAX_SIDE)

/** 縮める前の置き場所。cell が画像を置く枠、draw が画像そのものの大きさ */
function plan(sizes: readonly Size[], o: Options): { w: number; h: number; items: { from: Rect; to: Rect }[] } {
  const edge = o.outer ? o.gap : 0
  const pick = o.sizing === 'small' ? Math.min : Math.max
  const whole = (s: Size): Rect => ({ x: 0, y: 0, w: s.w, h: s.h })

  if (o.direction === 'grid') {
    const cell = { w: pick(...sizes.map((s) => s.w)), h: pick(...sizes.map((s) => s.h)) }
    const cols = Math.min(Math.max(1, Math.round(o.columns)), sizes.length)
    const rows = Math.ceil(sizes.length / cols)
    const items = sizes.map((s, i) => {
      const x = edge + (i % cols) * (cell.w + o.gap)
      const y = edge + Math.floor(i / cols) * (cell.h + o.gap)
      if (o.cover && o.sizing !== 'none') {
        const k = Math.max(cell.w / s.w, cell.h / s.h)
        const from = { w: cell.w / k, h: cell.h / k }
        return { from: { x: (s.w - from.w) / 2, y: (s.h - from.h) / 2, ...from }, to: { x, y, ...cell } }
      }
      const k = o.sizing === 'none' ? 1 : Math.min(cell.w / s.w, cell.h / s.h)
      const to = { w: s.w * k, h: s.h * k }
      return { from: whole(s), to: { x: x + (cell.w - to.w) / 2, y: y + (cell.h - to.h) / 2, ...to } }
    })
    return { w: cols * cell.w + (cols - 1) * o.gap + edge * 2, h: rows * cell.h + (rows - 1) * o.gap + edge * 2, items }
  }

  // 縦は幅を、横は高さをそろえる。横を基準に計算し、縦は縦横を入れ替えて使う
  const down = o.direction === 'column'
  const cross = (s: Size) => (down ? s.w : s.h)
  const target = pick(...sizes.map(cross))
  let at = edge
  const items = sizes.map((s) => {
    const k = o.sizing === 'none' ? 1 : target / cross(s)
    const to = { w: s.w * k, h: s.h * k }
    const side = edge + (target - cross(to)) / 2
    const placed = { from: whole(s), to: down ? { x: side, y: at, ...to } : { x: at, y: side, ...to } }
    at += (down ? to.h : to.w) + o.gap
    return placed
  })
  const long = at - o.gap + edge
  const short = target + edge * 2
  return down ? { w: short, h: long, items } : { w: long, h: short, items }
}

/** 並べた後の大きさと置き場所。上限を超えるときは、全体を同じ割合で縮める */
export function layout(sizes: readonly Size[], options: Options, maxSide = MAX_SIDE, maxPixels = MAX_PIXELS): Layout {
  if (sizes.length === 0) return { width: 0, height: 0, scale: 1, items: [] }
  const p = plan(sizes, options)
  const scale = Math.min(1, maxSide / Math.max(p.w, p.h), Math.sqrt(maxPixels / (p.w * p.h)))
  const width = Math.max(1, scale < 1 ? Math.floor(p.w * scale) : Math.round(p.w))
  const height = Math.max(1, scale < 1 ? Math.floor(p.h * scale) : Math.round(p.h))
  // 端の位置を丸めてから大きさを出す。大きさを別に丸めると、間隔 0 でも細い隙間ができる
  const span = (start: number, length: number, limit: number): [number, number] => {
    const a = Math.min(Math.round(start * scale), limit - 1)
    const b = Math.min(Math.max(Math.round((start + length) * scale), a + 1), limit)
    return [a, b - a]
  }
  return {
    width,
    height,
    scale,
    items: p.items.map(({ from, to }) => {
      const [x, w] = span(to.x, to.w, width)
      const [y, h] = span(to.y, to.h, height)
      return { from, to: { x, y, w, h } }
    }),
  }
}

/** 数の欄の値。読めないときは fallback、範囲の外なら端の値にする */
export function readNumber(text: string, min: number, max: number, fallback: number): number {
  const t = text.normalize('NFKC').trim()
  const n = t === '' ? NaN : Number(t)
  return Number.isFinite(n) ? Math.min(Math.max(Math.round(n), min), max) : fallback
}

export const outputName = (name: string, type: ImageMime): string => {
  const base = name.trim()
  // 「.jpg」まで書かれていても、選んだ形式の拡張子に付け替える。「2027.1.15」の点は残す
  const { base: stem, ext } = splitName(base)
  return `${(['jpg', 'jpeg', 'png', 'webp'].includes(ext) ? stem : base) || '並べた画像'}.${EXT[type]}`
}
