import { describe, expect, it } from 'vitest'
import { finish, parseCsv, type Table, toTable } from '../csv-clean/table'
import { guessValueColumn, layoutBars, MAX_COLUMNS, summarize, type SummaryOptions, summaryTable } from './logic'

const table = (s: string): Table => finish(toTable(finish(parseCsv(s, ',')).records, true)).table
const run = (t: Table, o: Partial<SummaryOptions> = {}) => finish(summarize(t, { row: 0, column: null, value: 1, calc: 'sum', order: 'appear', ...o }))

const sales = table(`店,月,金額,品
東店,1月,"¥1,234",りんご
西店,1月,△34,りんご
東店,2月,(200),みかん
東店 ,1月,１００,りんご
西店,10月,,なし
,2月,未定,
`)

describe('summarize', () => {
  it('いろいろな書き方の金額を足す。空と読めない値は別に数える', () => {
    const s = run(sales, { value: 2 })
    expect(s.rowKeys).toEqual(['東店', '西店', '（空）'])
    expect(s.rowTotals).toEqual(['1134', '-34', ''])
    expect(s.total).toBe('1100')
    expect([s.blank, s.unreadable, s.samples]).toEqual([1, 1, ['未定']])
  })
  it('クロス集計。組み合わせのないところは空欄、件数なら 0', () => {
    const s = run(sales, { value: 2, column: 1 })
    expect(s.columnKeys).toEqual(['1月', '2月', '10月'])
    expect(s.cells).toEqual([['1334', '-200', ''], ['-34', '', ''], ['', '', '']])
    expect(s.columnTotals).toEqual(['1300', '-200', ''])
    expect(run(sales, { column: 1, calc: 'count' }).cells).toEqual([['2', '1', '0'], ['1', '0', '1'], ['0', '1', '0']])
  })
  it('小数の誤差が出ない', () => {
    expect(run(table('a,b\nx,0.1\nx,0.2\n')).total).toBe('0.3')
    expect(run(table(`a,b\n${'x,0.1\n'.repeat(1000)}`)).total).toBe('100')
    expect(run(table('a,b\nx,9007199254740993\nx,0.01\n')).total).toBe('9007199254740993.01')
  })
  it('平均は四捨五入し、全体はもとの行から出す', () => {
    const s = run(table('a,b\nx,1\nx,1\nx,2\ny,10\n'), { calc: 'average' })
    expect([s.rowTotals, s.total, s.averageDigits]).toEqual([['1.33', '10'], '3.5', 2])
    expect(run(table('a,b\nx,-1\nx,-1\nx,-0.5\n'), { calc: 'average' }).total).toBe('-0.833')
  })
  it('最小・最大・種類の数', () => {
    expect(run(sales, { value: 2, calc: 'min' }).rowTotals).toEqual(['-200', '-34', ''])
    expect(run(sales, { value: 2, calc: 'max' }).total).toBe('1234')
    expect(run(sales, { value: 3, calc: 'distinct' })).toMatchObject({ rowTotals: ['2', '2', '0'], total: '3', unreadable: 0 })
  })
  it('並べ替え。見出しは数の大きさで並び、空は最後', () => {
    const t = table('a,b\n10月,1\n,5\n2月,9\n1月,x\n')
    expect(run(t).rowKeys).toEqual(['10月', '（空）', '2月', '1月'])
    expect(run(t, { order: 'label' }).rowKeys).toEqual(['1月', '2月', '10月', '（空）'])
    expect(run(t, { order: 'value' }).rowKeys).toEqual(['2月', '（空）', '10月', '1月'])
  })
  it('数の見出しは、桁区切り・小数・負の数があっても大きさの順に並ぶ', () => {
    const t = table('a,b\nその他,1\n"1,000",1\n200,1\n1.5,1\n1.10,1\n-1,1\n-5,1\n')
    expect(run(t, { order: 'label' }).rowKeys).toEqual(['-5', '-1', '1.10', '1.5', '200', '1,000', 'その他'])
  })
  it('データが0行でも壊れない', () => {
    expect(run(table('a,b\n'))).toMatchObject({ rowKeys: [], total: '' })
  })
  it('列の種類が多すぎるときは断る', () => {
    const many = (n: number) => table(`a,b\n${Array.from({ length: n }, (_, i) => `x,${i}`).join('\n')}`)
    expect(run(many(MAX_COLUMNS), { column: 1 }).columnKeys).toHaveLength(MAX_COLUMNS)
    expect(() => run(many(MAX_COLUMNS + 1), { column: 1 })).toThrow('種類の少ない列')
  })
})

describe('summaryTable', () => {
  it('全体の行と列を付け外しできる', () => {
    const s = run(sales, { value: 2, column: 1 })
    expect(summaryTable(s, '店', '合計', true)).toMatchObject({ header: ['店', '1月', '2月', '10月', '全体'], rows: { 0: ['東店', '1334', '-200', '', '1134'], 3: ['全体', '1300', '-200', '', '1100'] } })
    expect(summaryTable(s, '店', '合計', false).rows).toHaveLength(3)
    expect(summaryTable(s, '店', '合計', false).header).toEqual(['店', '1月', '2月', '10月'])
  })
  it('列の見出しを使わないときは、値の列に計算の名前が付く', () => {
    const s = run(sales, { value: 2 })
    expect(summaryTable(s, '店', '金額の合計', false)).toMatchObject({ header: ['店', '金額の合計'], rows: { 0: ['東店', '1134'] } })
  })
})

it('guessValueColumn は番号らしい列と文字の列を選ばない', () => {
  expect(guessValueColumn(sales)).toBe(2)
  expect(guessValueColumn(table('a,b,c\nx,5,0123\ny,6,0456\n'))).toBe(1)
  expect(guessValueColumn(table('a,b\nx,y\n'))).toBeNull()
  expect(guessValueColumn(table('a\n1\n'))).toBeNull()
})

it('layoutBars は負の値を 0 の線の左に置く', () => {
  const { bars, zero } = layoutBars([{ label: 'a', value: '30' }, { label: 'b', value: '-10' }, { label: 'c', value: '' }])
  expect(zero).toBe(0.25)
  expect(bars.map((b) => [b.start, b.length])).toEqual([[0.25, 0.75], [0, 0.25], [0.25, 0]])
  expect(layoutBars([{ label: 'a', value: '0' }]).bars[0]).toMatchObject({ start: 0, length: 0 })
})
