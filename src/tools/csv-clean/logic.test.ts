import { describe, expect, it } from 'vitest'
import { cleanTable, type CleanOptions, isFormulaLike } from './logic'
import { divideRound, formatDecimal, parseNumber, withCommas } from './number'
import { checkBytes, columnLabels, decodeBytes, detectCharCode, detectDelimiter, type Delimiter, encodeText, findUnencodable, finish, parseCsv, type Table, toTable, writeCsv } from './table'

const bytes = (...b: number[]) => new Uint8Array(b)
const parse = (s: string, d: Delimiter = ',') => finish(parseCsv(s, d)).records
const table = (s: string, header = true): Table => finish(toTable(parse(s), header)).table

describe('文字コード', () => {
  const text = '番号,名前,メモ\r\n0123,髙橋,①～㈱ﾃｽﾄ\r\n'
  it('Shift_JIS は往復しても変わらない', async () => {
    const b = encodeText(text, 'shift_jis')
    expect(await detectCharCode(b)).toBe('shift_jis')
    expect(decodeBytes(b, 'shift_jis')).toEqual({ text, broken: 0 })
  })
  it('Shift_JIS のどの2バイト文字も、読んで書いて同じ字に戻る', () => {
    for (let hi = 0x81; hi <= 0xfc; hi++) {
      if (hi >= 0xa0 && hi <= 0xdf) continue
      for (let lo = 0x40; lo <= 0xfc; lo++) {
        const { text: ch, broken } = decodeBytes(bytes(hi, lo), 'shift_jis')
        if (broken || ch.length !== 1) continue
        expect(decodeBytes(encodeText(ch, 'shift_jis'), 'shift_jis').text).toBe(ch)
      }
    }
  })
  it('UTF-8・BOM・UTF-16・EUC-JP を見分ける', async () => {
    const utf16 = (s: string, big: boolean) => new Uint8Array([...s].flatMap((c) => (big ? [c.charCodeAt(0) >> 8, c.charCodeAt(0) & 255] : [c.charCodeAt(0) & 255, c.charCodeAt(0) >> 8])))
    expect(await detectCharCode(encodeText(text, 'utf-8'))).toBe('utf-8')
    expect(await detectCharCode(encodeText('a,b', 'utf-8'))).toBe('utf-8')
    expect(decodeBytes(encodeText(text, 'utf-8-bom'), await detectCharCode(encodeText(text, 'utf-8-bom'))).text).toBe(text)
    for (const mark of ['\ufeff', '']) {
      expect(await detectCharCode(utf16(mark + text, false))).toBe('utf-16le')
      expect(await detectCharCode(utf16(mark + text, true))).toBe('utf-16be')
    }
    const euc = bytes(0xcc, 0xbe, 0xc1, 0xb0, 0x2c, 0xa4, 0xa2, 0xa4, 0xa4, 0x0a) // 名前,あい
    expect(await detectCharCode(euc)).toBe('euc-jp')
    expect(decodeBytes(euc, 'euc-jp').text).toBe('名前,あい\n')
  })
  it('半角カナだけの Shift_JIS を EUC-JP と取り違えない', async () => {
    for (const s of ['ｱｲ,ｳｴ\r\n', 'ﾃｽﾄ ﾀﾛｳ,1000\r\n']) expect(await detectCharCode(encodeText(s, 'shift_jis'))).toBe('shift_jis')
  })
  it('一部が壊れていても、いちばん読める文字コードを選ぶ', async () => {
    const utf8 = encodeText(text.repeat(5), 'utf-8')
    utf8[8] = 0xff
    expect(await detectCharCode(utf8)).toBe('utf-8')
    expect(decodeBytes(utf8, 'utf-8').broken).toBeGreaterThan(0)
  })
  it('表せない文字を数え、絵文字も1文字と数える', () => {
    const found = finish(findUnencodable([['名前', 'a'], ['𠮷野', '😀é😀'], ['～〜−¥', '髙﨑']]))
    expect(found).toEqual({ count: 4, samples: ['𠮷', '😀', 'é'], first: { row: 1, col: 0 } })
    expect(decodeBytes(encodeText('𠮷野😀〜−', 'shift_jis'), 'shift_jis').text).toBe('?野?～－')
  })
  it('CSV でないファイルと空のファイルを断る', () => {
    expect(() => checkBytes(bytes())).toThrow('空')
    expect(() => checkBytes(bytes(0x50, 0x4b, 3, 4))).toThrow('Excel')
    expect(() => checkBytes(bytes(0x25, 0x50, 0x44, 0x46))).toThrow('PDF')
    expect(() => checkBytes(bytes(0x61))).not.toThrow()
  })
})

