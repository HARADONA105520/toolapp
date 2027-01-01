import { describe, expect, it } from 'vitest'
import { applyRules, decodeText, explainRegexError, limitPieces, type Piece, PRESETS, type Rule, RuleError } from './logic'

const re = (find: string, replace = '', ignoreCase = false): Rule => ({ find, replace, regex: true, ignoreCase })
const plain = (find: string, replace = '', ignoreCase = false): Rule => ({ find, replace, regex: false, ignoreCase })
const before = (p: Piece[]) => p.map((x) => x.before).join('')
const after = (p: Piece[]) => p.map((x) => x.after).join('')
const run = (text: string, ...rules: Rule[]) => after(applyRules(text, rules).pieces)

describe('ふつうの文字', () => {
  it('記号をそのまま探し、$ や \\ もそのまま入れる', () => {
    expect(run('a.b*c (d)', plain('.b*c (', '$1$&\\n'))).toBe('a$1$&\\nd)')
    expect(run('^$[]{}|/\\-', plain('^$[]{}|/\\-', 'ok'))).toBe('ok')
  })
  it('大文字小文字、絵文字、空の規則', () => {
    expect(run('Abc aBC', plain('abc', 'x', true))).toBe('x x')
    expect(run('Abc', plain('abc', 'x'))).toBe('Abc')
    expect(run('😀😃', plain('😀', 'a'))).toBe('a😃')
    expect(applyRules('abc', [plain('', 'x')])).toEqual({ pieces: [{ before: 'abc', after: 'abc', hit: false }], counts: [0] })
    expect(applyRules('', [re('^', 'x')]).counts).toEqual([1])
  })
})

describe('正規表現', () => {
  it('参照と改行の書き方', () => {
    expect(run('2027-01-05', re('(\\d+)-(\\d+)-(\\d+)', '$3/$2/$1 $& $$1 $0'))).toBe('05/01/2027 2027-01-05 $1 2027-01-05')
    expect(run('ab', re('(?<x>a)(b)?', '$<x>$2$1'))).toBe('aba')
    expect(run('a', re('(a)', '$12'))).toBe('a2')
    expect(run('a,b', re(',', '\\n\\t\\\\n'))).toBe('a\n\t\\nb')
    expect(run('a', re('(a)|(b)', '[$2]'))).toBe('[]')
  })
  it('^ と $ は行ごと。. は絵文字を1つと数える', () => {
    expect(run('a\nb', re('^', '> '))).toBe('> a\n> b')
    expect(run('😀', re('.', 'x'))).toBe('x')
  })
  it('誤りは、どの規則かと直し方を返す', () => {
    const errorOf = (...rules: Rule[]) => {
      try {
        applyRules('a', rules)
      } catch (e) {
        return e as RuleError
      }
      throw new Error('通ってしまった')
    }
    expect(errorOf(plain('a'), re('(')).rule).toBe(1)
    const cases: [string, string][] = [['(', '「(」が閉じて'], [')', '「)」が1つ多い'], ['[a', '「[」が閉じて'], ['*', '繰り返す文字'], ['a{2,1}', '小さいほう'], ['[z-a]', '範囲の順番'], ['\\', '終わりの'], ['\\p{Foo}', '\\p{'], ['\\-', '「\\」のあと'], ['(?<1>a)', '名前付き'], ['a{', '「{」'], ['(?x)', '「(?」']]
    for (const [find, part] of cases) expect(errorOf(re(find)).message, find).toContain(part)
    expect(errorOf(re('(a)', '$2')).message).toContain('$$')
    expect(errorOf(re('a', '$<y>')).message).toContain('$<y>')
  })
})

describe('explainRegexError', () => {
  // 実際に Firefox と WebKit が返した文
  const cases: [string, string[]][] = [
    ['「(」が閉じて', ['unterminated parenthetical', 'missing )']],
    ['「)」が1つ多い', ['unmatched ) in regular expression', 'unmatched parentheses']],
    ['「[」が閉じて', ['unterminated character class', 'missing terminating ] for character class']],
    ['繰り返す文字', ['nothing to repeat', 'invalid quantifier in regular expression', 'invalid quantifier']],
    ['「{」', ['incomplete quantifier in regular expression', 'raw bracket is not allowed in regular expression with unicode flag', 'incomplete {} quantifier for Unicode pattern', 'unmatched ] or } bracket for Unicode pattern']],
    ['小さいほう', ['numbers out of order in {} quantifier.']],
    ['範囲の順番', ['invalid range in character class', 'character class escape cannot be used in class range in regular expression', 'range out of order in character class', 'invalid range in character class for Unicode pattern']],
    ['終わりの', ['\\ at end of pattern']],
    ['\\p{', ['invalid property name in regular expression', 'invalid class property name in regular expression', 'invalid property expression']],
    ['名前付き', ['invalid capture group name in regular expression', 'duplicate capture group name in regular expression', 'invalid named capture reference in regular expression', 'invalid group specifier name', 'invalid \\k<> named backreference']],
    ['「\\」のあと', ['invalid identity escape in regular expression', 'invalid unicode escape in regular expression', 'invalid decimal escape in regular expression', 'invalid escaped character for Unicode pattern', 'invalid backreference for Unicode pattern', 'invalid octal escape for Unicode pattern', 'invalid Unicode \\u escape', 'invalid Unicode code point \\u{} escape', 'invalid \\c escape for Unicode pattern']],
    ['「(?」', ['invalid regexp group', 'repeated flag in regexp modifier', 'unrecognized character after (?', 'invalid regular expression modifier']],
  ]
  it.each(cases)('%s', (part, messages) => {
    for (const m of messages) expect(explainRegexError(m), m).toContain(part)
  })
})

