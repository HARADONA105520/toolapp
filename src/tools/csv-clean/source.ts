/** CSV を開く・表を見せる・CSV で保存する画面の部品。表の道具3つで使い回す。 */
import { bytesToBlob, downloadBlob, errorMessage, formatBytes, UserError } from '../../core/files'
import { button, checkbox, el, field, fileDrop, row, select, toast } from '../../core/ui'
import { checkBytes, type CharCode, columnLabels, decodeBytes, type Delimiter, detectCharCode, detectDelimiter, encodeText, findUnencodable, inSlices, type Newline, type OutputCode, parseCsv, type Table, toTable, writeCsv } from './table'

const CODE_LABEL: Record<CharCode, string> = { 'utf-8': 'UTF-8', shift_jis: 'Shift_JIS', 'euc-jp': 'EUC-JP', 'utf-16le': 'UTF-16', 'utf-16be': 'UTF-16（BE）' }
const DELIMITER_LABEL: Record<Delimiter, string> = { ',': 'カンマ', '\t': 'タブ', ';': 'セミコロン' }
const MAX_BYTES = 200 * 1024 * 1024
export const PREVIEW_ROWS = 200
export const CSV_ACCEPT = '.csv,.tsv,.txt,text/csv,text/tab-separated-values,text/plain'

export const count = (n: number): string => n.toLocaleString('ja-JP')

export interface Loaded {
  /** 拡張子を除いたファイル名 */
  base: string
  table: Table
  hasHeader: boolean
}

export interface SourceOptions {
  title: string
  /** 表が読めたら呼ばれる。読み直しの間と失敗したときは null */
  onChange: (loaded: Loaded | null) => void
}

