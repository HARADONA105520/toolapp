export type Width = 'keep' | 'half' | 'full'

export interface ConvertOptions {
  kana: 'keep' | 'hiragana' | 'katakana'
  alnum: Width
  kanaWidth: Width
  symbol: Width
  space: Width
  letterCase: 'keep' | 'upper' | 'lower' | 'title'
  breaks: 'keep' | 'join' | 'remove'
  blank: 'keep' | 'one' | 'none'
  trim: boolean
  dedupe: boolean
  sort: 'none' | 'asc' | 'desc' | 'reverse'
  number: 'none' | 'dot' | 'colon' | 'tab'
}

export const DEFAULTS: Readonly<ConvertOptions> = {
  kana: 'keep',
  alnum: 'keep',
  kanaWidth: 'keep',
  symbol: 'keep',
  space: 'keep',
  letterCase: 'keep',
  breaks: 'keep',
  blank: 'keep',
  trim: false,
  dedupe: false,
  sort: 'none',
  number: 'none',
}

const shift = (s: string, re: RegExp, by: number): string => s.replace(re, (c) => String.fromCharCode(c.charCodeAt(0) + by))

/* ---------- かな ---------- */

const HALF = '｡｢｣､･ｦｧｨｩｪｫｬｭｮｯｰｱｲｳｴｵｶｷｸｹｺｻｼｽｾｿﾀﾁﾂﾃﾄﾅﾆﾇﾈﾉﾊﾋﾌﾍﾎﾏﾐﾑﾒﾓﾔﾕﾖﾗﾘﾙﾚﾛﾜﾝﾞﾟ'
const FULL = '。「」、・ヲァィゥェォャュョッーアイウエオカキクケコサシスセソタチツテトナニヌネノハヒフヘホマミムメモヤユヨラリルレロワン゛゜'
const toFull = new Map<string, string>()
const toHalf = new Map<string, string>()
for (let i = 0; i < HALF.length; i++) {
  toFull.set(HALF[i]!, FULL[i]!)
  toHalf.set(FULL[i]!, HALF[i]!)
}
// 濁点・半濁点の付く字は、半角では2文字になる
const VOICED: [string, string, string][] = [
  ['ﾞ', 'ｳｶｷｸｹｺｻｼｽｾｿﾀﾁﾂﾃﾄﾊﾋﾌﾍﾎﾜｦ', 'ヴガギグゲゴザジズゼゾダヂヅデドバビブベボヷヺ'],
  ['ﾟ', 'ﾊﾋﾌﾍﾎ', 'パピプペポ'],
]
for (const [mark, halves, fulls] of VOICED) {
  for (let i = 0; i < halves.length; i++) {
    toFull.set(halves[i]! + mark, fulls[i]!)
    toHalf.set(fulls[i]!, halves[i]! + mark)
  }
}

/** 「か」と濁点が別の字になっている文（Mac のファイル名など）を、1字の「が」にまとめる */
const composeKana = (s: string): string => s.replace(/[\u3041-\u30ff][\u3099\u309a]/g, (m) => m.normalize('NFC'))

/** 半角カナと半角の句読点・かぎかっこを全角にする。ｶﾞ は1字の ガ になる */
export const kanaToFull = (s: string): string => composeKana(s).replace(/[ｳｶ-ﾄﾊ-ﾎﾜｦ]ﾞ|[ﾊ-ﾎ]ﾟ|[｡-ﾟ]/g, (m) => toFull.get(m) ?? [...m].map((c) => toFull.get(c)!).join(''))

/** 全角カタカナを半角にする。半角の字がない ヮ・ヰ・ヱ・ヵ・ヶ とひらがなは変えない */
export const kanaToHalf = (s: string): string => composeKana(s).replace(/[。「」、・゛゜ァ-ー]/g, (c) => toHalf.get(c) ?? c)

/** 「一ヶ月」が「一ゖ月」にならないよう、ヵ・ヶ は変えない。半角カナも対象にする */
export const toHiragana = (s: string): string =>
  shift(
    composeKana(s).replace(/[ｦ-ﾟ]+/g, (m) => kanaToFull(m)),
    /[ァ-ヴヽヾ]/g,
    -0x60,
  )

export const toKatakana = (s: string): string => shift(composeKana(s), /[ぁ-ゔゝゞ]/g, 0x60)

/* ---------- 英数・記号・空白 ---------- */

// 決まった差で移せない記号。左が全角、右が半角
const SYMBOL_PAIRS: [string, string][] = [
  ['￥', '¥'],
  ['￠', '¢'],
  ['￡', '£'],
  ['￦', '₩'],
  ['￢', '¬'],
]
const symbolHalf = new Map([...SYMBOL_PAIRS, ['〜', '~'], ['−', '-']] as [string, string][])
const symbolFull = new Map(SYMBOL_PAIRS.map(([f, h]) => [h, f]))

