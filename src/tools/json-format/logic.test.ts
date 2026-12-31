import { describe, expect, it } from 'vitest'
import { decodeText, fromCsv, JsonError, MAX_DEPTH, parseJson, stringify, toCsv } from './logic'

const mini = (s: string) => stringify(parseJson(s).root, { indent: '', sortKeys: false })
const errorOf = (s: string): JsonError => {
  try {
    parseJson(s)
  } catch (e) {
    if (e instanceof JsonError) return e
    throw e
  }
  throw new Error(`読めてしまった: ${s}`)
}

describe('parseJson と stringify', () => {
  it('数字の書き方を変えない', () => {
    const s = '[12345678901234567890,-0,1.10,1E400,0.1e-7,-12345678901234567890.123456789012345678]'
    expect(mini(s)).toBe(s)
  })
  it('文字列の書き方を変えない', () => {
    const s = '["\\u3042","\\/","あ","\\ud83d","😀",""]'
    expect(mini(s)).toBe(s)
  })
  it('字下げは JSON.stringify と同じ形になる', () => {
    const v = { a: [1, 'x', [], {}], b: { c: null, d: [true, { e: false }] } }
    for (const indent of ['  ', '    ', '\t']) expect(stringify(parseJson(JSON.stringify(v)).root, { indent, sortKeys: false })).toBe(JSON.stringify(v, null, indent))
  })
  it('キーを奥まで並べ替え、配列の順は変えない', () => {
    expect(stringify(parseJson('{"b":[{"z":1,"a":2},1],"B":0,"a":1}').root, { indent: '', sortKeys: true })).toBe('{"B":0,"a":1,"b":[{"a":2,"z":1},1]}')
  })
  it('__proto__ も重なったキーも失わない', () => {
    const s = '{"__proto__":1,"a":1,"a":2}'
    expect(mini(s)).toBe(s)
    expect(parseJson('{"a":1,\n "\\u0061":2}').duplicates).toEqual([{ key: 'a', place: { line: 2, column: 2 } }])
    expect(parseJson('[{"a":1},{"a":2}]').duplicates).toEqual([])
    const many = parseJson(`{${Array.from({ length: 8 }, () => '"a":1').join()}}`)
    expect([many.duplicates.length, many.duplicateCount]).toEqual([5, 7])
    // キーが多くても見落とさない
    expect(parseJson(`{${Array.from({ length: 50 }, (_, i) => `"k${i}":1`).join()},"k0":2}`).duplicates.map((d) => d.key)).toEqual(['k0'])
  })
  it('BOM・前後の空白・単独の値', () => {
    expect(mini('\ufeff \r\n\t"a" \n')).toBe('"a"')
    expect(mini('0')).toBe('0')
  })
  it('JSON.parse と、読める・読めないの判断が一致する', () => {
    const cases = ['', ' ', '{', '[', '{}', '[]', '[1,]', '{"a":1,}', '[,1]', '{"a"}', '{"a":}', '{a:1}', "{'a':1}", '01', '-', '-01', '1.', '.5', '+1', '1e', '1e+', '1e5', '1E-5', '-0', 'tru', 'True', 'truefalse', 'null', 'NaN', '"', '"\\"', '"\\x"', '"\\u12G4"', '"\\u12"', '"a\nb"', '"a\tb"', '"\u007f"', '"\u2028"', '[1 2]', '[1}', '{"a":1]', ']', '1 2', '{}{}', '//x\n1', '1 /*x*/', '\u30001', '[1,\u00a02]', '{"a":1 "b":2}', '[[[]]]', '[1,,2]', '{,}', '1_000', '0x10', '"a" b', '１', '-Infinity']
    for (const c of cases) {
      let native = true
      try {
        JSON.parse(c)
      } catch {
        native = false
      }
      let mine = true
      try {
        parseJson(c)
      } catch (e) {
        expect(e).toBeInstanceOf(JsonError)
        mine = false
      }
      expect(mine, JSON.stringify(c)).toBe(native)
    }
  })
  it('入れ子の上限', () => {
    const deep = (n: number) => '['.repeat(n) + ']'.repeat(n)
    expect(mini(deep(MAX_DEPTH))).toBe(deep(MAX_DEPTH))
    expect(errorOf(deep(MAX_DEPTH + 1)).message).toContain('入れ子')
    expect(errorOf('['.repeat(200_000)).message).toContain('入れ子')
  })
  it('結果が長くなりすぎるときは、日本語で断る', () => {
    const deep = '['.repeat(900) + '1,'.repeat(400_000) + '1' + ']'.repeat(900)
    expect(() => stringify(parseJson(deep).root, { indent: '    ', sortKeys: false })).toThrow('結果が長くなりすぎ')
  })
  it('とても長い文字列も読める', () => {
    const s = JSON.stringify('あ'.repeat(3_000_000))
    expect(mini(s)).toBe(s)
  })
})

