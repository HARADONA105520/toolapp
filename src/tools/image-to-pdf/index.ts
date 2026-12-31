import './style.css'
import { bytesToBlob, downloadBlob, errorMessage, formatBytes, UserError } from '../../core/files'
import { canvasToBlob, IMAGE_ACCEPT, makeCanvas, openImage } from '../../core/image'
import type { ToolModule } from '../../core/types'
import { button, el, field, fileDrop, fileList, panel, progress, row, segmented, select, toast } from '../../core/ui'
import { readJpeg } from './jpeg'
import { buildPdf, type Direction, isLossySource, layout, type PageOptions, type Paper, packPixels, type Picture } from './logic'

interface Item {
  file: File
  /** 正しい向きで見たときの大きさ */
  width: number
  height: number
  thumb: HTMLCanvasElement
}

const THUMB = 240

async function readItem(file: File): Promise<Item> {
  const image = await openImage(file)
  try {
    const { width, height } = image
    const k = Math.min(1, THUMB / Math.max(width, height))
    const { canvas, ctx } = makeCanvas(width * k, height * k)
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height)
    return { file, width, height, thumb: canvas }
  } finally {
    image.close()
  }
}

/** PDF に入れる形にする。JPEG は再圧縮せず、ほかは白い紙に描いてから変える */
async function readPicture(file: File): Promise<Picture> {
  const jpeg = readJpeg(new Uint8Array(await file.arrayBuffer()))
  if (jpeg) return jpeg
  const image = await openImage(file)
  const { canvas, ctx } = makeCanvas(image.width, image.height)
  try {
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.drawImage(image, 0, 0)
    image.close()
    if (isLossySource(file)) return readJpeg(new Uint8Array(await (await canvasToBlob(canvas, 'image/jpeg', 0.92)).arrayBuffer()))!
    return await packPixels(canvas.width, canvas.height, (y, rows) => ctx.getImageData(0, y, canvas.width, rows).data)
  } finally {
    canvas.width = canvas.height = 0
  }
}

