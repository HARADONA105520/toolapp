import './style.css'
import { downloadAll, errorMessage, formatBytes } from '../../core/files'
import { writable, canvasToBlob, IMAGE_ACCEPT, type ImageMime, makeCanvas, openImage } from '../../core/image'
import type { ToolModule } from '../../core/types'
import { button, debounce, el, field, fileDrop, panel, progress, row, segmented, select, stats, toast } from '../../core/ui'
import { describeChange, fitWithin, isPointless, outputName } from './logic'

interface Item {
  file: File
  /** kept は、軽くならないので元のファイルをそのまま使うもの */
  result?: { blob: Blob; width: number; height: number; kept: boolean }
  error?: string
}

export default {
  mount(root) {
    let items: Item[] = []
    let type: ImageMime = 'image/jpeg'
    let maxSide = 1920
    let quality = 80
    let dirty = false // 設定を変えてから、作り直しが始まるまで
    let run = 0 // 設定が変わったら、古い処理の結果を捨てるための番号

    const bar = progress()
    const summary = el('div', { role: 'status' })
    const notes = el('div', { role: 'status' })
    const body = el('tbody')
    const save = button('まとめて保存', {
      kind: 'primary',
      disabled: true,
      onClick: () => downloadAll(items.flatMap((i) => (i.result ? [{ name: i.result.kept ? i.file.name : outputName(i.file.name, type), blob: i.result.blob }] : [])), '軽くした画像.zip'),
    })
    const qualityText = el('output', {}, `${quality}`)
    const qualityInput = el('input', { type: 'range', min: 30, max: 95, step: 5, value: quality })
    const qualityField = field('画質', el('div', { class: 'quality' }, qualityInput, qualityText))
    qualityInput.setAttribute('aria-label', '画質')

    const render = () => {
      result.hidden = items.length === 0
      const done = items.filter((i) => i.result)
      save.disabled = dirty || done.length === 0 || done.length + items.filter((i) => i.error).length < items.length
      const before = done.reduce((n, i) => n + i.file.size, 0)
      const after = done.reduce((n, i) => n + i.result!.blob.size, 0)
      summary.replaceChildren(
        stats([
          { label: 'もとの合計', value: formatBytes(before) },
          { label: '軽くした後', value: formatBytes(after) },
          { label: '差', value: describeChange(before, after) || '—' },
        ]),
      )
      const kept = done.filter((i) => i.result!.kept).length
      const gifs = items.filter((i) => i.file.type === 'image/gif').length
      notes.replaceChildren(
        ...(kept ? [el('p', { class: 'message' }, `${kept} 枚は、作り直すとかえって重くなるので、元のファイルをそのまま使います。撮影した日時や場所などの情報も残ります。消すときは`, el('a', { href: '#/image-exif' }, '写真の撮影情報を消す'), 'を使ってください。')] : []),
        ...(gifs ? [el('p', { class: 'message' }, '動く GIF は、最初の1コマだけの画像になります。')] : []),
      )
      body.replaceChildren(
        ...items.map((i) =>
          el(
            'tr',
            {},
            el('td', {}, i.file.name),
            el('td', { class: 'num' }, formatBytes(i.file.size)),
            el('td', { class: 'num' }, i.result ? formatBytes(i.result.blob.size) : (i.error ?? '処理中…')),
            el('td', { class: 'num' }, i.result ? (i.result.kept ? '元のまま' : describeChange(i.file.size, i.result.blob.size)) : ''),
            el('td', { class: 'num' }, i.result ? `${i.result.width} × ${i.result.height}` : ''),
          ),
        ),
      )
    }

    const convert = async () => {
      const mine = ++run
      dirty = false
      for (const i of items) {
        delete i.result
        delete i.error
      }
      render()
      for (const [n, item] of items.entries()) {
        if (mine !== run) return
        bar.set(n, items.length)
        try {
          const image = await openImage(item.file)
          try {
            const size = fitWithin(image.width, image.height, maxSide)
            const { canvas, ctx } = makeCanvas(size.width, size.height)
            if (type === 'image/jpeg') {
              // JPEG は透明を持てない。何もしないと黒くなるので白を敷く
              ctx.fillStyle = '#fff'
              ctx.fillRect(0, 0, size.width, size.height)
            }
            ctx.drawImage(image, 0, 0, size.width, size.height)
            const blob = await canvasToBlob(canvas, type, quality / 100)
            if (mine !== run) return
            const kept = isPointless({ type: item.file.type, width: image.width, height: image.height, bytes: item.file.size }, { type, ...size, bytes: blob.size })
            item.result = { blob: kept ? item.file : blob, ...size, kept }
          } finally {
            image.close()
          }
        } catch (e) {
          if (mine !== run) return
          item.error = '失敗'
          toast(`${item.file.name}：${errorMessage(e, '処理できませんでした。')}`, 'error')
        }
        render()
      }
      bar.hide()
    }
    const start = debounce(() => void convert(), 250)
    /** 設定が変わったら、前の設定で作ったものを保存できないようにしてから作り直す */
    const later = () => {
      run++
      dirty = true
      save.disabled = true
      start()
    }
    qualityInput.addEventListener('input', () => {
      quality = Number(qualityInput.value)
      qualityText.textContent = String(quality)
      later()
    })

    const result = panel(
      '結果',
      summary,
      notes,
      bar.root,
      el(
        'div',
        { class: 'table-wrap' },
        el('table', {}, el('thead', {}, el('tr', {}, ...['名前', 'もと', '軽くした後', '差', '大きさ'].map((t, i) => el('th', { class: i ? 'num' : undefined }, t)))), body),
      ),
      row(
        save,
        button('全部外す', {
          onClick: () => {
            run++
            items = []
            bar.hide()
            render()
          },
        }),
      ),
    )

    root.append(
      fileDrop({
        accept: IMAGE_ACCEPT,
        multiple: true,
        title: '画像をここに置く',
        onFiles(files) {
          items.push(...files.map((file) => ({ file })))
          return convert()
        },
      }),
      panel(
        '仕上がり',
        row(
          segmented<ImageMime>(
            '形式',
            writable([
              { value: 'image/jpeg', label: 'JPEG' },
              { value: 'image/webp', label: 'WebP' },
              { value: 'image/png', label: 'PNG' },
            ]),
            type,
            (v) => {
              type = v
              qualityField.hidden = v === 'image/png' // PNG は劣化しない形式なので画質の設定がない
              later()
            },
          ),
          field(
            '長い辺の上限',
            select(
              [
                { value: '0', label: '変えない' },
                { value: '3840', label: '3840 px（4K）' },
                { value: '1920', label: '1920 px（画面で見る）' },
                { value: '1280', label: '1280 px（メールに添える）' },
                { value: '800', label: '800 px（小さく載せる）' },
              ],
              '1920',
              (v) => {
                maxSide = Number(v)
                later()
              },
            ),
          ),
          qualityField,
        ),
      ),
      result,
    )
    render()
    return () => {
      run++
      start.cancel()
    }
  },
} satisfies ToolModule
