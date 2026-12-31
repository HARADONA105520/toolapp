import './style.css'
import { errorMessage } from '../../core/files'
import type { ToolModule } from '../../core/types'
import { copyText, el, field, panel, row } from '../../core/ui'
import { convertAll, copyNumber, formatNumber, type Kind, type KindId, KINDS, kindOf, parseNumber, unitOf } from './logic'

export default {
  mount(root) {
    let kind: Kind = KINDS[0]!
    let unitId = kind.initial.unit
    /** 種類を行き来しても、入れた値が消えないように覚えておく */
    const memory = new Map<KindId, { value: string; unit: string }>()

    const value = el('input', { type: 'text', inputmode: 'decimal', autocomplete: 'off', value: kind.initial.value })
    const unit = el('select')
    const kindSelect = el('select', {}, ...KINDS.map((k) => el('option', { value: k.id }, k.label)))
    const lead = el('p', { role: 'status', class: 'lead' })
    const error = el('p', { class: 'message message-error', role: 'alert', hidden: true })
    const groups = el('div', { class: 'groups' })
    const note = el('p', { class: 'hint' })
    const result = panel('換算した値', lead, groups, note, el('p', { class: 'hint' }, '値を押すとコピーします。整数にならない値と1000兆以上の値は、有効数字8けたに丸めています。'))

    const update = () => {
      memory.set(kind.id, { value: value.value, unit: unitId })
      error.hidden = true
      let n: number | null = null
      let list: ReturnType<typeof convertAll> = []
      try {
        n = parseNumber(value.value)
        if (n !== null) list = convertAll(n, kind, unitId)
      } catch (e) {
        error.hidden = false
        error.textContent = errorMessage(e, '計算できませんでした。')
        n = null
      }
      result.hidden = n === null
      if (n === null) return
      lead.textContent = `${formatNumber(n, 15)} ${unitOf(kind, unitId).name} は、次の値です。`
      note.hidden = !kind.note
      note.textContent = kind.note ?? ''
      groups.replaceChildren(
        ...list.map((g) =>
          el(
            'section',
            {},
            el('h3', {}, g.label),
            el(
              'dl',
              {},
              ...g.rows.map((r) => {
                const text = formatNumber(r.value)
                return el(
                  'div',
                  { class: r.unit.id === unitId ? 'is-source' : undefined, dataset: { unit: r.unit.id } },
                  el('dt', {}, r.unit.name, r.unit.id === unitId && el('span', { class: 'tag' }, '入れた単位'), r.unit.note && el('span', { class: 'hint' }, r.unit.note)),
                  el('dd', {}, el('button', { type: 'button', 'aria-label': `${r.unit.name} の値 ${text} をコピー`, on: { click: () => void copyText(copyNumber(r.value), `${text} をコピーしました。`) } }, text)),
                )
              }),
            ),
          ),
        ),
      )
    }

    const showKind = () => {
      const saved = memory.get(kind.id) ?? kind.initial
      unitId = saved.unit
      value.value = saved.value
      unit.replaceChildren(...kind.groups.map((g) => el('optgroup', { label: g.label }, ...g.units.map((x) => el('option', { value: x.id }, x.name)))))
      unit.value = unitId
      update()
    }
    kindSelect.addEventListener('change', () => {
      kind = kindOf(kindSelect.value as KindId)
      showKind()
    })
    unit.addEventListener('change', () => {
      unitId = unit.value
      update()
    })
    value.addEventListener('input', update)

    root.append(panel(null, row(field('種類', kindSelect), field('値', value), field('単位', unit)), error), result)
    showKind()
  },
} satisfies ToolModule
