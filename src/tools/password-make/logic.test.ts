import { describe, expect, it } from 'vitest'
import { UserError } from '../../core/files'
import { charGroups, type CharOptions, DEFAULT_SYMBOLS, describeStrength, makePassword, makeWordPassword, passwordBits, randomInt, SIMILAR, toRomaji, wordBits } from './logic'
import { WORDS } from './words'

const base: CharOptions = { length: 16, upper: true, lower: true, digit: true, symbol: true, symbols: DEFAULT_SYMBOLS, avoidSimilar: false }
const only = (o: Partial<CharOptions>): CharOptions => ({ ...base, upper: false, lower: false, digit: false, symbol: false, ...o })
/** 決めた数を順に返す、にせの乱数 */
const fake = (...values: number[]) => () => {
  const v = values.shift()
  if (v === undefined) throw new Error('乱数が足りない')
  return v
}

describe('randomInt', () => {
  it('余りの出る範囲に当たったら引き直す', () => {
    // 2^32 = 10 × 429496729 + 6 なので、4294967290 以上は使わない
    expect(randomInt(10, fake(4294967290, 4294967295, 4294967289))).toBe(9)
    expect(randomInt(10, fake(0))).toBe(0)
    expect(randomInt(3, fake(4294967295, 4))).toBe(1)
  })
  it('2のべき乗と1では、どの値も使う', () => {
    expect(randomInt(256, fake(4294967295))).toBe(255)
    expect(randomInt(2 ** 32, fake(4294967295))).toBe(4294967295)
    expect(randomInt(1, fake(123))).toBe(0)
  })
  it('範囲がおかしければ止まる', () => {
    for (const n of [0, -1, 1.5, NaN, 2 ** 32 + 1]) expect(() => randomInt(n)).toThrow(RangeError)
  })
  it('実際の乱数で、大きな偏りがない', () => {
    const counts = Array<number>(7).fill(0)
    for (let i = 0; i < 70_000; i++) counts[randomInt(7)]!++
    // 期待値 10000、標準偏差 約93。6倍を超えることはまず無い
    for (const c of counts) expect(Math.abs(c - 10_000)).toBeLessThan(560)
  })
})

describe('文字の並び', () => {
  it('選んだ種類が必ず入り、長さが合う。いちばん短い場合も', () => {
    for (const length of [4, 5, 16, 128]) {
      for (let i = 0; i < 200; i++) {
        const s = makePassword({ ...base, length })
        expect(s).toHaveLength(length)
        for (const g of charGroups(base)) expect([...s].some((c) => g.includes(c))).toBe(true)
      }
    }
  })
  it('種類が欠けたら丸ごと作り直す', () => {
    // 小文字26・数字10。4字とも a なら捨て、次の aaa0 を使う
    expect(makePassword(only({ length: 4, lower: true, digit: true }), fake(0, 0, 0, 0, 0, 0, 0, 26))).toBe('aaa0')
  })
  it('紛らわしい文字を除く', () => {
    const o = { ...base, avoidSimilar: true, length: 128 }
    for (let i = 0; i < 50; i++) expect([...makePassword(o)].some((c) => SIMILAR.includes(c))).toBe(false)
    for (const g of charGroups(o)) expect(g.length).toBeGreaterThan(0)
  })
  it('記号は重なりを除き、半角の記号以外を断る', () => {
    expect(charGroups(only({ symbol: true, symbols: '!! ##' }))).toEqual(['!#'])
    expect(() => charGroups(only({ symbol: true, symbols: '！a' }))).toThrow('「！a」')
    expect(() => charGroups(only({ symbol: true, symbols: ' ' }))).toThrow('1つ以上')
    expect(() => charGroups(only({ symbol: true, symbols: '|!', avoidSimilar: true }))).toThrow('残りません')
  })
  it('種類なし・範囲外の長さを断る', () => {
    expect(() => makePassword(only({}))).toThrow(UserError)
    for (const length of [0, 3, 129, 8.5, NaN]) expect(() => makePassword({ ...base, length })).toThrow(UserError)
  })
  it('組み合わせの数は、種類が欠けた並びを引いた正確な数になる', () => {
    expect(passwordBits(only({ digit: true, length: 4 }))).toBeCloseTo(Math.log2(10 ** 4), 10)
    expect(passwordBits(only({ lower: true, digit: true, length: 4 }))).toBeCloseTo(Math.log2(36 ** 4 - 26 ** 4 - 10 ** 4), 10)
    // 4種類を4字に1つずつ：4! × 26 × 26 × 10 × 記号の数
    expect(passwordBits({ ...base, length: 4 })).toBeCloseTo(Math.log2(24 * 26 * 26 * 10 * DEFAULT_SYMBOLS.length), 10)
    expect(passwordBits({ ...base, length: 128 })).toBeCloseTo(128 * Math.log2(62 + DEFAULT_SYMBOLS.length), 3)
  })
})

describe('語の組み合わせ', () => {
  it('語は512以上あり、ひらがなもローマ字も重ならない', () => {
    expect(WORDS.length).toBeGreaterThanOrEqual(512)
    const seen = (list: string[]) => list.filter((w, i) => list.indexOf(w) !== i)
    expect(seen([...WORDS])).toEqual([])
    const romaji = WORDS.map(toRomaji)
    expect(seen(romaji)).toEqual([])
    for (const r of romaji) expect(r).toMatch(/^[a-z]{2,}$/)
  })
  it('ローマ字', () => {
    expect(['きって', 'まっち', 'しゃぼんだま', 'すぱげてぃ', 'こーひー', 'じゃがいも', 'ちょうちょ', 'ちぇろ'].map(toRomaji)).toEqual(['kitte', 'matchi', 'shabondama', 'supageti', 'kohi', 'jagaimo', 'choucho', 'chero'])
    expect(() => toRomaji('漢字')).toThrow()
  })
  it('語・区切り・大文字・数字', () => {
    const p = makeWordPassword({ count: 3, separator: '-', capitalize: true, digits: true }, fake(0, 1, 0, 7))
    expect(p).toEqual({ text: 'Asahi-Yuuhi-Asahi-07', reading: 'あさひ・ゆうひ・あさひ・07' })
    expect(makeWordPassword({ count: 5, separator: '_', capitalize: false, digits: false }).text).toMatch(/^[a-z]+(_[a-z]+){4}$/)
  })
  it('組み合わせの数と、範囲外の語の数', () => {
    const o = { count: 6, separator: '-', capitalize: true, digits: false } as const
    expect(wordBits(o)).toBeCloseTo(6 * Math.log2(WORDS.length))
    expect(wordBits({ ...o, digits: true }) - wordBits(o)).toBeCloseTo(Math.log2(100))
    for (const count of [2, 13, 3.5, NaN]) expect(() => makeWordPassword({ ...o, count })).toThrow(UserError)
  })
})

it('強さの境目', () => {
  expect([59.9, 60, 79.9, 80].map((b) => describeStrength(b).level)).toEqual(['weak', 'fair', 'fair', 'strong'])
  // 59.96 を「60.0 ビット・弱い」と見せると、画面の説明（60 未満が弱い）と食い違う
  expect([59.96, 60, 79.99, 104.25].map((b) => describeStrength(b).bits)).toEqual([59.9, 60, 79.9, 104.2])
  expect(describeStrength(104).count).toBe('約 10 の 31 乗通り')
})
