/** CSV の読み書き。csv-clean・csv-summary・csv-join で使い回す。DOM には触らない。 */
import { UserError } from '../../core/files'

export type CharCode = 'utf-8' | 'shift_jis' | 'euc-jp' | 'utf-16le' | 'utf-16be'
export type Delimiter = ',' | '\t' | ';'
export type OutputCode = 'utf-8-bom' | 'utf-8' | 'shift_jis'
export type Newline = '\r\n' | '\n'

export interface Table {
  /** 見出し。どの行のセルの数も header と同じになるようそろえてある */
  header: string[]
  rows: string[][]
  /** rows の各行が、もとの表で何行目か（1から。見出しも数える） */
  lines: number[]
}

// ---- 長い処理を細切れにする ----

/** 途中で何度も手を止められる処理。テストでは finish、画面では inSlices で動かす */
export type Steps<T> = Generator<void, T>
/** この件数ごとに1回 yield する */
const STEP = 1000

export function finish<T>(steps: Steps<T>): T {
  for (;;) {
    const r = steps.next()
    if (r.done) return r.value
  }
}

/** 画面が固まらないよう、30ミリ秒ごとにブラウザへ順番を返す。古くなったら undefined を返してやめる */
export async function inSlices<T>(steps: Steps<T>, isStale: () => boolean): Promise<T | undefined> {
  let start = performance.now()
  for (;;) {
    const r = steps.next()
    if (r.done) return r.value
    if (performance.now() - start < 30) continue
    await new Promise((resolve) => setTimeout(resolve))
    if (isStale()) return undefined
    start = performance.now()
  }
}

export function* eachRow<T>(items: readonly T[], fn: (item: T, index: number) => void): Steps<void> {
  for (let i = 0; i < items.length; i++) {
    fn(items[i]!, i)
    if (i % STEP === STEP - 1) yield
  }
}

// ---- 文字コード ----

const decode = (bytes: Uint8Array, code: CharCode, fatal = false): string => new TextDecoder(code, { fatal }).decode(bytes)

function decodesCleanly(bytes: Uint8Array, code: CharCode): boolean {
  try {
    decode(bytes, code, true)
    return true
  } catch {
    return false
  }
}

const countBroken = (text: string): number => {
  let n = 0
  for (let i = text.indexOf('\ufffd'); i >= 0; i = text.indexOf('\ufffd', i + 1)) n++
  return n
}

/** 半角カナと ASCII だけの文か。EUC-JP の仮名を取り違えると「､」「･」だらけになるので、それは除く */
function looksHalfwidthKana(text: string): boolean {
  let kana = 0
  let marks = 0
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i)
    if (c < 0x80) continue
    if (c < 0xff61 || c > 0xff9f) return false
    kana++
    if (c === 0xff64 || c === 0xff65) marks++
  }
  return kana > 0 && marks / kana < 0.2
}

export async function detectCharCode(bytes: Uint8Array): Promise<CharCode> {
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return 'utf-8'
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return 'utf-16le'
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return 'utf-16be'
  // 目印のない UTF-16 は、区切りや改行の片側のバイトが必ず 0 になる
  const zeros = [0, 0]
  const head = Math.min(bytes.length, 4096)
  for (let i = 0; i < head; i++) if (bytes[i] === 0) zeros[i % 2]!++
  if (zeros[0]! + zeros[1]! > head / 100) return zeros[1]! >= zeros[0]! ? 'utf-16le' : 'utf-16be'
  if (decodesCleanly(bytes, 'utf-8')) return 'utf-8'

  const { default: Encoding } = await import('encoding-japanese')
  const cut = bytes.length > 1_000_000 ? bytes.lastIndexOf(0x0a, 1_000_000) + 1 || bytes.length : bytes.length
  const found = Encoding.detect(bytes.subarray(0, cut))
  const guess: CharCode = found === 'EUCJP' ? 'euc-jp' : 'shift_jis'
  if (decodesCleanly(bytes, guess)) {
    // 半角カナが偶数個ずつ並ぶ Shift_JIS は、EUC-JP としても読めてしまう
    if (guess === 'euc-jp' && decodesCleanly(bytes, 'shift_jis') && looksHalfwidthKana(decode(bytes, 'shift_jis'))) return 'shift_jis'
    return guess
  }
  // どれでも読めない文字が残る（一部が壊れている）。いちばん多く読めるものを選ぶ
  const order: CharCode[] = [guess, 'utf-8', 'shift_jis', 'euc-jp']
  const broken = order.map((c) => countBroken(decode(bytes, c)))
  return order[broken.indexOf(Math.min(...broken))]!
}

