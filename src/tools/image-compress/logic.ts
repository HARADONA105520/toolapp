import { splitName } from '../../core/files'
import { EXT, type ImageMime } from '../../core/image'

/** 長い辺が max に収まる大きさ。もとより大きくはしない。max が 0 ならそのまま */
export function fitWithin(width: number, height: number, max: number): { width: number; height: number } {
  const long = Math.max(width, height)
  if (max <= 0 || long <= max) return { width, height }
  const k = max / long
  return { width: Math.max(1, Math.round(width * k)), height: Math.max(1, Math.round(height * k)) }
}

/** もとの写真と取り違えないよう、印を付ける */
export const outputName = (name: string, type: ImageMime): string => `${splitName(name).base}_軽量.${EXT[type]}`

export interface Made {
  type: string
  width: number
  height: number
  bytes: number
}
/** 形式も縦横も変わらず、容量だけ減らなかったか。そのときは作ったものを使わず、画質の落ちていない元のファイルを使う */
export const isPointless = (before: Made, after: Made): boolean =>
  before.type === after.type && before.width === after.width && before.height === after.height && after.bytes >= before.bytes

/** 「62% 減」「12% 増」「変化なし」 */
export function describeChange(before: number, after: number): string {
  if (before <= 0) return ''
  const rate = Math.round((1 - after / before) * 100)
  return rate > 0 ? `${rate}% 減` : rate < 0 ? `${-rate}% 増` : '変化なし'
}