describe('parseCsv', () => {
  it('引用符の中の区切り・改行・引用符', () => {
    expect(parse('a,"b,1\r\n2","say ""hi"""\r\n')).toEqual([['a', 'b,1\r\n2', 'say "hi"']])
    expect(parse('"",""""')).toEqual([['', '"']])
  })
  it('改行が混ざっていても、最後の改行がなくても読める', () => {
    expect(parse('a\r\nb\nc\rd')).toEqual([['a'], ['b'], ['c'], ['d']])
    expect(parse('a,\n,b,')).toEqual([['a', ''], ['', 'b', '']])
    expect(parse('a\n\n')).toEqual([['a'], ['']])
    expect(parse('')).toEqual([])
  })
  it('閉じていない引用符で、残り全部を1つのセルにしない', () => {
    expect(finish(parseCsv('a,b\n"c,d\ne,f\n', ','))).toEqual({ records: [['a', 'b'], ['"c', 'd'], ['e', 'f']], openQuoteLine: 2 })
    expect(parse('5"x,"a"b\n')).toEqual([['5"x', 'ab']])
  })
  it('区切りを選ぶ', () => {
    expect(detectDelimiter('a,b\n1,2')).toBe(',')
    expect(detectDelimiter('a\tb\n1,000\t2\n3,000\t4')).toBe('\t')
    // 見出しのない表で、どの行にも桁区切りのカンマがある
    expect(detectDelimiter('1,234\t5,678\n2,345\t6,789')).toBe('\t')
    expect(detectDelimiter('a;b\n1,5;2,5')).toBe(';')
    expect(detectDelimiter('a,b\n"1;2;3",2')).toBe(',')
    expect(detectDelimiter('ひとつ\nだけ')).toBe(',')
  })
  it('セルの数をそろえ、違った行を数える', () => {
    const { table: t, notes } = finish(toTable(parse('\na,b\n1\n1,2,3\n\n'), true))
    expect(t.header).toEqual(['a', 'b', '列3'])
    expect(t.rows).toEqual([['1', '', ''], ['1', '2', '3'], ['', '', '']])
    expect(t.lines).toEqual([3, 4, 5])
    expect(notes).toEqual({ uneven: 2, leadingBlank: 1 })
    expect(table('1,2', false)).toEqual({ header: ['列1', '列2'], rows: [['1', '2']], lines: [1] })
    expect(() => table(' , \n\n')).toThrow('中身がありません')
  })
  it('1行だけ極端に長い表は、空のセルで埋める前に断る', () => {
    const records = [...Array.from({ length: 20_000 }, () => ['x']), Array<string>(3000).fill('')]
    expect(() => finish(toTable(records, true))).toThrow('20,001 行 × 3,000 列')
  })
  it('同じ名前と空の見出しを区別する', () => {
    expect(columnLabels(['a', '', 'a', 'b'])).toEqual(['a（1列目）', '（見出しなし・2列目）', 'a（3列目）', 'b'])
  })
  it('書いて読み直すと元に戻る', () => {
    const rows = [['a,b', 'c"d', 'e\nf'], [' 空白 ', '', '0123']]
    expect(parse(finish(writeCsv(rows, '\r\n')))).toEqual(rows)
    expect(parse(finish(writeCsv([['x'], [''], ['y']], '\n')))).toEqual([['x'], [''], ['y']])
    expect(finish(writeCsv([['a', 'b']], '\n'))).toBe('a,b\n')
  })
})

