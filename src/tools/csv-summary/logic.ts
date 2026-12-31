import { UserError } from '../../core/files'
import { compareNumbers, type Decimal, divideRound, formatDecimal, parseNumber, rescale } from '../csv-clean/number'
import { eachRow, type Steps, type Table } from '../csv-clean/table'

export type Calc = 'count' | 'sum' | 'average' | 'min' | 'max' | 'distinct'
export type Order = 'appear' | 'label' | 'value'

export const CALC_LABEL: Record<Calc, string> = { count: '件数', sum: '合計', average: '平均', min: '最小', max: '最大', distinct: '種類の数' }

export interface SummaryOptions {
  row: number
  /** 列の見出しにする列。使わなければ null */
  column: number | null
  /** 件数のときは使わない */
  value: number
  calc: Calc
  order: Order
}

export interface Summary {
  rowKeys: string[]
  /** 列の見出しを使わないときは空 */
  columnKeys: string[]
  /** cells[行][列]。数の文字列（カンマなし）。数が1つもないところは '' */
  cells: string[][]
  rowTotals: string[]
  columnTotals: string[]
  total: string
  /** 値の列が空だった行の数 */
  blank: number
  /** 数として読めなかったセルの数と、その例 */
  unreadable: number
  samples: string[]
  /** 平均を小数第何位まで出したか */
  averageDigits: number
}

export const EMPTY_LABEL = '（空）'
export const MAX_COLUMNS = 200
const MAX_CELLS = 2_000_000

interface Bucket {
  rows: number
  numbers: number
  sum: bigint
  min: bigint
  max: bigint
  kinds?: Set<string>
}

const newBucket = (): Bucket => ({ rows: 0, numbers: 0, sum: 0n, min: 0n, max: 0n })

/** 読めた数を同じ桁の整数にそろえてから足すので、0.1 + 0.2 は 0.3 になる */
export function* summarize(table: Table, o: SummaryOptions): Steps<Summary> {
  const numeric = o.calc !== 'count' && o.calc !== 'distinct'
  let blank = 0
  let unreadable = 0
  let scale = 0
  const samples: string[] = []
  const numbers: (Decimal | null)[] = []
  if (o.calc !== 'count') {
    yield* eachRow(table.rows, (r) => {
      const cell = r[o.value]!.trim()
      if (cell === '') blank++
      if (!numeric) return
      const n = cell === '' ? null : parseNumber(cell)
      if (n) scale = Math.max(scale, n.scale)
      else if (cell !== '') {
        unreadable++
        if (samples.length < 5 && !samples.includes(cell)) samples.push(cell)
      }
      numbers.push(n)
    })
  }

  const rowIds = new Map<string, number>()
  const columnIds = new Map<string, number>()
  const idOf = (ids: Map<string, number>, key: string): number => {
    let id = ids.get(key)
    if (id === undefined) ids.set(key, (id = ids.size))
    return id
  }
  const cells = new Map<number, Bucket>()
  const rowBuckets: Bucket[] = []
  const columnBuckets: Bucket[] = []
  const all = newBucket()

  yield* eachRow(table.rows, (r, i) => {
    const row = idOf(rowIds, r[o.row]!.trim())
    const targets = [all, (rowBuckets[row] ??= newBucket())]
    if (o.column !== null) {
      const column = idOf(columnIds, r[o.column]!.trim())
      if (columnIds.size > MAX_COLUMNS) throw new UserError(`列の見出しにする列に、${MAX_COLUMNS} 種類を超える値があります。種類の少ない列を選んでください。`)
      const at = row * MAX_COLUMNS + column
      let cell = cells.get(at)
      if (!cell) cells.set(at, (cell = newBucket()))
      targets.push((columnBuckets[column] ??= newBucket()), cell)
    }
    const text = o.calc === 'distinct' ? r[o.value]!.trim() : ''
    const n = numbers[i]
    const v = n ? rescale(n, scale) : undefined
    for (const b of targets) {
      b.rows++
      if (text) (b.kinds ??= new Set()).add(text)
      if (v === undefined) continue
      if (b.numbers === 0 || v < b.min) b.min = v
      if (b.numbers === 0 || v > b.max) b.max = v
      b.sum += v
      b.numbers++
    }
  })
  if (rowIds.size * Math.max(1, columnIds.size) > MAX_CELLS) throw new UserError('集計表が大きくなりすぎます。種類の少ない列を見出しに選んでください。')

  const averageDigits = scale + 2
  const text = (b: Bucket | undefined): string => {
    if (o.calc === 'count') return String(b?.rows ?? 0)
    if (o.calc === 'distinct') return String(b?.kinds?.size ?? 0)
    if (!b?.numbers) return ''
    if (o.calc === 'average') return formatDecimal(divideRound(b.sum * 100n, BigInt(b.numbers)), averageDigits)
    return formatDecimal(b[o.calc], scale)
  }

  const collator = new Intl.Collator('ja', { numeric: true })
  /** 数として読める見出しは数の大きさの順で先に、ほかは文字の順で並べる。空は最後 */
  const sortByLabel = (list: [string, number][]) => {
    const values = new Map(list.map(([key]) => [key, key === '' ? null : parseNumber(key)]))
    const rank = (key: string) => (key === '' ? 2 : values.get(key) ? 0 : 1)
    list.sort(([a], [b]) => {
      const [x, y] = [values.get(a), values.get(b)]
      return rank(a) - rank(b) || (x && y ? compareNumbers(x, y) : 0) || collator.compare(a, b)
    })
  }
  const rows = [...rowIds]
  const columns = [...columnIds]
  if (o.order !== 'appear') sortByLabel(columns)
  if (o.order === 'label') sortByLabel(rows)
  if (o.order === 'value') {
    // 数のない行は最後にまとめる
    const values = rows.map(([, id]) => text(rowBuckets[id])).map((s) => (s === '' ? -Infinity : Number(s)))
    rows.sort((a, b) => (values[a[1]] === values[b[1]] ? 0 : values[b[1]]! - values[a[1]]!))
  }
  yield

  const table2: string[][] = []
  yield* eachRow(rows, ([, row]) => void table2.push(columns.map(([, column]) => text(cells.get(row * MAX_COLUMNS + column)))))
  const label = ([key]: [string, number]) => key || EMPTY_LABEL
  return {
    rowKeys: rows.map(label),
    columnKeys: columns.map(label),
    cells: table2,
    rowTotals: rows.map(([, id]) => text(rowBuckets[id])),
    columnTotals: columns.map(([, id]) => text(columnBuckets[id])),
    total: text(all),
    blank,
    unreadable,
    samples,
    averageDigits,
  }
}

