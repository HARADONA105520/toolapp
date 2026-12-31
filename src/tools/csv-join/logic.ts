import { parseNumber, sameNumber } from '../csv-clean/number'
import { eachRow, foldWidth, type Steps, type Table } from '../csv-clean/table'

/** [左の表の列, 右の表の列] */
export type Pair = [left: number, right: number]

export interface MatchOptions {
  keys: Pair[]
  ignoreSpace: boolean
  /** 全角と半角（英数字・記号・カタカナ）の違いを無視する */
  ignoreWidth: boolean
}
export interface CompareOptions extends MatchOptions {
  compare: Pair[]
  /** 「1,000」と「1000.0」を同じと見なす。キーには使わない */
  asNumber: boolean
}

export interface KeyReport {
  /** 2回以上出てきたキーの種類の数と、その行の数 */
  repeatedKeys: number
  repeatedRows: number
  /** キーの列がすべて空の行の数。どの行とも組にしない */
  blank: number
}

export interface Compared {
  /** 行の番号（0から）の組 */
  same: Pair[]
  different: { rows: Pair; /** compare の何番目が違うか */ at: number[] }[]
  leftOnly: number[]
  rightOnly: number[]
  left: KeyReport
  right: KeyReport
}

function normalize(s: string, o: MatchOptions): string {
  let t = s
  if (o.ignoreWidth) t = foldWidth(t)
  if (o.ignoreSpace) t = t.trim()
  return t
}

/** 行のキー。キーの列がすべて空なら null */
function keyOf(row: readonly string[], side: 0 | 1, o: MatchOptions): string | null {
  const parts = o.keys.map((k) => normalize(row[k[side]]!, o))
  return parts.every((p) => p.trim() === '') ? null : JSON.stringify(parts)
}

/** キー → その行の番号（上から順） */
function* indexRows(table: Table, side: 0 | 1, o: MatchOptions): Steps<{ keys: (string | null)[]; groups: Map<string, number[]>; report: KeyReport }> {
  const keys: (string | null)[] = []
  const groups = new Map<string, number[]>()
  const report: KeyReport = { repeatedKeys: 0, repeatedRows: 0, blank: 0 }
  yield* eachRow(table.rows, (row, i) => {
    const key = keyOf(row, side, o)
    keys.push(key)
    if (key === null) {
      report.blank++
      return
    }
    const group = groups.get(key)
    if (!group) {
      groups.set(key, [i])
      return
    }
    group.push(i)
    report.repeatedRows += group.length === 2 ? 2 : 1
    if (group.length === 2) report.repeatedKeys++
  })
  return { keys, groups, report }
}

/** キーが重なるときは、上から順に1行ずつ組にする。余った行は「片方だけ」に入る */
export function* compareTables(left: Table, right: Table, o: CompareOptions): Steps<Compared> {
  const l = yield* indexRows(left, 0, o)
  const r = yield* indexRows(right, 1, o)
  const out: Compared = { same: [], different: [], leftOnly: [], rightOnly: [], left: l.report, right: r.report }
  const used = new Map<string, number>()
  const paired = new Uint8Array(right.rows.length)

  const equal = (a: string, b: string): boolean => {
    if (a === b || normalize(a, o) === normalize(b, o)) return true
    // 先頭の 0 は郵便番号や品番で意味を持つので、0600001 と 600001 は違うものとして知らせる
    if (!o.asNumber || [a, b].some((v) => /^\s*[0０][\d０-９]/.test(v))) return false
    const x = parseNumber(a)
    const y = x && parseNumber(b)
    return !!x && !!y && sameNumber(x, y)
  }

  yield* eachRow(left.rows, (row, i) => {
    const key = l.keys[i]!
    const n = key === null ? 0 : (used.get(key) ?? 0)
    const j = key === null ? undefined : r.groups.get(key)?.[n]
    if (key === null || j === undefined) {
      out.leftOnly.push(i)
      return
    }
    used.set(key, n + 1)
    paired[j] = 1
    const other = right.rows[j]!
    const at = o.compare.flatMap(([a, b], k) => (equal(row[a]!, other[b]!) ? [] : [k]))
    if (at.length) out.different.push({ rows: [i, j], at })
    else out.same.push([i, j])
  })
  yield* eachRow(right.rows, (_, j) => {
    if (!paired[j]) out.rightOnly.push(j)
  })
  return out
}

