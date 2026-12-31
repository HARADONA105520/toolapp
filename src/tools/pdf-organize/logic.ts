import type { PDFDocument } from 'pdf-lib'
import { copyPages } from '../../core/pdf-copy'

export interface PageItem {
  /** もとの PDF での位置（0 から） */
  readonly source: number
  /** もとの向きに足す回転。0・90・180・270 */
  readonly turn: number
}
export type Pages = readonly PageItem[]
/** 選んでいるページ。中身は source */
export type Picked = ReadonlySet<number>

export const initialPages = (count: number): Pages => Array.from({ length: count }, (_, source) => ({ source, turn: 0 }))

/** どんな角度も 0・90・180・270 のどれかにする。90 の倍数でない壊れた値は近い方へ寄せる */
export const normalizeAngle = (angle: number): number => (Number.isFinite(angle) ? (((Math.round(angle / 90) * 90) % 360) + 360) % 360 : 0)

/** 選んだページを、並びを保ったまま index 番目のページの前へ入れる。index が枚数と同じなら末尾 */
export function moveBefore(pages: Pages, picked: Picked, index: number): Pages {
  const isPicked = (p: PageItem) => picked.has(p.source)
  return [...pages.slice(0, index).filter((p) => !isPicked(p)), ...pages.filter(isPicked), ...pages.slice(index).filter((p) => !isPicked(p))]
}

/** 選んだページの先頭が position 番目（1 から）になるように移す。範囲の外は端に寄せる */
export function moveTo(pages: Pages, picked: Picked, position: number): Pages {
  const rest = pages.filter((p) => !picked.has(p.source))
  const at = Math.min(Math.max(Math.trunc(position) - 1, 0), rest.length)
  return [...rest.slice(0, at), ...pages.filter((p) => picked.has(p.source)), ...rest.slice(at)]
}

/** 選んだページをそれぞれ step 枚ぶん前（負）か後ろ（正）へずらす。端に着いたページはそこで止まる */
export function shift(pages: Pages, picked: Picked, step: number): Pages {
  const out = step > 0 ? [...pages].reverse() : [...pages]
  for (let n = 0; n < Math.abs(step); n++) {
    for (let i = 1; i < out.length; i++) {
      if (picked.has(out[i]!.source) && !picked.has(out[i - 1]!.source)) [out[i - 1], out[i]] = [out[i]!, out[i - 1]!]
    }
  }
  return step > 0 ? out.reverse() : out
}

export const rotate = (pages: Pages, picked: Picked, angle: number): Pages =>
  pages.map((p) => (picked.has(p.source) ? { ...p, turn: normalizeAngle(p.turn + angle) } : p))

export const remove = (pages: Pages, picked: Picked): Pages => pages.filter((p) => !picked.has(p.source))

/** 並びも向きも同じか */
export const samePages = (a: Pages, b: Pages): boolean => a.length === b.length && a.every((p, i) => p.source === b[i]!.source && p.turn === b[i]!.turn)

/** 今の並びと向きで新しい PDF を作る。ページは画像にせず写し、回転はもとの向きに足す */
export async function buildPdf(src: PDFDocument, pages: Pages): Promise<Uint8Array> {
  const { degrees } = await import('pdf-lib')
  const out = await copyPages(src, pages.map((p) => p.source))
  for (const [i, page] of out.getPages().entries()) {
    const turn = pages[i]!.turn
    if (turn) page.setRotation(degrees(normalizeAngle(page.getRotation().angle + turn)))
  }
  return out.save()
}
