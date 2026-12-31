import { splitName } from '../../core/files'
import { EXT, type ImageMime } from '../../core/image'

/** 長い辺が max に収まる大きさ。もとより大きくはしない。max が 0 ならそのまま */
export function fitWithin(width: number, height: number, max: number): { width: number; height: number } {
  const long = Math.max(width, height)
  if (max <= 0 || long <= max) return { width, height }
  const k = max / long
  return { width: Math.max(1, Math.round(width * k)), height: Math.max(1, Math.round(height * k)) }
}

export const outputName = (name: string, type: ImageMime): string => `${splitName(name).base}.${EXT[type]}`

/** 「62% 減」「12% 増」「変化なし」 */
export function describeChange(before: number, after: number): string {
  if (before <= 0) return ''
  const rate = Math.round((1 - after / before) * 100)
  return rate > 0 ? `${rate}% 減` : rate < 0 ? `${-rate}% 増` : '変化なし'
}