/** 読めなかった文字は「\ufffd」になり、その数を broken に入れる */
export function decodeBytes(bytes: Uint8Array, code: CharCode): { text: string; broken: number } {
  const text = decode(bytes, code)
  return { text, broken: countBroken(text) }
}

/** CSV ではないファイルを、文字化けした表として見せる前に断る */
export function checkBytes(bytes: Uint8Array): void {
  if (bytes.length === 0) throw new UserError('ファイルの中身が空です。')
  const magic = [...bytes.subarray(0, 4)].map((b) => b.toString(16).padStart(2, '0')).join('')
  if (magic === '504b0304' || magic === 'd0cf11e0') throw new UserError('Excel などのファイルのようです。Excel で開き、「CSV UTF-8」の形式で保存してから使ってください。')
  if (magic === '25504446') throw new UserError('PDF のファイルのようです。CSV を選んでください。')
}

/** 見た目がほぼ同じで Shift_JIS にある文字へ置き換える組 */
const SJIS_ALIAS: Record<string, number> = { '〜': 0x8160, '−': 0x817c, '‖': 0x8161, '—': 0x815c, '¢': 0x8191, '£': 0x8192, '¬': 0x81ca, '¥': 0x5c, '\u00a0': 0x20 }
let sjisTable: Uint16Array | undefined

/** Unicode → Shift_JIS(CP932) の対応表。ブラウザの復号器を逆引きして作るので、読むときの対応と必ず一致する */
function sjis(): Uint16Array {
  if (sjisTable) return sjisTable
  const map = new Uint16Array(65536)
  const decoder = new TextDecoder('shift_jis')
  const put = (bytes: number[], code: number) => {
    const s = decoder.decode(new Uint8Array(bytes))
    if (s.length === 1 && s !== '\ufffd' && !map[s.charCodeAt(0)]) map[s.charCodeAt(0)] = code
  }
  for (let b = 0; b < 0x80; b++) map[b] = b
  for (let b = 0xa1; b <= 0xdf; b++) put([b], b)
  for (let hi = 0x81; hi <= 0xfc; hi++) {
    // ED・EE は FA〜FC と同じ字の重なり。Windows と同じく FA〜FC の側を使う
    if ((hi >= 0xa0 && hi <= 0xdf) || hi === 0xed || hi === 0xee) continue
    for (let lo = 0x40; lo <= 0xfc; lo++) if (lo !== 0x7f) put([hi, lo], (hi << 8) | lo)
  }
  for (const [ch, code] of Object.entries(SJIS_ALIAS)) if (!map[ch.charCodeAt(0)]) map[ch.charCodeAt(0)] = code
  return (sjisTable = map)
}

const isLowSurrogate = (c: number): boolean => c >= 0xdc00 && c <= 0xdfff

/** 表せない文字は「?」にする。絵文字のように2つ分の符号でできた文字も「?」1つにする */
export function encodeText(text: string, code: OutputCode): Uint8Array {
  if (code !== 'shift_jis') return new TextEncoder().encode((code === 'utf-8-bom' ? '\ufeff' : '') + text)
  const map = sjis()
  const out = new Uint8Array(text.length * 2)
  let n = 0
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i)
    const b = map[c]!
    if (b > 0xff) {
      out[n++] = b >> 8
      out[n++] = b & 0xff
    } else if (b || c === 0) out[n++] = b
    else {
      out[n++] = 0x3f
      if (c >= 0xd800 && c <= 0xdbff && isLowSurrogate(text.charCodeAt(i + 1))) i++
    }
  }
  return out.slice(0, n)
}

