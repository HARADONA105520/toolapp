import { UserError } from '../../core/files'

/** 改行・空白をどう扱うかで変わる3通りの数 */
export interface Triple {
  /** 改行・空白を含む */
  all: number
  /** 改行を除く */
  noBreak: number
  /** 改行・空白を除く */
  noSpace: number
}

/** 毎分何字を読むとして計算するか */
export const READ_PER_MINUTE = 500

export const normalizeBreaks = (s: string): string => s.replace(/\r\n?/g, '\n')

const countMatches = (s: string, re: RegExp): number => s.match(re)?.length ?? 0

/** 文字数（Unicode の符号位置の数）。😀 は1、👨‍👩‍👧 は5になる */
const codePoints = (s: string): number => s.length - countMatches(s, /[\ud800-\udbff][\udc00-\udfff]/g)

export function countChars(input: string): Triple {
  const text = normalizeBreaks(input)
  const all = codePoints(text)
  return { all, noBreak: all - countMatches(text, /\n/g), noSpace: all - countMatches(text, /\s/g) }
}

const segmenter = new Intl.Segmenter('ja', { granularity: 'grapheme' })
/**
 * ふつうの日本語と英数字以外の並び。ふつうの文字が2つ続くところでは必ず区切れるので、
 * 重い区切りの処理は、この並びとその前後1文字ずつにだけかける
 */
const NOT_SIMPLE = /[^ -~\u3000-\u3029\u3041-\u3096\u309b-\u30ff\u4e00-\u9fff\uff01-\uff5e]+/g

interface LineSize {
  graphemes: number
  spaces: number
}
function sizeOf(line: string): LineSize {
  let graphemes = line.length
  let spaces = countMatches(line, /\s/g)
  const settle = (from: number, to: number) => {
    const part = line.slice(from, to)
    graphemes -= part.length
    spaces -= countMatches(part, /\s/g)
    for (const { segment } of segmenter.segment(part)) {
      graphemes++
      if (/^\s+$/.test(segment)) spaces++
    }
  }
  let from = 0
  let to = -1
  for (const m of line.matchAll(NOT_SIMPLE)) {
    const start = Math.max(0, m.index - 1)
    if (to < 0) from = start
    else if (start >= to) {
      settle(from, to)
      from = start
    }
    to = Math.min(line.length, m.index + m[0].length + 1)
  }
  if (to >= 0) settle(from, to)
  return { graphemes, spaces }
}

let last: { input: string; sizes: LineSize[] } = { input: '', sizes: [{ graphemes: 0, spaces: 0 }] }
/** 行ごとの見た目の文字数。同じ文章を続けて数えるときは、前の結果を使う */
function lineSizes(input: string): LineSize[] {
  if (last.input !== input) last = { input, sizes: normalizeBreaks(input).split('\n').map(sizeOf) }
  return last.sizes
}

/** 見た目の文字数（書記素）。👨‍👩‍👧 や「か＋濁点」も1と数える */
export function countGraphemes(input: string): Triple {
  const lines = lineSizes(input)
  let noBreak = 0
  let spaces = 0
  for (const line of lines) {
    noBreak += line.graphemes
    spaces += line.spaces
  }
  return { all: noBreak + lines.length - 1, noBreak, noSpace: noBreak - spaces }
}

export const utf8Bytes = (input: string): number => new TextEncoder().encode(normalizeBreaks(input)).length

let sjis: Set<string> | undefined
/** Shift_JIS（Windows で使われる CP932）の2バイト文字の一覧を、ブラウザの復号器から作る */
function sjisDoubleBytes(): Set<string> {
  if (sjis) return sjis
  // JIS では表せるが、Windows の対応表では別の符号位置になっている文字も含める
  const set = new Set('〜−‖—¢£¬')
  const decoder = new TextDecoder('shift_jis')
  for (let hi = 0x81; hi <= 0xfc; hi++) {
    if (hi >= 0xa0 && hi <= 0xdf) continue
    for (let lo = 0x40; lo <= 0xfc; lo++) {
      if (lo === 0x7f) continue
      const c = decoder.decode(new Uint8Array([hi, lo]))
      if (!c.includes('\ufffd') && codePoints(c) === 1) set.add(c)
    }
  }
  return (sjis = set)
}

export interface SjisCount {
  bytes: number
  /** Shift_JIS で表せない文字の数。「?」1バイトとして bytes に入れてある */
  missing: number
  /** 表せない文字の例（重なりなし、10種類まで） */
  samples: string[]
}

export function sjisBytes(input: string): SjisCount {
  const table = sjisDoubleBytes()
  const samples = new Set<string>()
  let bytes = 0
  let missing = 0
  for (const c of normalizeBreaks(input)) {
    const code = c.codePointAt(0)!
    if (code < 0x80 || (code >= 0xff61 && code <= 0xff9f) || c === '¥' || c === '‾') bytes += 1
    else if (table.has(c)) bytes += 2
    else {
      bytes += 1
      missing++
      if (samples.size < 10) samples.add(c)
    }
  }
  return { bytes, missing, samples: [...samples] }
}

/** 行の並び。終わりの改行のあとに文字がなければ、その空の行は数えない */
function linesOf(input: string): string[] {
  const text = normalizeBreaks(input)
  if (!text) return []
  const lines = text.split('\n')
  if (lines.at(-1) === '') lines.pop()
  return lines
}

