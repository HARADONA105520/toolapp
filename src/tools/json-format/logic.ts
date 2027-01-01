/**
 * JSON の読み書き。JSON.parse は大きな整数を丸め、同じキーを黙って捨てるので使わない。
 * 数字と文字列は、もとの書き方（raw）をそのまま持ち続ける。
 */
import Papa from 'papaparse'
import { UserError } from '../../core/files'

export interface Entry {
  key: string
  rawKey: string
  value: JsonNode
}
export type JsonNode =
  | { type: 'object'; entries: Entry[] }
  | { type: 'array'; items: JsonNode[] }
  | { type: 'string' | 'number' | 'literal'; raw: string }

export interface Place {
  /** 1から */
  line: number
  /** 1から。絵文字なども1文字と数える */
  column: number
}
export interface Excerpt {
  before: string
  at: string
  after: string
}

/** 読めなかった場所の付いたエラー */
export class JsonError extends UserError {
  override name = 'JsonError'
  readonly offset: number
  readonly place: Place
  readonly excerpt: Excerpt
  constructor(message: string, text: string, offset: number) {
    super(message)
    this.offset = offset
    this.place = placeOf(text, offset)
    this.excerpt = excerptOf(text, offset)
  }
}

export function placeOf(text: string, offset: number): Place {
  const head = text.slice(0, offset)
  const lines = head.split(/\r\n|\r|\n/)
  return { line: lines.length, column: [...lines.at(-1)!].length + 1 }
}

const EXCERPT = 40
function excerptOf(text: string, offset: number): Excerpt {
  const head = [...(text.slice(Math.max(0, offset - 400), offset).split(/[\r\n]/).at(-1) ?? '')]
  const tail = [...text.slice(offset, offset + 400).split(/[\r\n]/)[0]!]
  return {
    before: (head.length > EXCERPT ? '…' : '') + head.slice(-EXCERPT).join(''),
    at: tail[0] ?? '',
    after: tail.slice(1, 1 + EXCERPT).join('') + (tail.length > EXCERPT + 1 ? '…' : ''),
  }
}

/** これより深い入れ子は断る。画面を落とさないための上限 */
export const MAX_DEPTH = 1000

const NUMBER = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y
const WORD = /[\p{L}\p{N}_$]+/uy
const HEX4 = /^[0-9a-fA-F]{4}$/

export interface Parsed {
  root: JsonNode
  /** 同じオブジェクトの中で2回以上出たキー。初めの5つだけ */
  duplicates: { key: string; place: Place }[]
  /** duplicates に入りきらなかった分も合わせた数 */
  duplicateCount: number
}

