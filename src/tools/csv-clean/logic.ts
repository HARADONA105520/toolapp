import { parseNumber } from './number'
import { eachRow, isBlank, type Steps, type Table, toHalfAlnum } from './table'

export interface Column {
  /** もとの表の何列目か（0から） */
  index: number
  keep: boolean
  name: string
}

export interface CleanOptions {
  trim: boolean
  halfWidth: boolean
  dropBlank: boolean
  dropSame: boolean
  guardFormula: boolean
  /** 並んでいる順に書き出す */
  columns: Column[]
}

export interface Cleaned {
  header: string[]
  rows: string[][]
  /** rows の各行が、もとの表で何行目か */
  lines: number[]
  /** 空白・全角の直しで中身が変わったセルの数 */
  changed: number
  blankRows: number
  sameRows: number
  /** 頭に ' を付けたセルの数（見出しも含む） */
  guarded: number
}

/** -5、-¥1,234.5、-3% のような、ただの負の数か、「-」だけのセル */
const isNegative = (cell: string): boolean => /^-\s*$/.test(cell) || (cell.startsWith('-') && parseNumber(cell.replace(/%\s*$/, '')) !== null)

/** Excel で開いたときに式と見なされうるか。「-」だけのセルと負の数は除く */
export const isFormulaLike = (cell: string): boolean => /^[=+\-@\t\r]/.test(cell) && !isNegative(cell)

/** セルは文字のまま扱い、数に直さない。そのため先頭の 0 は消えない */
export function* cleanTable(table: Table, o: CleanOptions): Steps<Cleaned> {
  const columns = o.columns.filter((c) => c.keep)
  const out: Cleaned = { header: [], rows: [], lines: [], changed: 0, blankRows: 0, sameRows: 0, guarded: 0 }
  const fix = (cell: string): string => {
    let s = cell
    if (o.trim) s = s.trim()
    if (o.halfWidth) s = toHalfAlnum(s)
    return s
  }
  const guard = (cell: string): string => {
    if (!o.guardFormula || !isFormulaLike(cell)) return cell
    out.guarded++
    return `'${cell}`
  }
  out.header = columns.map((c) => guard(fix(c.name)))
  if (columns.length === 0) return out
  const seen = new Set<string>()
  yield* eachRow(table.rows, (source, r) => {
    let changed = 0
    const row = columns.map((c) => {
      const before = source[c.index]!
      const after = fix(before)
      if (after !== before) changed++
      return after
    })
    if (o.dropBlank && isBlank(row)) {
      out.blankRows++
      return
    }
    if (o.dropSame) {
      const key = JSON.stringify(row)
      if (seen.has(key)) {
        out.sameRows++
        return
      }
      seen.add(key)
    }
    out.changed += changed
    out.rows.push(row.map(guard))
    out.lines.push(table.lines[r]!)
  })
  return out
}
