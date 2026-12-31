import './style.css'
import type { ToolModule } from '../../core/types'
import { button, checkbox, debounce, el, panel, row, stats } from '../../core/ui'
import { cleanTable, type CleanOptions, type Column } from './logic'
import { count, csvOutput, csvSource, type Loaded, tableView } from './source'
import { columnLabels, inSlices } from './table'

export default {
  mount(root) {
    const options: Omit<CleanOptions, 'columns'> = { trim: true, halfWidth: false, dropBlank: true, dropSame: false, guardFormula: false }
    let loaded: Loaded | null = null
    let columns: Column[] = []
    let labels: string[] = []
    let run = 0

    const output = csvOutput('整えて保存', () => `${loaded?.base ?? '表'}_整形.csv`)
    const summary = el('div', { role: 'status' })
    const view = el('div')
    const list = el('ol', { class: 'column-list' })
    const columnHint = el('p', { class: 'hint' })

    const update = async () => {
      const mine = ++run
      output.set(null)
      const source = loaded
      settings.hidden = columnPanel.hidden = result.hidden = !source
      if (!source) return
      const cleaned = await inSlices(cleanTable(source.table, { ...options, columns }), () => mine !== run)
      if (!cleaned || mine !== run) return
      if (cleaned.header.length === 0) {
        summary.replaceChildren(el('p', {}, '残す列を1つ以上選んでください。'))
        view.replaceChildren()
        return
      }
      summary.replaceChildren(
        stats([
          { label: '保存する行', value: count(cleaned.rows.length) },
          { label: '直したセル', value: count(cleaned.changed) },
          { label: '消した空行', value: count(cleaned.blankRows) },
          { label: '消した重複', value: count(cleaned.sameRows) },
          ...(options.guardFormula ? [{ label: "' を付けたセル", value: count(cleaned.guarded) }] : []),
        ]),
      )
      view.replaceChildren(tableView('整えた表', cleaned.header, cleaned.rows, { lines: cleaned.lines }))
      output.set({ header: source.hasHeader ? cleaned.header : undefined, rows: cleaned.rows })
    }
    const later = debounce(() => void update(), 250)

    const renderColumns = () => {
      const move = (from: number, to: number, action: string) => {
        const [c] = columns.splice(from, 1)
        columns.splice(to, 0, c!)
        renderColumns()
        const buttons = list.children[to]?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')
        ;([...(buttons ?? [])].find((b) => b.dataset.action === action) ?? buttons?.[0])?.focus()
        void update()
      }
      list.replaceChildren(
        ...columns.map((c, i) => {
          const label = labels[c.index]!
          const input = el('input', { type: 'text', value: c.name, disabled: !c.keep || !loaded?.hasHeader, 'aria-label': `${label} の新しい名前`, on: { input: (e: Event) => ((c.name = (e.target as HTMLInputElement).value), output.set(null), later()) } })
          const arrow = (text: string, action: string, way: string, to: number) => {
            const b = button(text, { kind: 'quiet', label: `${label} を${way}へ`, disabled: to < 0 || to >= columns.length, onClick: () => move(i, to, action) })
            b.dataset.action = action
            return b
          }
          const keep = checkbox(label, c.keep, (v) => {
            c.keep = v
            input.disabled = !v || !loaded?.hasHeader
            void update()
          })
          return el('li', {}, keep, input, el('span', { class: 'column-move' }, arrow('↑', 'up', '前', i - 1), arrow('↓', 'down', '後ろ', i + 1)))
        }),
      )
    }
    const keepAll = (keep: boolean) => {
      for (const c of columns) c.keep = keep
      renderColumns()
      void update()
    }

    const source = csvSource({
      title: 'CSVをここに置く',
      onChange(next) {
        loaded = next
        if (next) {
          labels = columnLabels(next.table.header)
          columns = next.table.header.map((name, index) => ({ index, keep: true, name }))
          columnHint.textContent = next.hasHeader ? 'チェックを外した列は保存しません。名前の欄で見出しを変えられます。' : 'チェックを外した列は保存しません。見出しのない表なので、名前は付けられません。'
          renderColumns()
        }
        void update()
      },
    })

    const option = (key: keyof typeof options, label: string, hint?: string) => el('div', {}, checkbox(label, options[key], (v) => ((options[key] = v), void update())), hint && el('p', { class: 'hint option-hint' }, hint))
    const settings = panel(
      '整え方',
      el(
        'div',
        { class: 'option-list' },
        option('trim', 'セルの前後の空白を取る', '全角の空白も取ります。'),
        option('halfWidth', '全角の英字と数字を半角にする', '記号とカタカナは変えません。'),
        option('dropBlank', '空の行を消す', '残した列がすべて空の行を消します。'),
        option('dropSame', '重複した行を消す', '残した列がすべて同じ行は、最初の1行だけにします。'),
        option('guardFormula', "式と見なされるセルの頭に ' を付ける", '= + - @ で始まるセルは、Excel で開くと式として動くことがあります。負の数（-5 など）には付けません。'),
      ),
    )
    const columnPanel = panel('残す列と順番', columnHint, list, row(button('全部選ぶ', { onClick: () => keepAll(true) }), button('全部外す', { onClick: () => keepAll(false) })))
    const result = panel(
      '結果',
      summary,
      view,
      output.root,
      el('p', { class: 'hint' }, '区切りはカンマで保存します。先頭の 0（0123 など）は消しません。ただし Excel で直接開くと、Excel が 0 を落として見せます。Excel の「データ」→「テキストまたは CSV から」で、列を文字列にして読み込んでください。'),
      row(output.saveButton),
    )

    root.append(panel(null, source.root), settings, columnPanel, result)
    void update()
    return () => {
      run++
      later.cancel()
      source.dispose()
      output.dispose()
    }
  },
} satisfies ToolModule
