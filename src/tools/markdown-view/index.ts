import './style.css'
import { downloadBlob, errorMessage, splitName, UserError } from '../../core/files'
import type { ToolModule } from '../../core/types'
import { button, checkbox, el, field, fileDrop, panel, row, toast } from '../../core/ui'
import { buildPage, decodeText, splitFrontMatter, toHtml } from './logic'
import css from './page.css?raw'
import { cleanHtml, type Cleaned } from './render'

const MAX_FILE = 5_000_000

export default {
  mount(root) {
    let breaks = false
    let fileName = ''
    let title = ''
    let page = ''
    let scroll = 0
    let url = ''
    /** 書き直したあと、まだ表示に入れていない */
    let dirty = false
    let opening = 0
    let shown = Promise.resolve()
    let onShown = () => {}

    const input = el('textarea', { class: 'mono', rows: 10, spellcheck: 'false', placeholder: '# 見出し\n\n本文を書きます。**強調**や、- で始まる箇条書きが使えます。' })
    // 保存する HTML とまったく同じものを枠の中に出す。枠の中ではスクリプトを動かさない
    const frame = el('iframe', { title: '整えた文章', sandbox: 'allow-same-origin allow-popups allow-popups-to-escape-sandbox allow-modals' })
    frame.addEventListener('load', () => {
      const inside = frame.contentDocument
      if (!inside?.querySelector('article')) return
      frame.style.height = `${Math.min(inside.documentElement.scrollHeight + 2, Math.max(360, window.innerHeight * 0.8))}px`
      // 書き直しても、読んでいた場所を保つ
      inside.documentElement.scrollTo({ top: scroll, behavior: 'instant' })
      onShown()
    })
    const notes = el('ul', { class: 'hint notes', role: 'status' })
    /** 書き直してすぐ押されても、前の文章を渡さない */
    const fresh = (): boolean => {
      if (dirty) update()
      return page !== ''
    }
    const save = button('HTMLとして保存', { kind: 'primary', onClick: () => {
      if (fresh()) downloadBlob(new Blob([page], { type: 'text/html' }), `${fileName || title}.html`)
    } })
    const print = button('印刷', { onClick: async () => {
      if (!fresh()) return
      // 待つ間に書き直されたら、新しいほうが出るまで待つ
      for (let seen; seen !== shown; ) await (seen = shown)
      frame.contentWindow?.print()
    } })
    const error = el('p', { class: 'message message-error' })
    const body = el('div', { class: 'body' }, row(save, print), notes, frame)
    const result = panel('表示', el('div', { role: 'status' }, error), body)

    const showPage = (html: string) => {
      page = html
      scroll = frame.contentDocument?.documentElement?.scrollTop ?? 0
      const old = url
      const waiting = onShown
      shown = new Promise((done) => (onShown = done))
      waiting()
      // srcdoc だと「#見出し」のリンクが道具箱そのものを枠の中に開いてしまうので、blob の URL で開く
      url = URL.createObjectURL(new Blob([html], { type: 'text/html' }))
      // src を変えると「戻る」の履歴が増えるので、置き換える
      frame.contentWindow?.location.replace(url)
      URL.revokeObjectURL(old)
    }
    const update = () => {
      clearTimeout(timer)
      dirty = false
      const start = performance.now()
      result.hidden = !input.value.trim()
      if (result.hidden) {
        page = ''
        fileName = ''
        return
      }
      const front = splitFrontMatter(input.value)
      let cleaned: Cleaned
      try {
        cleaned = cleanHtml(toHtml(front.body, { breaks }))
      } catch (e) {
        page = ''
        body.hidden = true
        error.hidden = false
        error.textContent = errorMessage(e, '表示できませんでした。文章を短く分けて試してください。')
        return
      }
      body.hidden = false
      error.hidden = true
      title = front.title || cleaned.heading || fileName || '文書'
      const next = buildPage({ title, css, body: cleaned.html })
      notes.replaceChildren(
        ...[
          front.found && '先頭の「---」で囲まれた設定欄は、本文に出していません。',
          cleaned.images > 0 && `画像 ${cleaned.images} 件は読み込まず、文字に置き換えました。この道具は、外のサイトやほかのファイルを読みに行きません。`,
          cleaned.files > 0 && `ほかのファイルへのリンク ${cleaned.files} 件は、ここからは開けないので文字だけにしました。`,
        ]
          .filter((s) => typeof s === 'string')
          .map((s) => el('li', {}, s)),
      )
      if (next !== page) showPage(next)
      cost = performance.now() - start
    }
    // 長い文章では組み立てに時間がかかるので、その分だけ入力が止まるのを長く待つ
    let timer: ReturnType<typeof setTimeout> | undefined
    let cost = 0
    input.addEventListener('input', () => {
      dirty = true
      clearTimeout(timer)
      timer = setTimeout(update, Math.max(300, cost))
    })

    root.append(
      panel(
        null,
        field('Markdown の文章', input),
        fileDrop({
          accept: 'text/markdown,text/plain,.md,.markdown,.mdown,.txt',
          title: 'Markdown のファイルを開く',
          hint: '.md や .txt を選ぶか、ここへドラッグします',
          async onFiles([file]) {
            if (file!.size > MAX_FILE) throw new UserError('ファイルが大きすぎます。5 MB までのファイルを開けます。')
            const mine = ++opening
            const bytes = new Uint8Array(await file!.arrayBuffer())
            if (mine !== opening) return // 次のファイルを開いたか、道具を離れた
            const { text, encoding } = decodeText(bytes)
            if (!text.trim()) throw new UserError(`「${file!.name}」は空です。中身のあるファイルを選んでください。`)
            if (encoding === 'shift_jis') toast('Shift_JIS の文字として読みました。')
            fileName = splitName(file!.name).base
            input.value = text
            update()
          },
        }),
        checkbox('改行を、そのまま改行として表示する', false, (v) => ((breaks = v), update())),
      ),
      result,
    )
    update()
    return () => {
      opening++
      clearTimeout(timer)
      URL.revokeObjectURL(url)
    }
  },
} satisfies ToolModule