export interface Attached {
  header: string[]
  rows: string[][]
  /** 右の表に見つからなかった左の行の数 */
  missing: number
  /** 右に同じキーが2行以上あり、最初の行を使った左の行の数 */
  ambiguous: number
  left: KeyReport
  right: KeyReport
}

/** 左の表の行と順番はそのままで、右の表の列を後ろに足す。右に同じキーが重なるときは最初の行を使う */
export function* attachColumns(left: Table, right: Table, o: MatchOptions & { columns: number[]; missingText: string }): Steps<Attached> {
  const l = yield* indexRows(left, 0, o)
  const r = yield* indexRows(right, 1, o)
  const header = [...left.header]
  for (const c of o.columns) {
    const name = right.header[c]!
    let free = name
    for (let n = 1; header.includes(free); n++) free = n === 1 ? `${name}（右）` : `${name}（右${n}）`
    header.push(free)
  }
  const out: Attached = { header, rows: [], missing: 0, ambiguous: 0, left: l.report, right: r.report }
  yield* eachRow(left.rows, (row, i) => {
    const key = l.keys[i]!
    const found = key === null ? undefined : r.groups.get(key)
    if (!found) out.missing++
    else if (found.length > 1) out.ambiguous++
    const other = found && right.rows[found[0]!]!
    out.rows.push([...row, ...o.columns.map((c) => (other ? other[c]! : o.missingText))])
  })
  return out
}

const nameOf = (s: string): string => s.normalize('NFKC').trim().toLowerCase()

/** 同じ名前の列どうしを組にする。空の見出しは使わない */
export function matchColumns(left: readonly string[], right: readonly string[]): Pair[] {
  const free = right.map(nameOf)
  return left.flatMap((h, i): Pair[] => {
    const name = nameOf(h)
    const j = name ? free.indexOf(name) : -1
    if (j < 0) return []
    free[j] = ''
    return [[i, j]]
  })
}

export type View = 'different' | 'leftOnly' | 'rightOnly' | 'same'

/** 値の違いは「1か所につき1行」の縦長の表にする。列の数が多くても、どこが違うか追いやすい */
export function* resultTable(view: View, c: Compared, left: Table, right: Table, o: { keys: Pair[]; compare: Pair[] }): Steps<{ header: string[]; rows: string[][]; lines?: number[] }> {
  if (view === 'different') {
    const names = o.compare.map(([a, b]) => {
      const [x, y] = [left.header[a]!, right.header[b]!]
      return nameOf(x) === nameOf(y) ? x : `${x} / ${y}`
    })
    const rows: string[][] = []
    yield* eachRow(c.different, ({ rows: [i, j], at }) => {
      const keys = o.keys.map(([key]) => left.rows[i]![key]!)
      const lines = [String(left.lines[i]), String(right.lines[j])]
      for (const k of at) {
        const [a, b] = o.compare[k]!
        rows.push([...keys, names[k]!, left.rows[i]![a]!, right.rows[j]![b]!, ...lines])
      }
    })
    return { header: [...o.keys.map(([key]) => left.header[key]!), '違う列', '左の値', '右の値', '左の行', '右の行'], rows }
  }
  const [t, picked] = view === 'rightOnly' ? [right, c.rightOnly] : [left, view === 'same' ? c.same.map(([i]) => i) : c.leftOnly]
  return { header: t.header, rows: picked.map((i) => t.rows[i]!), lines: picked.map((i) => t.lines[i]!) }
}
