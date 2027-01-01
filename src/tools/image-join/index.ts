import './style.css'
import { downloadBlob, errorMessage, formatBytes } from '../../core/files'
import { writable, canvasToBlob, IMAGE_ACCEPT, type ImageMime, makeCanvas, openImage } from '../../core/image'
import type { ToolModule } from '../../core/types'
import { button, checkbox, debounce, el, field, fileDrop, fileList, panel, progress, row, segmented, select, toast } from '../../core/ui'
import { type Direction, layout, type Layout, maxSideOf, type Options, outputName, readNumber, type Size, type Sizing } from './logic'

interface Item {
  file: File
  size: Size
  /** 画面の見本に使う縮めた画像。もとの画像は保存のときに開き直す（何十枚も開いたままにするとメモリが足りなくなる） */
  thumb: ImageBitmap
}

const THUMB_SIDE = 800
const PREVIEW_PIXELS = 3_000_000
const PREVIEW_SIDE = 8000

const sizingLabels: Record<Direction, { value: Sizing; label: string }[]> = {
  column: [
    { value: 'small', label: '一番狭い画像の幅にそろえる' },
    { value: 'large', label: '一番広い画像の幅にそろえる' },
    { value: 'none', label: 'そろえない（中央に置く）' },
  ],
  row: [
    { value: 'small', label: '一番低い画像の高さにそろえる' },
    { value: 'large', label: '一番高い画像の高さにそろえる' },
    { value: 'none', label: 'そろえない（中央に置く）' },
  ],
  grid: [
    { value: 'small', label: '小さい画像に合わせたマスに収める' },
    { value: 'large', label: '大きい画像に合わせたマスに収める' },
    { value: 'none', label: 'そろえない（マスの中央に置く）' },
  ],
}

async function shrink(image: ImageBitmap): Promise<ImageBitmap> {
  const k = Math.min(1, THUMB_SIDE / Math.max(image.width, image.height))
  const { canvas, ctx } = makeCanvas(image.width * k, image.height * k)
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height)
  return createImageBitmap(canvas)
}