export function parseJson(text: string): Parsed {
  let i = text.charCodeAt(0) === 0xfeff ? 1 : 0
  const duplicateAt: { key: string; offset: number }[] = []

  const fail = (message: string, at = i): never => {
    throw new JsonError(message, text, at)
  }
  const match = (re: RegExp): string => {
    re.lastIndex = i
    return re.exec(text)?.[0] ?? ''
  }

  const skip = () => {
    for (;;) {
      const c = text.charCodeAt(i)
      if (c === 0x20 || c === 0x0a || c === 0x0d || c === 0x09) i++
      else break
    }
    const c = text[i]
    if (c === '\u3000' || c === '\u00a0' || c === '\ufeff') fail('全角の空白など、JSON で使えない空白があります。半角の空白に直してください。')
    if (c === '#' || (c === '/' && (text[i + 1] === '/' || text[i + 1] === '*'))) fail('JSON にはコメントを書けません。この部分を消してください。')
  }
  const unclosed = (open: number) => fail(`${placeOf(text, open).line} 行目の「${text[open]}」が閉じていません。「${text[open] === '{' ? '}' : ']'}」を足してください。`)

  const readString = (): string => {
    const start = i++
    for (;;) {
      const c = text.charCodeAt(i)
      if (c === 0x22) return text.slice(start, ++i)
      if (Number.isNaN(c)) fail('文字列が閉じていません。終わりに " を足してください。', start)
      if (c < 0x20) {
        fail(c === 0x0a || c === 0x0d ? '文字列の途中で改行しています。" で閉じるか、改行を \\n と書いてください。' : '文字列の中に、そのまま書けない制御文字（タブなど）があります。タブは \\t と書いてください。')
      }
      if (c === 0x5c) {
        const e = text[i + 1]
        if (e === 'u') {
          if (!HEX4.test(text.slice(i + 2, i + 6))) fail('\\u のあとには、0〜9・a〜f の4桁が必要です。例: \\u3042')
          i += 6
        } else if (e !== undefined && '"\\/bfnrt'.includes(e)) i += 2
        else fail('「\\」の使い方が違います。「\\」そのものは \\\\ と書いてください。')
      } else i++
    }
  }

  const readNumber = (): JsonNode => {
    const start = i
    const raw = match(NUMBER)
    if (!raw) fail('「-」のあとに数字がありません。')
    i += raw.length
    const next = text[i] ?? ''
    if (/[\p{L}\p{N}_.+-]/u.test(next)) {
      if (/^-?0$/.test(raw) && /\d/.test(next)) fail('数字を 0 から始めることはできません。文字として残すなら " で囲んでください。', start)
      if (next === '.') fail('小数点の書き方が違います。例: 1.5')
      if (/e/i.test(next)) fail('指数の書き方が違います。例: 1e10')
      fail(`数字の中に使えない文字「${String.fromCodePoint(text.codePointAt(i)!)}」があります。文字なら " で囲んでください。`)
    }
    return { type: 'number', raw }
  }

  const readWord = (): JsonNode => {
    const word = match(WORD)
    if (word === 'true' || word === 'false' || word === 'null') {
      i += word.length
      return { type: 'literal', raw: word }
    }
    const c = text[i]!
    if (/^(true|false|null)$/i.test(word)) return fail(`「${word}」は小文字で「${word.toLowerCase()}」と書いてください。`)
    if (word === 'None') return fail('「None」は JSON では使えません。「null」と書いてください。')
    if (/^(undefined|NaN|Infinity)$/.test(word)) return fail(`「${word}」は JSON では使えません。値がないことは「null」と書きます。`)
    if (c === "'") return fail("文字列は ' ではなく \" で囲んでください。")
    if (/[“”„＂「」『』]/.test(c)) return fail(`「${c}」では囲めません。半角の " で囲んでください。`)
    if (c === '.') return fail('小数は 0 から書いてください。例: 0.5')
    if (c === '+') return fail('数字の前に + は付けられません。')
    if (word) return fail(`「${word.length > 20 ? `${word.slice(0, 20)}…` : word}」は値として読めません。文字なら " で囲んでください。`)
    if (c === ',') return fail('カンマの前に値がありません。')
    return fail(`ここに「${String.fromCodePoint(text.codePointAt(i)!)}」は書けません。`)
  }

  /** 値のあとの「,」か閉じかっこを読む。続きがあれば true */
  const more = (open: number, close: string): boolean => {
    skip()
    const c = text[i]
    if (c === close) {
      i++
      return false
    }
    if (c === undefined) unclosed(open)
    if (c !== ',') {
      if (c === '，' || c === '、') fail(`「${c}」ではなく、半角のカンマ「,」で区切ってください。`)
      if (c === '}' || c === ']') fail(`かっこの組み合わせが違います。${placeOf(text, open).line} 行目の「${text[open]}」は「${close}」で閉じてください。`)
      fail(`ここに「,」か「${close}」が必要です。前の値とのあいだのカンマが抜けていませんか。`)
    }
    const comma = i++
    skip()
    if (text[i] === close) fail(`「${close}」の前に余分なカンマがあります。カンマを消してください。`, comma)
    if (text[i] === undefined) unclosed(open)
    return true
  }

  const readValue = (depth: number): JsonNode => {
    const open = i
    const c = text[i]
    if (c === '{') {
      if (depth >= MAX_DEPTH) fail(`入れ子が ${MAX_DEPTH} 段を超えています。この道具では扱えません。`)
      i++
      const entries: Entry[] = []
      // 小さいオブジェクトが何十万個もあるときに、1つずつ Set を作ると遅い
      let seen: Set<string> | undefined
      skip()
      if (text[i] === '}') {
        i++
        return { type: 'object', entries }
      }
      if (text[i] === undefined) unclosed(open)
      do {
        if (text[i] !== '"') {
          const q = text[i]!
          if (q === ',') fail('カンマの前に「"キー": 値」がありません。')
          fail(q === "'" || /[“”„＂「『]/.test(q) ? `キーは「${q}」ではなく、半角の " で囲んでください。` : 'キーは " で囲んでください。例: "name"')
        }
        const keyAt = i
        const rawKey = readString()
        const key = unquote(rawKey)
        if (entries.length === 8) seen = new Set(entries.map((e) => e.key))
        if (seen ? seen.has(key) : entries.some((e) => e.key === key)) duplicateAt.push({ key, offset: keyAt })
        seen?.add(key)
        skip()
        if (text[i] === undefined) unclosed(open)
        if (text[i] !== ':') fail(text[i] === '：' ? '「：」ではなく、半角の「:」を使ってください。' : 'キーのあとに「:」が必要です。')
        i++
        skip()
        if (text[i] === undefined) unclosed(open)
        if (text[i] === ',' || text[i] === '}') fail(`キー ${rawKey.length > 40 ? `${rawKey.slice(0, 40)}…` : rawKey} の値がありません。`)
        entries.push({ key, rawKey, value: readValue(depth + 1) })
      } while (more(open, '}'))
      return { type: 'object', entries }
    }
    if (c === '[') {
      if (depth >= MAX_DEPTH) fail(`入れ子が ${MAX_DEPTH} 段を超えています。この道具では扱えません。`)
      i++
      const items: JsonNode[] = []
      skip()
      if (text[i] === ']') {
        i++
        return { type: 'array', items }
      }
      if (text[i] === undefined) unclosed(open)
      do items.push(readValue(depth + 1))
      while (more(open, ']'))
      return { type: 'array', items }
    }
    if (c === '"') return { type: 'string', raw: readString() }
    if (c === '-' || (c !== undefined && c >= '0' && c <= '9')) return readNumber()
    return readWord()
  }

  skip()
  if (i >= text.length) fail('JSON がありません。')
  const root = readValue(0)
  skip()
  if (i < text.length) {
    fail(/[}\]]/.test(text[i]!) ? `「${text[i]}」が1つ多いようです。` : 'JSON の終わりのあとに、余分な文字があります。1つにまとめるなら、全体を [ ] で囲んでカンマで区切ってください。')
  }
  // 場所を数えるのは時間がかかるので、知らせる分だけにする
  return { root, duplicates: duplicateAt.slice(0, 5).map((d) => ({ key: d.key, place: placeOf(text, d.offset) })), duplicateCount: duplicateAt.length }
}

