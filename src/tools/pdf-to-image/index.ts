import './style.css'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import { downloadBlob, errorMessage, formatBytes, splitName, zipFiles } from '../../core/files'
import { canvasToBlob, type ImageMime } from '../../core/image'
import { openPdfForView, renderPage } from '../../core/pdf'
import type { ToolModule } from '../../core/types'
import { button, debounce, el, field, fileDrop, panel, progress, row, segmented, toast } from '../../core/ui'
import { assertDrawable, choosePages, imageName, type Size, withDpi } from './logic'

interface Source {
  name: string
  doc: PDFDocumentProxy
}

export default {
  mount(root) {
    let source: Source | undefined
    let type: ImageMime = 'image/png'
    let dpi = 150
    let load = 0 // 読み込み中に別のファイルが来たら、古いほうを捨てるための番号
    let check = 0 // 指定を変えたら、古い確認の結果を捨てるための番号
    let job = 0 // 中止したら、進行中の処理を捨てるための番号
    let leave = () => {} // 進行中の1枚が終わるのを待たずに、処理から抜ける
    const cancel = () => {
      job++
      leave()
    }
    let running = false

    const pageSize = async (doc: PDFDocumentProxy, index: number): Promise<Size> => (await doc.getPage(index + 1)).getViewport({ scale: 1 })

    const about = el('p', { class: 'about' })
    const note = el('p', { class: 'message', role: 'status' })
    const say = (text: string, bad = false) => {
      note.textContent = text
      note.classList.toggle('message-error', bad)
    }
    const pages = el('input', { type: 'text', placeholder: '例: 1-3, 5', autocomplete: 'off' })
    const bar = progress()
    const stop = button('中止', { onClick: cancel })
    stop.hidden = true

    /** 指定が正しいかを確かめ、できあがりの枚数と大きさを出す */
    const update = async () => {
      const mine = ++check
      if (!source || running) return
      try {
        const chosen = choosePages(pages.value, source.doc.numPages)
        const size = assertDrawable(chosen[0]!, await pageSize(source.doc, chosen[0]!), dpi)
        if (mine !== check) return
        say(`${chosen.length} 枚の画像になります。${chosen[0]! + 1} ページ目は ${size.width} × ${size.height} px です。`)
        run.disabled = false
      } catch (e) {
        if (mine !== check) return
        say(errorMessage(e), true)
        run.disabled = true
      }
    }
    const later = debounce(() => void update(), 250)
    pages.addEventListener('input', later)

    const convert = async (src: Source, mine: number) => {
      const { doc, name } = src
      const chosen = choosePages(pages.value, doc.numPages)
      // 途中まで進んでから失敗しないよう、大きさは先に全部確かめる
      for (const i of chosen) {
        assertDrawable(i, await pageSize(doc, i), dpi)
        if (mine !== job) return
      }
      const out: { name: string; blob: Blob }[] = []
      for (const [n, i] of chosen.entries()) {
        bar.set(n, chosen.length, `${n} / ${chosen.length} 枚`)
        const canvas = await renderPage(doc, i + 1, dpi / 72)
        try {
          if (mine !== job) return
          out.push({ name: imageName(name, i, doc.numPages, type), blob: await withDpi(await canvasToBlob(canvas, type, 0.92), dpi) })
        } finally {
          canvas.width = canvas.height = 0 // 次のページの前に、描いた分のメモリを返す
        }
        if (mine !== job) return
      }
      bar.set(chosen.length, chosen.length, out.length > 1 ? 'ZIP にまとめています…' : '保存しています…')
      const zip = out.length > 1 ? { name: `${splitName(name).base}_画像.zip`, blob: await zipFiles(out) } : out[0]!
      if (mine !== job) return // まとめている間に中止された
      downloadBlob(zip.blob, zip.name)
      return out
    }

    const run = button('画像にして保存', {
      kind: 'primary',
      onClick: async () => {
        if (!source) return
        later.cancel()
        check++
        const mine = ++job
        const started = source
        running = true
        controls.disabled = true
        stop.hidden = false
        stop.focus()
        let message = ''
        let bad = false
        say('画像にしています。終わるまで、このタブを開いたままにしてください。')
        try {
          const left = new Promise<undefined>((resolve) => (leave = () => resolve(undefined)))
          const out = await Promise.race([convert(source, mine), left])
          if (out && mine === job) message = `${out.length} 枚を保存しました（合計 ${formatBytes(out.reduce((n, f) => n + f.blob.size, 0))}）。`
          else message = '中止しました。画像は保存していません。'
        } catch (e) {
          // 中止や別のファイルへの切り替えで起きたエラーは、利用者には関係がない
          if (mine === job) {
            message = errorMessage(e, '画像にできないページがありました。ファイルが壊れていないか確かめてください。')
            bad = true
          } else message = '中止しました。画像は保存していません。'
        }
        running = false
        controls.disabled = false
        bar.hide()
        stop.hidden = true
        say(message, bad)
        if (source !== started) void update()
        if (document.activeElement === document.body) setTimeout(() => run.isConnected && run.focus())
      },
    })

    const controls = el(
      'fieldset',
      { class: 'plain' },
      row(
        field('ページ', pages, '空欄なら全ページ'),
        segmented<ImageMime>(
          '形式',
          [
            { value: 'image/png', label: 'PNG' },
            { value: 'image/jpeg', label: 'JPEG' },
          ],
          type,
          (v) => {
            type = v
            void update()
          },
        ),
        segmented(
          '細かさ',
          [
            { value: '96', label: '96dpi' },
            { value: '150', label: '150dpi' },
            { value: '300', label: '300dpi' },
          ],
          String(dpi),
          (v) => {
            dpi = Number(v)
            void update()
          },
        ),
      ),
      el('p', { class: 'hint' }, 'PNG は文字や図がくっきり残ります。JPEG は写真の多いページで軽くなります。画面で見るなら 96〜150dpi、印刷するなら 300dpi が目安です。'),
    )
    const settings = panel('画像の作り方', about, controls, note, el('div', { class: 'working' }, bar.root, stop), row(run))
    settings.hidden = true

    root.append(
      fileDrop({
        accept: 'application/pdf,.pdf',
        title: 'PDFをここに置く',
        async onFiles([file]) {
          const mine = ++load
          const doc = await openPdfForView(await file!.arrayBuffer())
          if (mine !== load) return void doc.loadingTask.destroy()
          cancel()
          const old = source
          source = { name: file!.name, doc }
          about.textContent = `${file!.name}（${doc.numPages} ページ・${formatBytes(file!.size)}）`
          pages.value = ''
          settings.hidden = false
          void old?.doc.loadingTask.destroy()
          if (running) toast('前の PDF の処理は中止しました。')
          await update()
        },
      }),
      settings,
    )
    return () => {
      load++
      check++
      cancel()
      later.cancel()
      void source?.doc.loadingTask.destroy()
      source = undefined
    }
  },
} satisfies ToolModule
