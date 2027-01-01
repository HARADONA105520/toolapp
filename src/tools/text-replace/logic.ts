import { UserError } from '../../core/files'

export interface Rule {
  find: string
  replace: string
  regex: boolean
  ignoreCase: boolean
}

/**
 * 文章の一切れ。before をつなぐともとの文章、after をつなぐと結果になる。
 * hit は規則に当たったところ（当たっていなければ before と after は同じ）。
 */
export interface Piece {
  before: string
  after: string
  hit: boolean
}

export interface Outcome {
  pieces: Piece[]
  /** 規則ごとの当たった数 */
  counts: number[]
}

/** どの規則の誤りかが分かるエラー */
export class RuleError extends UserError {
  override name = 'RuleError'
  readonly rule: number
  constructor(message: string, rule: number) {
    super(message)
    this.rule = rule
  }
}

/** 結果がこの長さを超えたら止める */
export const MAX_OUTPUT = 20_000_000

/** Safari の系統は、重い正規表現をパソコンで1秒ほどで黙って打ち切り「当たりなし」を返す。置き換え漏れに気付けるよう、かかった時間で見分ける。
 * 速い端末では打ち切りも早いので、短めの時間で疑う（ふつうの正規表現は100万字でも0.1秒かからない） */
const GIVES_UP = /AppleWebKit\/(?!.*Chrom)/.test(globalThis.navigator?.userAgent ?? '')

/** ブラウザの英語のエラーを、直し方の分かる日本語にする */
export function explainRegexError(message: string): string {
  const table: [RegExp, string][] = [
    [/unterminated (group|parenthetical)|missing \)/i, '「(」が閉じていません。「(」そのものを探すなら \\( と書きます。'],
    [/unmatched ('?\)|parentheses)/i, '「)」が1つ多いようです。「)」そのものを探すなら \\) と書きます。'],
    [/unterminated character class|missing terminating \]/i, '「[」が閉じていません。「[」そのものを探すなら \\[ と書きます。'],
    [/nothing to repeat|invalid quantifier/i, '「*」「+」「?」の前に、繰り返す文字がありません。その記号そのものを探すなら \\* のように書きます。'],
    [/lone quantifier|incomplete (\{\} )?quantifier|raw bracket|unmatched \]/i, '「{」「}」「]」の使い方が違います。その記号そのものを探すなら \\{ のように書きます。'],
    [/numbers out of order/i, '{2,5} の中の数は、小さいほうを先に書いてください。'],
    [/range out of order|invalid character class|invalid range|class range/i, '[a-z] の範囲の順番が逆か、書き方が違います。'],
    [/\\ at end/i, '終わりの「\\」のあとに文字がありません。「\\」そのものを探すなら \\\\ と書きます。'],
    [/invalid (class )?property/i, '\\p{…} の中の名前が違います。例: \\p{Script=Han}'],
    [/named (capture )?reference|capture group name|group specifier name|named backreference/i, '名前付きのかっこの書き方が違います。例: (?<year>\\d+)'],
    [/escape|backreference for/i, '「\\」のあとの文字が違います。記号ではない文字や「-」の前には付けられません。'],
    [/invalid (regexp )?group|unrecognized character after \(\?|flag|modifier/i, '「(?」のあとの書き方が違います。'],
  ]
  return table.find(([re]) => re.test(message))?.[1] ?? '書き方を確かめてください。'
}

