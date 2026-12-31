import './style.css'
import { UserError } from '../../core/files'
import type { ToolModule } from '../../core/types'
import { columns, el, field, fileDrop, panel, row, select, stats, toast } from '../../core/ui'
import { countChars, countGraphemes, countKinds, countLines, countParagraphs, countSentences, decodeText, describeTarget, manuscript, readingTime, READ_PER_MINUTE, sjisBytes, type Triple, utf8Bytes } from './logic'

const WAYS: { value: keyof Triple; label: string }[] = [
  { value: 'all', label: '改行・空白を含む' },
  { value: 'noBreak', label: '改行を除く' },
  { value: 'noSpace', label: '改行・空白を除く' },
]
/** 入力欄に入れると固まるほど長いファイルは断る */
const MAX_FILE = 5_000_000

const n = (v: number): string => v.toLocaleString('ja-JP')
const table = (label: string, head: string[], rows: (string | Node)[][]): HTMLElement =>
  el(
    'div',
    { class: 'table-wrap' },
    el(
      'table',
      { 'aria-label': label },
      el('thead', {}, el('tr', {}, ...head.map((h, i) => el('th', { scope: 'col', class: i ? 'num' : undefined }, h)))),
      el('tbody', {}, ...rows.map(([first, ...rest]) => el('tr', {}, el('th', { scope: 'row' }, first!), ...rest.map((c) => el('td', { class: 'num' }, c))))),
    ),
  )

export default {
  mount(root) {
    let way: keyof Triple = 'noBreak'
    const input = el('textarea', { rows: 12 })
    const target = el('input', { type: 'number', min: 1, step: 1, inputmode: 'numeric', placeholder: '例: 800' })
    const targetText = el('p', { class: 'message', role: 'status' })
    const counts = el('div')
    const kinds = el('div')
    const others = el('div')
    const sjisNote = el('p', { class: 'message' })

    const updateTarget = () => {
      const goal = Number(target.value)
      // 数字でない入力は、ブラウザが value を空にして badInput を立てる
      const bad = target.validity.badInput || (target.value !== '' && !(Number.isInteger(goal) && goal > 0))
      targetText.hidden = !bad && target.value === ''
      if (targetText.hidden) return
      targetText.textContent = bad ? '目標は 1 以上の整数で入れてください。例: 800' : describeTarget(countChars(input.value)[way], goal)
    }
    const update = () => {
      clearTimeout(timer)
      const start = performance.now()
      const text = input.value
      const chars = countChars(text)
      const graphemes = countGraphemes(text)
      const sjis = sjisBytes(text)
      const paper = manuscript(text)
      counts.replaceChildren(table('文字数', ['数え方', '文字数', '見た目の数'], WAYS.map((w) => [w.label, n(chars[w.value]), n(graphemes[w.value])])))
      kinds.replaceChildren(
        table(
          '文字の種類の割合',
          ['種類', '文字数', '割合'],
          countKinds(text).map((k) => [
            k.label,
            n(k.count),
            el('span', { class: 'share' }, el('span', { class: 'bar', 'aria-hidden': 'true' }, el('span', { style: `width: ${k.ratio * 100}%` })), el('span', { class: 'percent' }, `${(k.ratio * 100).toFixed(1)}%`)),
          ]),
        ),
      )
      others.replaceChildren(
        stats([
          { label: '読む時間の目安', value: readingTime(chars.noSpace) },
          { label: '原稿用紙（400字詰め）', value: `${n(paper.sheets)}枚` },
          { label: '最後の1枚で使う行', value: `${paper.lastRows}行` },
          { label: '行', value: n(countLines(text)) },
          { label: '段落', value: n(countParagraphs(text)) },
          { label: '文', value: n(countSentences(text)) },
          { label: 'バイト数（UTF-8）', value: n(utf8Bytes(text)) },
          { label: 'バイト数（Shift_JIS）', value: n(sjis.bytes) },
        ]),
      )
      sjisNote.hidden = sjis.missing === 0
      sjisNote.textContent = `Shift_JIS で表せない文字が ${n(sjis.missing)} 個あります（例: ${sjis.samples.join(' ')}）。「?」に置き換わるとして、1バイトと数えています。`
      updateTarget()
      cost = performance.now() - start
    }
    // 長い文章では数えるのに時間がかかるので、その分だけ入力が止まるのを長く待つ
    let timer: ReturnType<typeof setTimeout> | undefined
    let cost = 0
    let opening = 0
    const later = () => {
      clearTimeout(timer)
      timer = setTimeout(update, Math.max(150, cost))
    }
    input.addEventListener('input', later)
    target.addEventListener('input', updateTarget)

    root.append(
      panel(
        null,
        field('数える文章', input),
        fileDrop({
          accept: 'text/*,.txt,.md,.csv,.json,.log',
          title: 'ファイルを開く',
          hint: '文字だけのファイル（.txt や .md など）を選ぶか、ここへドラッグします',
          async onFiles([file]) {
            if (file!.size > MAX_FILE) throw new UserError('ファイルが大きすぎます。5 MB までのファイルを開けます。')
            const mine = ++opening
            const bytes = new Uint8Array(await file!.arrayBuffer())
            if (mine !== opening) return // 次のファイルを開いたか、道具を離れた
            const { text, encoding } = decodeText(bytes)
            if (!text) throw new UserError(`「${file!.name}」は空です。中身のあるファイルを選んでください。`)
            if (encoding === 'shift_jis') toast('Shift_JIS の文字として読みました。')
            input.value = text
            update()
          },
        }),
        row(field('目標の文字数', target), field('目標と比べる数え方', select(WAYS, way, (v) => ((way = v), updateTarget())))),
        targetText,
      ),
      columns(
        panel('文字数', counts, el('p', { class: 'hint' }, '「見た目の数」は、家族の絵文字のように組み合わせて1つに見える文字を1と数えます。')),
        panel('文字の種類', kinds, el('p', { class: 'hint' }, '改行と空白を除いた中での割合です。「々」は漢字、「ー」はカタカナに入れます。')),
      ),
      panel(
        '分量',
        others,
        sjisNote,
        el(
          'ul',
          { class: 'hint notes' },
          el('li', {}, `読む時間は、改行・空白を除いた文字数を毎分${READ_PER_MINUTE}字で割ったものです。`),
          el('li', {}, '原稿用紙は20字×20行です。1文字を1マスに入れ、改行で次の行へ移ります。行頭の句読点などの禁則は考えていません。'),
          el('li', {}, '終わりの改行のあとに何もなければ、その行は数えません。段落は空の行か行頭の全角1字下げで、文は「。」「！」「？」、英文の「.」、改行で区切ります。かっこの中の「。」では区切りません。'),
          el('li', {}, 'バイト数は、改行を1バイトとして数えています。'),
        ),
      ),
    )
    update()
    return () => {
      opening++
      clearTimeout(timer)
    }
  },
} satisfies ToolModule
