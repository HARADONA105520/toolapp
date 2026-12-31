import './style.css'
import { errorMessage } from '../../core/files'
import type { ToolModule } from '../../core/types'
import { checkbox, el, field, panel, row, segmented, select } from '../../core/ui'
import { withCommas } from '../csv-clean/number'
import { count, csvOutput, csvSource, tableView } from '../csv-clean/source'
import { columnLabels, inSlices, type Table, withoutBlankRows } from '../csv-clean/table'
import { barChart } from './chart'
import { type Calc, CALC_LABEL, guessValueColumn, type Order, type SummaryOptions, summarize, summaryTable } from './logic'

const CHART_BARS = 20

export default {
  mount(root) {
    let table: Table | null = null
    let base = '表'
    let labels: string[] = []
    const o: SummaryOptions = { row: 0, column: null, value: 0, calc: 'sum', order: 'appear' }
    let withTotals = true
    let run = 0

    const chart = barChart()
    const output = csvOutput('集計表を保存', () => `${base}_集計.csv`)
    const notes = el('ul', { class: 'message' })
    const message = el('p', { role: 'status' })
    const view = el('div')
    const chartTitle = el('h3')
    const chartNote = el('p', { class: 'hint' })
    const chartBox = el('div', { class: 'chart-box' }, chartTitle, chart.root, chartNote)
    const controls = el('div', { class: 'controls' })

    const update = async () => {
      const mine = ++run
      output.set(null)
      const t = table
      settings.hidden = result.hidden = !t
      if (!t) return
      valueField.hidden = o.calc === 'count'
      message.textContent = '集計しています…'
      try {
        const s = await inSlices(summarize(t, o), () => mine !== run)
        if (!s || mine !== run) return
        const valueName = o.calc === 'count' ? '件数' : `${labels[o.value]}の${CALC_LABEL[o.calc]}`
        const made = summaryTable(s, labels[o.row]!, valueName, withTotals)
        message.textContent = `${labels[o.row]}${o.column === null ? 'ごと' : `と${labels[o.column]}ごと`}の${o.calc === 'count' ? '件数' : valueName}：${count(s.rowKeys.length)} 行${s.columnKeys.length ? ` × ${count(s.columnKeys.length)} 列` : ''}`
        const lines = [
          s.unreadable > 0 && `数として読めなかったセルが ${count(s.unreadable)} 件あり、計算から外しました（例: ${s.samples.map((x) => `「${x.length > 20 ? `${x.slice(0, 20)}…` : x}」`).join('')}）。`,
          s.blank > 0 && `「${labels[o.value]}」が空の行が ${count(s.blank)} 件あり、計算から外しました。`,
          o.calc === 'average' && `平均は小数第 ${s.averageDigits} 位まで（四捨五入）。「全体」は、もとの行すべての平均です。`,
          (o.calc === 'sum' || o.calc === 'average' || o.calc === 'min' || o.calc === 'max') && s.cells.some((r) => r.includes('')) && '数が1つもないところは空欄にしています。',
        ].filter((x) => x !== false)
        notes.replaceChildren(...lines.map((x) => el('li', {}, x)))
        notes.hidden = lines.length === 0
        view.replaceChildren(tableView('集計表', made.header, made.rows, { numeric: (col) => col > 0, format: (c, col) => (col > 0 ? withCommas(c) : c), lastIsTotal: withTotals }))
        chartBox.hidden = false
        chartTitle.textContent = `${labels[o.row]}ごとの${valueName}`
        chart.set(chartTitle.textContent, s.rowKeys.slice(0, CHART_BARS).map((label, i) => ({ label, value: s.rowTotals[i]! })))
        chartNote.hidden = s.rowKeys.length <= CHART_BARS
        chartNote.textContent = `表の並び順で、最初の ${CHART_BARS} 件だけを出しています（全 ${count(s.rowKeys.length)} 件）。`
        output.set({ header: made.header, rows: made.rows })
      } catch (e) {
        if (mine !== run) return
        message.textContent = errorMessage(e, '集計できませんでした。別の列を選んでください。')
        notes.hidden = chartBox.hidden = true
        view.replaceChildren()
      }
    }

    let valueField: HTMLElement = el('div')
    const renderControls = (t: Table) => {
      const columns = labels.map((label, i) => ({ value: String(i), label }))
      const guess = guessValueColumn(t)
      Object.assign(o, { row: 0, column: null, value: guess ?? Math.min(1, labels.length - 1), calc: guess === null ? 'count' : 'sum' } satisfies Partial<SummaryOptions>)
      valueField = field('値の列', select(columns, String(o.value), (v) => ((o.value = Number(v)), void update())))
      controls.replaceChildren(
        field('行の見出しにする列', select(columns, String(o.row), (v) => ((o.row = Number(v)), void update()))),
        field('列の見出しにする列（任意）', select([{ value: '', label: '使わない' }, ...columns], '', (v) => ((o.column = v === '' ? null : Number(v)), void update()))),
        field('計算', select<Calc>(Object.entries(CALC_LABEL).map(([value, label]) => ({ value: value as Calc, label })), o.calc, (v) => ((o.calc = v), void update()))),
        valueField,
      )
    }

    const source = csvSource({
      title: '集計する CSV をここに置く',
      onChange(next) {
        table = next && withoutBlankRows(next.table)
        if (next && table) {
          base = next.base
          labels = columnLabels(table.header)
          renderControls(table)
        }
        void update()
      },
    })

    const settings = panel(
      '集計のしかた',
      controls,
      row(
        segmented<Order>(
          '並び順',
          [
            { value: 'appear', label: '出てきた順' },
            { value: 'label', label: '見出しの順' },
            { value: 'value', label: '値の大きい順' },
          ],
          o.order,
          (v) => ((o.order = v), void update()),
        ),
        checkbox('全体の行と列を付ける', withTotals, (v) => ((withTotals = v), void update())),
      ),
      el('p', { class: 'hint' }, '「¥1,234」「1,234円」「△5」「(5)」や全角の数字も数として読みます。「50%」は読みません。見出しの前後の空白は無視してまとめ、空の行は数えません。'),
    )
    const result = panel('集計の結果', message, notes, chartBox, view, output.root, row(output.saveButton))

    root.append(panel(null, source.root), settings, result)
    void update()
    return () => {
      run++
      source.dispose()
      output.dispose()
      chart.dispose()
    }
  },
} satisfies ToolModule