/** ファイルの受け取りと、文字コード・区切り・見出しの選び直し */
export function csvSource(opts: SourceOptions): { root: HTMLElement; open: (file: File) => Promise<void>; dispose: () => void } {
  let run = 0
  /** open を呼んだ順の番号と、そのうち受け取った最後の番号 */
  let opened = 0
  let accepted = 0
  let file: { name: string; size: number; bytes: Uint8Array; code: CharCode } | undefined
  let code: CharCode | 'auto' = 'auto'
  let delimiter: Delimiter | 'auto' = 'auto'
  let hasHeader = true

  const name = el('p', { class: 'source-name' })
  const status = el('p', { role: 'status' })
  const notes = el('ul', { class: 'message', hidden: true })
  const codeSelect = select([{ value: 'auto', label: '自動' }, ...Object.entries(CODE_LABEL).map(([value, label]) => ({ value: value as CharCode, label }))], code, (v) => ((code = v), void read()))
  const delimiterSelect = select([{ value: 'auto', label: '自動' }, ...Object.entries(DELIMITER_LABEL).map(([value, label]) => ({ value: value as Delimiter, label }))], delimiter, (v) => ((delimiter = v), void read()))
  const header = checkbox('1行目は見出し', hasHeader, (v) => ((hasHeader = v), void read()))
  const settings = el('div', { class: 'source-settings', hidden: true }, name, row(field('文字コード', codeSelect), field('区切り', delimiterSelect), header), status, notes)
  const auto = (s: HTMLSelectElement, found?: string) => (s.options[0]!.textContent = found ? `自動（${found}）` : '自動')

  const read = async () => {
    const mine = ++run
    const stale = () => mine !== run
    const f = file
    if (!f) return
    opts.onChange(null)
    status.textContent = '読み込んでいます…'
    notes.hidden = true
    // 「読み込んでいます」を先に描かせる
    await new Promise((resolve) => setTimeout(resolve, 20))
    if (stale()) return
    try {
      const { text, broken } = decodeBytes(f.bytes, code === 'auto' ? f.code : code)
      auto(codeSelect, CODE_LABEL[f.code])
      const found = detectDelimiter(text)
      auto(delimiterSelect, DELIMITER_LABEL[found])
      const parsed = await inSlices(parseCsv(text, delimiter === 'auto' ? found : delimiter), stale)
      if (!parsed) return
      const made = await inSlices(toTable(parsed.records, hasHeader), stale)
      if (!made || stale()) return
      const { table } = made
      const lines = [
        broken > 0 && `読めない文字が ${count(broken)} 個あります。文字コードを選び直してください。`,
        parsed.openQuoteLine !== undefined && `${count(parsed.openQuoteLine)} 行目に、閉じていない「"」があります。ただの文字として読みました。`,
        made.notes.uneven > 0 && `セルの数が1行目と違う行が ${count(made.notes.uneven)} 行あります。足りないところは空のセルにしました。`,
        made.notes.leadingBlank > 0 && `先頭の空行 ${count(made.notes.leadingBlank)} 行を飛ばしました。`,
      ].filter((s) => s !== false)
      notes.replaceChildren(...lines.map((s) => el('li', {}, s)))
      notes.hidden = lines.length === 0
      status.textContent = `${count(table.rows.length)} 行 × ${count(table.header.length)} 列${hasHeader ? '（見出しを除く）' : ''}`
      const dot = f.name.lastIndexOf('.')
      opts.onChange({ base: dot > 0 ? f.name.slice(0, dot) : f.name, table, hasHeader })
    } catch (e) {
      if (stale()) return
      status.textContent = errorMessage(e, '表として読めませんでした。文字コードと区切りを選び直してください。')
    }
  }

  const open = async (f: File) => {
    // 読めないファイルだったときに前の表の読み込みを止めないよう、run は受け取れると分かってから進める
    const mine = ++opened
    if (f.size > MAX_BYTES) throw new UserError(`ファイルが大きすぎます（${formatBytes(f.size)}）。200 MB までのファイルを選んでください。`)
    const bytes = new Uint8Array(await f.arrayBuffer())
    checkBytes(bytes)
    const found = await detectCharCode(bytes)
    if (mine < accepted) return
    accepted = mine
    file = { name: f.name, size: f.size, bytes, code: found }
    // 前のファイルのために選んだ設定を、新しいファイルに持ち越さない
    codeSelect.value = code = 'auto'
    delimiterSelect.value = delimiter = 'auto'
    name.textContent = `${f.name}（${formatBytes(f.size)}）`
    settings.hidden = false
    await read()
  }

  const root = el(
    'div',
    { class: 'source' },
    fileDrop({ accept: CSV_ACCEPT, title: opts.title, onFiles: ([f]) => open(f!) }),
    settings,
  )
  return {
    root,
    open,
    dispose() {
      run++
      accepted = Infinity
    },
  }
}

/** 表の先頭だけを見せる。lines を渡すと行番号の列が付く */
export function tableView(label: string, header: readonly string[], rows: readonly string[][], opts: { lines?: readonly number[]; numeric?: (col: number) => boolean; format?: (cell: string, col: number) => string; lastIsTotal?: boolean } = {}): HTMLElement {
  const cls = (col: number) => (opts.numeric?.(col) ? 'num' : undefined)
  const show = opts.format ?? ((s: string) => s)
  const shown = rows.slice(0, PREVIEW_ROWS)
  const line = (r: string[], i: number, total = false) =>
    el('tr', { class: total ? 'total' : undefined }, opts.lines && el('td', { class: 'num line-no' }, String(opts.lines[i])), ...r.map((c, col) => el('td', { class: cls(col), title: c.length > 8 ? c : undefined }, show(c, col))))
  const cut = rows.length > shown.length
  const last = opts.lastIsTotal && cut ? rows.at(-1) : undefined
  return el(
    'div',
    { class: 'table-view' },
    el(
      'div',
      { class: 'table-wrap', tabindex: '0', role: 'region', 'aria-label': label },
      el(
        'table',
        {},
        el('thead', {}, el('tr', {}, opts.lines && el('th', { class: 'num line-no' }, '行'), ...header.map((h, col) => el('th', { class: cls(col) }, h)))),
        el('tbody', {}, ...shown.map((r, i) => line(r, i, opts.lastIsTotal && !cut && i === shown.length - 1)), last && line(last, rows.length - 1, true)),
      ),
    ),
    cut && el('p', { class: 'hint' }, `画面には先頭の ${count(PREVIEW_ROWS)} 行だけを出しています（全 ${count(rows.length)} 行）。保存するファイルには全部入ります。`),
  )
}