const ALNUM_FULL = /[０-９Ａ-Ｚａ-ｚ]/g
const ALNUM_HALF = /[0-9A-Za-z]/g
const SYMBOL_FULL = /[！-／：-＠［-｀｛-～]/g
const SYMBOL_HALF = /[!-/:-@[-`{-~]/g

function convertWidth(s: string, o: ConvertOptions): string {
  if (o.alnum === 'half') s = shift(s, ALNUM_FULL, -0xfee0)
  if (o.alnum === 'full') s = shift(s, ALNUM_HALF, 0xfee0)
  if (o.kanaWidth === 'half') s = kanaToHalf(s)
  if (o.kanaWidth === 'full') s = kanaToFull(s)
  if (o.symbol === 'half') s = shift(s, SYMBOL_FULL, -0xfee0).replace(/[￥￠￡￦￢〜−]/g, (c) => symbolHalf.get(c)!)
  if (o.symbol === 'full') s = shift(s, SYMBOL_HALF, 0xfee0).replace(/[¥¢£₩¬]/g, (c) => symbolFull.get(c)!)
  if (o.space === 'half') s = s.replace(/\u3000/g, ' ')
  if (o.space === 'full') s = s.replace(/[ \u00a0]/g, '\u3000')
  return s
}

function convertCase(s: string, mode: ConvertOptions['letterCase']): string {
  if (mode === 'upper') return s.toUpperCase()
  if (mode === 'lower') return s.toLowerCase()
  if (mode === 'title') {
    // 「3RD」は 3rd に、「'HELLO'」は 'Hello' に、「WORLD'S」は World's にする
    return s.replace(/[\p{Script=Latin}\p{N}\p{M}]+(?:['’][\p{Script=Latin}\p{N}\p{M}]+)*/gu, (w) => {
      const [first = ''] = w
      return first.toUpperCase() + w.slice(first.length).toLowerCase()
    })
  }
  return s
}

/* ---------- 改行 ---------- */

/** 見た目の幅。全角を2、半角を1と数える */
const widthOf = (s: string): number => {
  let n = 0
  for (const c of s) n += /[\u0000-\u02ff｡-ﾟ]/.test(c) ? 1 : 2
  return n
}
const indentOf = (s: string): number => widthOf(/^[ \t\u3000]*/.exec(s)![0])
/** 箇条書きや見出しの番号で始まる行 */
const STARTS_ITEM = /^[ \t\u3000]*(?:[・●○◎■□◆◇▲△▼▽※★☆•‣◦]|[-*–—][ \t\u3000]|[(（]?[0-9０-９]{1,3}[)）.．、](?![0-9０-９])|[①-⑳]|第[0-9０-９一二三四五六七八九十百]+[章節条項編部])/
const ENDS_SENTENCE = /[。．！？!?.][」』）)】"”’']*$/
const WORD_END = /[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}0-9.,;:!?)\]"'”’%]$/u
const WORD_START = /^[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}0-9(["'“‘$]/u

/**
 * 空でない行をつなぐ。英語の語の間には空白を入れ、行末で切れた語（infor-／mation）は1語に戻す。
 * つないだ文を毎回調べると行が多いときに固まるので、最後の行だけを見る
 */
function glue(lines: string[]): string {
  const parts: string[] = []
  for (const line of lines) {
    if (!parts.length) {
      parts.push(line)
      continue
    }
    const left = parts.pop()!.trimEnd()
    const right = line.trimStart()
    // 「state-of-／the-art」のように、ほかにもハイフンのある語は、もとからのハイフンと見て残す
    if (/\p{L}-\p{L}*-$/u.test(left) || (/\p{L}-$/u.test(left) && /^\p{L}+-\p{L}/u.test(right))) parts.push(left)
    else if (/\p{Ll}[-\u2010\u00ad]$/u.test(left) && /^\p{Ll}/u.test(right)) parts.push(left.slice(0, -1))
    else parts.push(left, WORD_END.test(left) && WORD_START.test(right) ? ' ' : '')
    parts.push(right)
  }
  return parts.join('')
}

/** 空行に挟まれたひとかたまりを、文の途中の改行だけつないで段落に戻す */
function joinBlock(lines: string[]): string[] {
  const widths = lines.map((l) => widthOf(l.trimEnd()))
  const max = widths.reduce((a, b) => Math.max(a, b), 0)
  const indents = lines.map(indentOf)
  const base = indents.reduce((a, b) => Math.min(a, b), Infinity)
  const out: string[][] = []
  for (const [i, line] of lines.entries()) {
    if (i === 0) {
      out.push([line.trimEnd()])
      continue
    }
    const prev = lines[i - 1]!.trimEnd()
    const width = widths[i - 1]!
    const newParagraph =
      STARTS_ITEM.test(line) ||
      indents[i]! > base ||
      // 文の終わりで改行していれば段落の終わり。ただし行の右端まで字があるなら、折り返しがたまたま文末に重なったとみる
      (ENDS_SENTENCE.test(prev) && !(lines.length >= 3 && max >= 40 && width >= max - 2)) ||
      // 幅の半分もない行は見出しか、段落の最後の行
      (max >= 40 && width < max / 2 && !/[、，,]$/.test(prev))
    if (newParagraph) out.push([line.trimEnd()])
    else out.at(-1)!.push(line)
  }
  return out.map(glue)
}

const isBlank = (l: string): boolean => l.trim() === ''

/** 文の途中の改行をつなぐ。空行は残す */
export function joinLines(lines: string[]): string[] {
  const out: string[] = []
  let block: string[] = []
  const flush = () => {
    if (block.length) for (const l of joinBlock(block)) out.push(l)
    block = []
  }
  for (const l of lines) {
    if (isBlank(l)) {
      flush()
      out.push(l)
    } else block.push(l)
  }
  flush()
  return out
}

/* ---------- 行 ---------- */

const collator = new Intl.Collator('ja', { numeric: true })
/** 1行がまるごと1つの数なら、その値。桁区切りのカンマと全角の数字も読む */
function numberOf(line: string): number | undefined {
  const s = line.normalize('NFKC').trim().replace('−', '-')
  return /^[+-]?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(s) ? Number(s.replaceAll(',', '')) : undefined
}

/** 空でない行を小さい順に比べる関数。すべての行が数なら大きさで、ほかは辞書の順（途中の数字は大きさ）で比べる */
function comparer(lines: string[]): (a: string, b: string) => number {
  const values = new Map<string, number>()
  for (const l of lines) {
    const n = numberOf(l)
    if (n === undefined) return collator.compare
    values.set(l, n)
  }
  return (a, b) => values.get(a)! - values.get(b)! || collator.compare(a, b)
}

const NUMBER = { dot: '. ', colon: ': ', tab: '\t' } as const

/** 画面の番号の順に、上から積み重ねて効かせる */
export function convert(input: string, o: ConvertOptions): string {
  let s = input.replace(/\r\n?/g, '\n')
  if (o.kana === 'hiragana') s = toHiragana(s)
  if (o.kana === 'katakana') s = toKatakana(s)
  s = convertCase(convertWidth(s, o), o.letterCase)
  if (s === '') return ''

  // 最後の改行は「空の行」ではないので、いったん外して最後に戻す
  const tail = s.endsWith('\n') ? '\n' : ''
  let lines = (tail ? s.slice(0, -1) : s).split('\n')
  if (o.breaks === 'join') lines = joinLines(lines)
  if (o.breaks === 'remove') lines = [glue(lines.filter((l) => !isBlank(l))).trimStart()]
  if (o.trim) lines = lines.map((l) => l.trim())
  if (o.blank === 'one') lines = lines.filter((l, i) => !isBlank(l) || i === 0 || !isBlank(lines[i - 1]!))
  if (o.blank === 'none') lines = lines.filter((l) => !isBlank(l))
  if (o.dedupe) {
    const seen = new Set<string>()
    lines = lines.filter((l) => isBlank(l) || (!seen.has(l) && seen.add(l)))
  }
  if (o.sort === 'reverse') lines = lines.toReversed()
  if (o.sort === 'asc' || o.sort === 'desc') {
    const sign = o.sort === 'asc' ? 1 : -1
    const filled = lines.filter((l) => !isBlank(l))
    const compare = comparer(filled)
    filled.sort((a, b) => sign * compare(a, b))
    lines = [...filled, ...lines.filter(isBlank)] // 空行が先頭に固まらないように、終わりへ送る
  }
  if (o.number !== 'none') {
    const mark = NUMBER[o.number]
    lines = lines.map((l, i) => `${i + 1}${mark}${l}`)
  }
  return lines.length ? lines.join('\n') + (o.breaks === 'remove' ? '' : tail) : ''
}

const segmenter = new Intl.Segmenter('ja', { granularity: 'grapheme' })
/** 改行を除いた文字数と行数 */
export function measure(s: string): { chars: number; lines: number } {
  if (!s) return { chars: 0, lines: 0 }
  let chars = 0
  for (const { segment } of segmenter.segment(s)) if (!/^[\r\n]+$/.test(segment)) chars++
  return { chars, lines: s.replace(/\r\n?/g, '\n').replace(/\n$/, '').split('\n').length }
}
