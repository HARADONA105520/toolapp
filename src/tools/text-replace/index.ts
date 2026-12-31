import './style.css'
import { downloadBlob, splitName, UserError } from '../../core/files'
import type { ToolModule } from '../../core/types'
import { button, checkbox, copyText, debounce, el, field, fileDrop, panel, row, segmented, select, toast } from '../../core/ui'
import { decodeText, type Piece, PRESETS, type Rule } from './logic'
import { type Answer, createRunner } from './runner'

interface RuleRow {
  root: HTMLLIElement
  rule: Rule
  enabled: boolean
  find: HTMLInputElement
  note: HTMLElement
  number: HTMLElement
  up: HTMLButtonElement
  down: HTMLButtonElement
}

const MAX_FILE = 5_000_000

/** 改行だけの違いも目で見えるように、消えた・足された改行に印を出す */
const visible = (s: string): string => s.replace(/\n/g, '↵\n')

function renderPiece(p: Piece): Node[] {
  if (!p.hit) return [document.createTextNode(p.after)]
  if (p.before === p.after) return [el('mark', {}, p.after || '')]
  return [p.before && el('del', {}, visible(p.before)), p.after && el('ins', {}, visible(p.after))].filter((n) => n !== '')
}

export default {
  mount(root) {
    const rows: RuleRow[] = []
    let result = ''
    let view: 'marked' | 'plain' = 'marked'
    let shown: Piece[] = []
    let cut = false
    const PASTED = { name: '置き換え後.txt', crlf: false, bom: false }
    /** 保存するときに、もとのファイルに合わせること */
    let origin = PASTED
    let opening = 0

    const input = el('textarea', { rows: 9 })
    const list = el('ol', { class: 'rules' })
    const error = el('p', { class: 'message message-error' })
    const summary = el('p')
    const legend = el('p', { class: 'hint legend' }, el('del', {}, '消えた文字'), ' ', el('ins', {}, '入った文字'), ' ', el('mark', {}, '当たったが同じ文字'))
    const output = el('div', { class: 'output', tabindex: '0', role: 'region', 'aria-label': '置き換えた文章' })
    const cutNote = el('p', { class: 'hint' }, '長いので、はじめの部分だけを出しています。保存とコピーは全部が対象です。')
    const save = button('保存', { kind: 'primary', onClick: () => downloadBlob(new Blob([origin.bom ? '\ufeff' : '', origin.crlf ? result.replaceAll('\n', '\r\n') : result], { type: 'text/plain' }), origin.name) })
    const copy = button('コピー', { onClick: () => copyText(result) })
    const viewSwitch = segmented('見せ方', [{ value: 'marked', label: '印を付ける' }, { value: 'plain', label: '結果だけ' }], 'marked', (v) => ((view = v), render()))
    const body = el('div', { class: 'body' }, viewSwitch, legend, output, cutNote, row(save, copy))

    /** 計算が済むまで、前の結果を保存・コピーさせない */
    const setReady = (ready: boolean) => {
      save.disabled = copy.disabled = !ready
    }
    const active = () => rows.filter((r) => r.enabled)
    const render = () => {
      legend.hidden = view !== 'marked'
      output.replaceChildren(...(view === 'marked' ? shown.flatMap(renderPiece) : [shown.map((p) => p.after).join('')]))
      cutNote.hidden = !cut
    }
    const clearNotes = () => {
      for (const r of rows) {
        r.note.textContent = ''
        r.note.classList.remove('is-bad')
        r.find.removeAttribute('aria-invalid')
      }
    }
    const onAnswer = (a: Answer) => {
      clearNotes()
      resultPanel.removeAttribute('aria-busy')
      const ok = a.type === 'done'
      error.hidden = ok
      summary.hidden = body.hidden = !ok
      setReady(ok)
      if (!ok) {
        const bad = a.rule === null ? undefined : active()[a.rule]
        error.textContent = bad ? `${rows.indexOf(bad) + 1} 番目の規則：${a.message}` : a.message
        if (bad) {
          bad.note.textContent = a.message
          bad.note.classList.add('is-bad')
          bad.find.setAttribute('aria-invalid', 'true')
        }
        return
      }
      active().forEach((r, i) => {
        if (r.rule.find) r.note.textContent = a.counts[i] ? `${a.counts[i]!.toLocaleString()} か所に当たりました` : '当たるところはありません'
      })
      const total = a.counts.reduce((n, c) => n + c, 0)
      summary.textContent = total ? `合わせて ${total.toLocaleString()} か所を置き換えました。` : '置き換えるところはありません。'
      result = a.result
      shown = a.shown
      cut = a.cut
      render()
    }
    const runner = createRunner(onAnswer)

    const update = () => {
      later.cancel()
      const rules = active().map((r) => r.rule)
      resultPanel.hidden = !input.value || !rules.some((r) => r.find)
      if (resultPanel.hidden) {
        runner.stop()
        clearNotes()
        return
      }
      resultPanel.setAttribute('aria-busy', 'true')
      setReady(false)
      runner.run(input.value, rules)
    }
    const later = debounce(update, 250)
    const changed = () => {
      setReady(false)
      later()
    }

    const renumber = () => {
      rows.forEach((r, i) => {
        r.number.textContent = `${i + 1}`
        r.root.setAttribute('aria-label', `${i + 1} 番目の規則`)
        r.up.disabled = i === 0
        r.down.disabled = i === rows.length - 1
      })
      list.replaceChildren(...rows.map((r) => r.root))
      update()
    }
    const move = (r: RuleRow, by: number) => {
      const from = rows.indexOf(r)
      rows.splice(from, 1)
      rows.splice(from + by, 0, r)
      renumber()
      const b = by < 0 ? r.up : r.down
      ;(b.disabled ? (by < 0 ? r.down : r.up) : b).focus()
    }

    const addRule = (rule: Rule, focus = false) => {
      const find = el('input', { type: 'text', value: rule.find, spellcheck: 'false', autocomplete: 'off', autocapitalize: 'off' })
      const replace = el('input', { type: 'text', value: rule.replace, spellcheck: 'false', autocomplete: 'off', autocapitalize: 'off', placeholder: '空なら消します' })
      const mono = () => [find, replace].forEach((i) => i.classList.toggle('mono', rule.regex))
      const number = el('span', { class: 'number', 'aria-hidden': 'true' })
      const note = el('span', { class: 'note' })
      const up = button('↑', { kind: 'quiet', label: 'この規則を上へ', onClick: () => move(r, -1) })
      const down = button('↓', { kind: 'quiet', label: 'この規則を下へ', onClick: () => move(r, 1) })
      const remove = button('×', { kind: 'quiet', label: 'この規則を外す', onClick: () => {
        const at = rows.indexOf(r)
        rows.splice(at, 1)
        renumber()
        const near = rows[Math.min(at, rows.length - 1)]
        ;(near ? near.find : add).focus()
      } })
      find.addEventListener('input', () => ((rule.find = find.value), changed()))
      replace.addEventListener('input', () => ((rule.replace = replace.value), changed()))
      const r: RuleRow = {
        rule,
        enabled: true,
        find,
        note,
        number,
        up,
        down,
        root: el(
          'li',
          {},
          number,
          el('div', { class: 'pair' }, field('探す', find), field('置き換え後', replace)),
          el('div', { class: 'moves' }, up, down, remove),
          el(
            'div',
            { class: 'options' },
            checkbox('使う', true, (v) => {
              r.enabled = v
              r.root.classList.toggle('is-off', !v)
              update()
            }),
            checkbox('正規表現', rule.regex, (v) => ((rule.regex = v), mono(), update())),
            checkbox('大文字と小文字を区別しない', rule.ignoreCase, (v) => ((rule.ignoreCase = v), update())),
            note,
          ),
        ),
      }
      mono()
      rows.push(r)
      renumber()
      if (focus) find.focus()
    }
    const add = button('規則を足す', { onClick: () => addRule({ find: '', replace: '', regex: false, ignoreCase: false }, true) })
    const preset = select([{ value: '', label: '選んで足す' }, ...PRESETS.map((p) => ({ value: p.id, label: p.label }))], '', (v) => {
      const found = PRESETS.find((p) => p.id === v)
      preset.value = ''
      if (!found) return
      // まだ何も書いていない規則だけなら、それと入れ替える
      if (rows.length === 1 && !rows[0]!.rule.find && !rows[0]!.rule.replace) rows.length = 0
      addRule({ ...found.rule })
    })

    input.addEventListener('input', () => {
      if (!input.value) origin = PASTED
      changed()
    })

    const resultPanel = panel('結果', el('div', { role: 'status' }, error, summary), body)
    root.append(
      panel(
        null,
        field('もとの文章', input),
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
            if (encoding !== 'utf-8') toast(`${encoding === 'shift_jis' ? 'Shift_JIS' : 'UTF-16'} の文字として読みました。保存は UTF-8 になります。`)
            const { base, ext } = splitName(file!.name)
            origin = { name: `${base}-置き換え後.${ext || 'txt'}`, crlf: text.includes('\r\n'), bom: bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf }
            input.value = text
            update()
          },
        }),
      ),
      panel(
        '規則（上から順にかけます）',
        list,
        row(add, field('よく使う型', preset)),
        el('p', { class: 'hint' }, 'よく使う型の数字は、半角だけが対象です。電話番号は 03-0000-0000 か、続けて書いた10〜11桁に当たります。空白やかっこで区切ったものは残るので、伏せたあとに目で確かめてください。URL は空白・句読点・かっこの手前までを伏せるので、すぐ後ろに続く文も消えることがあります。'),
        el(
          'details',
          { class: 'help' },
          el('summary', {}, '正規表現の書き方'),
          el(
            'ul',
            {},
            ...[
              ['\\d+', '1桁以上の数字'],
              ['^ と $', '各行の始めと終わり'],
              ['\\n', '改行（探す側・置き換え後のどちらでも）'],
              ['( ) と $1', 'かっこに当たった文字を、置き換え後で使う。2つ目は $2、名前付きは $<名前>'],
              ['$&', '当たった文字の全体'],
              ['$$', '「$」そのもの'],
            ].map(([code, text]) => el('li', {}, el('code', {}, code!), `：${text}`)),
          ),
          el('p', { class: 'hint' }, 'JavaScript の正規表現です。2秒で終わらないときは止めます。「正規表現」に印がなければ、書いた文字をそのまま探します。'),
        ),
      ),
      resultPanel,
    )
    addRule({ find: '', replace: '', regex: false, ignoreCase: false })
    return () => {
      opening++
      later.cancel()
      runner.stop()
    }
  },
} satisfies ToolModule