export interface Unencodable {
  /** のべの文字数 */
  count: number
  /** 文字の種類（先に出てきた順に10種類まで） */
  samples: string[]
  /** 最初に見つかった場所。row は渡した rows の番号（0から） */
  first?: { row: number; col: number }
}

/** Shift_JIS で表せない文字を数える */
export function* findUnencodable(rows: readonly string[][]): Steps<Unencodable> {
  const map = sjis()
  const found: Unencodable = { count: 0, samples: [] }
  yield* eachRow(rows, (row, r) => {
    for (let col = 0; col < row.length; col++) {
      const cell = row[col]!
      for (let i = 0; i < cell.length; i++) {
        const c = cell.charCodeAt(i)
        if (c < 0x80 || map[c]) continue
        const ch = String.fromCodePoint(cell.codePointAt(i)!)
        i += ch.length - 1
        found.count++
        found.first ??= { row: r, col }
        if (found.samples.length < 10 && !found.samples.includes(ch)) found.samples.push(ch)
      }
    }
  })
  return found
}

// ---- CSV の読み取り ----

export interface Parsed {
  records: string[][]
  /** 閉じていない「"」があった最初の行（1から） */
  openQuoteLine?: number
}

/** 改行は CRLF・LF・CR が混ざっていてもよい。「"」で囲んだセルの中の改行と区切りはそのまま残す */
export function* parseCsv(text: string, delimiter: Delimiter): Steps<Parsed> {
  const records: string[][] = []
  const result: Parsed = { records }
  const d = delimiter.charCodeAt(0)
  const end = text.length
  let record: string[] = []
  let pos = 0
  while (pos < end) {
    let prefix = ''
    if (text.charCodeAt(pos) === 34) {
      let close = text.indexOf('"', pos + 1)
      while (close >= 0 && text.charCodeAt(close + 1) === 34) close = text.indexOf('"', close + 2)
      if (close >= 0) {
        prefix = text.slice(pos + 1, close)
        if (prefix.includes('"')) prefix = prefix.replaceAll('""', '"')
        pos = close + 1
      } else result.openQuoteLine ??= records.length + 1 // 残り全部を1つのセルにせず、ただの文字として読む
    }
    const from = pos
    let c = 0
    while (pos < end && (c = text.charCodeAt(pos)) !== d && c !== 10 && c !== 13) pos++
    record.push(prefix + text.slice(from, pos))
    if (pos < end && c === d) {
      pos++
      if (pos < end) continue
      record.push('') // 最後の文字が区切りなら、その後ろに空のセルがある
    } else if (pos < end) pos += c === 13 && text.charCodeAt(pos + 1) === 10 ? 2 : 1
    records.push(record)
    record = []
    if (records.length % STEP === 0) yield
  }
  return result
}

/** 先頭の何行かを3つの区切りで読んでみて、列の数がいちばんそろうものを選ぶ */
export function detectDelimiter(text: string): Delimiter {
  let best: Delimiter = ','
  let bestScore = 0
  const cut = text.length > 60_000
  // 同点ならタブを選ぶ。タブ区切りの文に「1,234」が並ぶことはあっても、その逆はまずない
  for (const d of ['\t', ',', ';'] as const) {
    const { records } = finish(parseCsv(text.slice(0, 60_000), d))
    if (cut && records.length > 1) records.pop()
    const widths = new Map<number, number>()
    const sample = records.filter((r) => !isBlank(r)).slice(0, 50)
    for (const r of sample) widths.set(r.length, (widths.get(r.length) ?? 0) + 1)
    let width = 1
    let hits = 0
    for (const [w, n] of widths) if (n > hits) [width, hits] = [w, n]
    if (width < 2) continue
    const score = hits / sample.length + (d === '\t' ? 0.02 : Math.min(width, 100) / 10_000)
    if (score > bestScore) [best, bestScore] = [d, score]
  }
  return best
}

