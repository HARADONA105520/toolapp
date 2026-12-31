import { UserError } from '../../core/files'

export interface Rgb {
  r: number
  g: number
  b: number
}

const BAD_COLOR = '色として読めません。例: #1a73e8、rgb(26, 115, 232)'

/** #rgb・#rrggbb（# は省ける）・rgb(26, 115, 232) を読む。全角も受ける */
export function parseColor(input: string): Rgb {
  const s = input.normalize('NFKC').trim().toLowerCase()
  if (!s) throw new UserError('色を入れてください。例: #1a73e8')
  const hex = /^#?([0-9a-f]+)$/.exec(s)?.[1]
  if (hex && (hex.length === 4 || hex.length === 8) && s.startsWith('#')) throw new UserError('透けた色は、下の色によって見え方が変わるため計算できません。6桁の色を入れてください。')
  if (hex && (hex.length === 3 || hex.length === 6)) {
    const full = hex.length === 3 ? [...hex].map((c) => c + c).join('') : hex
    const n = parseInt(full, 16)
    return { r: n >> 16, g: (n >> 8) & 255, b: n & 255 }
  }
  const m = /^(?:rgb\s*\()?\s*(\d{1,3})\s*[,\s]\s*(\d{1,3})\s*[,\s]\s*(\d{1,3})\s*\)?$/.exec(s)
  if (!m) throw new UserError(BAD_COLOR)
  const [r, g, b] = [Number(m[1]), Number(m[2]), Number(m[3])]
  if (Math.max(r, g, b) > 255) throw new UserError('RGB の数字は 0〜255 で入れてください。')
  return { r, g, b }
}

export const toHex = (c: Rgb): string => `#${[c.r, c.g, c.b].map((x) => x.toString(16).padStart(2, '0')).join('')}`
export const toRgbText = (c: Rgb): string => `rgb(${c.r}, ${c.g}, ${c.b})`

/** WCAG 2.x の相対輝度（0〜1） */
export function luminance({ r, g, b }: Rgb): number {
  const lin = (x: number) => {
    const c = x / 255
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)
}

/** コントラスト比（1〜21）。順番は問わない */
export function contrast(a: Rgb, b: Rgb): number {
  const [x, y] = [luminance(a), luminance(b)]
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)
}

/** 4.499 を「4.50」と見せると合格に見えるので、四捨五入せず切り捨てる */
export const formatRatio = (ratio: number): string => (Math.floor(ratio * 100 + 1e-9) / 100).toFixed(2)

export interface Hsl {
  h: number
  s: number
  l: number
}

export function toHsl(c: Rgb): Hsl {
  const [r, g, b] = [c.r / 255, c.g / 255, c.b / 255]
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const d = max - min
  const l = (max + min) / 2
  if (d === 0) return { h: 0, s: 0, l }
  const h = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4
  return { h: h * 60, s: d / (1 - Math.abs(2 * l - 1)), l }
}

export function fromHsl({ h, s, l }: Hsl): Rgb {
  const f = (n: number) => {
    const k = (n + h / 30) % 12
    return Math.round(Math.min(1, Math.max(0, l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1)))) * 255)
  }
  return { r: f(0), g: f(8), b: f(4) }
}

const STEP = 1 / 4096

/**
 * color の色相と鮮やかさを保ち、明るさ（HSL の L）だけを動かして、other との比が target 以上になる
 * いちばん近い色を返す。明るくする側・暗くする側の両方を探し、動かす量が少ない方を選ぶ。
 * どこまで動かしても届かないときは null。
 */
export function suggest(color: Rgb, other: Rgb, target: number): Rgb | null {
  if (contrast(color, other) >= target) return color
  const base = toHsl(color)
  for (let d = STEP; d <= 1 + STEP; d += STEP) {
    // 端（黒・白）を飛び越えないよう、はみ出したら端に合わせる
    const found = [base.l - d, base.l + d]
      .filter((l) => l > -STEP && l < 1 + STEP)
      .map((l) => fromHsl({ ...base, l: Math.min(1, Math.max(0, l)) }))
      .map((c) => ({ c, ratio: contrast(c, other) }))
      .filter((x) => x.ratio >= target)
      .sort((a, b) => b.ratio - a.ratio)[0]
    if (found) return found.c
  }
  return null
}

export interface Rule {
  label: string
  note: string
  aa: number
  /** 部品の輪郭には AAA の基準が無い */
  aaa: number | null
}
export const RULES: readonly Rule[] = [
  { label: 'ふつうの文字', note: '下の「大きい文字」より小さい文字', aa: 4.5, aaa: 7 },
  { label: '大きい文字', note: '24px 以上、または 18.66px 以上の太字', aa: 3, aaa: 4.5 },
  { label: 'ボタンの枠や図', note: '操作や理解に必要な形', aa: 3, aaa: null },
]
