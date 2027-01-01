import './style.css'
import { downloadBlob, formatBytes } from '../../core/files'
import { defaultType, writable, canvasToBlob, IMAGE_ACCEPT, type ImageMime, makeCanvas, openImage } from '../../core/image'
import type { ToolModule } from '../../core/types'
import { button, el, field, fileDrop, panel, row, select, toast } from '../../core/ui'
import {
  drawRect,
  fitRatio,
  type Handle,
  isWhole,
  keyStep,
  mirror,
  mirrorRect,
  moveRect,
  type Orientation,
  orientedSize,
  orientMatrix,
  outputName,
  previewScale,
  isTall,
  RATIOS,
  type RatioId,
  ratioOf,
  type Rect,
  resizeRect,
  setValue,
  type Size,
  turnLeft,
  turnRectLeft,
  turnRectRight,
  turnRight,
  wholeRect,
} from './logic'

const HANDLES: Handle[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w']
const ARROWS: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }

interface Drag {
  pointer: number
  mode: 'move' | 'draw' | Handle
  /** 押した場所（画像の画素） */
  x: number
  y: number
  /** 押したときの枠。取り消されたらここへ戻す */
  start: Rect
}

export default {
  mount(root) {
    let file: File | undefined
    let image: ImageBitmap | undefined
    let turn: Orientation = { turns: 0, flip: false }
    let size: Size = { w: 1, h: 1 }
    let rect: Rect = wholeRect(size)
    let ratioId: RatioId = 'free'
    let swapped = false
    let drag: Drag | undefined
    let opening = 0 // 続けて開いたとき、古いほうの結果を捨てるための番号

    const ratio = () => ratioOf(ratioId, swapped)

    // ---- 画像と枠 ----
    const hole = el('div', { class: 'crop-hole' })
    const box = el(
      'div',
      { class: 'crop-box', tabindex: '0', role: 'application', 'aria-label': '切り抜く枠' },
      ...HANDLES.map((h) => el('span', { class: `crop-handle crop-${h}`, dataset: { handle: h } })),
    )
    const stage = el('div', { class: 'crop-stage' }, el('div', { class: 'crop-shade' }, hole), box)
    const area = el('div', { class: 'crop-area' }, stage)
    const tallHint = el('p', { class: 'hint', hidden: true }, '縦に長い画像なので、上の枠の中をスクロールして見てください。指では、画像の横の余白を動かします。')
    const keyHint = el('p', { class: 'hint', id: 'crop-keys' }, '枠の中を引くと動き、つまみで大きさが変わります。枠の外を引くと囲み直せます。キーボードでは、枠を選んで矢印キーで移動、Shift＋矢印キーで大きさ。Ctrl も押すと 1 px ずつ動きます。')
    box.setAttribute('aria-describedby', keyHint.id)

    const inputs = {} as Record<keyof Rect, HTMLInputElement>
    for (const key of ['x', 'y', 'w', 'h'] as const) {
      inputs[key] = el('input', {
        type: 'number',
        inputmode: 'numeric',
        step: 1,
        on: {
          change: () => {
            const text = inputs[key].value
            if (text !== '') rect = setValue(rect, key, Number(text), ratio(), size)
            renderBox()
          },
        },
      })
    }
    const status = el('p', { role: 'status' })

    const renderBox = () => {
      const place = {
        left: `${(rect.x / size.w) * 100}%`,
        top: `${(rect.y / size.h) * 100}%`,
        width: `${(rect.w / size.w) * 100}%`,
        height: `${(rect.h / size.h) * 100}%`,
      }
      Object.assign(hole.style, place)
      Object.assign(box.style, place)
      box.classList.toggle('is-locked', ratio() !== null)
      for (const key of ['x', 'y', 'w', 'h'] as const) inputs[key].value = String(rect[key])
      inputs.x.max = String(size.w - rect.w)
      inputs.y.max = String(size.h - rect.h)
      inputs.w.max = String(size.w)
      inputs.h.max = String(size.h)
      status.textContent = `${rect.w} × ${rect.h} px で保存します（もとは ${size.w} × ${size.h} px）。`
    }

    const renderImage = () => {
      if (!image) return
      const source = { w: image.width, h: image.height }
      size = orientedSize(source, turn)
      const k = previewScale(size)
      const { canvas, ctx } = makeCanvas(size.w * k, size.h * k)
      ctx.scale(canvas.width / size.w, canvas.height / size.h)
      ctx.transform(...orientMatrix(source, turn))
      ctx.drawImage(image, 0, 0)
      canvas.className = 'checker'
      canvas.setAttribute('role', 'img')
      canvas.setAttribute('aria-label', '開いた画像')
      stage.querySelector('canvas')?.remove()
      stage.prepend(canvas)
      stage.style.setProperty('--ratio', String(size.w / size.h))
      stage.classList.toggle('is-tiny', Math.max(size.w, size.h) < 300)
      area.classList.toggle('is-tall', isTall(size))
      area.scrollTop = 0
      tallHint.hidden = !isTall(size)
    }

    /** 画像の向きを変え、枠も同じ場所を指すように動かす */
    const reorient = (next: Orientation, moved: Rect, turned = true) => {
      const full = isWhole(rect, size) || (ratio() !== null && (rect.w === size.w || rect.h === size.h))
      turn = next
      renderImage()
      // 反転では縦横比が変わらない。そろえ直すと、端数の丸めで1画素ずれることがある
      rect = turned ? fitRatio(moved, ratio(), size, full) : moved
      renderBox()
    }

    // ---- ポインター（マウス・指・ペン） ----
    const pointAt = (e: PointerEvent) => {
      const b = stage.getBoundingClientRect()
      return { x: ((e.clientX - b.left) / b.width) * size.w, y: ((e.clientY - b.top) / b.height) * size.h, perPx: size.w / b.width }
    }
    stage.addEventListener('pointerdown', (e) => {
      if (drag || !image || e.button !== 0) return
      const p = pointAt(e)
      const target = e.target as HTMLElement
      const handle = target.dataset.handle as Handle | undefined
      // 枠が画像いっぱいのときは動かせないので、中を引いたら新しい枠を描く
      const inside = target === box && !isWhole(rect, size)
      drag = { pointer: e.pointerId, mode: handle ?? (inside ? 'move' : 'draw'), x: p.x, y: p.y, start: rect }
      stage.setPointerCapture(e.pointerId)
      e.preventDefault()
      box.focus({ preventScroll: true })
    })
    stage.addEventListener('pointermove', (e) => {
      if (!drag || e.pointerId !== drag.pointer) return
      const p = pointAt(e)
      const dx = p.x - drag.x
      const dy = p.y - drag.y
      if (drag.mode === 'move') rect = moveRect(drag.start, dx, dy, size)
      else if (drag.mode === 'draw') {
        // 押しただけで枠が消えないよう、少し引くまでは待つ
        rect = Math.hypot(dx, dy) < 5 * p.perPx ? drag.start : drawRect(drag.x, drag.y, p.x, p.y, ratio(), size)
      } else rect = resizeRect(drag.start, drag.mode, dx, dy, ratio(), size)
      renderBox()
    })
    stage.addEventListener('pointerup', (e) => {
      if (drag?.pointer === e.pointerId) drag = undefined
    })
    stage.addEventListener('pointercancel', (e) => {
      if (drag?.pointer !== e.pointerId) return
      rect = drag.start
      drag = undefined
      renderBox()
    })

    box.addEventListener('keydown', (e) => {
      const dir = ARROWS[e.key]
      if (!dir || e.altKey || e.metaKey) return
      e.preventDefault()
      const step = keyStep(size, e.ctrlKey)
      const [dx, dy] = [dir[0] * step, dir[1] * step]
      rect = e.shiftKey ? resizeRect(rect, dx ? 'e' : 's', dx, dy, ratio(), size) : moveRect(rect, dx, dy, size)
      renderBox()
      if (isTall(size)) box.scrollIntoView({ block: 'nearest' })
    })

    // ---- 設定 ----
    const swapButton = button('縦と横を入れ替える', {
      onClick: () => {
        swapped = !swapped
        rect = fitRatio(rect, ratio(), size)
        renderBox()
      },
    })
    const ratioHint = el('p', { class: 'hint', hidden: true }, '縦横比だけをそろえます。印刷の大きさ（35 × 45 mm など）は、印刷するときに指定してください。')
    const setRatio = (id: RatioId) => {
      ratioId = id
      swapped = false
      swapButton.disabled = id === 'free' || id === '1:1'
      ratioHint.hidden = id !== '35:45'
      rect = fitRatio(rect, ratio(), size)
      renderBox()
    }
    let type: ImageMime = 'image/png'
    const typeSelect = select<ImageMime>(
      writable([
        { value: 'image/jpeg', label: 'JPEG' },
        { value: 'image/png', label: 'PNG' },
        { value: 'image/webp', label: 'WebP' },
      ]),
      type,
      (v) => (type = v),
    )

    const save = button('切り抜いて保存', {
      kind: 'primary',
      onClick: async () => {
        if (!image || !file) return
        const name = outputName(file.name, type)
        const { canvas, ctx } = makeCanvas(rect.w, rect.h)
        if (type === 'image/jpeg') {
          // JPEG は透明を持てない。何もしないと黒くなるので白を敷く
          ctx.fillStyle = '#fff'
          ctx.fillRect(0, 0, rect.w, rect.h)
        }
        ctx.imageSmoothingEnabled = false // 拡大も縮小もしないので、画素をそのまま写す
        const [a, b, c, d, x, y] = orientMatrix({ w: image.width, h: image.height }, turn)
        ctx.setTransform(a, b, c, d, x - rect.x, y - rect.y)
        ctx.drawImage(image, 0, 0)
        const blob = await canvasToBlob(canvas, type, 0.92)
        downloadBlob(blob, name)
        toast(`${canvas.width} × ${canvas.height} px で保存しました（${formatBytes(blob.size)}）。`)
      },
    })

    const editor = panel(
      '切り抜く範囲',
      row(
        field('縦横比', select(RATIOS, ratioId, setRatio)),
        swapButton,
        button('左に90度回す', { onClick: () => reorient(turnLeft(turn), turnRectLeft(rect, size)) }),
        button('右に90度回す', { onClick: () => reorient(turnRight(turn), turnRectRight(rect, size)) }),
        button('左右を反転', { onClick: () => reorient(mirror(turn), mirrorRect(rect, size), false) }),
      ),
      ratioHint,
      area,
      tallHint,
      keyHint,
      el('div', { class: 'crop-numbers' }, field('左から（px）', inputs.x), field('上から（px）', inputs.y), field('幅（px）', inputs.w), field('高さ（px）', inputs.h)),
      status,
      row(
        field('形式', typeSelect),
        save,
        button('枠を最大に戻す', {
          onClick: () => {
            rect = fitRatio(wholeRect(size), ratio(), size)
            renderBox()
          },
        }),
      ),
      el('p', { class: 'hint' }, 'JPEG と WebP は、保存するときに画質がわずかに落ちます。撮影した日時や場所などの情報（EXIF）は引き継ぎません。'),
    )
    editor.hidden = true
    swapButton.disabled = true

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
          drag = undefined
          turn = { turns: 0, flip: false }
          type = defaultType(picked!.type)
          typeSelect.value = type
          renderImage()
          rect = fitRatio(wholeRect(size), ratio(), size)
          renderBox()
          editor.hidden = false
        },
      }),
      editor,
    )
    return () => {
      opening++
      image?.close()
      image = undefined
    }
  },
} satisfies ToolModule