export default {
  mount(root) {
    const items: Item[] = []
    const options: PageOptions = { paper: 'fit', direction: 'auto', margin: 0 }
    let alive = true
    let waiting = 0 // まだ読み込んでいない画像の数
    let saving = false
    let queue: Promise<void> = Promise.resolve() // 続けて入れた画像を、入れた順に読むための列

    const total = el('p', { class: 'hint', role: 'status' })
    const loading = el('p', { class: 'message', role: 'status' })
    const sheets = el('ol', { class: 'sheets', 'aria-label': 'できあがりの見本' })
    const name = el('input', { type: 'text', value: '画像.pdf' })
    const bar = progress()

    const drawSheets = () => {
      sheets.replaceChildren(
        ...items.map((item, i) => {
          const { page, box } = layout(item, options)
          const pct = (v: number, all: number) => `${(v / all) * 100}%`
          const long = Math.max(page.width, page.height)
          item.thumb.setAttribute('role', 'img')
          item.thumb.setAttribute('aria-label', item.file.name)
          item.thumb.style.cssText = `left:${pct(box.x, page.width)};top:${pct(page.height - box.y - box.height, page.height)};width:${pct(box.width, page.width)};height:${pct(box.height, page.height)}`
          return el('li', {}, el('div', { class: 'stand' }, el('div', { class: 'sheet', style: `width:${pct(page.width, long)};aspect-ratio:${page.width} / ${page.height}` }, item.thumb)), el('span', {}, `${i + 1}`))
        }),
      )
    }
    /** 読み込みが終わるまでは、一部だけの PDF ができないように保存を止める */
    const syncRun = () => {
      run.disabled = saving || waiting > 0
      loading.hidden = waiting === 0
      loading.textContent = `画像を読み込んでいます（残り ${waiting} 枚）…`
    }
    const update = () => {
      settings.hidden = items.length === 0
      syncRun()
      total.textContent = `${items.length} ページの PDF になります。`
      direction.hidden = options.paper === 'fit'
      drawSheets()
    }

    const run = button('PDFにして保存', {
      kind: 'primary',
      onClick: async () => {
        const files = items.map((i) => i.file)
        controls.disabled = true
        saving = true
        bar.set(0, files.length)
        try {
          const load = async (i: number) => {
            if (!alive) throw new UserError('中止しました。')
            try {
              return await readPicture(files[i]!)
            } catch (e) {
              throw new UserError(`${files[i]!.name}：${errorMessage(e, '読めませんでした。')}`)
            }
          }
          const bytes = await buildPdf(files.length, load, { ...options }, (done) => bar.set(done, files.length))
          if (!alive) return
          downloadBlob(bytesToBlob(bytes, 'application/pdf'), `${pdfName()}.pdf`)
          toast(`${files.length} ページの PDF を保存しました（${formatBytes(bytes.length)}）。`)
        } catch (e) {
          if (alive) throw e
        } finally {
          controls.disabled = false
          bar.hide()
          saving = false
          setTimeout(syncRun) // ボタンの部品が押せる状態に戻したあとで、読み込み中なら止め直す
        }
      },
    })
    const pdfName = () => {
      const text = name.value.trim()
      return text.replace(/\.pdf$/i, '') || '画像'
    }

    const direction = segmented<Direction>(
      '向き',
      [
        { value: 'auto', label: '画像に合わせる' },
        { value: 'portrait', label: '縦' },
        { value: 'landscape', label: '横' },
      ],
      options.direction,
      (v) => {
        options.direction = v
        update()
      },
    )
    const list = fileList({
      items,
      name: (i) => i.file.name,
      detail: (i) => `${i.width} × ${i.height}・${formatBytes(i.file.size)}`,
      sortable: true,
      onChange: update,
    })
    const controls = el(
      'fieldset',
      { class: 'plain' },
      panel('ページの順番', list.root, total),
      panel(
        '用紙',
        row(
          field(
            '大きさ',
            select<Paper>(
              [
                { value: 'fit', label: '画像の大きさに合わせる' },
                { value: 'a4', label: 'A4' },
                { value: 'a3', label: 'A3' },
                { value: 'b5', label: 'B5' },
                { value: 'letter', label: 'レター' },
              ],
              options.paper,
              (v) => {
                options.paper = v
                update()
              },
            ),
          ),
          direction,
          segmented(
            '余白',
            [
              { value: '0', label: 'なし' },
              { value: '10', label: '10 mm' },
              { value: '20', label: '20 mm' },
            ],
            String(options.margin),
            (v) => {
              options.margin = Number(v)
              update()
            },
          ),
        ),
        sheets,
      ),
    )
    const settings = el(
      'div',
      { class: 'steps' },
      controls,
      panel(
        '保存',
        row(field('保存する名前', name), run),
        bar.root,
        el('p', { class: 'hint' }, 'JPEG は画質を落とさずそのまま入れ、撮影場所などの付加情報は除きます。PNG などは劣化なしで、WebP と AVIF は高い画質の JPEG に変えて入れます。透明なところは白になります。'),
      ),
    )

    let drawn = 0 // 最後に一覧を作り直した時刻
    const readAll = async (files: File[]) => {
      for (const file of files) {
        if (!alive) return
        try {
          const item = await readItem(file)
          if (!alive) return
          items.push(item)
        } catch (e) {
          if (!alive) return
          toast(`${file.name}：${errorMessage(e, '読めませんでした。')}`, 'error')
        }
        waiting--
        // 1枚ごとに全部を作り直すと、枚数が多いときに何倍も遅くなる
        if (waiting === 0 || performance.now() - drawn > 500) {
          list.render()
          update()
          drawn = performance.now()
        } else syncRun()
      }
    }

    root.append(
      fileDrop({
        accept: IMAGE_ACCEPT,
        multiple: true,
        title: '画像をここに置く',
        hint: 'まとめて選べます。順番はあとから変えられます',
        onFiles(files) {
          waiting += files.length
          syncRun()
          return (queue = queue.then(() => readAll(files)))
        },
      }),
      loading,
      settings,
    )
    update()
    return () => {
      alive = false
    }
  },
} satisfies ToolModule
