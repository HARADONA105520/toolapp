import { bytesToBlob, downloadBlob, errorMessage, formatBytes } from '../../core/files'
import { openSource } from '../../core/pdf-copy'
import type { ToolModule } from '../../core/types'
import { button, el, field, fileDrop, fileList, panel, progress, row, toast } from '../../core/ui'
import { mergePdfs, outputName } from './logic'

interface Item {
  file: File
  pages: number
}

export default {
  mount(root) {
    let left = false // 道具を離れたあとに、保存や知らせが出ないようにする
    let waiting = 0 // 読み込み中のファイルの数
    const items: Item[] = []
    const name = el('input', { type: 'text', value: '結合.pdf' })
    const bar = progress()
    const total = el('p', { class: 'hint' })
    const run = button('つなげて保存', {
      kind: 'primary',
      disabled: true,
      onClick: async () => {
        // 処理中に一覧や名前が変わっても、押したときの内容で作る
        const chosen = [...items]
        const fileName = outputName(name.value)
        bar.set(0, chosen.length)
        try {
          const inputs = await Promise.all(chosen.map(async (i) => ({ name: i.file.name, data: await i.file.arrayBuffer() })))
          const bytes = await mergePdfs(inputs, (done) => bar.set(done, chosen.length))
          if (left) return
          downloadBlob(bytesToBlob(bytes, 'application/pdf'), fileName)
          toast(`${chosen.length} 個をつなげました（${formatBytes(bytes.length)}）。`)
        } catch (e) {
          if (!left) throw e
        } finally {
          bar.hide()
        }
      },
    })
    const update = () => {
      settings.hidden = items.length === 0 && waiting === 0
      run.disabled = waiting > 0 || items.length < 2
      const pages = items.reduce((n, i) => n + i.pages, 0)
      total.textContent = waiting > 0 ? 'PDF を読み込んでいます…' : items.length < 2 ? 'もう1つ以上加えると、つなげられます。' : `合計 ${pages} ページになります。`
    }
    const list = fileList({ items, name: (i) => i.file.name, detail: (i) => `${i.pages} ページ・${formatBytes(i.file.size)}`, sortable: true, onChange: update })
    const settings = panel(
      'つなげる順番',
      list.root,
      total,
      row(field('保存する名前', name), run),
      bar.root,
      el('p', { class: 'hint' }, 'しおり、文書のタイトルなどの情報、フォームに書き込む機能は引き継ぎません。'),
    )

    root.append(
      fileDrop({
        accept: 'application/pdf,.pdf',
        multiple: true,
        title: 'PDFをここに置く',
        hint: 'まとめて選べます。順番はあとから変えられます',
        async onFiles(files) {
          waiting += files.length
          update()
          for (const file of files) {
            try {
              const doc = await openSource(await file.arrayBuffer())
              if (left) return
              items.push({ file, pages: doc.getPageCount() })
            } catch (e) {
              if (left) return
              toast(`${file.name}：${errorMessage(e, '読めませんでした。')}`, 'error')
            }
            waiting--
            list.render()
            update()
          }
        },
      }),
      settings,
    )
    update()
    return () => {
      left = true
    }
  },
} satisfies ToolModule
