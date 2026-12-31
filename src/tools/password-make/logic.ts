import { UserError } from '../../core/files'
import { WORDS } from './words'

/** 0 以上 2^32 未満の乱数を1つ返す */
export type Random32 = () => number

export const secureRandom: Random32 = () => crypto.getRandomValues(new Uint32Array(1))[0]!

/**
 * 0 以上 max 未満の整数を偏りなく返す。
 * 2^32 が max で割り切れないとき、余りの分をそのまま使うと小さい数が出やすくなる。そこに当たったら引き直す
 */
export function randomInt(max: number, random: Random32 = secureRandom): number {
  if (!Number.isInteger(max) || max < 1 || max > 2 ** 32) throw new RangeError(`max: ${max}`)
  const limit = 2 ** 32 - (2 ** 32 % max)
  let n = random()
  while (n >= limit) n = random()
  return n % max
}

/* ---------- 文字の並び ---------- */

export interface CharOptions {
  length: number
  upper: boolean
  lower: boolean
  digit: boolean
  symbol: boolean
  /** 使う記号。サイトによって使える記号が違うため、利用者が選べる */
  symbols: string
  avoidSimilar: boolean
}

export const MIN_LENGTH = 4
export const MAX_LENGTH = 128
export const DEFAULT_SYMBOLS = '!#$%&()*+-./:;=?@[]^_{}~'
/** 見分けにくい字：0 O o Q、1 l I | !、2 Z、5 S、8 B、6 b G、9 g q、引用符と点の仲間 */
export const SIMILAR = '0OoQ1lI|!2Z5S8B6bG9gq\'"`.,:;'

const LETTERS = 'abcdefghijklmnopqrstuvwxyz'