/** " で囲まれた書き方を、中身の文字にする */
export const unquote = (raw: string): string => (raw.includes('\\') ? (JSON.parse(raw) as string) : raw.slice(1, -1))

export interface FormatOptions {
  /** 1段分の字下げ。空なら1行にまとめる */
  indent: string
  sortKeys: boolean
}

/** 結果の長さの上限。1つの文字列として持てる長さはブラウザで違い（約5〜20億文字）、スマートフォンではその前に止まる */
const MAX_LENGTH = 200_000_000

export function stringify(root: JsonNode, options: FormatOptions): string {
  const { indent, sortKeys } = options
  const out: string[] = []
  let length = 0
  const add = (...parts: string[]) => {
    for (const part of parts) {
      length += part.length
      out.push(part)
    }
    if (length > MAX_LENGTH) throw new UserError(`結果が長くなりすぎて作れません。${indent ? '字下げを浅くするか、「1行にまとめる」を選んでください。' : '中身を小さく分けて試してください。'}`)
  }
  const colon = indent ? ': ' : ':'
  const write = (node: JsonNode, pad: string): void => {
    if (node.type !== 'object' && node.type !== 'array') {
      add(node.raw)
      return
    }
    const isObject = node.type === 'object'
    const list = isObject ? node.entries : node.items
    if (list.length === 0) {
      add(isObject ? '{}' : '[]')
      return
    }
    const inner = indent ? `${pad}${indent}` : ''
    const sep = indent ? `,\n${inner}` : ','
    add(isObject ? '{' : '[', indent ? `\n${inner}` : '')
    if (isObject) {
      const entries = sortKeys ? node.entries.toSorted((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)) : node.entries
      entries.forEach((e, n) => {
        add(n ? sep : '', e.rawKey, colon)
        write(e.value, inner)
      })
    } else {
      node.items.forEach((item, n) => {
        if (n) add(sep)
        write(item, inner)
      })
    }
    add(indent ? `\n${pad}` : '', isObject ? '}' : ']')
  }
  write(root, '')
  return out.join('')
}