export const countLines = (input: string): number => linesOf(input).length

/** 段落。空の行のあとか、行頭を全角1字下げた行で、新しい段落が始まると見なす */
export function countParagraphs(input: string): number {
  let count = 0
  let inside = false
  for (const line of linesOf(input)) {
    if (!line.trim()) inside = false
    else if (!inside || line.startsWith('\u3000')) {
      count++
      inside = true
    }
  }
  return count
}

const OPEN = '「『（(〔［[【〈《“'
const CLOSE = '」』）)〕］]】〉》”'

/** 文。「。」「！」「？」、空白か行末が続く「.」、改行で区切る。かっこの中の「。」では区切らない */
export function countSentences(input: string): number {
  let count = 0
  for (const line of linesOf(input)) {
    const chars = [...line]
    let depth = 0
    let pending = false // まだ数えていない文字があるか
    chars.forEach((c, i) => {
      if (OPEN.includes(c)) depth++
      else if (CLOSE.includes(c)) depth = Math.max(0, depth - 1)
      const next = chars[i + 1]
      const ends = '。．｡！？!?'.includes(c) || (c === '.' && (next === undefined || /\s/.test(next)))
      if (ends && depth === 0) {
        if (pending) count++
        pending = false
      } else if (!pending && /[\p{L}\p{N}]/u.test(c)) pending = true
    })
    if (pending) count++
  }
  return count
}

export interface Manuscript {
  sheets: number
  /** 最後の1枚で使った行数 */
  lastRows: number
}
const CELLS = 20
const ROWS = 20

/** 400字詰め（20字×20行）の原稿用紙。1文字1マスで、改行したら次の行へ移る。禁則は考えない */
export function manuscript(input: string): Manuscript {
  const rows = lineSizes(input)
    .slice(0, countLines(input))
    .reduce((n, line) => n + Math.max(1, Math.ceil(line.graphemes / CELLS)), 0)
  if (rows === 0) return { sheets: 0, lastRows: 0 }
  return { sheets: Math.ceil(rows / ROWS), lastRows: ((rows - 1) % ROWS) + 1 }
}

export interface Kind {
  label: string
  count: number
  /** 空白・改行を除いた文字数に対する割合（0〜1） */
  ratio: number
}

/** 文字の種類の内訳。5つを足すと、改行・空白を除いた文字数になる */
export function countKinds(input: string): Kind[] {
  const total = countChars(input).noSpace
  const kanji = countMatches(input, /[\p{Script=Han}〆]/gu)
  const hiragana = countMatches(input, /[\u3041-\u3096\u309d-\u309f]/g)
  const katakana = countMatches(input, /[\u30a1-\u30fa\u30fc-\u30ff\u31f0-\u31ff\uff66-\uff9f]/g)
  const latin = countMatches(input, /[0-9A-Za-z０-９Ａ-Ｚａ-ｚ]/g)
  return [
    ['漢字', kanji] as const,
    ['ひらがな', hiragana] as const,
    ['カタカナ', katakana] as const,
    ['英数字', latin] as const,
    ['記号・その他', total - kanji - hiragana - katakana - latin] as const,
  ].map(([label, count]) => ({ label, count, ratio: total ? count / total : 0 }))
}

/** 読む時間の目安 */
export function readingTime(chars: number): string {
  if (chars <= 0) return '0秒'
  const seconds = Math.ceil((chars * 60) / READ_PER_MINUTE)
  if (seconds < 60) return `約${seconds}秒`
  // 長いときに秒まで出しても意味がないので、10分からは分だけにする
  if (seconds >= 600) {
    const minutes = Math.round(seconds / 60)
    return minutes < 60 ? `約${minutes}分` : `約${Math.floor(minutes / 60)}時間${minutes % 60 ? `${minutes % 60}分` : ''}`
  }
  const rest = seconds % 60
  return `約${Math.floor(seconds / 60)}分${rest ? `${rest}秒` : ''}`
}

/** 目標の文字数との差を文にする */
export function describeTarget(count: number, target: number): string {
  const n = (v: number) => v.toLocaleString('ja-JP')
  if (count === target) return `目標の ${n(target)} 字ちょうどです。`
  const percent = `目標の ${Math.floor((count * 100) / target)}%`
  return count < target ? `あと ${n(target - count)} 字です（いま ${n(count)} 字、${percent}）。` : `${n(count - target)} 字多くなっています（いま ${n(count)} 字、${percent}）。`
}

/** 文字のファイルを読む。UTF-8 か UTF-16（BOM 付き）でなければ Shift_JIS と見なす */
export function decodeText(bytes: Uint8Array): { text: string; encoding: string } {
  const bom16 = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le' : bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : ''
  for (const encoding of bom16 ? [bom16] : ['utf-8', 'shift_jis']) {
    try {
      const decoded = new TextDecoder(encoding, { fatal: true }).decode(bytes)
      if (!decoded.includes('\0')) return { text: decoded, encoding }
    } catch {
      // 次の文字コードを試す
    }
  }
  throw new UserError('文字のファイルとして読めませんでした。Word や PDF は、中の文章をコピーして貼り付けてください。')
}
