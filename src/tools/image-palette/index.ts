import './style.css'
import { IMAGE_ACCEPT, makeCanvas, openImage } from '../../core/image'
import type { ToolModule } from '../../core/types'
import { button, copyText, el, field, fileDrop, panel, row, select } from '../../core/ui'
import { extractPalette, formatShare, inkOn, type Rgb, sampleSize, type Swatch, toHex, toPixel, toRgbText } from './logic'

const COUNTS = ['5', '6', '7', '8', '9', '10'].map((n) => ({ value: n, label: `${n} 色` }))
/** 拡大鏡に映す画素の数（1辺）。真ん中の1つを取るので奇数にする */
const LOUPE = 11

const copyButtons = (c: Rgb) => [
  button('HEX', { label: `${toHex(c)} をコピー`, onClick: () => copyText(toHex(c), `${toHex(c)} をコピーしました。`) }),
  button('RGB', { label: `${toRgbText(c)} をコピー`, onClick: () => copyText(toRgbText(c), `${toRgbText(c)} をコピーしました。`) }),
]

export default {
  mount(root) {
    let count = 6
    let run = 0 // 別の画像に変えたら、前の画像の読み込み結果を捨てるための番号
    let canvas: HTMLCanvasElement | null = null
    let sample: Uint8ClampedArray | null = null
    let colors: Swatch[] = []
    const point = { x: 0, y: 0 }

    const stage = el('div', { class: 'stage checker', tabindex: '0', role: 'application', 'aria-label': '画像。押した点の色を取ります。矢印キーで1画素ずつ、Shift を押しながらで10画素ずつ動きます' })
    const mark = el('span', { class: 'mark', 'aria-hidden': 'true' })
    const loupe = el('canvas', { class: 'loupe checker', width: LOUPE * 10, height: LOUPE * 10, 'aria-hidden': 'true' })
    const picked = el('div', { class: 'picked-text', role: 'status' })
    const pickedActions = el('div', { class: 'row' })
    const band = el('div', { class: 'band', 'aria-hidden': 'true' })
    const list = el('ol', { class: 'swatches' })
    const about = el('p', { class: 'hint' })

    const pick = () => {
      if (!canvas) return
      const { x, y } = point
      const [r, g, b, a] = canvas.getContext('2d')!.getImageData(x, y, 1, 1).data as unknown as [number, number, number, number]
      mark.style.left = `${((x + 0.5) / canvas.width) * 100}%`
      mark.style.top = `${((y + 0.5) / canvas.height) * 100}%`
      const zoom = loupe.getContext('2d')!
      zoom.imageSmoothingEnabled = false
      zoom.clearRect(0, 0, loupe.width, loupe.height)
      zoom.drawImage(canvas, x - (LOUPE - 1) / 2, y - (LOUPE - 1) / 2, LOUPE, LOUPE, 0, 0, loupe.width, loupe.height)
      zoom.strokeStyle = '#000'
      zoom.strokeRect(49.5, 49.5, 11, 11)
      zoom.strokeStyle = '#fff'
      zoom.strokeRect(48.5, 48.5, 13, 13)
      const c = { r, g, b }
      const place = `左から ${x + 1}、上から ${y + 1} 画素目`
      if (a === 0) {
        picked.replaceChildren(el('strong', {}, '透明'), el('span', { class: 'hint' }, place))
        pickedActions.replaceChildren()
        return
      }
      picked.replaceChildren(
        el('strong', { class: 'mono' }, toHex(c)),
        el('span', { class: 'mono' }, toRgbText(c)),
        el('span', { class: 'hint' }, `${place}${a < 255 ? `（不透明度 ${Math.round((a / 255) * 100)}%）` : ''}`),
      )
      pickedActions.replaceChildren(...copyButtons(c))
    }

    const renderColors = () => {
      if (!sample) return
      colors = extractPalette(sample, count)
      band.replaceChildren(...colors.map((c) => el('span', { style: `flex-grow:${c.share};background:${toHex(c)}` })))
      list.replaceChildren(
        ...colors.map((c) =>
          el(
            'li',
            {},
            el('span', { class: 'chip', style: `background:${toHex(c)};color:${inkOn(c)}` }, formatShare(c.share)),
            el('span', { class: 'codes mono' }, el('strong', {}, toHex(c)), el('span', {}, toRgbText(c))),
            el('span', { class: 'actions' }, ...copyButtons(c)),
          ),
        ),
      )
      about.textContent = `${colors.length < count ? `はっきり違う色は ${colors.length} 色でした。` : ''}近い色をまとめて平均した値です。割合は画素を間引いて数えた目安で、透明な所は入れていません。`
    }

    const release = () => {
      // 大きな canvas は、参照を切るだけではメモリがすぐには戻らない
      if (canvas) canvas.width = canvas.height = 0
      canvas = null
      sample = null
    }

    const open = async (file: File) => {
      const mine = ++run
      const image = await openImage(file)
      try {
        if (mine !== run) return
        const full = makeCanvas(image.width, image.height)
        full.ctx.drawImage(image, 0, 0)
        const size = sampleSize(image.width, image.height)
        const small = makeCanvas(size.width, size.height)
        small.ctx.imageSmoothingEnabled = false // 混ぜると、もとの画像に無い色ができる
        small.ctx.drawImage(image, 0, 0, size.width, size.height)
        const pixels = small.ctx.getImageData(0, 0, size.width, size.height).data
        extractPalette(pixels, 1) // 全体が透明なら、いまの表示を消す前にここで断る
        release()
        canvas = full.canvas
        sample = pixels
      } finally {
        image.close()
      }
      // 小さな絵は、押しやすいように整数倍に広げる
      const scale = Math.max(1, Math.floor(320 / Math.max(canvas.width, canvas.height)))
      stage.style.width = `min(100%, ${canvas.width * scale}px, calc(56vh * ${canvas.width / canvas.height}))`
      canvas.classList.toggle('is-pixel', scale > 1)
      stage.replaceChildren(canvas, mark)
      point.x = canvas.width >> 1
      point.y = canvas.height >> 1
      name.textContent = `${file.name}（${canvas.width} × ${canvas.height}）`
      result.hidden = false
      renderColors()
      pick()
    }

    const pickAt = (e: PointerEvent) => {
      if (!canvas) return
      const box = canvas.getBoundingClientRect()
      point.x = toPixel(e.clientX - box.left, box.width, canvas.width)
      point.y = toPixel(e.clientY - box.top, box.height, canvas.height)
      pick()
    }
    stage.addEventListener('click', (e) => pickAt(e as PointerEvent))
    stage.addEventListener('pointermove', (e) => {
      if (e.pointerType === 'mouse' && e.buttons === 1) pickAt(e)
    })
    stage.addEventListener('keydown', (e) => {
      const move = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] } as Record<string, [number, number]>)[e.key]
      if (!move || !canvas) return
      e.preventDefault()
      const step = e.shiftKey ? 10 : 1
      point.x = Math.min(canvas.width - 1, Math.max(0, point.x + move[0] * step))
      point.y = Math.min(canvas.height - 1, Math.max(0, point.y + move[1] * step))
      pick()
    })

    const name = el('p', { class: 'hint name' })
    const result = el(
      'div',
      { class: 'columns' },
      panel('押した点の色', el('p', { class: 'hint' }, '画像を押すと、その点の色が出ます。'), stage, el('div', { class: 'picked' }, loupe, el('div', { class: 'picked-side' }, picked, pickedActions)), name),
      panel(
        '主な色',
        row(
          field('取り出す数', select(COUNTS, String(count), (v) => ((count = Number(v)), renderColors()))),
          button('HEX をまとめてコピー', { onClick: () => copyText(colors.map(toHex).join('\n'), `${colors.length} 色をコピーしました。`) }),
        ),
        band,
        el('p', { class: 'hint' }, '「HEX」「RGB」を押すと、その色の値をコピーします。'),
        list,
        about,
      ),
    )
    result.hidden = true
    root.append(fileDrop({ accept: IMAGE_ACCEPT, title: '画像をここに置く', hint: 'クリックして選ぶか、ドラッグするか、Ctrl+V で貼り付けます', onFiles: ([file]) => open(file!) }), result)
    return () => {
      run++
      release()
    }
  },
} satisfies ToolModule