describe('cleanTable', () => {
  const base: CleanOptions = { trim: false, halfWidth: false, dropBlank: false, dropSame: false, guardFormula: false, columns: [] }
  const all = (t: Table) => t.header.map((name, index) => ({ index, keep: true, name }))
  it('先頭の 0 と長い数字は、どの設定でも文字のまま残る', () => {
    const t = table('番号,札\n 0123 ,１２３４５６７８９０１２３４５６７８９０\n')
    const out = finish(cleanTable(t, { trim: true, halfWidth: true, dropBlank: true, dropSame: true, guardFormula: true, columns: all(t) }))
    expect(out.rows).toEqual([['0123', '12345678901234567890']])
    expect(out.changed).toBe(2)
  })
  it('空行と重複は、残した列だけで判断する', () => {
    const t = table('a,b\nx,1\nx,2\n　,3\n')
    const columns = [{ index: 0, keep: true, name: 'A' }, { index: 1, keep: false, name: 'b' }]
    const out = finish(cleanTable(t, { ...base, dropBlank: true, dropSame: true, columns }))
    expect(out).toMatchObject({ header: ['A'], rows: [['x']], lines: [2], blankRows: 1, sameRows: 1 })
  })
  it('空白を取った後に重複を調べ、直さない設定では別の行と見る', () => {
    const t = table('a\nx\nx \n')
    expect(finish(cleanTable(t, { ...base, dropSame: true, columns: all(t) })).rows).toHaveLength(2)
    expect(finish(cleanTable(t, { ...base, trim: true, dropSame: true, columns: all(t) })).rows).toHaveLength(1)
  })
  it('並べ替えと改名', () => {
    const t = table('a,b\n1,2\n')
    const out = finish(cleanTable(t, { ...base, columns: all(t).reverse().map((c) => ({ ...c, name: `${c.name}!` })) }))
    expect([out.header, ...out.rows]).toEqual([['b!', 'a!'], ['2', '1']])
  })
  it('列を全部外しても壊れない', () => {
    expect(finish(cleanTable(table('a\n1\n'), base))).toMatchObject({ header: [], rows: [] })
  })
  it("式と見なされるセルにだけ ' を付ける", () => {
    for (const s of ['=1+1', '+81', '@SUM(A1)', '-1+1', '-a', '-E5', '-(1+2)', '\t=1']) expect([s, isFormulaLike(s)]).toEqual([s, true])
    for (const s of ['-', '-5', '-1,234.5', '-.5', '-3%', '-¥1,234', '-1.5E+3', '-５', '-5 ', '5', '', 'a=b', '△5']) expect([s, isFormulaLike(s)]).toEqual([s, false])
    const t = table('a\n=1+1\n-5\n')
    expect(finish(cleanTable(t, { ...base, guardFormula: true, columns: all(t) }))).toMatchObject({ rows: [["'=1+1"], ['-5']], guarded: 1 })
  })
})

describe('parseNumber', () => {
  const read = (s: string) => {
    const d = parseNumber(s)
    return d && formatDecimal(d.digits, d.scale)
  }
  it('金額の書き方を読む', () => {
    const cases: Record<string, string> = {
      '¥1,234': '1234', '￥１，２３４': '1234', '\\500': '500', '1,234,567円': '1234567', '△5': '-5', '▲1,000': '-1000', '(5)': '-5', '（¥1,234）': '-1234', '¥(5)': '-5',
      '-5': '-5', '−5': '-5', '-¥5': '-5', '¥-5': '-5', '△ 5': '-5', '+5': '5', '.5': '0.5', '5.': '5', '1.50': '1.5', '0': '0', '-0': '0', '0123': '123', '1.5E+3': '1500', '1e-2': '0.01', ' 12 ': '12',
    }
    for (const [s, want] of Object.entries(cases)) expect([s, read(s)]).toEqual([s, want])
  })
  it('あいまいなもの・数でないものは読まない', () => {
    for (const s of ['', '-', '¥', '.', 'abc', '1,23', '12,34', '5%', '1.2.3', '(-5)', '-(5)', '--5', '5²', '2027/01/15', '1 234', '9'.repeat(80), '1e999']) expect([s, read(s)]).toEqual([s, null])
  })
  it('割り算の丸めと桁区切り', () => {
    expect([divideRound(10n, 3n), divideRound(5n, 2n), divideRound(-5n, 2n), divideRound(-10n, 3n)]).toEqual([3n, 3n, -3n, -3n])
    expect([withCommas('-1234567.8901'), withCommas('12'), withCommas(''), withCommas('0')]).toEqual(['-1,234,567.8901', '12', '', '0'])
  })
})