/** 選んだ種類ごとの文字の集まり */
export function charGroups(o: Omit<CharOptions, 'length'>): string[] {
  const groups: string[] = []
  const keep = (s: string) => [...s].filter((c) => !o.avoidSimilar || !SIMILAR.includes(c)).join('')
  if (o.lower) groups.push(keep(LETTERS))
  if (o.upper) groups.push(keep(LETTERS.toUpperCase()))
  if (o.digit) groups.push(keep('0123456789'))
  if (o.symbol) {
    const typed = [...new Set(o.symbols.replace(/\s/g, ''))]
    const wrong = typed.filter((c) => !/^[!-/:-@[-`{-~]$/.test(c))
    if (wrong.length) throw new UserError(`「${wrong.join('')}」は記号として使えません。半角の記号だけを入れてください。`)
    const symbols = keep(typed.join(''))
    if (!symbols) throw new UserError(typed.length ? '使う記号が、紛らわしい文字を除くと残りません。別の記号も加えてください。' : '使う記号を1つ以上入れてください。例: !#$%')
    groups.push(symbols)
  }
  if (groups.length === 0) throw new UserError('文字の種類を1つ以上選んでください。')
  return groups
}

function checkLength(length: number): void {
  if (!Number.isInteger(length) || length < MIN_LENGTH || length > MAX_LENGTH) throw new UserError(`長さは ${MIN_LENGTH} から ${MAX_LENGTH} までの整数で入れてください。`)
}

/**
 * 選んだ種類が全部入るまで、丸ごと作り直す。
 * 「先に1字ずつ入れて混ぜる」方法と違い、条件に合うどの並びも同じ確率で出る
 */
export function makePassword(o: CharOptions, random: Random32 = secureRandom): string {
  checkLength(o.length)
  const groups = charGroups(o)
  const pool = groups.join('')
  for (;;) {
    let s = ''
    for (let i = 0; i < o.length; i++) s += pool[randomInt(pool.length, random)]
    if (groups.every((g) => [...s].some((c) => g.includes(c)))) return s
  }
}

/** 条件に合う並びの数を2の何乗かで表す。種類が欠けた並びの数は、包除原理で引く */
export function passwordBits(o: CharOptions): number {
  checkLength(o.length)
  const sizes = charGroups(o).map((g) => BigInt(g.length))
  const total = sizes.reduce((a, b) => a + b, 0n)
  let count = 0n
  for (let mask = 0; mask < 1 << sizes.length; mask++) {
    let rest = total
    let sign = 1n
    for (const [i, size] of sizes.entries()) {
      if (mask & (1 << i)) {
        rest -= size
        sign = -sign
      }
    }
    count += sign * rest ** BigInt(o.length)
  }
  return log2(count)
}

/** 大きすぎて Number に入らない整数の log2 */
function log2(n: bigint): number {
  const over = Math.max(0, n.toString(2).length - 53)
  return Math.log2(Number(n >> BigInt(over))) + over
}

/* ---------- 語の組み合わせ ---------- */

export interface WordOptions {
  count: number
  /** 区切りは必ず入れる。無いと、違う語の組み合わせが同じ文字列になることがある */
  separator: '-' | '.' | '_'
  capitalize: boolean
  /** 最後に2桁の数字を付ける */
  digits: boolean
}
export const MIN_WORDS = 3
export const MAX_WORDS = 12

const ROMAJI: Record<string, string> = {}
const addRow = (kana: string, romaji: string) => {
  const r = romaji.split(' ')
  for (const [i, k] of kana.split(' ').entries()) ROMAJI[k] = r[i]!
}
addRow('あ い う え お か き く け こ さ し す せ そ', 'a i u e o ka ki ku ke ko sa shi su se so')
addRow('た ち つ て と な に ぬ ね の は ひ ふ へ ほ', 'ta chi tsu te to na ni nu ne no ha hi fu he ho')
addRow('ま み む め も や ゆ よ ら り る れ ろ わ を ん', 'ma mi mu me mo ya yu yo ra ri ru re ro wa o n')
addRow('が ぎ ぐ げ ご ざ じ ず ぜ ぞ だ ぢ づ で ど', 'ga gi gu ge go za ji zu ze zo da ji zu de do')
addRow('ば び ぶ べ ぼ ぱ ぴ ぷ ぺ ぽ', 'ba bi bu be bo pa pi pu pe po')
for (const [k, r] of Object.entries({ き: 'ky', し: 'sh', ち: 'ch', に: 'ny', ひ: 'hy', み: 'my', り: 'ry', ぎ: 'gy', じ: 'j', び: 'by', ぴ: 'py' })) addRow(`${k}ゃ ${k}ゅ ${k}ょ`, `${r}a ${r}u ${r}o`)
addRow('てぃ ふぉ ちぇ', 'ti fo che')

/** ひらがなをローマ字にする。長音「ー」は書かない。読めない字があればエラーにする */
export function toRomaji(kana: string): string {
  let out = ''
  let double = false
  for (let i = 0; i < kana.length; i++) {
    const c = kana[i]!
    if (c === 'ー') continue
    if (c === 'っ') {
      double = true
      continue
    }
    const pair = ROMAJI[kana.slice(i, i + 2)]
    const r = pair ?? ROMAJI[c]
    if (!r) throw new Error(`ローマ字にできません: ${kana}`)
    if (pair) i++
    out += double ? (r.startsWith('ch') ? 't' : r[0]) + r : r
    double = false
  }
  return out
}

export interface WordPassword {
  text: string
  /** 覚えるための読み */
  reading: string
}

function checkCount(count: number): void {
  if (!Number.isInteger(count) || count < MIN_WORDS || count > MAX_WORDS) throw new UserError(`語の数は ${MIN_WORDS} から ${MAX_WORDS} までの整数で入れてください。`)
}

export function makeWordPassword(o: WordOptions, random: Random32 = secureRandom): WordPassword {
  checkCount(o.count)
  const kana = Array.from({ length: o.count }, () => WORDS[randomInt(WORDS.length, random)]!)
  const parts = kana.map(toRomaji).map((w) => (o.capitalize ? w[0]!.toUpperCase() + w.slice(1) : w))
  const reading = [...kana]
  if (o.digits) {
    const n = String(randomInt(100, random)).padStart(2, '0')
    parts.push(n)
    reading.push(n)
  }
  return { text: parts.join(o.separator), reading: reading.join('・') }
}

/** 作り方（語の一覧・区切り）を知っている相手から見た組み合わせの数。大文字にするかどうかは数に入れない */
export function wordBits(o: WordOptions): number {
  checkCount(o.count)
  return o.count * Math.log2(WORDS.length) + (o.digits ? Math.log2(100) : 0)
}

/* ---------- 強さ ---------- */

export interface Strength {
  bits: number
  level: 'weak' | 'fair' | 'strong'
  label: string
  /** 「約 10の31乗 通り」 */
  count: string
}

export function describeStrength(exact: number): Strength {
  const bits = Math.floor(exact * 10 + 1e-9) / 10 // 境目の手前を四捨五入して「60.0・弱い」と見せないように切り捨てる
  const level = bits < 60 ? 'weak' : bits < 80 ? 'fair' : 'strong'
  return { bits, level, label: { weak: '弱い', fair: 'ふつう', strong: '強い' }[level], count: `約 10 の ${Math.floor(exact * Math.log10(2))} 乗通り` }
}
