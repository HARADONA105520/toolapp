import './style.css'
import { downloadBlob, errorMessage, formatBytes, splitName, UserError } from '../../core/files'
import type { ToolModule } from '../../core/types'
import { button, checkbox, copyText, debounce, el, field, fileDrop, panel, row, segmented, select, toast } from '../../core/ui'
import { decodeText, fromCsv, JsonError, type JsonNode, type Parsed, parseJson, stringify, toCsv } from './logic'

type Mode = 'format' | 'toCsv' | 'fromCsv'
interface Source {
  text: string
  /** 開いたファイルの名前（拡張子なし）。保存する名前に使う */
  name: string
  /** 大きいので入力欄に出さず、中だけで持っている */
  held: boolean
}

/** これより長い文字は、入力欄や結果の欄に全部は出さない（ブラウザが固まるのを防ぐ） */
const HOLD = 1_000_000
const PREVIEW = 200_000
/** これより大きいファイルは断る。読めても、結果を作るところでメモリが足りなくなる */
const MAX_FILE = 100_000_000
/** これより大きいファイルは、読み終わるまで画面が止まることを先に知らせる */
const SLOW_FILE = 5_000_000
/** 木の表示で、1回に並べる数 */
const PAGE = 200
const LONG_VALUE = 500

const INDENTS = [
  { value: '  ', label: '空白2つで字下げ' },
  { value: '    ', label: '空白4つで字下げ' },
  { value: '\t', label: 'タブで字下げ' },
  { value: '', label: '1行にまとめる' },
] as const

const shorten = (s: string): string => (s.length > LONG_VALUE ? `${s.slice(0, LONG_VALUE)}…（全部で ${s.length.toLocaleString()} 文字）` : s)

/** 木の1行。中のある枝は、開いたときに初めて中身を作る */
function treeItem(label: string | null, node: JsonNode, open = false): HTMLElement {
  const key = label !== null && el('span', { class: 'key' }, `${shorten(label)}: `)
  if (node.type !== 'object' && node.type !== 'array') return el('div', { class: 'leaf' }, key, shorten(node.raw))
  const size = node.type === 'object' ? node.entries.length : node.items.length
  const about = node.type === 'object' ? `{ } キー ${size.toLocaleString()} 個` : `[ ] ${size.toLocaleString()} 件`
  if (size === 0) return el('div', { class: 'leaf' }, key, about)
  const list = el('ul')
  const next = button('', { kind: 'quiet', onClick: () => {
    const from = list.children.length
    fill()
    // 押したボタンが消えても、続きの先頭から読めるようにする
    if (next.isConnected) return
    const first = list.children[from] as HTMLElement
    const summary = first.querySelector('summary')
    if (!summary) first.tabIndex = -1
    ;(summary ?? first).focus()
  } })
  const fill = () => {
    const from = list.children.length
    const to = Math.min(size, from + PAGE)
    for (let n = from; n < to; n++) {
      const child = node.type === 'object' ? treeItem(node.entries[n]!.rawKey, node.entries[n]!.value) : treeItem(String(n), node.items[n]!)
      list.append(el('li', {}, child))
    }
    if (to < size) {
      next.textContent = `続きの ${Math.min(PAGE, size - to)} 件を出す（残り ${(size - to).toLocaleString()} 件）`
      list.after(next)
    } else next.remove()
  }
  const details = el('details', {}, el('summary', {}, key, el('span', { class: 'about' }, about)), list)
  const onToggle = () => {
    if (details.open && list.children.length === 0) fill()
  }
  details.addEventListener('toggle', onToggle)
  if (open) {
    details.open = true
    onToggle()
  }
  return details
}

