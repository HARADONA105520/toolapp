import './style.css'
import { errorMessage } from '../../core/files'
import type { ToolModule } from '../../core/types'
import { button, checkbox, columns, debounce, el, field, matchesAccept, panel, row, segmented, select, toast } from '../../core/ui'
import { count, CSV_ACCEPT, csvOutput, csvSource, type Loaded, type OutputTable, tableView } from '../csv-clean/source'
import { columnLabels, inSlices, type Table, withoutBlankRows } from '../csv-clean/table'
import { attachColumns, compareTables, type KeyReport, matchColumns, type Pair, resultTable, type View } from './logic'

type Mode = 'compare' | 'attach'
interface Side {
  base: string
  table: Table
  labels: string[]
}

export default {
  mount(root) {
    const sides: [Side | null, Side | null] = [null, null]
    let mode: Mode = 'compare'
    let keys: Pair[] = []
    /** 左の列ごとの、比べる相手の列。-1 なら比べない */
    let partner: number[] = []
    let added = new Set<number>()
    let missingText = ''
    let ignoreSpace = true
    let ignoreWidth = false
    let asNumber = false
    let view: View = 'different'
    let run = 0

    const output = csvOutput('この表を保存', () => fileName)
    let fileName = '突き合わせ.csv'
    const keyList = el('ul', { class: 'key-list' })
    const compareBox = el('details', { class: 'compare-box' })
    const compareCount = el('summary')
    const compareList = el('ul', { class: 'compare-list' })
    compareBox.append(compareCount, compareList)
    const attachList = el('div', { class: 'attach-list' })
    const notes = el('ul', { class: 'message' })
    const message = el('p', { role: 'status' })
    const tabs = el('div', { class: 'tabs' })
    const tableBox = el('div')

    const comparePairs = (): Pair[] => partner.flatMap((r, l): Pair[] => (r < 0 || keys.some(([a, b]) => a === l && b === r) ? [] : [[l, r]]))
    const keyNotes = (name: string, k: KeyReport, rule: string): (string | false)[] => [
      k.repeatedKeys > 0 && `${name}に、同じキーが2行以上あるものが ${count(k.repeatedKeys)} 種類（${count(k.repeatedRows)} 行）あります。${rule}`,
      k.blank > 0 && `${name}に、キーが空の行が ${count(k.blank)} 行あります。空のキーはどの行とも合わせません。`,
    ]
    const showNotes = (lines: (string | false)[]) => {
      const real = lines.filter((s) => s !== false)
      notes.replaceChildren(...real.map((s) => el('li', {}, s)))
      notes.hidden = real.length === 0
    }
    const show = (label: string, t: OutputTable & { header: string[]; lines?: number[] }, empty: string) => {
      tableBox.replaceChildren(t.rows.length ? tableView(label, t.header, t.rows, { lines: t.lines }) : el('p', {}, empty))
      output.set(t.rows.length ? { header: t.header, rows: t.rows } : null)
    }

    const update = async () => {
      const mine = ++run
      const stale = () => mine !== run
      output.set(null)
      const [l, r] = sides
      settings.hidden = result.hidden = !l || !r
      waiting.hidden = !l === !r
      if (!l || !r) return
      const pairs = comparePairs()
      compareBox.hidden = numberCheck.hidden = mode !== 'compare'
      attachBox.hidden = mode !== 'attach'
      hideKeyPairs()
      compareCount.textContent = `比べる列（${pairs.length} 組）`
      message.textContent = '突き合わせています…'
      const options = { keys: keys.map((k): Pair => [...k]), ignoreSpace, ignoreWidth }
      try {
        if (mode === 'attach') {
          const chosen = r.table.header.map((_, i) => i).filter((i) => added.has(i))
          const out = await inSlices(attachColumns(l.table, r.table, { ...options, columns: chosen, missingText }), stale)
          if (!out || stale()) return
          tabs.replaceChildren()
          message.textContent = `左の ${count(out.rows.length)} 行のうち、${count(out.rows.length - out.missing)} 行が右の表に見つかりました。見つからなかったのは ${count(out.missing)} 行です。`
          showNotes([
            chosen.length === 0 && '足す列がまだ選ばれていません。',
            ...keyNotes('右の表', out.right, out.ambiguous ? `最初の行の値を使います（左の ${count(out.ambiguous)} 行が当てはまります）。` : '左の表に同じキーがないので、結果には影響しません。'),
            out.left.blank > 0 && `左の表に、キーが空の行が ${count(out.left.blank)} 行あります。見つからない行として扱います。`,
          ])
          fileName = `${l.base}_列を追加.csv`
          show('列を足した表', { ...out, lines: l.table.lines }, '左の表に行がありません。')
          return
        }
        const out = await inSlices(compareTables(l.table, r.table, { ...options, compare: pairs, asNumber }), stale)
        if (!out || stale()) return
        const names: Record<View, string> = { different: '値が違う', leftOnly: '左だけ', rightOnly: '右だけ', same: '同じ' }
        const both = out.same.length + out.different.length
        message.textContent = `両方にある行は ${count(both)} 組です。そのうち ${count(out.different.length)} 組で値が違います。`
        const rule = '上から順に1行ずつ組にし、余った行は「左だけ」「右だけ」に入れます。'
        showNotes([
          pairs.length === 0 && '比べる列がないので、キーがあるかどうかだけを見ています。「比べる列」で組を選べます。',
          ...keyNotes('左の表', out.left, rule),
          ...keyNotes('右の表', out.right, rule),
        ])
        let drawn = 0
        const render = async () => {
          const my = ++drawn
          output.set(null)
          tableBox.replaceChildren(el('p', {}, '表を作っています…'))
          const spots = out.different.reduce((n, d) => n + d.at.length, 0)
          fileName = `突き合わせ_${names[view]}.csv`
          viewHint.textContent = view === 'different' ? `違うところを1か所につき1行で出しています（${count(spots)} か所）。行の番号は、もとの表の何行目かです。` : view === 'same' ? 'キーも比べた列も同じ行です。左の表の内容を出しています。' : `${view === 'leftOnly' ? '右' : '左'}の表に相手がなかった行です。`
          const shown = await inSlices(resultTable(view, out, l.table, r.table, { keys: options.keys, compare: pairs }), () => stale() || my !== drawn)
          if (shown && !stale() && my === drawn) show(names[view], shown, '当てはまる行はありません。')
        }
        const viewHint = el('p', { class: 'hint' })
        const sizes: Record<View, number> = { different: out.different.length, leftOnly: out.leftOnly.length, rightOnly: out.rightOnly.length, same: out.same.length }
        tabs.replaceChildren(
          segmented<View>('見る行', (Object.keys(names) as View[]).map((v) => ({ value: v, label: `${names[v]} ${count(sizes[v])}` })), view, (v) => ((view = v), void render())),
          viewHint,
        )
        await render()
      } catch (e) {
        if (stale()) return
        message.textContent = errorMessage(e, '突き合わせられませんでした。キーの列を選び直してください。')
        tabs.replaceChildren()
        tableBox.replaceChildren()
        notes.hidden = true
      }
    }
    const later = debounce(() => void update(), 250)

    const optionsOf = (s: Side) => s.labels.map((label, i) => ({ value: String(i), label }))
    const renderKeys = () => {
      const [l, r] = sides
      if (!l || !r) return
      keyList.replaceChildren(
        ...keys.map((k, i) => {
          const a = select(optionsOf(l), String(k[0]), (v) => ((k[0] = Number(v)), void update()))
          const b = select(optionsOf(r), String(k[1]), (v) => ((k[1] = Number(v)), void update()))
          a.setAttribute('aria-label', `キー${i + 1} の左の列`)
          b.setAttribute('aria-label', `キー${i + 1} の右の列`)
          return el(
            'li',
            {},
            a,
            el('span', { 'aria-hidden': 'true' }, '＝'),
            b,
            button('×', {
              kind: 'quiet',
              label: `キー${i + 1} を外す`,
              disabled: keys.length === 1,
              onClick: () => {
                keys.splice(i, 1)
                renderKeys()
                addKey.focus()
                void update()
              },
            }),
          )
        }),
      )
    }
    const addKey = button('キーの列を足す', {
      onClick: () => {
        const [l, r] = sides
        if (!l || !r) return
        // 同じ名前でまだ使っていない列を先に出す
        const next = matchColumns(l.table.header, r.table.header).find(([a]) => !keys.some((k) => k[0] === a))
        const free = l.labels.findIndex((_, i) => !keys.some((k) => k[0] === i))
        if (!next && free < 0) return toast('左の表の列は、もう全部キーにしています。')
        keys.push(next ?? [free, Math.min(free, r.labels.length - 1)])
        renderKeys()
        keyList.lastElementChild?.querySelector('select')?.focus()
        void update()
      },
    })

    // キーにした組は必ず同じ値なので、比べる列の一覧には出さない
    const hideKeyPairs = () => [...compareList.children].forEach((li, i) => ((li as HTMLElement).hidden = keys.some(([a, b]) => a === i && b === partner[i])))
    /** 選択肢が「左の列の数 × 右の列の数」だけ要るので、開いたときに初めて作る */
    const renderCompare = () => {
      const [l, r] = sides
      if (!l || !r || !compareBox.open || compareList.childElementCount) return
      const choices = [{ value: '-1', label: '比べない' }, ...optionsOf(r)]
      compareList.replaceChildren(...l.labels.map((label, i) => el('li', {}, field(label, select(choices, String(partner[i]), (v) => ((partner[i] = Number(v)), void update()))))))
      hideKeyPairs()
    }
    compareBox.addEventListener('toggle', renderCompare)

    const reset = () => {
      const [l, r] = sides
      if (!l || !r) return
      const same = matchColumns(l.table.header, r.table.header)
      keys = [same[0] ? [...same[0]] : [0, 0]]
      partner = l.labels.map((_, i) => same.find(([a]) => a === i)?.[1] ?? -1)
      const shared = new Set(same.map(([, b]) => b))
      added = new Set(r.labels.map((_, i) => i).filter((i) => !shared.has(i) && i !== keys[0]![1]))
      renderKeys()
      compareList.replaceChildren()
      renderCompare()
      attachList.replaceChildren(...r.labels.map((label, i) => checkbox(label, added.has(i), (v) => (v ? added.add(i) : added.delete(i), void update()))))
    }

    const accept = (at: 0 | 1) => (next: Loaded | null) => {
      if (next) {
        const table = withoutBlankRows(next.table)
        sides[at] = { base: next.base, table, labels: columnLabels(table.header) }
        reset()
      } else sides[at] = null
      void update()
    }
    const sources = [csvSource({ title: '左の表をここに置く', onChange: accept(0) }), csvSource({ title: '右の表をここに置く', onChange: accept(1) })] as const
    // 受け取り場所が2つあり、そのままでは貼り付けた1つのファイルが両方に入る。先に受けて、空いている方へ入れる
    const onPaste = (e: ClipboardEvent) => {
      const all = [...(e.clipboardData?.files ?? [])]
      const files = all.filter((f) => matchesAccept(f, CSV_ACCEPT))
      const typing = e.target instanceof HTMLElement && e.target.closest('input:not([type=checkbox], [type=radio], [type=file]), textarea')
      if (!all.length || typing) return
      e.preventDefault()
      e.stopPropagation()
      if (files.length < all.length) toast(`この道具で扱えないファイルを ${all.length - files.length} 件はずしました。`, 'error')
      if (!files.length) return
      const first = sides[0] && !sides[1] ? 1 : 0
      const targets = files.length > 1 ? sources : [sources[first]]
      targets.forEach((s, i) => void s.open(files[i]!).catch((err) => toast(errorMessage(err), 'error')))
    }
    document.addEventListener('paste', onPaste, true)

    const waiting = el('p', { class: 'message', hidden: true }, 'もう1つの表を置くと、突き合わせを始めます。')
    const numberCheck = checkbox('比べる列は、数として同じなら同じと見なす（1,000 と 1000.0 など）', asNumber, (v) => ((asNumber = v), void update()))
    const missingInput = el('input', { type: 'text', value: '', on: { input: (e: Event) => ((missingText = (e.target as HTMLInputElement).value), output.set(null), later()) } })
    const attachBox = el('div', { class: 'attach-box' }, el('fieldset', {}, el('legend', {}, '左に足す、右の表の列'), attachList), field('見つからないときに入れる文字', missingInput, '何も書かなければ空欄にします。'))
    const settings = panel(
      '突き合わせ方',
      segmented<Mode>(
        'すること',
        [
          { value: 'compare', label: '違いを調べる' },
          { value: 'attach', label: '右の列を左に足す' },
        ],
        mode,
        (v) => ((mode = v), void update()),
      ),
      el('fieldset', { class: 'keys' }, el('legend', {}, 'キーの列（同じ行かどうかを決める列。左＝右）'), keyList, addKey),
      el(
        'div',
        { class: 'checks' },
        checkbox('前後の空白の違いを無視する', ignoreSpace, (v) => ((ignoreSpace = v), void update())),
        checkbox('全角と半角の違いを無視する', ignoreWidth, (v) => ((ignoreWidth = v), void update())),
        numberCheck,
      ),
      compareBox,
      attachBox,
      el('p', { class: 'hint' }, 'キーは文字として比べるので、「001」と「1」は別のものです。空の行は除いて突き合わせます。'),
    )
    const result = panel('突き合わせの結果', message, notes, tabs, tableBox, output.root, row(output.saveButton))

    root.append(columns(panel(null, sources[0].root), panel(null, sources[1].root)), waiting, settings, result)
    void update()
    return () => {
      run++
      later.cancel()
      document.removeEventListener('paste', onPaste, true)
      for (const s of sources) s.dispose()
      output.dispose()
    }
  },
} satisfies ToolModule
