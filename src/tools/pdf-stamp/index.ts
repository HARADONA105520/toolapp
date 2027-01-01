import './style.css'
import type { PDFDocument } from 'pdf-lib'
import { bytesToBlob, downloadBlob, errorMessage, formatBytes, UserError } from '../../core/files'
import { makeCanvas } from '../../core/image'
import { openPdfForEdit, openPdfForView, renderPage } from '../../core/pdf'
import type { ToolModule } from '../../core/types'
import { button, checkbox, columns, debounce, el, field, fileDrop, panel, row, segmented, select, toast } from '../../core/ui'
import { inkBox, type NumberFormat, outputName, pageLabels, packText, parseStart, type Position, type Stamp, stampPdf, type TextImage } from './logic'

/** 見本の長い辺（px） */
const PREVIEW = 1100

/** 文字を細かい画像にする。PDF に日本語の書体を入れなくて済む */
async function drawText(text: string, family: string): Promise<TextImage> {
  const probe = makeCanvas(1, 1).ctx
  probe.font = `bold 100px ${family}`
  const size = Math.min(800, (3600 / Math.max(1, probe.measureText(text).width)) * 100)
  probe.font = `bold ${size}px ${family}`
  const m = probe.measureText(text)
  const pad = 4
  const { canvas, ctx } = makeCanvas(m.actualBoundingBoxLeft + m.actualBoundingBoxRight + pad * 2, m.actualBoundingBoxAscent + m.actualBoundingBoxDescent + pad * 2)
  ctx.font = probe.font
  ctx.fillText(text, m.actualBoundingBoxLeft + pad, m.actualBoundingBoxAscent + pad)
  const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height)
  const box = inkBox(data, canvas.width, canvas.height)
  return packText(ctx.getImageData(box.x, box.y, box.width, box.height).data, box.width, box.height, 0x33)
}

/** ラベルの横に今の値が出る、つまみ */
function slider(label: string, value: number, min: number, max: number, onInput: (v: number) => void): HTMLElement {
  const out = el('output', {}, `${value}%`)
  const input = el('input', { type: 'range', min, max, step: 5, value, 'aria-label': label })
  input.addEventListener('input', () => {
    out.textContent = `${input.value}%`
    onInput(Number(input.value))
  })
  const f = field(label, input)
  f.querySelector('label')!.append(' ', out)
  return f
}

