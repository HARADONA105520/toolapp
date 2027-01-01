import './style.css'
import { downloadBlob, formatBytes } from '../../core/files'
import { defaultType, writable, canvasToBlob, IMAGE_ACCEPT, type ImageMime, makeCanvas, openImage } from '../../core/image'
import type { ToolModule } from '../../core/types'
import { button, el, field, fileDrop, panel, row, segmented, select, toast } from '../../core/ui'
import {
  centerRect,
  coarsen,
  gridFor,
  isTall,
  keyStep,
  type Kind,
  kindLabel,
  KINDS,
  type Mark,
  moveRect,
  outputName,
  paintOrder,
  previewScale,
  type Rect,
  rectFromPoints,
  resizeRect,
  scaleRect,
  type Size,
} from './logic'

const CORNERS: [number, number][] = [[-1, -1], [1, -1], [1, 1], [-1, 1]]
const ARROWS: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }

/** 画像を描き、その上から隠す。canvas の画素そのものを置き換えるので、下の画素は残らない */
function paint(ctx: CanvasRenderingContext2D, image: ImageBitmap, size: Size, marks: readonly Mark[]): void {
  const to = { w: ctx.canvas.width, h: ctx.canvas.height }
  ctx.clearRect(0, 0, to.w, to.h)
  ctx.drawImage(image, 0, 0, to.w, to.h)
  for (const m of paintOrder(marks)) {
    const r = scaleRect(m.rect, size, to)
    if (m.kind === 'fill') {
      ctx.fillStyle = '#000'
      ctx.fillRect(r.x, r.y, r.w, r.h)
    } else {
      const pixels = ctx.getImageData(r.x, r.y, r.w, r.h)
      const { cols, rows } = gridFor(m.rect, size)
      coarsen(pixels.data, r.w, r.h, cols, rows, m.kind === 'blur')
      ctx.putImageData(pixels, r.x, r.y)
    }
  }
}

interface Drag {
  pointer: number
  id: number
  x: number
  y: number
  start: Rect
  /** 動かす角。null なら全体を動かす */
  corner: [number, number] | null
  /** 新しく囲んでいる途中か */
  fresh: boolean
  before: Mark[]
}