export default {
  mount(root) {
    let mode: Mode = 'format'
    let view: 'text' | 'tree' = 'text'
    let indent: string = INDENTS[0].value
    let sortKeys = false
    let typed = true
    let output = ''
    let made: { root: JsonNode | null; notes: string[] } | null = null
    /** 読み終えた JSON。形や見せ方を変えるたびに読み直さない */
    let cache: { text: string; parsed: Parsed } | null = null
    /** 書き直したあと、まだ結果に入れていない */
    let dirty = false
    let opening = 0
    const sources: Record<'json' | 'csv', Source> = { json: { text: '', name: '', held: false }, csv: { text: '', name: '', held: false } }
    const source = () => sources[mode === 'fromCsv' ? 'csv' : 'json']

    const input = el('textarea', { class: 'mono', rows: 10, spellcheck: 'false', wrap: 'off', autocapitalize: 'off' })
    const inputField = field('JSON', input)
    const inputLabel = inputField.querySelector('label')!
    const heldText = el('span')
    const held = el('div', { class: 'message row' }, heldText, button('閉じる', { onClick: () => (setSource('', ''), input.focus()) }))

    const error = el('div', { class: 'message message-error problem' })
    const notes = el('ul', { class: 'notes hint' })
    const status = el('div', { role: 'status' }, error, notes)
    const preview = el('textarea', { class: 'mono', rows: 14, readonly: true, spellcheck: 'false' })
    const previewField = field('結果', preview)
    const tree = el('div', { class: 'tree mono' })
    const viewSwitch = segmented('見せ方', [{ value: 'text', label: '文字' }, { value: 'tree', label: '木（折りたたみ）' }], 'text', (v) => ((view = v), draw()))
    /** 書き直してすぐ押されても、前の結果を渡さない */
    const fresh = (): boolean => {
      if (dirty) update()
      return output !== ''
    }
    const save = button('保存', { kind: 'primary', onClick: () => {
      if (!fresh()) return
      const csv = mode === 'toCsv'
      // Excel が文字コードを取り違えないよう、CSV には BOM を付ける
      downloadBlob(new Blob([csv ? '\ufeff' : '', output], { type: csv ? 'text/csv' : 'application/json' }), `${source().name || 'データ'}.${csv ? 'csv' : 'json'}`)
    } })
    const actions = row(save, button('コピー', { onClick: () => (fresh() ? copyText(output) : undefined) }))

    const formatOptions = row(
      field('形', select(INDENTS, INDENTS[0].value, (v) => ((indent = v), update()))),
      checkbox('キーを文字コード順に並べ替える', false, (v) => ((sortKeys = v), update())),
    )
    const csvOptions = row(checkbox('数字と true・false を、文字ではなく値として読む', true, (v) => ((typed = v), update())))
    const csvHint = el('p', { class: 'hint' }, '1行目を見出しとして読みます。007 のように 0 で始まる番号は文字のまま残します。')

    const showError = (e: unknown) => {
      const parts: (Node | string)[] = [el('p', {}, errorMessage(e, '処理できませんでした。中身を小さく分けて試してください。'))]
      if (e instanceof JsonError) {
        const { place, excerpt, offset } = e
        parts.unshift(el('p', { class: 'where' }, `${place.line} 行目の ${place.column} 文字目`))
        parts.push(el('p', { class: 'excerpt mono' }, excerpt.before, el('mark', {}, excerpt.at || '（ここで終わり）'), excerpt.after))
        if (!source().held) {
          parts.push(button('入力欄のその場所へ', { onClick: () => {
            // 入力欄の中では CRLF も1文字になるので、その分だけ手前になる
            const text = source().text
            const at = offset - (text.slice(0, offset).match(/\r\n/g)?.length ?? 0)
            const { scrollTop: before, scrollLeft: beforeLeft } = input
            input.focus()
            input.setSelectionRange(at, at + String.fromCodePoint(text.codePointAt(offset) ?? 0).length)
            // Safari は選んだ場所まで動かさないので、行の割合から見当を付けて動かす
            const lines = input.value.split('\n').length
            const top = ((input.value.slice(0, at).split('\n').length - 1) / lines) * input.scrollHeight
            if (input.scrollTop === before && (top < before || top > before + input.clientHeight - 30)) input.scrollTop = top - input.clientHeight / 2
            const pen = document.createElement('canvas').getContext('2d')!
            const style = getComputedStyle(input)
            pen.font = style.font
            const lineStart = input.value.slice(input.value.lastIndexOf('\n', at - 1) + 1, at)
            const left = pen.measureText(lineStart.replaceAll('\t', ' '.repeat(Number(style.tabSize) || 8))).width
            if (input.scrollLeft === beforeLeft && (left < beforeLeft || left > beforeLeft + input.clientWidth - 30)) input.scrollLeft = left - input.clientWidth / 2
          } }))
        }
      }
      error.replaceChildren(...parts)
    }

    const compute = (): NonNullable<typeof made> => {
      const { text } = source()
      if (mode === 'fromCsv') {
        const made = fromCsv(text, typed)
        output = stringify(made, { indent, sortKeys: false })
        return { root: made, notes: [`${made.type === 'array' ? made.items.length.toLocaleString() : 0} 件を変換しました。`] }
      }
      if (cache?.text !== text) cache = { text, parsed: parseJson(text) }
      const { root: parsed, duplicates, duplicateCount } = cache.parsed
      const list = duplicates.map((d) => `${d.place.line} 行目：キー「${d.key}」が同じ { } の中に2回以上あります。${mode === 'toCsv' ? '最後の値を使いました。' : 'どちらも残しています。'}`)
      if (duplicateCount > duplicates.length) list.push(`ほかにも ${(duplicateCount - duplicates.length).toLocaleString()} か所で、同じキーが重なっています。`)
      if (mode === 'toCsv') {
        const made = toCsv(parsed)
        output = made.csv
        list.unshift(`${made.rows.toLocaleString()} 件・${made.columns.length.toLocaleString()} 列にしました。null と、キーのない所は空欄です。`)
        if (made.nested) list.push('入れ子の値は、JSON の文字のまま1つの欄に入れました。')
        if (/(?:^|[,"\r\n-])\d{16,}/.test(output)) list.push('16桁以上の数字があります。CSV には正しく入っていますが、Excel でそのまま開くと下の桁が 0 に丸められます。')
        return { root: null, notes: list }
      }
      output = stringify(parsed, { indent, sortKeys })
      list.unshift(`JSON として正しく読めました（結果は ${formatBytes(new Blob([output]).size)}）。`)
      return { root: parsed, notes: list }
    }

    const update = () => {
      later.cancel()
      dirty = false
      made = null
      output = ''
      const s = source()
      inputField.hidden = s.held
      held.hidden = !s.held
      formatOptions.hidden = mode === 'toCsv'
      formatOptions.querySelector<HTMLElement>('.check')!.hidden = mode !== 'format'
      csvOptions.hidden = csvHint.hidden = mode !== 'fromCsv'
      result.hidden = s.text.trim() === ''
      tree.replaceChildren()
      if (result.hidden) return
      try {
        made = compute()
      } catch (e) {
        output = ''
        showError(e)
      }
      error.hidden = !!made
      notes.hidden = actions.hidden = !made
      viewSwitch.hidden = !made?.root
      draw()
    }
    const draw = () => {
      tree.replaceChildren()
      const asTree = view === 'tree' && !!made?.root
      previewField.hidden = !made || asTree
      tree.hidden = !asTree
      if (!made) return
      const lines = [...made.notes]
      if (asTree) tree.append(treeItem(null, made.root!, true))
      else {
        preview.wrap = mode === 'toCsv' || indent ? 'off' : 'soft'
        preview.value = output.slice(0, PREVIEW)
        if (output.length > PREVIEW) lines.push(`長いので、下の欄には先頭の ${PREVIEW.toLocaleString()} 文字だけを出しています。保存とコピーは全部が対象です。`)
      }
      notes.replaceChildren(...lines.map((n) => el('li', {}, n)))
    }
    const later = debounce(update, 300)

    const setSource = (text: string, name: string) => {
      const s = source()
      s.text = text
      s.name = name
      s.held = text.length > HOLD
      if (cache?.text !== text) cache = null
      input.value = s.held ? '' : text
      heldText.textContent = s.held ? `${name ? `「${name}」` : '貼り付けた文章'}を開いています（${text.length.toLocaleString()} 文字）。長いので、入力欄には出していません。` : ''
      update()
    }
    input.addEventListener('input', () => {
      source().text = input.value
      dirty = true
      later()
    })

    const result = panel('結果', status, viewSwitch, previewField, tree, actions)
    root.append(
      panel(
        null,
        segmented(
          'すること',
          [{ value: 'format', label: '整える' }, { value: 'toCsv', label: 'CSVにする' }, { value: 'fromCsv', label: 'CSVから作る' }],
          'format',
          (v) => {
            mode = v
            inputLabel.textContent = v === 'fromCsv' ? 'CSV' : 'JSON'
            const s = source()
            setSource(s.text, s.name)
          },
        ),
        inputField,
        held,
        fileDrop({
          accept: 'application/json,text/*,.json,.geojson,.csv,.tsv,.txt',
          title: 'ファイルを開く',
          async onFiles([file]) {
            if (file!.size > MAX_FILE) throw new UserError(`ファイルが大きすぎます。${formatBytes(MAX_FILE)} までのファイルを開けます。`)
            const mine = ++opening
            if (file!.size > SLOW_FILE) toast('大きいファイルなので、読み終わるまで画面が止まることがあります。')
            const bytes = new Uint8Array(await file!.arrayBuffer())
            // 知らせが画面に出てから、時間のかかる処理に入る
            if (file!.size > SLOW_FILE) await new Promise((r) => setTimeout(r, 50))
            if (mine !== opening) return // 次のファイルを開いたか、道具を離れた
            const { text, encoding } = decodeText(bytes)
            if (!text.trim()) throw new UserError(`「${file!.name}」は空です。中身のあるファイルを選んでください。`)
            if (encoding === 'shift_jis') toast('Shift_JIS の文字として読みました。')
            setSource(text, splitName(file!.name).base)
          },
        }),
        formatOptions,
        csvOptions,
        csvHint,
      ),
      result,
    )
    update()
    return () => {
      opening++
      later.cancel()
    }
  },
} satisfies ToolModule