describe('誤りの場所と説明', () => {
  it('行と列。絵文字も1文字、CRLF も1つの改行と数える', () => {
    expect(errorOf('{\r\n  "a": 1\r\n  "b": 2\r\n}').place).toEqual({ line: 3, column: 3 })
    expect(errorOf('["😀" x]').place).toEqual({ line: 1, column: 6 })
  })
  it('余分なカンマは、カンマの場所を指す', () => {
    const e = errorOf('[1,\n 2,\n]')
    expect(e.message).toContain('余分なカンマ')
    expect(e.place).toEqual({ line: 2, column: 3 })
    expect(e.excerpt).toEqual({ before: ' 2', at: ',', after: '' })
  })
  it.each([
    ['{"a": [1, 2', '1 行目の「[」が閉じていません'],
    ['{"a": 1', '「{」が閉じていません'],
    ["['a']", "' ではなく"],
    ['{“a”: 1}', '半角の "'],
    ['{"a"：1}', '「：」ではなく'],
    ['[1，2]', '半角のカンマ'],
    ['[007]', '0 から始める'],
    ['[None]', 'null'],
    ['[TRUE]', '「true」'],
    ['[1 // 数\n]', 'コメント'],
    ['["a\nb"]', '途中で改行'],
    ['["C:\\dir"]', '\\\\'],
    ['{"a":1}\n{"a":2}', '余分な文字'],
    ['[1]]', '1つ多い'],
    ['{"a": }', '値がありません'],
    ['  ', 'JSON がありません'],
  ])('%s', (input, part) => {
    expect(errorOf(input).message).toContain(part)
  })
  it('長い行は前後だけを切り出す', () => {
    const { excerpt } = errorOf(`["${'a'.repeat(100)}" x${'b'.repeat(100)}]`)
    expect(excerpt.before.startsWith('…')).toBe(true)
    expect(excerpt.before.length).toBe(41)
    expect(excerpt.after.endsWith('…')).toBe(true)
  })
})

describe('CSV', () => {
  const csvOf = (s: string) => toCsv(parseJson(s).root)
  it('列は出てきた順、大きな整数と入れ子を保つ', () => {
    const r = csvOf('[{"id":12345678901234567890,"n":"a,\\"b\\""},{"m":[1,{"x":2}],"id":null,"n":"改\\n行"}]')
    expect(r.csv).toBe('id,n,m\r\n12345678901234567890,"a,""b""",\r\n,"改\n行","[1,{""x"":2}]"\r\n')
    expect(r).toMatchObject({ rows: 2, columns: ['id', 'n', 'm'], nested: true })
  })
  it('変換できない形を断る', () => {
    expect(() => csvOf('{"a":1}')).toThrow('オブジェクトの配列')
    expect(() => csvOf('[]')).toThrow('空')
    expect(() => csvOf('[{}]')).toThrow('列を作れません')
    expect(() => csvOf('[{"a":1},2]')).toThrow('2 件目')
  })
  const back = (s: string, typed = true) => stringify(fromCsv(s, typed), { indent: '', sortKeys: false })
  it('CSV から JSON。大きな整数・0 始まり・見出しの重なり', () => {
    expect(back('\ufeffid,no,,id\r\n12345678901234567890,007,true,1.10\r\n')).toBe('[{"id":12345678901234567890,"no":"007","列3":true,"id (2)":1.10}]')
    expect(back('a\n1', false)).toBe('[{"a":"1"}]')
    expect(back('a\tb\n1\t"x\ny"')).toBe('[{"a":1,"b":"x\\ny"}]')
    expect(back('a,b\n1')).toBe('[{"a":1,"b":""}]')
    expect(back('__proto__,b\n1,2')).toBe('[{"__proto__":1,"b":2}]')
  })
  it('改行の種類が混ざっていても、行と値を取り違えない', () => {
    const want = '[{"a":1,"b":2},{"a":3,"b":4}]'
    for (const s of ['a,b\n1,2\r\n3,4\r\n', 'a,b\r\n1,2\n3,4\n', 'a,b\r1,2\n3,4']) expect(back(s), JSON.stringify(s)).toBe(want)
    // 囲みの中の改行は、もとのまま残す
    expect(back('a,b\n"x\r\ny",2\r\n"p""\nq",4')).toBe('[{"a":"x\\r\\ny","b":2},{"a":"p\\"\\nq","b":4}]')
  })
  it('CSV の誤り', () => {
    expect(() => back('a,b\n1,2,3')).toThrow('1 件目')
    expect(() => back('a,b\n"1,2')).toThrow('"')
    expect(() => back('')).toThrow('CSV がありません')
    expect(() => back('a,b')).toThrow('見出しの行だけ')
  })
  it('行って戻ると同じになる（文字・数字・真偽）', () => {
    const s = '[{"a":"x, \\"y\\"\\r\\nz","b":-1.50,"c":true},{"a":" 前後 ","b":99999999999999999999,"c":false}]'
    expect(back(csvOf(s).csv)).toBe(s)
    expect(back(csvOf('[{"a":"x"},{"a":""},{"a":"y"}]').csv)).toBe('[{"a":"x"},{"a":""},{"a":"y"}]')
  })
})

describe('decodeText', () => {
  it('UTF-8・Shift_JIS・UTF-16', () => {
    expect(decodeText(new TextEncoder().encode('あ')).text).toBe('あ')
    expect(decodeText(new Uint8Array([0x82, 0xa0]))).toEqual({ text: 'あ', encoding: 'shift_jis' })
    expect(decodeText(new Uint8Array([0xff, 0xfe, 0x42, 0x30])).text).toBe('あ')
  })
  it('文字でないものは断る', () => {
    expect(() => decodeText(new Uint8Array([0, 1, 2, 0xff]))).toThrow('文字のファイル')
  })
})