export default {
  mount(root) {
    let file: File | undefined
    let doc: PDFDocument | undefined
    let count = 0
    let shown = 0 // 見本に出しているページ（0から）
    let page: { index: number; data: Uint8Array } | undefined // 見本のページだけを抜き出したもの
    let load = 0
    let run = 0 // 設定が変わったら、古い見本を捨てるための番号
    let ready = false // いまの設定で見本を作れたか
    let saving = false
    const syncSave = () => {
      save.disabled = saving || !ready
    }

    let numbers = true
    let watermark = false
    let position: Position = 'bottom-center'
    let format: NumberFormat = 'plain'
    let skipCover = false
    let slanted = true
    let opacity = 20
    let size = 70
    let drawn: { text: string; image: TextImage } | undefined // 同じ文字を何度も描かないように取っておく

    const about = el('p', { class: 'about' })
    const start = el('input', { type: 'number', min: 0, max: 99999, step: 1, value: '1' })
    const text = el('input', { type: 'text', value: '社外秘', maxlength: 40 })
    const problem = el('p', { class: 'message message-error', role: 'alert', hidden: true })
    const sample = el('div', { class: 'sample' })
    const where = el('span', { class: 'where', role: 'status' })

    /** いまの設定を読む。足りないものがあれば UserError */
    const readStamp = async (): Promise<Stamp> => {
      if (!numbers && !watermark) throw new UserError('ページ番号と透かしの、どちらかを選んでください。')
      const stamp: Stamp = { position }
      if (numbers) {
        if (skipCover && count === 1) throw new UserError('1ページしかない PDF なので、表紙を除くと番号を書くページがありません。')
        stamp.labels = pageLabels(count, { format, start: parseStart(start.value), skipCover })
      }
      if (watermark) {
        const t = text.value.trim()
        if (!t) throw new UserError('透かしの文字を入れてください。')
        const [o, s, tilt] = [opacity, size, slanted]
        const mark = drawn?.text === t ? drawn : { text: t, image: await drawText(t, getComputedStyle(root).fontFamily) }
        drawn = mark
        stamp.watermark = { image: mark.image, opacity: o / 100, size: s / 100, slanted: tilt }
      }
      return stamp
    }

    const update = async () => {
      const mine = ++run
      if (!doc) return
      numberFields.hidden = !numbers
      markFields.hidden = !watermark
      prev.disabled = shown === 0
      next.disabled = shown === count - 1
      where.textContent = `${shown + 1} / ${count}`
      try {
        const stamp = await readStamp()
        if (mine !== run) return
        if (page?.index !== shown) {
          const { PDFDocument } = await import('pdf-lib')
          const one = await PDFDocument.create()
          one.addPage((await one.copyPages(doc, [shown]))[0])
          const data = await one.save()
          if (mine !== run) return
          page = { index: shown, data }
        }
        const label = stamp.labels?.[shown] ?? null
        const view = await openPdfForView(await stampPdf(page.data, { ...stamp, labels: [label] }))
        try {
          if (mine !== run) return
          const { width, height } = (await view.getPage(1)).getViewport({ scale: 1 })
          const canvas = await renderPage(view, 1, PREVIEW / Math.max(width, height))
          if (mine !== run) return
          canvas.setAttribute('role', 'img')
          canvas.setAttribute('aria-label', `${shown + 1} ページ目の見本${label ? `（番号 ${label}）` : ''}`)
          sample.replaceChildren(canvas)
        } finally {
          void view.loadingTask.destroy()
        }
        problem.hidden = true
        ready = true
        syncSave()
      } catch (e) {
        if (mine !== run) return
        problem.textContent = errorMessage(e, '見本を作れませんでした。ファイルが壊れていないか確かめてください。')
        problem.hidden = false
        ready = false
        syncSave()
      }
    }
    const later = debounce(() => void update(), 200)
    const set = (fn: () => void) => {
      fn()
      later()
    }
    start.addEventListener('input', later)
    text.addEventListener('input', later)

    const turn = (step: number) => {
      shown += step
      void update()
      // 端まで来て押せなくなったら、反対向きのボタンへ移す
      const [same, other] = step > 0 ? [next, prev] : [prev, next]
      if (same.disabled) other.focus()
    }
    const prev = button('前のページ', { onClick: () => turn(-1) })
    const next = button('次のページ', { onClick: () => turn(1) })
    const save = button('書き込んで保存', {
      kind: 'primary',
      disabled: true,
      onClick: async () => {
        const f = file!
        const name = outputName(f.name, numbers, watermark)
        saving = true
        try {
          // 保存の途中で別の PDF や設定に変えても混ざらないよう、書き込む内容を先に決める
          const stamp = await readStamp()
          const bytes = await stampPdf(await f.arrayBuffer(), stamp)
          downloadBlob(bytesToBlob(bytes, 'application/pdf'), name)
          toast(`${name} を保存しました（${formatBytes(bytes.length)}）。`)
        } finally {
          saving = false
          setTimeout(syncSave) // ボタンの部品が押せる状態に戻したあとで、いまの設定に合わせる
        }
      },
    })

    const numberFields = el(
      'div',
      { class: 'fields' },
      row(
        field(
          '位置',
          select<Position>(
            [
              { value: 'bottom-center', label: '下の中央' },
              { value: 'bottom-right', label: '下の右' },
              { value: 'bottom-left', label: '下の左' },
              { value: 'top-center', label: '上の中央' },
              { value: 'top-right', label: '上の右' },
              { value: 'top-left', label: '上の左' },
            ],
            position,
            (v) => set(() => (position = v)),
          ),
        ),
        field('開始番号', start),
      ),
      segmented<NumberFormat>(
        '書き方',
        [
          { value: 'plain', label: '1' },
          { value: 'total', label: '1 / 10' },
          { value: 'dash', label: '- 1 -' },
        ],
        format,
        (v) => set(() => (format = v)),
      ),
      checkbox('表紙（1ページ目）には書かない', skipCover, (v) => set(() => (skipCover = v))),
      el('p', { class: 'hint' }, '表紙を除くと、2ページ目が開始番号になります。「1 / 10」の右側は、最後のページの番号です。'),
    )
    const markFields = el(
      'div',
      { class: 'fields' },
      field('文字', text),
      segmented(
        '傾き',
        [
          { value: 'slant', label: '斜め' },
          { value: 'flat', label: '横' },
        ],
        'slant',
        (v) => set(() => (slanted = v === 'slant')),
      ),
      slider('濃さ', opacity, 5, 100, (v) => set(() => (opacity = v))),
      slider('大きさ', size, 20, 100, (v) => set(() => (size = v))),
    )
    const work = columns(
      panel('書き込むもの', about, checkbox('ページ番号を入れる', numbers, (v) => set(() => (numbers = v))), numberFields, checkbox('透かしを入れる', watermark, (v) => set(() => (watermark = v))), markFields),
      panel('見本', problem, sample, el('div', { class: 'pager' }, prev, where, next)),
      panel('保存', row(save), el('p', { class: 'hint' }, '電子署名の付いた PDF は、書き込むと署名が無効になります。')),
    )
    work.hidden = true

    root.append(
      fileDrop({
        accept: 'application/pdf,.pdf',
        title: 'PDFをここに置く',
        async onFiles([picked]) {
          const mine = ++load
          const opened = await openPdfForEdit(await picked!.arrayBuffer())
          if (mine !== load) return
          const pages = opened.getPageCount()
          if (pages === 0) throw new UserError('ページのない PDF です。')
          file = picked
          doc = opened
          count = pages
          shown = 0
          page = undefined
          sample.replaceChildren()
          about.textContent = `${picked!.name}（${count} ページ・${formatBytes(picked!.size)}）`
          work.hidden = false
          await update()
        },
      }),
      work,
    )
    return () => {
      load++
      run++
      later.cancel()
      doc = undefined
    }
  },
} satisfies ToolModule