describe('規則の重なりと印', () => {
  it('前の結果に次の規則をかけ、もとの文字との対応を保つ', () => {
    const r = applyRules('犬と猫', [plain('犬', '猫'), plain('猫', '鳥')])
    expect(r.counts).toEqual([1, 2])
    expect(r.pieces).toEqual([
      { before: '犬', after: '鳥', hit: true },
      { before: 'と', after: 'と', hit: false },
      { before: '猫', after: '鳥', hit: true },
    ])
  })
  it('変えた文字の一部にもう一度当たっても、もとの文字を失わない', () => {
    const r = applyRules('xAy', [plain('A', '12345'), re('[24]', '-')])
    expect(r.pieces).toEqual([
      { before: 'x', after: 'x', hit: false },
      { before: 'A', after: '1-3-5', hit: true },
      { before: 'y', after: 'y', hit: false },
    ])
  })
  it('でたらめな規則の組でも、結果は replace を順にかけたものと同じで、もとの文章に戻せる', () => {
    let seed = 7
    const rnd = (n: number) => (seed = (seed * 48271) % 2147483647) % n
    const finds = ['a', 'b+', 'ab', '^', '$', 'a*', '(a)(b)?', '\\n', '.', 'b?', '(?<=a)b', '[^a]+']
    const replaces = ['', 'a', 'ba', 'bbb', '\n', 'ab\na', '$&$&']
    for (let k = 0; k < 3000; k++) {
      const text = Array.from({ length: rnd(12) }, () => 'ab\n'[rnd(3)]).join('')
      const rules = Array.from({ length: 1 + rnd(4) }, () => re(finds[rnd(finds.length)]!, replaces[rnd(replaces.length)]!))
      const { pieces, counts } = applyRules(text, rules)
      let want = text
      rules.forEach((r, i) => {
        const g = new RegExp(r.find, 'gmu')
        expect(counts[i]).toBe([...want.matchAll(g)].length)
        want = want.replace(g, r.replace)
      })
      expect(after(pieces)).toBe(want)
      expect(before(pieces)).toBe(text)
      expect(pieces.every((p) => p.hit || p.before === p.after)).toBe(true)
    }
  })
  it('結果が長くなりすぎたら止める', () => {
    const grow = Array.from({ length: 12 }, () => re('a+', '$&'.repeat(10)))
    expect(() => applyRules('a', grow)).toThrow('長くなりすぎる')
  })
})

describe('よく使う型', () => {
  const use = (id: string, text: string) => run(text, PRESETS.find((p) => p.id === id)!.rule)
  it.each([
    ['blank-lines', 'a\n\n\n \nb\n\nc\nd', 'a\n\nb\n\nc\nd'],
    ['line-end', 'a \u3000\nb c\t', 'a\nb c'],
    ['line-start', '\u3000a\n\n  b', 'a\n\nb'],
    ['ja-space', '東 京　タワー は AB CD です', '東京タワーは AB CD です'],
    ['date-ja', '2027/1/5 と 2027-01-05、12027/1/5', '2027年1月5日 と 2027年01月05日、12027/1/5'],
    ['date-slash', '2027年1月5日', '2027/1/5'],
    ['phone', '03-0000-0000、09000000000、2027-01-05、1000000000', '（電話番号）、（電話番号）、2027-01-05、1000000000'],
    ['email', '宛先は taro.y+1@mail.example.com です', '宛先は （メールアドレス） です'],
    ['url', '「https://example.com/a?b=1#c」を見る', '「（URL）」を見る'],
    ['url', "https://example.com/a(b)['c']?token=X と https://ja.wikipedia.org/wiki/東京 です", '（URL） と （URL） です'],
    ['comma', '1,234,567円、1,2,3', '1234567円、1,2,3'],
  ])('%s', (id, text, want) => {
    expect(use(id, text)).toBe(want)
  })
})

describe('limitPieces', () => {
  const p = (s: string, hit = false): Piece => ({ before: s, after: s, hit })
  it('境目', () => {
    expect(limitPieces([p('ab'), p('cd', true)], 2, 4)).toEqual({ shown: [p('ab'), p('cd', true)], cut: false })
    expect(limitPieces([p('ab'), p('cd', true)], 2, 3)).toEqual({ shown: [p('ab'), p('c', true)], cut: true })
    expect(limitPieces([p('ab'), p('cd', true)], 1, 99)).toEqual({ shown: [p('ab')], cut: true })
    expect(limitPieces([], 1, 1)).toEqual({ shown: [], cut: false })
  })
})

it('decodeText', () => {
  expect(decodeText(new Uint8Array([0x82, 0xa0]))).toEqual({ text: 'あ', encoding: 'shift_jis' })
  expect(() => decodeText(new Uint8Array([0, 0]))).toThrow('文字のファイル')
})
