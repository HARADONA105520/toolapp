import './style.css'
import { errorMessage } from '../../core/files'
import type { ToolModule } from '../../core/types'
import { button, copyText, el, field, panel, row, segmented } from '../../core/ui'
import { contrast, formatRatio, parseColor, type Rgb, RULES, suggest, toHex, toRgbText } from './logic'

type Side = 'text' | 'back'
const NAME: Record<Side, string> = { text: '文字色', back: '背景色' }
const TARGETS = [
  { value: '4.5', label: 'AA（4.5）' },
  { value: '7', label: 'AAA（7）' },
  { value: '3', label: '大きい文字の AA（3）' },
] as const

export default {
  mount(root) {
    let target = 4.5

    const makeInput = (side: Side, value: string) => {
      const typed = el('input', { type: 'text', value, spellcheck: 'false', autocomplete: 'off', class: 'mono' })
      const picker = el('input', { type: 'color', value, 'aria-label': `${NAME[side]}を見本から選ぶ` })
      const error = el('p', { class: 'color-error', role: 'alert', id: `contrast-${side}-error` })
      typed.setAttribute('aria-describedby', error.id)
      typed.addEventListener('input', update)
      picker.addEventListener('input', () => {
        typed.value = picker.value
        update()
      })
      return { typed, picker, error, root: el('div', { class: 'color-field' }, field(NAME[side], typed), picker, error) }
    }
    const read = ({ typed, picker, error }: ReturnType<typeof makeInput>): Rgb | null => {
      try {
        const c = parseColor(typed.value)
        picker.value = toHex(c)
        error.textContent = ''
        typed.removeAttribute('aria-invalid')
        return c
      } catch (e) {
        error.textContent = errorMessage(e)
        typed.setAttribute('aria-invalid', 'true')
        return null
      }
    }

    const ratioText = el('p', { class: 'ratio', role: 'status' })
    const preview = el(
      'div',
      { class: 'preview' },
      el('p', { class: 'large' }, '大きい文字の見え方 Aa 123'),
      el('p', {}, 'ふつうの文字の見え方です。明るい画面でも、暗い部屋でも読めるかを見てください。Aa 123'),
      el('span', { class: 'shape' }, 'ボタンの枠'),
    )
    const verdict = el('tbody')
    const suggestions = el('div', { class: 'suggestions' })

    const judge = (ratio: number, need: number | null) =>
      need === null
        ? el('td', { class: 'none' }, '基準なし')
        : el('td', { class: ratio >= need ? 'pass' : 'fail' }, el('strong', {}, ratio >= need ? '○ 合格' : '× 不合格'), el('span', {}, `${need} 以上`))

    const suggestCard = (side: Side, text: Rgb, back: Rgb, found: Rgb | null) => {
      const heading = el('h3', {}, `${NAME[side]}を変えるなら`)
      if (!found) return el('div', { class: 'suggestion' }, heading, el('p', {}, `${NAME[side]}の明るさを変えるだけでは、どこまで動かしても ${target} に届きません。${side === 'text' ? '背景色' : '文字色'}の方を変えてください。`))
      const [fg, bg] = side === 'text' ? [found, back] : [text, found]
      const hex = toHex(found)
      return el(
        'div',
        { class: 'suggestion' },
        heading,
        el('p', { class: 'chip', style: `color:${toHex(fg)};background:${toHex(bg)}` }, '見本の文字 Aa 123'),
        el('p', {}, el('span', { class: 'mono' }, hex), `　比 ${formatRatio(contrast(fg, bg))}`),
        el('p', { class: 'hint mono' }, toRgbText(found)),
        row(
          button('この色にする', {
            label: `この色にする（${NAME[side]} ${hex}）`,
            onClick: () => {
              inputs[side].typed.value = hex
              update()
              inputs[side].typed.focus()
            },
          }),
          button('コピー', { label: `${hex} をコピー`, onClick: () => copyText(hex) }),
        ),
      )
    }

    function update(): void {
      const text = read(inputs.text)
      const back = read(inputs.back)
      result.hidden = near.hidden = !text || !back
      if (!text || !back) return
      const ratio = contrast(text, back)
      ratioText.replaceChildren(el('span', {}, 'コントラスト比 '), el('strong', {}, formatRatio(ratio)), el('span', {}, ' : 1'))
      preview.style.color = toHex(text)
      preview.style.background = toHex(back)
      verdict.replaceChildren(...RULES.map((r) => el('tr', {}, el('th', { scope: 'row' }, r.label, el('span', { class: 'hint' }, r.note)), judge(ratio, r.aa), judge(ratio, r.aaa))))
      const [newText, newBack] = [suggest(text, back, target), suggest(back, text, target)]
      suggestions.replaceChildren(
        ...(ratio >= target
          ? [el('p', { class: 'message message-good' }, `いまの色で ${target} に届いています。変えなくてかまいません。`)]
          : newText || newBack
            ? [suggestCard('text', text, back, newText), suggestCard('back', text, back, newBack)]
            : [el('p', { class: 'message' }, `どちらも中くらいの明るさなので、片方の明るさを変えるだけでは ${target} に届きません。片方を白か黒に近づけてから、もう一度見てください。`)]),
      )
    }

    const inputs = { text: makeInput('text', '#7a8794'), back: makeInput('back', '#ffffff') }
    const result = panel(
      '結果',
      ratioText,
      preview,
      el('div', { class: 'table-wrap' }, el('table', {}, el('thead', {}, el('tr', {}, ...[['使う所', ''], ['AA', '標準'], ['AAA', 'より厳しい']].map(([t, note]) => el('th', { scope: 'col' }, t!, note ? el('span', { class: 'hint' }, note) : null)))), verdict)),
      el('p', { class: 'hint' }, 'WCAG 2.x の式で計算しています。比は 1（同じ色）から 21（白と黒）までで、小数第3位を切り捨てて表示します。文字の細さや書体による読みにくさは、この数字には入りません。'),
    )
    const near = panel(
      '基準に届く近い色',
      segmented('目標の比', TARGETS, '4.5', (v) => {
        target = Number(v)
        update()
      }),
      suggestions,
      el('p', { class: 'hint' }, '色合い（色相）を保ち、明るさだけを動かした中で、もとの色にいちばん近いものです。'),
    )
    root.append(
      panel(
        '色',
        el('div', { class: 'columns' }, inputs.text.root, inputs.back.root),
        el('p', { class: 'hint' }, '#1a73e8、1a73e8、rgb(26, 115, 232) のように書けます。'),
        row(
          button('文字色と背景色を入れ替える', {
            onClick: () => {
              const { text, back } = inputs
              ;[text.typed.value, back.typed.value] = [back.typed.value, text.typed.value]
              update()
            },
          }),
        ),
      ),
      result,
      near,
    )
    update()
  },
} satisfies ToolModule
