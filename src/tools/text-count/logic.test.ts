import { describe, expect, it } from 'vitest'
import { countChars, countGraphemes, countKinds, countLines, countParagraphs, countSentences, decodeText, describeTarget, manuscript, readingTime, sjisBytes, utf8Bytes } from './logic'

const family = '👨‍👩‍👧'

describe('文字数', () => {
  it('改行・空白の扱い。CRLF は1つの改行', () => {
    expect(countChars('あ い\r\n　う\n')).toEqual({ all: 7, noBreak: 5, noSpace: 3 })
    expect(countChars('')).toEqual({ all: 0, noBreak: 0, noSpace: 0 })
  })
  it('符号位置と見た目の数の違い', () => {
    expect(countChars(`😀${family}か\u3099`).all).toBe(8)
    expect(countGraphemes(`😀${family}か\u3099`)).toEqual({ all: 3, noBreak: 3, noSpace: 3 })
    expect(countGraphemes('🇯🇵 \n葛\u{e0100}')).toEqual({ all: 4, noBreak: 3, noSpace: 2 })
  })
  it('早道を通る行と通らない行で同じ数になる', () => {
    const line = 'Aあアー漢、。「」　 １'
    expect(countGraphemes(line)).toEqual(countChars(line))
    expect(countGraphemes(`${line}é`).noBreak).toBe(countChars(line).noBreak + 1)
    // でたらめに混ぜても、全体を一度に区切ったときと同じ数になる
    const parts = ['あ', 'A', ' ', '　', 'か\u3099', 'é', 'e\u0301', family, '🇯🇵', '🇯', '\u0600', '\u200d', 'ｶﾞ', '葛\u{e0100}', '한', '\t', '1\ufe0f\u20e3', '\ud83d']
    const whole = new Intl.Segmenter('ja', { granularity: 'grapheme' })
    let seed = 3
    const rnd = (n: number) => (seed = (seed * 48271) % 2147483647) % n
    for (let k = 0; k < 3000; k++) {
      const s = Array.from({ length: rnd(10) }, () => parts[rnd(parts.length)]).join('')
      const all = [...whole.segment(s)]
      expect(countGraphemes(s), JSON.stringify(s)).toEqual({ all: all.length, noBreak: all.length, noSpace: all.filter((g) => !/^\s+$/.test(g.segment)).length })
    }
  })
})

describe('バイト数', () => {
  it('UTF-8', () => {
    expect([utf8Bytes('aあ😀'), utf8Bytes('\r\n'), utf8Bytes('')]).toEqual([8, 1, 0])
  })
  it('Shift_JIS。半角カナは1、機種依存文字と波線は2', () => {
    expect(sjisBytes('aｱあ①髙〜～−')).toEqual({ bytes: 14, missing: 0, samples: [] })
    expect(sjisBytes('a\r\n').bytes).toBe(2)
  })
  it('表せない文字を数え、例は重ねない', () => {
    expect(sjisBytes('😀😀é𠮷あ')).toEqual({ bytes: 6, missing: 4, samples: ['😀', 'é', '𠮷'] })
  })
})

describe('行・段落・文', () => {
  it('終わりの改行は行に数えない', () => {
    expect(['', 'a', 'a\n', 'a\n\n', '\n', 'a\r\nb'].map(countLines)).toEqual([0, 1, 1, 2, 1, 2])
  })
  it('段落は空行か1字下げで始まる', () => {
    expect(countParagraphs('一\n二\n\n三\n \n四')).toBe(3)
    expect(countParagraphs('　一。\n　二。\n続き\n　三。')).toBe(3)
    expect(countParagraphs('\n\n')).toBe(0)
  })
  it('文の区切り', () => {
    expect(countSentences('今日は晴れ。明日は雨！？本当')).toBe(3)
    expect(countSentences('「行くよ。すぐに。」と言った。')).toBe(1)
    expect(countSentences('「行くよ。」\n「はい。」')).toBe(2)
    expect(countSentences('円周率は3.14です。Hello world. Bye.')).toBe(3)
    expect(countSentences('見出し\n\n本文。')).toBe(2)
    expect(countSentences('。。。\n---')).toBe(0)
    expect(countSentences('（閉じ忘れ。\n次の行。')).toBe(2)
  })
})

describe('原稿用紙', () => {
  it('境目', () => {
    expect(manuscript('')).toEqual({ sheets: 0, lastRows: 0 })
    expect(manuscript('あ'.repeat(20))).toEqual({ sheets: 1, lastRows: 1 })
    expect(manuscript('あ'.repeat(21))).toEqual({ sheets: 1, lastRows: 2 })
    expect(manuscript('あ'.repeat(400))).toEqual({ sheets: 1, lastRows: 20 })
    expect(manuscript('あ'.repeat(401))).toEqual({ sheets: 2, lastRows: 1 })
  })
  it('改行で行が変わる。空の行も1行使う', () => {
    expect(manuscript('あ\n'.repeat(21))).toEqual({ sheets: 2, lastRows: 1 })
    expect(manuscript('あ\n\nい')).toEqual({ sheets: 1, lastRows: 3 })
    expect(manuscript(family.repeat(20))).toEqual({ sheets: 1, lastRows: 1 })
  })
})

describe('種類・時間・目標', () => {
  it('内訳を足すと、改行・空白を除いた数になる', () => {
    const s = '人々のデータ、ＡＢ12。\n ｶﾞ 😀𠮷〆ヶ'
    const kinds = countKinds(s)
    expect(kinds.map((k) => k.count)).toEqual([4, 1, 6, 4, 3])
    expect(kinds.reduce((a, k) => a + k.count, 0)).toBe(countChars(s).noSpace)
    expect(kinds.reduce((a, k) => a + k.ratio, 0)).toBeCloseTo(1)
    expect(countKinds('').every((k) => k.ratio === 0)).toBe(true)
  })
  it('読む時間', () => {
    expect([0, 1, 499, 500, 750, 5000, 30000, 31000].map(readingTime)).toEqual(['0秒', '約1秒', '約1分', '約1分', '約1分30秒', '約10分', '約1時間', '約1時間2分'])
    // 端数の誤差で1秒増えない（2075字 ÷ 500 × 60 はちょうど249秒）
    expect([2075, 4025].map(readingTime)).toEqual(['約4分9秒', '約8分3秒'])
  })
  it('目標との差', () => {
    expect(describeTarget(780, 800)).toBe('あと 20 字です（いま 780 字、目標の 97%）。')
    expect(describeTarget(800, 800)).toContain('ちょうど')
    expect(describeTarget(1801, 800)).toContain('1,001 字多く')
    // 0.29 × 100 が 28.99… になる誤差で、1% 少なく出ない
    for (let n = 1; n < 100; n++) expect(describeTarget(n, 100)).toContain(`目標の ${n}%`)
  })
})

it('decodeText', () => {
  expect(decodeText(new Uint8Array([0xef, 0xbb, 0xbf, 0x61]))).toEqual({ text: 'a', encoding: 'utf-8' })
  expect(decodeText(new Uint8Array([0x82, 0xa0])).text).toBe('あ')
  expect(() => decodeText(new Uint8Array([0x50, 0x4b, 0, 0]))).toThrow('文字のファイル')
})