const quoteCell = (s: string): string => (/[",\r\n]|^\s|\s$/.test(s) ? `"${s.replaceAll('"', '""')}"` : s)

function cellOf(node: JsonNode | undefined): string {
  if (!node) return ''
  if (node.type === 'object' || node.type === 'array') return stringify(node, { indent: '', sortKeys: false })
  if (node.type === 'string') return unquote(node.raw)
  return node.raw === 'null' ? '' : node.raw
}

/** オブジェクトの配列を CSV にする。列は、キーが初めて出てきた順に並べる */
export function toCsv(root: JsonNode): { csv: string; columns: string[]; rows: number; nested: boolean } {
  if (root.type !== 'array') throw new UserError('CSV にできるのは [ { … }, { … } ] の形（オブジェクトの配列）だけです。配列の部分だけを貼り付けてください。')
  if (root.items.length === 0) throw new UserError('配列が空なので、CSV にする中身がありません。')
  const columns = new Set<string>()
  const maps = root.items.map((item, n) => {
    if (item.type !== 'object') throw new UserError(`${n + 1} 件目がオブジェクト { … } ではありません。すべてを { … } にそろえてください。`)
    const map = new Map<string, JsonNode>()
    for (const e of item.entries) {
      columns.add(e.key)
      map.set(e.key, e.value)
    }
    return map
  })
  if (columns.size === 0) throw new UserError('どのオブジェクトも空なので、CSV の列を作れません。')
  const names = [...columns]
  let nested = false
  const lines = [names, ...maps.map((m) => names.map((k) => {
    const v = m.get(k)
    if (v?.type === 'object' || v?.type === 'array') nested = true
    return cellOf(v)
  }))]
  // 1列だけで中身が空の行は、空行と区別できるように "" と書く
  const csv = lines.map((cells) => (cells.length === 1 && cells[0] === '' ? '""' : cells.map(quoteCell).join(','))).join('\r\n')
  return { csv: `${csv}\r\n`, columns: names, rows: maps.length, nested }
}

/** 先頭が 0 の番号や、1e5 のような書き方は文字のまま残す */
const PLAIN_NUMBER = /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/

const text = (s: string): JsonNode => ({ type: 'string', raw: JSON.stringify(s) })

/** CSV の改行をそろえる。種類が混ざっていると読み違えるため。" で囲んだ中の改行は変えない */
const evenBreaks = (s: string): string => s.replace(/(?<=^|[,\t;\r\n])"[^"]*(?:""[^"]*)*"|\r\n?/g, (m) => (m[0] === '"' ? m : '\n'))

/** 1行目を見出しとして、CSV（タブ区切りなども可）をオブジェクトの配列にする */
export function fromCsv(input: string, typed: boolean): JsonNode {
  const { data, errors } = Papa.parse<string[]>(evenBreaks(input.replace(/^\ufeff/, '')), { newline: '\n', delimitersToGuess: [',', '\t', ';'] })
  const quote = errors.find((e) => e.type === 'Quotes')
  if (quote) throw new UserError(`${(quote.row ?? 0) + 1} 行目あたりの " の付け方が違います。" で始めたら " で閉じ、中の " は "" と重ねてください。`)
  const blank = (r: string[]) => r.length === 1 && r[0] === ''
  while (data.length && blank(data[0]!)) data.shift()
  if (data.length && blank(data.at(-1)!)) data.pop() // 終わりの改行
  const [head, ...body] = data
  // 1列だけの表では、空の行も「空の値」なので残す
  const rows = head && head.length > 1 ? body.filter((r) => !blank(r)) : body
  if (!head) throw new UserError('CSV がありません。')
  if (rows.length === 0) throw new UserError('見出しの行だけで、中身の行がありません。1行目は見出しとして読みます。')
  const used = new Set<string>()
  const names = head.map((h, n) => {
    const base = h.trim() || `列${n + 1}`
    let name = base
    for (let k = 2; used.has(name); k++) name = `${base} (${k})`
    used.add(name)
    return name
  })
  const keys = names.map((key) => ({ key, rawKey: JSON.stringify(key) }))
  return {
    type: 'array',
    items: rows.map((cells, n) => {
      if (cells.length > keys.length) throw new UserError(`${n + 1} 件目の列が ${cells.length} 個あり、見出しの ${keys.length} 個より多くなっています。区切りや " を確かめてください。`)
      return {
        type: 'object',
        entries: keys.map((k, c) => {
          const cell = cells[c] ?? ''
          const value: JsonNode = !typed ? text(cell) : PLAIN_NUMBER.test(cell) ? { type: 'number', raw: cell } : cell === 'true' || cell === 'false' ? { type: 'literal', raw: cell } : text(cell)
          return { ...k, value }
        }),
      }
    }),
  }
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
  throw new UserError('文字のファイルとして読めませんでした。UTF-8 か Shift_JIS で保存し直してください。')
}
