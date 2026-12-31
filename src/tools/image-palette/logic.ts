import { UserError } from '../../core/files'

export interface Rgb {
  r: number
  g: number
  b: number
}
export interface Swatch extends Rgb {
  /** 数えた画素のうちの割合（0〜1） */
  share: number
}

export const toHex = (c: Rgb): string => `#${[c.r, c.g, c.b].map((x) => x.toString(16).padStart(2, '0')).join('')}`
export const toRgbText = (c: Rgb): string => `rgb(${c.r}, ${c.g}, ${c.b})`

export function formatShare(share: number): string {
  const p = share * 100
  if (p > 0 && p < 0.1) return '0.1% 未満'
  // 99.96% を 100.0% と書くと、ほかの色が無いように見える
  if (p < 100 && p > 99.9) return '99.9%'
  return `${p.toFixed(1)}%`
}

/** 色の並びを、上に白か黒の文字を載せて読める方で返す */
export const inkOn = ({ r, g, b }: Rgb): '#000' | '#fff' => {
  const lin = (x: number) => (x / 255) ** 2.2
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b) > 0.18 ? '#000' : '#fff'
}

type Vec = [number, number, number]

/** 人の目の感じ方に近い空間（OKLab）へ。ここでの距離が「色の違い」になる */
export function toOklab({ r, g, b }: Rgb): Vec {
  const lin = (x: number) => (x / 255 <= 0.04045 ? x / 255 / 12.92 : ((x / 255 + 0.055) / 1.055) ** 2.4)
  const [R, G, B] = [lin(r), lin(g), lin(b)]
  const l = Math.cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B)
  const m = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B)
  const s = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B)
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s]
}

interface Bin extends Rgb {
  n: number
  lab: Vec
}

const distance = (a: Vec, b: Vec): number => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2

/** 近い色の画素を1つの升にまとめる（各色 32 段）。升の色は、入った画素の平均 */
function toBins(rgba: ArrayLike<number>): Bin[] {
  const sums = new Map<number, [number, number, number, number]>()
  for (let i = 0; i + 3 < rgba.length; i += 4) {
    if (rgba[i + 3]! < 128) continue // 透けている所は色として数えない
    const [r, g, b] = [rgba[i]!, rgba[i + 1]!, rgba[i + 2]!]
    const key = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3)
    const s = sums.get(key)
    if (s) {
      s[0] += r
      s[1] += g
      s[2] += b
      s[3]++
    } else sums.set(key, [r, g, b, 1])
  }
  // 升の番号順に並べ、画素の並び順が違っても同じ結果になるようにする
  return [...sums]
    .sort((a, b) => a[0] - b[0])
    .map(([, [r, g, b, n]]) => {
      const c = { r: r / n, g: g / n, b: b / n }
      return { ...c, n, lab: toOklab(c) }
    })
}

/**
 * 主な色を最大 count 色、多い順に返す。乱数を使わないので、同じ画像なら毎回同じ結果になる。
 * k-means の最初の中心は「量 × すでに選んだ色からの遠さ」が最大の升を順に選ぶ。
 */
export function extractPalette(rgba: ArrayLike<number>, count: number): Swatch[] {
  const bins = toBins(rgba)
  if (bins.length === 0) throw new UserError('色のある所が見つかりません。全体が透明な画像のようです。')
  const total = bins.reduce((n, b) => n + b.n, 0)

  const centers: Vec[] = [bins.reduce((a, b) => (b.n > a.n ? b : a)).lab]
  const nearest = bins.map((b) => distance(b.lab, centers[0]!))
  while (centers.length < count) {
    let best = -1
    let score = 0
    for (const [i, b] of bins.entries()) {
      if (nearest[i]! <= 0.0004) continue // 選んだ色と見分けが付かない
      // 量をそのまま掛けると小さな差し色が選ばれないので、平方根で和らげる
      const s = Math.sqrt(b.n) * nearest[i]!
      if (s > score) {
        score = s
        best = i
      }
    }
    // 見分けの付かない色しか残っていなければ、そこで終える
    if (best < 0) break
    const next = bins[best]!.lab
    centers.push(next)
    for (const [i, b] of bins.entries()) nearest[i] = Math.min(nearest[i]!, distance(b.lab, next))
  }

  let groups: Bin[][] = []
  let assigned: number[] = []
  for (let turn = 0; turn < 40; turn++) {
    const now = bins.map((b) => {
      let best = 0
      for (let k = 1; k < centers.length; k++) if (distance(b.lab, centers[k]!) < distance(b.lab, centers[best]!)) best = k
      return best
    })
    if (now.every((k, i) => k === assigned[i])) break
    assigned = now
    groups = centers.map(() => [])
    for (const [i, k] of now.entries()) groups[k]!.push(bins[i]!)
    for (const [k, g] of groups.entries()) {
      const n = g.reduce((a, b) => a + b.n, 0)
      if (n) centers[k] = [0, 1, 2].map((d) => g.reduce((a, b) => a + b.lab[d]! * b.n, 0) / n) as Vec
    }
  }

  const merged = new Map<string, Swatch>()
  for (const g of groups) {
    if (g.length === 0) continue
    const n = g.reduce((a, b) => a + b.n, 0)
    const top = g.reduce((a, b) => (b.n > a.n ? b : a))
    // ロゴのような平らな色では、境目のにじみに引っ張られないよう、いちばん多い色をそのまま使う
    const pick = top.n >= n / 2 ? [top] : g
    const m = pick.reduce((a, b) => a + b.n, 0)
    const mean = (key: 'r' | 'g' | 'b') => Math.round(pick.reduce((a, b) => a + b[key] * b.n, 0) / m)
    const c = { r: mean('r'), g: mean('g'), b: mean('b') }
    const same = merged.get(toHex(c))
    if (same) same.share += n / total
    else merged.set(toHex(c), { ...c, share: n / total })
  }
  return [...merged.entries()].sort((a, b) => b[1].share - a[1].share || (a[0] < b[0] ? -1 : 1)).map(([, s]) => s)
}

/** 画面で押した位置を、もとの画像の画素の番号にする。端を押しても範囲を出ない */
export function toPixel(offset: number, shown: number, actual: number): number {
  if (!(shown > 0)) return 0
  return Math.min(actual - 1, Math.max(0, Math.floor((offset / shown) * actual)))
}

/** 数えるために縮めた大きさ。画素が max 個を超えないようにする */
export function sampleSize(width: number, height: number, max = 90_000): { width: number; height: number } {
  const k = Math.min(1, Math.sqrt(max / (width * height)))
  return { width: Math.max(1, Math.floor(width * k)), height: Math.max(1, Math.floor(height * k)) }
}
