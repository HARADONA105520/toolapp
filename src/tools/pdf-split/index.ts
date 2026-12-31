import './style.css'
import type { PDFDocument } from 'pdf-lib'
import { bytesToBlob, downloadBlob, errorMessage, formatBytes, splitName, UserError, zipFiles } from '../../core/files'
import type { ToolModule } from '../../core/types'
import { button, debounce, el, field, fileDrop, panel, progress, segmented, stats, toast } from '../../core/ui'
import { openSource } from '../../core/pdf-copy'
import { describePages, type Mode, type PlannedFile, planSplit, type Settings, splitPdf, unusedPages } from './logic'

/** 画面を描き直す間をあける。長い処理の途中でも止まって見えないようにする */
const breathe = () => new Promise<void>((resolve) => setTimeout(resolve))

export default {
  mount(root) {
    let file: File | undefined
    let src: PDFDocument | undefined
    let plan: PlannedFile[] | null = null
    let opening = 0 // 続けて別のファイルを開いたら、前の読み込みの結果を捨てるための番号
    let saving = false
    let left = false // 道具を離れたら、途中の保存をやめる
    const settings: Settings = { mode: 'extract', ranges: '', every: '2', lines: '' }

    const info = el('div')
    const bar = progress()
    const summary = el('p', { role: 'status' })
    const rest = el('p', { class: 'hint' })
    const names = el('ol', { class: 'planned', tabindex: '0', 'aria-label': 'できるファイルの一覧' })

    const ranges = el('input', { type: 'text', autocomplete: 'off', placeholder: '1-3, 5' })
    const every = el('input', { type: 'number', min: 1, step: 1, value: settings.every })
    const lines = el('textarea', { rows: 5, spellcheck: 'false', placeholder: '1-3\n4-8' })
    const fields: Partial<Record<Mode, HTMLElement>> = {
      extract: field('抜き出すページ', ranges, '「1-3, 5」のように書きます。「8-」は8ページから最後まで。書いた順に並びます。'),
      every: field('何ページごとに分けるか', every),
      custom: field('区切り（1行が1つのファイル）', lines, '「1-3」と「4-8」を2行に書くと、2つのファイルになります。1行に「1-3, 5」とも書けます。'),
    }

    const update = () => {
      later.cancel()
      for (const [mode, node] of Object.entries(fields)) node.hidden = mode !== settings.mode
      work.hidden = result.hidden = !src
      if (!src) return
      const total = src.getPageCount()
      plan = null
      let error = ''
      try {
        plan = planSplit(file!.name, total, settings)
      } catch (e) {
        error = errorMessage(e)
      }
      summary.className = error ? 'message message-error' : ''
      summary.textContent = error || (plan ? `${plan.length} 個のファイルができます。` : 'ページを指定すると、できるファイルの名前がここに出ます。')
      if (plan?.length === 1 && plan[0]!.pages.length === total && settings.mode === 'every') summary.textContent = '1 個のファイルになります。全部のページが入るので、分かれません。'
      const unused = plan ? unusedPages(plan, total) : []
      rest.hidden = unused.length === 0
      rest.textContent = `どのファイルにも入らないページ：${describePages(unused).replaceAll(',', ', ')}`
      names.hidden = !plan
      names.replaceChildren(...(plan ?? []).map((f) => el('li', {}, el('span', { class: 'planned-name' }, f.name), el('span', { class: 'file-detail' }, `${f.pages.length} ページ`))))
      save.disabled = saving || !plan
      save.textContent = plan && plan.length > 1 ? 'ZIPで保存' : 'PDFを保存'
    }
    const later = debounce(update, 200)
    const bind = (input: HTMLInputElement | HTMLTextAreaElement, key: 'ranges' | 'every' | 'lines') =>
      input.addEventListener('input', () => {
        settings[key] = input.value
        // 数の欄に数でない文字があると value が空になる。未入力と区別して知らせる
        if (key === 'every' && input.validity.badInput) settings.every = '?'
        save.disabled = true // 画面の一覧と違うものを保存しないよう、確かめ終わるまで押せなくする
        later()
      })
    bind(ranges, 'ranges')
    bind(every, 'every')
    bind(lines, 'lines')

    const save = button('PDFを保存', {
      kind: 'primary',
      disabled: true,
      onClick: async () => {
        if (!src || !plan || !file) return
        saving = true
        const jobs = plan
        const base = splitName(file.name).base
        work.inert = true
        try {
          bar.set(0, jobs.length)
          await breathe()
          const made = await splitPdf(src, jobs, async (done) => {
            if (left) return false
            bar.set(done, jobs.length)
            await breathe()
            return !left
          })
          if (!made) return
          const blobs = made.map((m) => ({ name: m.name, blob: bytesToBlob(m.bytes, 'application/pdf') }))
          if (blobs.length > 1) {
            bar.set(blobs.length, blobs.length, 'ZIP にまとめています')
            const zip = await zipFiles(blobs)
            if (left) return
            downloadBlob(zip, `${base}_分割.zip`)
          } else downloadBlob(blobs[0]!.blob, blobs[0]!.name)
          toast(made.length > 1 ? `${made.length} 個に分けて、ZIP で保存しました。` : `保存しました（${formatBytes(made[0]!.bytes.length)}）。`)
        } catch (e) {
          throw e instanceof UserError ? e : new UserError(errorMessage(e, 'PDF を作れませんでした。ファイルの一部が壊れているかもしれません。'))
        } finally {
          saving = false
          bar.hide()
          work.inert = false
          setTimeout(update) // button() が押せる状態に戻したあとで、いまの設定に合わせ直す
        }
      },
    })

    const work = panel(
      '分け方',
      info,
      segmented<Mode>(
        '分け方を選ぶ',
        [
          { value: 'extract', label: 'ページを抜き出す' },
          { value: 'each', label: '1ページずつ' },
          { value: 'every', label: '数ページごと' },
          { value: 'custom', label: '指定した区切りで' },
        ],
        settings.mode,
        (v) => {
          settings.mode = v
          update()
        },
      ),
      ...Object.values(fields),
    )
    const result = panel(
      'できるファイル',
      summary,
      names,
      rest,
      el('div', { class: 'row' }, save),
      bar.root,
      el('p', { class: 'hint' }, '文字は画像にせず、そのまま残します。しおり、文書のタイトルなどの情報、フォームに書き込む機能は引き継ぎません。'),
    )

    const loading = el('p', { class: 'message', role: 'status', hidden: true }, 'PDF を読み込んでいます…')

    root.append(
      fileDrop({
        accept: 'application/pdf,.pdf',
        title: 'PDFをここに置く',
        async onFiles([next]) {
          const mine = ++opening
          loading.hidden = false
          let opened: PDFDocument
          try {
            opened = await openSource(await next!.arrayBuffer())
          } finally {
            if (mine === opening) loading.hidden = true
          }
          if (mine !== opening) return
          file = next
          src = opened
          info.replaceChildren(
            el('p', { class: 'source-name' }, next!.name),
            stats([
              { label: '総ページ数', value: `${opened.getPageCount()} ページ` },
              { label: '大きさ', value: formatBytes(next!.size) },
            ]),
          )
          update()
        },
      }),
      loading,
      work,
      result,
    )
    update()
    return () => {
      opening++
      left = true
      later.cancel()
    }
  },
} satisfies ToolModule
