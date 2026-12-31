import './style.css'
import type { ToolModule } from '../../core/types'
import { checkbox, columns, debounce, el, field, panel, row } from '../../core/ui'
import { countChanges, diffText, type Line } from './logic'

const MARK = { same: '', added: '＋', removed: '－' } as const

function renderLine(l: Line): HTMLElement {
  return el(
    'li',
    { class: l.kind },
    el('span', { class: 'no' }, l.before ? String(l.before) : ''),
    el('span', { class: 'no' }, l.after ? String(l.after) : ''),
    el('span', {}, MARK[l.kind]),
    el('span', { class: 'text' }, ...l.parts.map((p) => (p.kind === 'same' ? p.text : el(p.kind === 'added' ? 'ins' : 'del', {}, p.text)))),
  )
}

export default {
  mount(root) {
    const options = { ignoreSpace: false, ignoreWidth: false }
    const before = el('textarea', { rows: 10, spellcheck: 'false' })
    const after = el('textarea', { rows: 10, spellcheck: 'false' })
    const summary = el('p', { role: 'status' })
    const list = el('ol', { class: 'diff' })
    const result = panel('違い', summary, list)

    const update = () => {
      result.hidden = !before.value && !after.value
      if (result.hidden) return
      const lines = diffText(before.value, after.value, options)
      const { added, removed } = countChanges(lines)
      summary.textContent = added + removed === 0 ? '違いはありません。' : `消えた行 ${removed}、足された行 ${added}（書き直した行は両方に数えます）`
      list.replaceChildren(...lines.map(renderLine))
    }
    const later = debounce(update, 250)
    before.addEventListener('input', later)
    after.addEventListener('input', later)

    root.append(
      panel(
        null,
        columns(field('直す前', before), field('直した後', after)),
        row(
          checkbox('空白の違いを無視する', false, (v) => ((options.ignoreSpace = v), update())),
          checkbox('全角と半角の違いを無視する', false, (v) => ((options.ignoreWidth = v), update())),
        ),
      ),
      result,
    )
    update()
    return () => later.cancel()
  },
} satisfies ToolModule