/** 画面と CSV に出す表の形にする */
export function summaryTable(s: Summary, rowName: string, valueName: string, withTotals: boolean): { header: string[]; rows: string[][] } {
  const crossed = s.columnKeys.length > 0
  const totals = withTotals || !crossed
  const rows = s.rowKeys.map((k, i) => [k, ...s.cells[i]!, ...(totals ? [s.rowTotals[i]!] : [])])
  if (withTotals) rows.push(['全体', ...s.columnTotals, s.total])
  return { header: [rowName, ...s.columnKeys, ...(totals ? [crossed ? '全体' : valueName] : [])], rows }
}

/** 最初に選んでおく値の列。数が並んでいる最後の列にする。無ければ null */
export function guessValueColumn(table: Table): number | null {
  const sample = table.rows.slice(0, 200)
  for (let col = table.header.length - 1; col > 0; col--) {
    const filled = sample.map((r) => r[col]!.trim()).filter(Boolean)
    // 先頭が 0 の番号（0123 など）は、足し合わせる数ではない
    const good = filled.filter((s) => parseNumber(s) && !/^0\d/.test(s))
    if (filled.length > 0 && good.length / filled.length >= 0.6) return col
  }
  return null
}

export interface Bar {
  label: string
  text: string
  /** 0〜1。棒の左端と長さ */
  start: number
  length: number
}

/** 棒グラフの棒の位置。0 の線を必ず含める */
export function layoutBars(items: { label: string; value: string }[]): { bars: Bar[]; zero: number } {
  const values = items.map((i) => Number(i.value || 0))
  const min = Math.min(0, ...values)
  const max = Math.max(0, ...values)
  const span = max - min || 1
  const zero = -min / span
  return { zero, bars: items.map((i, n) => ({ label: i.label, text: i.value, start: zero + Math.min(0, values[n]!) / span, length: Math.abs(values[n]!) / span })) }
}