function compile(rule: Rule, index: number): RegExp {
  // m：^ と $ を各行の始めと終わりに合わせる。u：絵文字などを1文字として扱う
  const flags = `gmu${rule.ignoreCase ? 'i' : ''}`
  if (!rule.regex) return new RegExp(rule.find.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&'), flags)
  try {
    return new RegExp(rule.find, flags)
  } catch (e) {
    throw new RuleError(`正規表現として読めません。${explainRegexError(String((e as Error).message).split(': ').at(-1)!)}`, index)
  }
}

/** 置き換え後の文字を組み立てる関数を作る。$1 などの参照が使えるのは正規表現のときだけ */
function replacer(rule: Rule, re: RegExp, index: number): (m: RegExpExecArray) => string {
  if (!rule.regex) return () => rule.replace
  // 何にでも当たる枝を足して実行し、かっこの数と名前を調べる
  const probe = new RegExp(`${re.source}|`, re.flags.replace('g', '')).exec('')!
  const groups = probe.length - 1
  const parts: (string | ((m: RegExpExecArray) => string))[] = []
  let last = 0
  for (const t of rule.replace.matchAll(/\\([\\nt])|\$(?:(\$)|(&)|(\d\d?)|<([^>]*)>)/g)) {
    parts.push(rule.replace.slice(last, t.index))
    last = t.index + t[0].length
    const [, esc, dollar, whole, digits, name] = t
    if (esc) parts.push(esc === 'n' ? '\n' : esc === 't' ? '\t' : '\\')
    else if (dollar) parts.push('$')
    else if (whole) parts.push((m) => m[0])
    else if (digits !== undefined) {
      // $12 は、かっこが12個なければ「$1 のあとに 2」と読む
      const n = Number(digits) <= groups ? Number(digits) : Number(digits[0])
      if (n > groups) throw new RuleError(`置き換え後の「$${n}」に当たる ( ) が、探す側にありません。「$」そのものを書くなら $$ とします。`, index)
      if (Number(digits) > groups) last -= digits.length - 1
      parts.push((m) => m[n] ?? '')
    } else if (name !== undefined) {
      if (!probe.groups || !(name in probe.groups)) throw new RuleError(`置き換え後の「$<${name}>」に当たる (?<${name}>…) が、探す側にありません。`, index)
      parts.push((m) => m.groups![name] ?? '')
    }
  }
  parts.push(rule.replace.slice(last))
  return (m) => parts.map((p) => (typeof p === 'string' ? p : p(m))).join('')
}

function applyOne(pieces: Piece[], re: RegExp, expand: (m: RegExpExecArray) => string, index: number): { pieces: Piece[]; count: number } {
  const text = pieces.map((p) => p.after).join('')
  const out: Piece[] = []
  let size = 0
  let count = 0
  let pi = 0 // いまの一切れ
  let offset = 0 // その中で済んだ文字数
  let pos = 0 // text の中の位置
  let open: Piece | null = null // 前の規則で変わった一切れの途中で一致が終わり、残りを足すのを待っているもの

  const push = (p: Piece) => {
    size += p.after.length
    if (size > MAX_OUTPUT) throw new UserError('置き換えた結果が長くなりすぎるので止めました。規則を見直してください。')
    const last = out.at(-1)
    if (!p.hit && last && !last.hit) {
      last.before += p.before
      last.after += p.after
    } else out.push(p)
  }
  const nextPiece = () => {
    pi++
    offset = 0
  }
  /** limit まで、当たらなかったところを写す */
  const advance = (limit: number) => {
    while (pi < pieces.length) {
      const p = pieces[pi]!
      const rest = p.after.length - offset
      const take = Math.min(rest, limit - pos)
      if (open) {
        open.after += p.after.slice(offset, offset + take)
        pos += take
        offset += take
        if (take < rest) return
        push(open)
        open = null
        nextPiece()
      } else if (take === rest) {
        push(p.hit ? p : { before: p.after.slice(offset), after: p.after.slice(offset), hit: false })
        pos += rest
        nextPiece()
      } else {
        if (take > 0) {
          const s = p.after.slice(offset, offset + take)
          if (p.hit) open = { before: p.before, after: s, hit: true }
          else push({ before: s, after: s, hit: false })
          pos += take
          offset += take
        }
        return
      }
    }
  }

  const matches = text.matchAll(re)
  for (;;) {
    const start = performance.now()
    const { value: m, done } = matches.next()
    if (done) {
      if (GIVES_UP && performance.now() - start > 150 + (text.length - pos) / 5000) {
        throw new RuleError('この正規表現は重すぎて、ブラウザが途中で調べるのをやめたおそれがあります。「(a+)+」のような繰り返しの中の繰り返しを減らすか、文章を短く分けてください。', index)
      }
      break
    }
    count++
    advance(m.index)
    const g: Piece = open ?? { before: '', after: '', hit: true }
    open = null
    g.after += expand(m)
    const end = m.index + m[0].length
    while (pos < end) {
      const p = pieces[pi]!
      const take = Math.min(p.after.length - offset, end - pos)
      if (!p.hit) g.before += p.after.slice(offset, offset + take)
      else if (offset === 0) g.before += p.before
      pos += take
      offset += take
      if (offset === p.after.length) nextPiece()
    }
    if (offset > 0 && pieces[pi]!.hit) open = g
    else push(g)
  }
  advance(Infinity)
  return { pieces: out, count }
}

/** 規則を上から順に適用する。前の規則の結果に、次の規則をかける */
export function applyRules(text: string, rules: readonly Rule[]): Outcome {
  // 途中まで処理してから誤りに気付くことのないよう、先に全部を確かめる
  const ready = rules.map((r, i) => {
    if (r.find === '') return null
    const re = compile(r, i)
    return { re, expand: replacer(r, re, i) }
  })
  let pieces: Piece[] = text ? [{ before: text, after: text, hit: false }] : []
  const counts = ready.map((r, i) => {
    if (!r) return 0
    const done = applyOne(pieces, r.re, r.expand, i)
    pieces = done.pieces
    return done.count
  })
  return { pieces, counts }
}

/** 画面に出す分だけを切り出す。長い文章で画面が固まらないようにする */
export function limitPieces(pieces: readonly Piece[], maxPieces: number, maxChars: number): { shown: Piece[]; cut: boolean } {
  const shown: Piece[] = []
  let chars = 0
  for (const p of pieces) {
    if (shown.length >= maxPieces || chars >= maxChars) return { shown, cut: true }
    const room = maxChars - chars
    chars += Math.max(p.before.length, p.after.length)
    if (chars > maxChars) {
      shown.push({ before: p.before.slice(0, room), after: p.after.slice(0, room), hit: p.hit })
      return { shown, cut: true }
    }
    shown.push(p)
  }
  return { shown, cut: false }
}

/** 日本語の文字（かな・漢字・句読点・かっこ） */
const JA = '[\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}ー、。「」（）]'

export const PRESETS: readonly { id: string; label: string; rule: Rule }[] = [
  ['blank-lines', '続く空行を1つにまとめる', '\\n(?:[^\\S\\n]*\\n){2,}', '\\n\\n'],
  ['line-end', '行の終わりの空白を消す', '[^\\S\\n]+$', ''],
  ['line-start', '行の始めの空白を消す', '^[^\\S\\n]+', ''],
  ['ja-space', '日本語の文字のあいだの空白を消す', `(?<=${JA})[ \\u3000]+(?=${JA})`, ''],
  ['date-ja', '日付を 2027/1/5 から 2027年1月5日 に', '(?<!\\d)(\\d{4})[/.\\-](\\d{1,2})[/.\\-](\\d{1,2})(?!\\d)', '$1年$2月$3日'],
  ['date-slash', '日付を 2027年1月5日 から 2027/1/5 に', '(\\d{4})年\\s*(\\d{1,2})月\\s*(\\d{1,2})日', '$1/$2/$3'],
  ['phone', '電話番号を伏せる', '(?<![\\d\\-])0(?:\\d{1,4}-\\d{1,4}-\\d{3,4}|\\d{9,10})(?![\\d\\-])', '（電話番号）'],
  ['email', 'メールアドレスを伏せる', '[\\w.+\\-]+@[\\w\\-]+(?:\\.[\\w\\-]+)+', '（メールアドレス）'],
  ['url', 'URL を伏せる', 'https?://[^\\s<>"「」『』【】（）、。]+', '（URL）'],
  ['comma', '数字の桁区切りのカンマを消す', '(?<=\\d),(?=\\d{3}(?!\\d))', ''],
].map(([id, label, find, replace]) => ({ id: id!, label: label!, rule: { find: find!, replace: replace!, regex: true, ignoreCase: false } }))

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