export interface OutputTable {
  /** 無ければ見出しなしで保存する */
  header?: string[]
  rows: string[][]
}

/** 保存する文字コード・改行の設定と、保存ボタン。set(null) の間はボタンを押せない。Shift_JIS で表せない文字は、保存の前に数えて知らせる */
export function csvOutput(saveLabel: string, fileName: () => string): { root: HTMLElement; saveButton: HTMLButtonElement; set: (table: OutputTable | null) => void; dispose: () => void } {
  let run = 0
  let checking = false
  let saving = false
  let table: OutputTable | null = null
  let code: OutputCode = 'utf-8-bom'
  let newline: Newline = '\r\n'
  const warning = el('p', { role: 'status', hidden: true })
  const all = (t: OutputTable) => (t.header ? [t.header, ...t.rows] : t.rows)

  const sync = () => (saveButton.disabled = !table || checking || saving)

  const check = async () => {
    const mine = ++run
    warning.hidden = true
    // 表せない文字があることを知らせる前に保存されないよう、調べ終わるまで押せなくする
    checking = !!table && code === 'shift_jis'
    sync()
    if (!table || !checking) return
    const { header } = table
    const found = await inSlices(findUnencodable(all(table)), () => mine !== run)
    if (!found || mine !== run) return
    checking = false
    sync()
    warning.hidden = false
    warning.className = found.count ? 'message message-error' : 'message message-good'
    if (!found.count) {
      warning.textContent = 'すべての文字を Shift_JIS で表せます。'
      return
    }
    const { row: r, col } = found.first!
    const where = header && r === 0 ? '見出し' : `保存する表の ${count(r + 1)} 行目`
    warning.textContent = `Shift_JIS で表せない文字が ${count(found.count)} 個あります（${found.samples.join(' ')}）。最初は${where}の「${header ? columnLabels(header)[col] : `${col + 1}列目`}」です。このまま保存すると「?」になります。残したいときは UTF-8 を選んでください。`
  }

  const save = async () => {
    const t = table
    if (!t) return
    const name = fileName()
    const c = code
    const text = await inSlices(writeCsv(all(t), newline), () => false)
    const bytes = encodeText(text!, c)
    downloadBlob(bytesToBlob(bytes, 'text/csv'), name)
    toast(`${count(t.rows.length)} 行を保存しました（${formatBytes(bytes.length)}）。`)
  }
  const saveButton = button(saveLabel, {
    kind: 'primary',
    disabled: true,
    onClick() {
      saving = true
      return save().finally(() => {
        saving = false
        setTimeout(sync) // button がボタンを押せる状態に戻したあとで、表の有無に合わせ直す
      })
    },
  })

  const root = el(
    'div',
    { class: 'output' },
    row(
      field(
        '保存する文字コード',
        select(
          [
            { value: 'utf-8-bom', label: 'UTF-8（BOM付き・Excel 向け）' },
            { value: 'utf-8', label: 'UTF-8（BOMなし）' },
            { value: 'shift_jis', label: 'Shift_JIS（古いソフト向け）' },
          ],
          code,
          (v) => ((code = v), void check()),
        ),
      ),
      field(
        '改行',
        select(
          [
            { value: '\r\n', label: 'CRLF（Windows）' },
            { value: '\n', label: 'LF（Mac・Linux）' },
          ],
          newline,
          (v) => (newline = v),
        ),
      ),
    ),
    warning,
  )
  return {
    root,
    saveButton,
    set(t) {
      table = t
      void check()
    },
    dispose: () => void run++,
  }
}