export const isBlank = (row: readonly string[]): boolean => row.every((c) => c === '' || c.trim() === '')

/** 短い行を空のセルで埋めたあとのセルの数の上限。1行だけ極端に長い、壊れた表でメモリを使い切らないため */
const MAX_TABLE_CELLS = 50_000_000

export interface TableNotes {
  /** 1行目とセルの数が違った行の数 */
  uneven: number
  /** 見出しより前にあった空行の数 */
  leadingBlank: number
}

export function* toTable(records: string[][], hasHeader: boolean): Steps<{ table: Table; notes: TableNotes }> {
  const start = records.findIndex((r) => !isBlank(r))
  if (start < 0) throw new UserError('表の中身がありません。文字の入った CSV を選んでください。')
  const first = records[start]!
  let width = 0
  let uneven = 0
  for (const r of records) {
    if (r.length > width) width = r.length
    if (r.length !== first.length && !isBlank(r)) uneven++
  }
  if (width * records.length > MAX_TABLE_CELLS) {
    const size = [records.length, width].map((n) => n.toLocaleString('ja-JP'))
    throw new UserError(`表が大きすぎます（${size[0]} 行 × ${size[1]} 列）。区切りを選び直すか、行や列を減らしてください。`)
  }
  const header = Array.from({ length: width }, (_, i) => (hasHeader && i < first.length ? first[i]! : `列${i + 1}`))
  const from = start + (hasHeader ? 1 : 0)
  const rows: string[][] = []
  const lines: number[] = []
  yield* eachRow(records, (r, i) => {
    if (i < from) return
    rows.push(r.length === width ? r : [...r, ...Array<string>(width - r.length).fill('')])
    lines.push(i + 1)
  })
  return { table: { header, rows, lines }, notes: { uneven, leadingBlank: start } }
}

/** 空の行を除く。集計や突き合わせの前に使う */
export function withoutBlankRows(t: Table): Table {
  const keep = t.rows.map((r) => !isBlank(r))
  return { header: t.header, rows: t.rows.filter((_, i) => keep[i]), lines: t.lines.filter((_, i) => keep[i]) }
}

/** 選択肢に出す列の名前。空の見出しと、同じ名前の見出しを区別できるようにする */
export function columnLabels(header: readonly string[]): string[] {
  const names = header.map((h) => h.trim().replace(/\s+/g, ' '))
  const seen = new Map<string, number>()
  for (const n of names) seen.set(n, (seen.get(n) ?? 0) + 1)
  return names.map((n, i) => (n === '' ? `（見出しなし・${i + 1}列目）` : seen.get(n)! > 1 ? `${n}（${i + 1}列目）` : n))
}

// ---- CSV の書き出し ----

const quote = (cell: string): string => (/[",\r\n]|^\s|\s$/.test(cell) ? `"${cell.replaceAll('"', '""')}"` : cell)

/** 区切りはカンマ。最後の行にも改行を付ける */
export function* writeCsv(rows: readonly string[][], newline: Newline): Steps<string> {
  const lines: string[] = []
  yield* eachRow(rows, (row) => {
    // 1列だけの空のセルは、空行と見分けが付くように "" と書く
    lines.push(row.length === 1 && row[0] === '' ? '""' : row.map(quote).join(','))
  })
  return lines.length ? lines.join(newline) + newline : ''
}

/** 全角と半角の違いだけをなくす。NFKC と違い、丸数字や「㎡」のような記号には触らない */
export const foldWidth = (s: string): string => s.replace(/[\u3000\uff01-\uffee]+/g, (part) => part.normalize('NFKC'))

/** 全角の英字と数字だけを半角にする。記号・カタカナには触らない */
export const toHalfAlnum = (s: string): string => s.replace(/[０-９Ａ-Ｚａ-ｚ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
