import type { PDFDocument } from 'pdf-lib'
import { splitName, uniqueNames, UserError } from '../../core/files'
import { parsePageRanges } from '../../core/pdf'
import { copyPages } from '../../core/pdf-copy'

export type Mode = 'extract' | 'each' | 'every' | 'custom'

export interface Settings {
  mode: Mode
  /** ページを抜き出す：例 1-3, 5 */
  ranges: string
  /** nページごと：入力欄の文字のまま */
  every: string
  /** 指定した区切り：1行が1ファイル */
  lines: string
}

export interface PlannedFile {
  name: string
  /** 0 から始まるページ番号 */
  pages: number[]
}

/** [0,1,2,4] → 「1-3,5」。続きの番号をまとめる。2ページだけの続きも「1-2」にする */
export function describePages(pages: readonly number[]): string {
  const parts: string[] = []
  for (let i = 0; i < pages.length; ) {
    const start = pages[i]!
    const step = pages[i + 1] === start - 1 ? -1 : 1
    let end = i
    while (pages[end + 1] === pages[end]! + step) end++
    parts.push(end === i ? `${start + 1}` : `${start + 1}-${pages[end]! + 1}`)
    i = end + 1
  }
  return parts.join(',')
}

/** ファイル名に入れるページの表し方。長いときは途中までにする */
function nameLabel(pages: number[]): string {
  const text = describePages(pages)
  return text.length <= 30 ? text : `${text.slice(0, text.lastIndexOf(',', 30))}ほか`
}

/** どんなファイルができるかを、実際に作る前に決める。まだ何も入力されていなければ null */
export function planSplit(fileName: string, pageCount: number, s: Settings): PlannedFile[] | null {
  const split = splitName(fileName)
  const base = split.ext === 'pdf' ? split.base : fileName
  const width = String(pageCount).length
  const no = (index: number) => String(index + 1).padStart(width, '0')

  if (s.mode === 'extract') {
    if (!s.ranges.trim()) return null
    return [{ name: `${base}_抜き出し.pdf`, pages: parsePageRanges(s.ranges, pageCount) }]
  }
  if (s.mode === 'custom') {
    const files: PlannedFile[] = []
    for (const [i, line] of s.lines.split(/\r?\n/).entries()) {
      for (const part of line.split(/[/／]/)) {
        if (!part.trim()) continue
        try {
          const pages = parsePageRanges(part, pageCount)
          files.push({ name: `${base}_${nameLabel(pages)}.pdf`, pages })
        } catch (e) {
          if (e instanceof UserError) throw new UserError(`${i + 1} 行目：${e.message}`)
          throw e
        }
      }
    }
    if (files.length === 0) return null
    const names = uniqueNames(files.map((f) => f.name))
    return files.map((f, i) => ({ ...f, name: names[i]! }))
  }
  let size = 1
  if (s.mode === 'every') {
    const text = s.every.normalize('NFKC').trim()
    if (!text) return null
    size = Number(text)
    if (!/^\d+$/.test(text) || size < 1) throw new UserError('何ページごとに分けるかは、1 以上の整数で入れてください。例: 2')
  }
  const files: PlannedFile[] = []
  for (let from = 0; from < pageCount; from += size) {
    const to = Math.min(from + size, pageCount) - 1
    const pages = Array.from({ length: to - from + 1 }, (_, i) => from + i)
    files.push({ name: `${base}_${from === to ? no(from) : `${no(from)}-${no(to)}`}.pdf`, pages })
  }
  return files
}

/** どのファイルにも入らないページ */
export function unusedPages(files: readonly PlannedFile[], pageCount: number): number[] {
  const used = new Set(files.flatMap((f) => f.pages))
  return Array.from({ length: pageCount }, (_, i) => i).filter((i) => !used.has(i))
}

/** 決めたとおりに PDF を作る。1つ作るごとに onProgress を呼び、false が返ったら途中でやめて null を返す */
export async function splitPdf(
  src: PDFDocument,
  files: readonly PlannedFile[],
  onProgress?: (done: number) => boolean | Promise<boolean>,
): Promise<{ name: string; bytes: Uint8Array }[] | null> {
  const out: { name: string; bytes: Uint8Array }[] = []
  for (const file of files) {
    const doc = await copyPages(src, file.pages)
    out.push({ name: file.name, bytes: await doc.save() })
    if (onProgress && !(await onProgress(out.length))) return null
  }
  return out
}
