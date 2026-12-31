import { describe, expect, it } from 'vitest'
import { finish, parseCsv, type Table, toTable } from '../csv-clean/table'
import { attachColumns, type CompareOptions, compareTables, matchColumns, resultTable } from './logic'

const table = (s: string): Table => finish(toTable(finish(parseCsv(s, ',')).records, true)).table
const base: CompareOptions = { keys: [[0, 0]], compare: [], ignoreSpace: true, ignoreWidth: false, asNumber: false }
const compare = (l: Table, r: Table, o: Partial<CompareOptions> = {}) => finish(compareTables(l, r, { ...base, ...o }))

const left = table('番号,品名,金額\n001,りんご,100\n002,みかん,"1,000"\n003,もも,300\n')
const right = table('コード,金額,品名\n003,350,もも\n001 ,100,りんご\n002,1000.0,みかん\n004,9,なし\n')

describe('compareTables', () => {
  it('両方・違い・片方だけに分ける', () => {
    const c = compare(left, right, { compare: [[1, 2], [2, 1]] })
    expect(c.same).toEqual([[0, 1]])
    expect(c.different).toEqual([{ rows: [1, 2], at: [1] }, { rows: [2, 0], at: [1] }])
    expect([c.leftOnly, c.rightOnly]).toEqual([[], [3]])
  })
  it('数として比べると 1,000 と 1000.0 は同じ', () => {
    const c = compare(left, right, { compare: [[2, 1]], asNumber: true })
    expect(c.different.map((d) => d.rows[0])).toEqual([2])
  })
  it('数として比べても、郵便番号の先頭の 0 が落ちた違いは知らせる', () => {
    const pair = (a: string, b: string) => compare(table(`k,v\n1,${a}\n`), table(`k,v\n1,${b}\n`), { compare: [[1, 1]], asNumber: true }).different.length
    expect([pair('0600001', '600001'), pair('0.50', '0.5')]).toEqual([1, 0])
  })
  it('キーの 001 と 1 は別のもの。数として比べる設定でも同じにしない', () => {
    const c = compare(table('a\n001\n'), table('a\n1\n'), { asNumber: true })
    expect([c.leftOnly, c.rightOnly]).toEqual([[0], [0]])
  })
  it('空白と全角半角の違い', () => {
    const [l, r] = [table('a\nＡ１ \nﾃｽﾄ\n'), table('a\nA1\nテスト\n')]
    expect(compare(l, r).same).toHaveLength(0)
    expect(compare(l, r, { ignoreWidth: true }).same).toHaveLength(2)
    expect(compare(l, r, { ignoreWidth: true, ignoreSpace: false }).same).toHaveLength(1)
    expect(compare(table('a\nﾊﾟﾝ　（１）\n'), table('a\nパン (1)\n'), { ignoreWidth: true }).same).toHaveLength(1)
    // 丸数字や単位の記号は、全角と半角の違いではない
    expect(compare(table('a\n①\n㎡\n'), table('a\n1\nm2\n'), { ignoreWidth: true }).same).toHaveLength(0)
  })
  it('重なったキーは上から順に組にし、余りは片方だけに入れる', () => {
    const c = compare(table('k,v\na,1\na,2\na,3\nb,1\n'), table('k,v\na,1\na,9\nb,1\nb,1\n'), { compare: [[1, 1]] })
    expect(c.same).toEqual([[0, 0], [3, 2]])
    expect(c.different).toEqual([{ rows: [1, 1], at: [0] }])
    expect([c.leftOnly, c.rightOnly]).toEqual([[2], [3]])
    expect(c.left).toEqual({ repeatedKeys: 1, repeatedRows: 3, blank: 0 })
    expect(c.right).toEqual({ repeatedKeys: 2, repeatedRows: 4, blank: 0 })
  })
  it('空のキーどうしは組にしない', () => {
    const c = compare(table('k,v\n,1\n'), table('k,v\n　,1\n'))
    expect([c.leftOnly, c.rightOnly, c.left.blank, c.right.blank]).toEqual([[0], [0], 1, 1])
  })
  it('複数のキー。つなげると同じになる組を混同しない', () => {
    const [l, r] = [table('a,b\nx,yz\nxy,z\n1,\n'), table('a,b\nxy,z\n1,\n')]
    const c = compare(l, r, { keys: [[0, 0], [1, 1]] })
    expect([c.same, c.leftOnly]).toEqual([[[1, 0], [2, 1]], [0]])
  })
  it('データが0行の表', () => {
    expect(compare(table('a\n'), table('a\nx\n'))).toMatchObject({ same: [], leftOnly: [], rightOnly: [0] })
  })
})

describe('attachColumns', () => {
  const attach = (l: Table, r: Table, columns: number[], missingText = '') => finish(attachColumns(l, r, { ...base, columns, missingText }))
  it('左の順番と行数を保ち、見つからない行に文字を入れる', () => {
    const out = attach(table('番号,数\n003,1\n009,2\n001,3\n'), right, [2, 1], 'なし')
    expect(out).toMatchObject({ header: ['番号', '数', '品名', '金額'], rows: [['003', '1', 'もも', '350'], ['009', '2', 'なし', 'なし'], ['001', '3', 'りんご', '100']], missing: 1, ambiguous: 0 })
  })
  it('右でキーが重なるときは最初の行を使い、使った数を知らせる', () => {
    const out = attach(table('k\na\na\nb\n'), table('k,v\na,1\na,2\nb,3\n'), [1])
    expect(out.rows).toEqual([['a', '1'], ['a', '1'], ['b', '3']])
    expect(out.ambiguous).toBe(2)
  })
  it('見出しが重なるときは名前を変える', () => {
    expect(attach(table('k,v,v（右）\na,1,2\n'), table('k,v,v\na,8,9\n'), [1, 2]).header).toEqual(['k', 'v', 'v（右）', 'v（右2）', 'v（右3）'])
  })
})

it('matchColumns は同じ名前を1対1で組にする', () => {
  expect(matchColumns(['ID', '名前', '', '値', '値'], ['値', 'ｉｄ', '', '値', '住所'])).toEqual([[0, 1], [3, 0], [4, 3]])
})

it('resultTable は違いを1か所1行で出す', () => {
  const pairs = { keys: base.keys, compare: [[1, 2], [2, 1]] as [number, number][] }
  const c = compare(left, right, pairs)
  expect(finish(resultTable('different', c, left, right, pairs))).toEqual({
    header: ['番号', '違う列', '左の値', '右の値', '左の行', '右の行'],
    rows: [['002', '金額', '1,000', '1000.0', '3', '4'], ['003', '金額', '300', '350', '4', '2']],
  })
  expect(finish(resultTable('rightOnly', c, left, right, pairs))).toEqual({ header: right.header, rows: [['004', '9', 'なし']], lines: [5] })
  expect(finish(resultTable('same', c, left, right, pairs)).lines).toEqual([2])
})
