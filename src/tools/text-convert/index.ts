import './style.css'
import type { ToolModule } from '../../core/types'
import { button, checkbox, columns, copyText, debounce, el, field, panel, row, select } from '../../core/ui'
import { convert, type ConvertOptions, DEFAULTS, measure, type Width } from './logic'

const WIDTHS: { value: Width; label: string }[] = [
  { value: 'keep', label: 'そのまま' },
  { value: 'half', label: '半角にする' },
  { value: 'full', label: '全角にする' },
]
const sizeText = (s: string): string => {
  const { chars, lines } = measure(s)
  return `${chars.toLocaleString('ja-JP')} 文字・${lines.toLocaleString('ja-JP')} 行`
}

export default {
  mount(root) {
    let options: ConvertOptions = { ...DEFAULTS }
    const input = el('textarea', { rows: 12, spellcheck: 'false', placeholder: 'ここに文章を貼り付けます' })
    const output = el('textarea', { rows: 12, spellcheck: 'false', readonly: true })
    const inputSize = el('p', { class: 'hint' })
    const outputSize = el('p', { class: 'hint', role: 'status' })
    const steps = el('ol', { class: 'steps' })

    const update = () => {
      later.cancel()
      output.value = convert(input.value, options)
      inputSize.textContent = sizeText(input.value)
      outputSize.textContent = sizeText(output.value) + (input.value && output.value === input.value ? '（もとの文と同じ）' : '')
      copy.disabled = move.disabled = output.value === ''
    }
    const later = debounce(() => update(), 150)
    input.addEventListener('input', later)

    const pick = <K extends keyof ConvertOptions>(label: string, key: K, choices: { value: ConvertOptions[K] & string; label: string }[]) =>
      field(label, select(choices, options[key] as ConvertOptions[K] & string, (v) => ((options[key] = v), update())))
    const check = (label: string, key: 'trim' | 'dedupe') => checkbox(label, options[key], (v) => ((options[key] = v), update()))
    const step = (title: string, hint: string | null, ...controls: HTMLElement[]) =>
      el('li', { role: 'group', 'aria-label': title }, el('h3', {}, title), el('div', { class: 'controls' }, ...controls), hint && el('p', { class: 'hint' }, hint))

    const renderSteps = () =>
      steps.replaceChildren(
        step(
          'かな',
          null,
          pick('ひらがなとカタカナ', 'kana', [
            { value: 'keep', label: 'そのまま' },
            { value: 'hiragana', label: 'ひらがなにする' },
            { value: 'katakana', label: 'カタカナにする' },
          ]),
        ),
        step(
          '全角と半角',
          '「。」「、」「・」とかぎかっこは、カナと一緒に変わります。',
          pick('英字と数字', 'alnum', WIDTHS),
          pick('カナ', 'kanaWidth', WIDTHS),
          pick('記号', 'symbol', WIDTHS),
          pick('空白', 'space', WIDTHS),
        ),
        step(
          '大文字と小文字',
          null,
          pick('英字', 'letterCase', [
            { value: 'keep', label: 'そのまま' },
            { value: 'upper', label: 'すべて大文字' },
            { value: 'lower', label: 'すべて小文字' },
            { value: 'title', label: '語の頭だけ大文字' },
          ]),
        ),
        step(
          '改行と空き',
          '文の途中かどうかは、句点・字下げ・行の長さから見当を付けています。つないだ後に読み直してください。',
          pick('改行', 'breaks', [
            { value: 'keep', label: 'そのまま' },
            { value: 'join', label: '文の途中の改行をつなぐ' },
            { value: 'remove', label: 'すべて消す' },
          ]),
          pick('空行', 'blank', [
            { value: 'keep', label: 'そのまま' },
            { value: 'one', label: '続く空行を1つにする' },
            { value: 'none', label: 'すべて消す' },
          ]),
          check('行の前後の空白を消す', 'trim'),
        ),
        step(
          '行の整理',
          '漢字は読みの順には並びません。すべての行が数だけなら、小数やマイナスも含めて大きさの順に並べます。',
          pick('並べ替え', 'sort', [
            { value: 'none', label: 'しない' },
            { value: 'asc', label: '小さい順・あいうえお順' },
            { value: 'desc', label: 'その逆の順' },
            { value: 'reverse', label: '今の並びを上下逆に' },
          ]),
          pick('行番号', 'number', [
            { value: 'none', label: '付けない' },
            { value: 'dot', label: '1. の形' },
            { value: 'colon', label: '1: の形' },
            { value: 'tab', label: '1 とタブ' },
          ]),
          check('同じ行を1つにする', 'dedupe'),
        ),
      )

    // 打ち終えてすぐ押しても古い結果を使わないように、先に計算し直す
    const copy = button('結果をコピー', { kind: 'primary', onClick: () => (update(), copyText(output.value)) })
    const reset = () => {
      options = { ...DEFAULTS }
      renderSteps()
      update()
    }
    const move = button('結果をもとの文に移す', {
      onClick: () => {
        update()
        input.value = output.value
        reset() // 同じ直しが2回かからないように、設定も戻す
        input.focus()
      },
    })

    root.append(
      panel(null, columns(el('div', { class: 'side' }, field('もとの文', input), inputSize), el('div', { class: 'side' }, field('結果', output), outputSize)), row(copy, move)),
      panel('直し方', el('p', { class: 'hint' }, '上から順に、積み重ねて効きます。'), steps, row(button('直し方をすべて戻す', { onClick: reset }))),
    )
    renderSteps()
    update()
    return () => later.cancel()
  },
} satisfies ToolModule
