import './style.css'
import { errorMessage, UserError } from '../../core/files'
import type { ToolModule } from '../../core/types'
import { button, checkbox, copyText, el, field, panel, row, segmented, select } from '../../core/ui'
import { type CharOptions, DEFAULT_SYMBOLS, describeStrength, makePassword, makeWordPassword, MAX_LENGTH, MAX_WORDS, MIN_LENGTH, MIN_WORDS, passwordBits, type WordOptions, wordBits } from './logic'
import { WORDS } from './words'

/** 数の入力欄とつまみを組にする。どちらを動かしても同じ値になる */
function numberField(label: string, min: number, max: number, sliderMax: number, value: number, onChange: (v: number) => void): HTMLElement {
  const number = el('input', { type: 'number', min, max, step: 1, value, inputmode: 'numeric', autocomplete: 'off' })
  const slider = el('input', { type: 'range', min, max: sliderMax, step: 1, value, 'aria-label': `${label}（つまみ）` })
  number.addEventListener('input', () => {
    if (number.value) slider.value = number.value
    onChange(number.value ? Number(number.value) : NaN)
  })
  slider.addEventListener('input', () => {
    number.value = slider.value
    onChange(Number(slider.value))
  })
  const wrap = field(label, number, `${min}〜${max}`)
  number.after(slider)
  wrap.classList.add('number')
  return wrap
}

export default {
  mount(root) {
    let mode: 'chars' | 'words' = 'chars'
    let amount = 1
    const chars: CharOptions = { length: 16, lower: true, upper: true, digit: true, symbol: true, symbols: DEFAULT_SYMBOLS, avoidSimilar: true }
    const words: WordOptions = { count: 6, separator: '-', capitalize: true, digits: true }

    const list = el('ul', { class: 'passwords' })
    const strength = el('p', { class: 'strength', role: 'status' })
    const error = el('p', { class: 'message message-error', role: 'alert', hidden: true })

    const generate = () => {
      try {
        const bits = mode === 'chars' ? passwordBits(chars) : wordBits(words)
        const made = Array.from({ length: amount }, () => (mode === 'chars' ? { text: makePassword(chars), reading: '' } : makeWordPassword(words)))
        list.replaceChildren(
          ...made.map((p, i) =>
            el(
              'li',
              {},
              el('div', {}, el('code', {}, p.text), p.reading && el('span', { class: 'hint' }, p.reading)),
              button('コピー', { label: amount > 1 ? `${i + 1} 番目をコピー` : 'コピー', onClick: () => copyText(p.text) }),
            ),
          ),
        )
        const s = describeStrength(bits)
        strength.replaceChildren(el('strong', { class: s.level }, s.label), ` ${s.bits.toFixed(1)} ビット（${s.count}）`)
        error.hidden = true
      } catch (e) {
        list.replaceChildren()
        strength.replaceChildren()
        error.textContent = e instanceof UserError ? e.message : errorMessage(e, 'パスワードを作れませんでした。ページを読み込み直してください。')
        error.hidden = false
      }
    }

    const charCheck = (label: string, key: 'lower' | 'upper' | 'digit' | 'symbol' | 'avoidSimilar') =>
      checkbox(label, chars[key], (v) => {
        chars[key] = v
        symbolField.hidden = !chars.symbol
        generate()
      })
    const symbols = el('input', { type: 'text', class: 'mono', value: chars.symbols, autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false' })
    symbols.addEventListener('input', () => {
      chars.symbols = symbols.value
      generate()
    })
    const symbolField = field('使う記号', symbols, '使えない記号がサイトで決まっているときは、ここから消します。紛らわしい文字を除く設定では、! | . , : ; と引用符はここにあっても使いません。')
    const charSettings = el(
      'div',
      { class: 'settings' },
      numberField('長さ（文字数）', MIN_LENGTH, MAX_LENGTH, 64, chars.length, (v) => {
        chars.length = v
        generate()
      }),
      el(
        'div',
        { role: 'group', 'aria-label': '入れる文字', class: 'checks' },
        charCheck('小文字 a–z', 'lower'),
        charCheck('大文字 A–Z', 'upper'),
        charCheck('数字 0–9', 'digit'),
        charCheck('記号', 'symbol'),
        charCheck('紛らわしい文字を除く（0 と O、1 と l と I など）', 'avoidSimilar'),
      ),
      el('p', { class: 'hint' }, '選んだ種類は、それぞれ必ず1字以上入ります。'),
      symbolField,
    )
    const wordSettings = el(
      'div',
      { class: 'settings', hidden: true },
      numberField('語の数', MIN_WORDS, MAX_WORDS, MAX_WORDS, words.count, (v) => {
        words.count = v
        generate()
      }),
      row(
        field(
          '区切り',
          select(
            [
              { value: '-', label: '-（ハイフン）' },
              { value: '.', label: '.（ピリオド）' },
              { value: '_', label: '_（下線）' },
            ],
            words.separator,
            (v) => ((words.separator = v), generate()),
          ),
        ),
        checkbox('語の頭を大文字にする', words.capitalize, (v) => ((words.capitalize = v), generate())),
        checkbox('終わりに2桁の数字を付ける', words.digits, (v) => ((words.digits = v), generate())),
      ),
      el('p', { class: 'hint' }, `身近なものの名前 ${WORDS.length} 語から、くじ引きで選びます。気に入った語が出るまで作り直すと、そのぶん推測されやすくなります。`),
    )

    root.append(
      panel(
        '作り方',
        segmented(
          '種類',
          [
            { value: 'chars', label: '文字を混ぜる' },
            { value: 'words', label: '覚えやすい語をつなぐ' },
          ],
          mode,
          (v) => {
            mode = v
            charSettings.hidden = v !== 'chars'
            wordSettings.hidden = v !== 'words'
            generate()
          },
        ),
        charSettings,
        wordSettings,
        row(
          field(
            '一度に作る数',
            select(
              ['1', '5', '10'].map((v) => ({ value: v, label: `${v} 個` })),
              '1',
              (v) => ((amount = Number(v)), generate()),
            ),
          ),
          button('新しく作る', { kind: 'primary', onClick: generate }),
        ),
      ),
      panel(
        'できたパスワード',
        error,
        list,
        strength,
        el('p', { class: 'hint' }, '強さは、この作り方を知っている相手が総当たりで試す組み合わせの数です。60 ビット未満を「弱い」、80 ビット以上を「強い」としています。'),
        el('p', { class: 'hint' }, 'この画面を離れると消えます。記録は残りません。コピーしたものは、パソコンのクリップボードの履歴に残ることがあります。'),
      ),
    )
    generate()

    // ほかのページから「戻る」で帰ってきたとき、前のパスワードが画面に残らないようにする
    const clear = () => list.replaceChildren()
    const renew = (e: PageTransitionEvent) => {
      if (e.persisted) generate()
    }
    window.addEventListener('pagehide', clear)
    window.addEventListener('pageshow', renew)
    return () => {
      window.removeEventListener('pagehide', clear)
      window.removeEventListener('pageshow', renew)
      clear()
    }
  },
} satisfies ToolModule