export default {
  mount(root) {
    let file: File | undefined
    let image: ImageBitmap | undefined
    let size: Size = { w: 1, h: 1 }
    let preview: CanvasRenderingContext2D | undefined
    let marks: Mark[] = []
    let history: Mark[][] = []
    let nudged = 0 // 矢印キーで続けて動かしている囲み。1回の「元に戻す」でまとめて戻す
    let nextMark = 1
    let kind: Kind = 'fill'
    let type: ImageMime = 'image/png'
    let drag: Drag | undefined
    let opening = 0 // 続けて開いたとき、古いほうの結果を捨てるための番号
    let frame = 0
    let saving = false

    const layer = el('div', { class: 'redact-layer' })
    const stage = el('div', { class: 'redact-stage' }, layer)
    const area = el('div', { class: 'redact-area' }, stage)
    const tallHint = el('p', { class: 'hint', hidden: true }, '縦に長い画像なので、上の枠の中をスクロールして見てください。指では、画像の横の余白を動かします。')
    const list = el('ol', { class: 'file-list', 'aria-label': '隠す場所の一覧' })
    const status = el('p', { role: 'status' })
    const boxes = new Map<number, HTMLElement>()

    // ---- 表示 ----
    const draw = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        if (preview && image) paint(preview, image, size, marks)
      })
    }

    const placeBoxes = () => {
      for (const [id, node] of boxes) {
        if (marks.some((m) => m.id === id)) continue
        node.remove()
        boxes.delete(id)
      }
      for (const [i, m] of marks.entries()) {
        let node = boxes.get(m.id)
        if (!node) {
          node = el(
            'div',
            { class: 'redact-box', tabindex: '0', role: 'application', 'aria-describedby': 'redact-keys', dataset: { id: String(m.id) }, on: { keydown: (e: Event) => onBoxKey(e as KeyboardEvent, m.id), blur: () => (nudged = 0) } },
            el('span', { class: 'redact-no', 'aria-hidden': 'true' }),
            ...CORNERS.map(([x, y], n) => el('span', { class: `redact-handle ${x < 0 ? 'is-left' : 'is-right'} ${y < 0 ? 'is-top' : 'is-bottom'}`, dataset: { corner: String(n) } })),
          )
          boxes.set(m.id, node)
          layer.append(node)
        }
        node.setAttribute('aria-label', `隠す場所 ${i + 1}（${kindLabel(m.kind)}）`)
        node.firstElementChild!.textContent = String(i + 1)
        Object.assign(node.style, {
          left: `${(m.rect.x / size.w) * 100}%`,
          top: `${(m.rect.y / size.h) * 100}%`,
          width: `${(m.rect.w / size.w) * 100}%`,
          height: `${(m.rect.h / size.h) * 100}%`,
        })
      }
    }

    const renderList = () => {
      // 作り直しても、キーボードで操作している場所を見失わないようにする
      const active = document.activeElement
      const key = active instanceof HTMLElement && list.contains(active) ? active.dataset.key : undefined
      const index = key ? [...list.children].findIndex((li) => li.contains(active)) : -1
      list.hidden = marks.length === 0
      list.replaceChildren(
        ...marks.map((m, i) => {
          const choose = select(KINDS, m.kind, (v) => change(marks.map((x) => (x.id === m.id ? { ...x, kind: v } : x))))
          choose.setAttribute('aria-label', `${i + 1} の隠し方`)
          choose.dataset.key = 'kind'
          const remove = button('×', { kind: 'quiet', label: `隠す場所 ${i + 1} を消す`, onClick: () => change(marks.filter((x) => x.id !== m.id)) })
          remove.dataset.key = 'remove'
          return el('li', {}, el('span', { class: 'redact-row-no' }, String(i + 1)), choose, el('span', { class: 'file-detail' }, `${m.rect.w} × ${m.rect.h}`), el('span', { class: 'file-actions' }, remove))
        }),
      )
      if (key) (list.children[Math.min(index, marks.length - 1)]?.querySelector<HTMLElement>(`[data-key=${key}]`) ?? add).focus()
    }

    const render = () => {
      placeBoxes()
      renderList()
      draw()
      undo.disabled = history.length === 0
      clear.disabled = marks.length === 0
      save.disabled = saving || marks.length === 0
      status.textContent = marks.length === 0 ? '隠したい所を、画像の上で引いて囲んでください。' : `${marks.length} か所を隠して、${size.w} × ${size.h} px で保存します。`
    }

    const change = (next: Mark[], before = marks) => {
      history.push(before)
      marks = next
      nudged = 0
      render()
    }
    const back = () => {
      const last = history.pop()
      if (!last) return
      const active = document.activeElement
      const lost = active instanceof HTMLElement && layer.contains(active) && !last.some((m) => String(m.id) === active.dataset.id)
      marks = last
      nudged = 0
      render()
      if (lost || undo.disabled) add.focus({ preventScroll: true })
    }
    const setRect = (id: number, rect: Rect) => {
      marks = marks.map((m) => (m.id === id ? { ...m, rect } : m))
    }

    // ---- キーボード ----
    const onBoxKey = (e: KeyboardEvent, id: number) => {
      const mark = marks.find((m) => m.id === id)
      if (!mark || drag || e.altKey || e.metaKey) return
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault()
        const index = marks.indexOf(mark)
        change(marks.filter((m) => m !== mark))
        const near = marks[Math.min(index, marks.length - 1)]
        ;(near ? boxes.get(near.id)! : add).focus({ preventScroll: true })
        return
      }
      const dir = ARROWS[e.key]
      if (!dir) return
      e.preventDefault()
      const step = keyStep(size, e.ctrlKey)
      const [dx, dy] = [dir[0] * step, dir[1] * step]
      const old = mark.rect
      const next = e.shiftKey ? resizeRect(old, dx ? 1 : 0, dy ? 1 : 0, dx, dy, size) : moveRect(old, dx, dy, size)
      // 端に着いていて何も変わらないときは、「元に戻す」が空振りしないよう記録しない
      if (next.x === old.x && next.y === old.y && next.w === old.w && next.h === old.h) return
      if (nudged !== id) history.push(marks)
      setRect(id, next)
      render()
      nudged = id
      if (isTall(size)) boxes.get(id)?.scrollIntoView({ block: 'nearest' })
    }
    const onUndoKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== 'z' || !(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || drag) return
      if (e.target instanceof HTMLElement && e.target.closest('input:not([type=radio]), textarea')) return
      if (history.length === 0) return
      e.preventDefault()
      back()
    }
    document.addEventListener('keydown', onUndoKey)

    // ---- ポインター（マウス・指・ペン） ----
    const pointAt = (e: PointerEvent) => {
      const b = stage.getBoundingClientRect()
      return { x: ((e.clientX - b.left) / b.width) * size.w, y: ((e.clientY - b.top) / b.height) * size.h, perPx: size.w / b.width }
    }
    stage.addEventListener('pointerdown', (e) => {
      if (drag || !image || e.button !== 0) return
      e.preventDefault()
      stage.setPointerCapture(e.pointerId)
      const p = pointAt(e)
      const target = e.target as HTMLElement
      const box = target.closest<HTMLElement>('.redact-box')
      const mark = box && marks.find((m) => String(m.id) === box.dataset.id)
      if (mark) {
        const corner = target.dataset.corner ? CORNERS[Number(target.dataset.corner)]! : null
        drag = { pointer: e.pointerId, id: mark.id, x: p.x, y: p.y, start: mark.rect, corner, fresh: false, before: marks }
        box.focus({ preventScroll: true })
      } else {
        drag = { pointer: e.pointerId, id: nextMark++, x: p.x, y: p.y, start: rectFromPoints(p.x, p.y, p.x, p.y, size), corner: null, fresh: true, before: marks }
      }
      nudged = 0
    })
    stage.addEventListener('pointermove', (e) => {
      if (!drag || e.pointerId !== drag.pointer) return
      const { id, start, corner, fresh, before } = drag
      const p = pointAt(e)
      const dx = p.x - drag.x
      const dy = p.y - drag.y
      if (fresh) {
        // 押しただけで小さな囲みができないよう、少し引くまでは待つ
        if (marks === before && Math.hypot(dx, dy) < 5 * p.perPx) return
        const rect = rectFromPoints(drag.x, drag.y, p.x, p.y, size)
        marks = [...before, { id, kind, rect }]
      } else setRect(id, corner ? resizeRect(start, corner[0], corner[1], dx, dy, size) : moveRect(start, dx, dy, size))
      placeBoxes()
      draw()
    })
    const finish = (e: PointerEvent, keep: boolean) => {
      if (!drag || e.pointerId !== drag.pointer) return
      const { id, before, start, fresh } = drag
      drag = undefined
      const now = marks.find((m) => m.id === id)?.rect
      const moved = now && (fresh || now.x !== start.x || now.y !== start.y || now.w !== start.w || now.h !== start.h)
      if (keep && moved) change(marks, before)
      else {
        marks = before
        render()
      }
      if (keep) boxes.get(id)?.focus({ preventScroll: true })
    }
    stage.addEventListener('pointerup', (e) => finish(e, true))
    stage.addEventListener('pointercancel', (e) => finish(e, false))

    // ---- 操作 ----
    const add = button('中央に囲みを足す', {
      onClick: () => {
        const id = nextMark++
        change([...marks, { id, kind, rect: centerRect(size) }])
        const box = boxes.get(id)!
        box.focus({ preventScroll: true })
        if (isTall(size)) box.scrollIntoView({ block: 'nearest' })
      },
    })
    const undo = button('元に戻す', { onClick: back })
    const clear = button('すべて消す', {
      onClick: () => {
        change([])
        add.focus({ preventScroll: true })
      },
    })
    const typeSelect = select<ImageMime>(
      writable([
        { value: 'image/jpeg', label: 'JPEG' },
        { value: 'image/png', label: 'PNG' },
        { value: 'image/webp', label: 'WebP' },
      ]),
      type,
      (v) => (type = v),
    )
    const save = button('隠して保存', {
      kind: 'primary',
      onClick: async () => {
        if (!image || !file || marks.length === 0) return
        const name = outputName(file.name, type)
        const as = type
        saving = true
        try {
          const { canvas, ctx } = makeCanvas(size.w, size.h)
          paint(ctx, image, size, marks)
          if (as === 'image/jpeg') {
            // JPEG は透明を持てない。何もしないと黒くなるので、描いた絵の後ろに白を敷く
            ctx.globalCompositeOperation = 'destination-over'
            ctx.fillStyle = '#fff'
            ctx.fillRect(0, 0, size.w, size.h)
          }
          const blob = await canvasToBlob(canvas, as, 0.92)
          downloadBlob(blob, name)
          toast(`${canvas.width} × ${canvas.height} px で保存しました（${formatBytes(blob.size)}）。`)
        } finally {
          saving = false
          // 部品の button() は終わると必ず押せる状態に戻すので、そのあとで囲みの有無に合わせる
          setTimeout(() => (save.disabled = saving || marks.length === 0))
        }
      },
    })

    const editor = panel(
      '隠す場所',
      row(segmented('これから囲む所の隠し方', KINDS, kind, (v) => (kind = v)), add, undo, clear),
      el('p', { class: 'message' }, 'モザイクとぼかしは、文字だと読み取られることがあります。文字や番号は黒塗りで隠してください。'),
      area,
      tallHint,
      el('p', { class: 'hint', id: 'redact-keys' }, '囲みは、引いて動かし、角のつまみで大きさを変えられます。キーボードでは、囲みを選んで矢印キーで移動、Shift＋矢印キーで大きさ、Delete で消します。Ctrl も押すと 1 px ずつ動きます。'),
      status,
      list,
      row(field('形式', typeSelect), save),
      el('p', { class: 'hint' }, '隠した所の下の絵と、撮影した日時や場所などの情報（EXIF）は、保存する画像に入りません。開いたもとのファイルは変わりません。'),
    )
    editor.hidden = true

    root.append(
      fileDrop({
        accept: IMAGE_ACCEPT,
        title: '画像をここに置く',
        async onFiles([picked]) {
          const mine = ++opening
          let opened: ImageBitmap
          try {
            opened = await openImage(picked!)
          } catch (e) {
            if (mine !== opening) return // 別の画像を開いたか、道具を離れた
            throw e
          }
          if (mine !== opening) return opened.close()
          image?.close()
          image = opened
          file = picked
          size = { w: opened.width, h: opened.height }
          const k = previewScale(size)
          drag = undefined
          marks = []
          history = []
          type = defaultType(picked!.type)
          typeSelect.value = type
          preview = makeCanvas(size.w * k, size.h * k).ctx
          preview.canvas.className = 'checker'
          preview.canvas.setAttribute('role', 'img')
          preview.canvas.setAttribute('aria-label', '隠した後の見本')
          stage.querySelector('canvas')?.remove()
          stage.prepend(preview.canvas)
          stage.style.setProperty('--ratio', String(size.w / size.h))
          area.classList.toggle('is-tall', isTall(size))
          tallHint.hidden = !isTall(size)
          editor.hidden = false
          area.scrollTop = 0
          render()
        },
      }),
      editor,
    )
    return () => {
      opening++
      cancelAnimationFrame(frame)
      document.removeEventListener('keydown', onUndoKey)
      image?.close()
      image = undefined
    }
  },
} satisfies ToolModule