export default {
  mount(root) {
    const items: Item[] = []
    const options: Options = { direction: 'column', sizing: 'small', columns: 2, gap: 0, outer: false, cover: false }
    let color = '#ffffff'
    let clear = false
    let type: ImageMime = 'image/jpeg'
    let gone = false
    let batch = 0 // 「全部外す」を押したら、読み込みの途中だった分を捨てるための番号
    let queue: Promise<void> = Promise.resolve() // 続けて加えたとき、渡した順に並ぶよう1組ずつ読む

    const plan = (): Layout => layout(items.map((i) => i.size), options, maxSideOf(type))
    const background = () => (clear && type !== 'image/jpeg' ? null : color)

    // ---- 見本 ----
    const frame = el('div', { class: 'join-preview', tabindex: '0', role: 'group', 'aria-label': '仕上がりの見本' })
    const status = el('p', { role: 'status' })
    const update = () => {
      const alive = new Set(items.map((i) => i.thumb))
      for (const t of thumbs) if (!alive.has(t)) (t.close(), thumbs.delete(t))
      settings.hidden = items.length === 0
      result.hidden = items.length < 2
      more.hidden = items.length !== 1
      if (items.length < 2) return
      const planned = plan()
      const k = Math.min(1, Math.sqrt(PREVIEW_PIXELS / (planned.width * planned.height)), PREVIEW_SIDE / Math.max(planned.width, planned.height))
      const { canvas, ctx } = makeCanvas(planned.width * k, planned.height * k)
      const fill = background()
      if (fill) {
        ctx.fillStyle = fill
        ctx.fillRect(0, 0, canvas.width, canvas.height)
      }
      ctx.scale(canvas.width / planned.width, canvas.height / planned.height)
      for (const [i, { from, to }] of planned.items.entries()) {
        const { thumb, size } = items[i]!
        const [kx, ky] = [thumb.width / size.w, thumb.height / size.h]
        ctx.drawImage(thumb, from.x * kx, from.y * ky, from.w * kx, from.h * ky, to.x, to.y, to.w, to.h)
      }
      canvas.className = 'checker'
      canvas.setAttribute('role', 'img')
      canvas.setAttribute('aria-label', `${items.length} 枚を並べた見本`)
      frame.classList.toggle('is-tall', planned.height > planned.width * 3)
      frame.classList.toggle('is-wide', planned.width > planned.height * 5)
      frame.replaceChildren(canvas)
      status.textContent = `${items.length} 枚を並べて、${planned.width} × ${planned.height} px で保存します。`
      shrunk.hidden = planned.scale === 1
      shrunk.textContent = `そのままだと1枚の画像に作れる大きさを超えるので、全体を ${Math.max(1, Math.round(planned.scale * 100))}% に縮めます。`
    }
    const later = debounce(update, 150)
    const thumbs = new Set<ImageBitmap>()

    // ---- 設定 ----
    const list = fileList({ items, name: (i) => i.file.name, detail: (i) => `${i.size.w} × ${i.size.h}`, sortable: true, onChange: update })
    const loadBar = progress()
    const more = el('p', { class: 'message' }, 'もう1枚以上加えると、並べられます。')

    const numberInput = (value: number, min: number, max: number, set: (n: number) => void) => {
      const input = el('input', { type: 'number', inputmode: 'numeric', min, max, step: 1, value: String(value) })
      let current = value
      input.addEventListener('input', () => {
        set((current = readNumber(input.value, min, max, current)))
        later()
      })
      // 打ち終わったら、実際に使っている値を見せる
      input.addEventListener('change', () => (input.value = String(current)))
      return input
    }
    const columnsField = field('列の数', numberInput(options.columns, 1, 20, (n) => (options.columns = n)))
    const coverCheck = checkbox('マスいっぱいに広げ、はみ出す端を切る', options.cover, (v) => {
      options.cover = v
      update()
    })
    // 「そろえない」と「マスいっぱいに広げる」は両立しない
    const syncCover = () => (coverCheck.hidden = options.direction !== 'grid' || options.sizing === 'none')
    const sizingSelect = select<Sizing>(sizingLabels.column, options.sizing, (v) => {
      options.sizing = v
      syncCover()
      update()
    })
    const sizingField = field('大きさのそろえ方', sizingSelect)
    const setDirection = (d: Direction) => {
      options.direction = d
      sizingSelect.replaceChildren(...sizingLabels[d].map((o) => el('option', { value: o.value }, o.label)))
      sizingSelect.value = options.sizing
      columnsField.hidden = d !== 'grid'
      syncCover()
      update()
    }

    const colorInput = el('input', {
      type: 'color',
      value: color,
      on: {
        input: (e: Event) => {
          color = (e.target as HTMLInputElement).value
          later()
        },
      },
    })
    const colorField = field('背景の色', colorInput)
    const clearCheck = checkbox('背景を透明にする', clear, (v) => {
      clear = v
      colorInput.disabled = v
      update()
    })
    const setType = (v: ImageMime) => {
      type = v
      // JPEG は透明を持てない
      clearCheck.hidden = v === 'image/jpeg'
      colorInput.disabled = clear && v !== 'image/jpeg'
      update()
    }

    const name = el('input', { type: 'text', value: '並べた画像' })
    const bar = progress()
    const save = button('並べて保存', {
      kind: 'primary',
      onClick: async () => {
        const [work, target, as, fill, fileName] = [[...items], plan(), type, background(), outputName(name.value, type)]
        const { canvas, ctx } = makeCanvas(target.width, target.height)
        if (fill) {
          ctx.fillStyle = fill
          ctx.fillRect(0, 0, target.width, target.height)
        }
        try {
          for (const [i, { from, to }] of target.items.entries()) {
            bar.set(i, work.length)
            const image = await openImage(work[i]!.file)
            try {
              if (gone) return
              ctx.drawImage(image, from.x, from.y, from.w, from.h, to.x, to.y, to.w, to.h)
            } finally {
              image.close()
            }
          }
          const blob = await canvasToBlob(canvas, as, 0.92)
          if (gone) return
          downloadBlob(blob, fileName)
          toast(`${target.width} × ${target.height} px で保存しました（${formatBytes(blob.size)}）。`)
        } finally {
          bar.hide()
        }
      },
    })

    const settings = panel(
      '並べる順番',
      list.root,
      more,
      row(
        button('全部外す', {
          onClick: () => {
            batch++
            items.length = 0
            list.render()
            update()
          },
        }),
      ),
    )
    const shrunk = el('p', { class: 'message', hidden: true })
    const result = panel(
      '並べ方',
      row(
        segmented<Direction>(
          '並べる向き',
          [
            { value: 'column', label: '縦' },
            { value: 'row', label: '横' },
            { value: 'grid', label: '格子' },
          ],
          options.direction,
          setDirection,
        ),
        columnsField,
        sizingField,
      ),
      coverCheck,
      row(
        field('間隔（px）', numberInput(options.gap, 0, 1000, (n) => (options.gap = n))),
        checkbox('まわりにも間隔をあける', options.outer, (v) => {
          options.outer = v
          update()
        }),
        colorField,
        clearCheck,
      ),
      frame,
      status,
      shrunk,
      row(
        field(
          '形式',
          select<ImageMime>(
            writable([
              { value: 'image/jpeg', label: 'JPEG（写真向き）' },
              { value: 'image/png', label: 'PNG（画面や図向き）' },
              { value: 'image/webp', label: 'WebP' },
            ]),
            type,
            setType,
          ),
        ),
        field('保存する名前', name),
        save,
      ),
      bar.root,
    )

    const load = async (files: File[], mine: number) => {
      const stale = () => gone || mine !== batch
      try {
        for (const [i, file] of files.entries()) {
          if (stale()) return
          loadBar.set(i, files.length, `${files.length} 枚のうち ${i} 枚を読みました`)
          try {
            const image = await openImage(file)
            try {
              const thumb = await shrink(image)
              if (stale()) return thumb.close()
              thumbs.add(thumb)
              items.push({ file, size: { w: image.width, h: image.height }, thumb })
            } finally {
              image.close()
            }
          } catch (e) {
            if (stale()) return
            toast(`${file.name}：${errorMessage(e, '読めませんでした。')}`, 'error')
          }
        }
        list.render()
        update()
      } finally {
        loadBar.hide()
      }
    }

    root.append(
      fileDrop({
        accept: IMAGE_ACCEPT,
        multiple: true,
        title: '画像をここに置く',
        hint: 'まとめて選べます。順番はあとから変えられます',
        onFiles(files) {
          const mine = batch
          const job = queue.then(() => load(files, mine))
          queue = job.catch(() => {})
          return job
        },
      }),
      loadBar.root,
      settings,
      result,
    )
    setType(type)
    setDirection(options.direction)
    return () => {
      gone = true
      later.cancel()
      for (const t of thumbs) t.close()
    }
  },
} satisfies ToolModule
