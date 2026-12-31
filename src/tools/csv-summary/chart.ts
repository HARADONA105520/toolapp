import { el } from '../../core/ui'
import { withCommas } from '../csv-clean/number'
import { layoutBars } from './logic'

const NS = 'http://www.w3.org/2000/svg'
const svg = (tag: string, attrs: Record<string, string | number>, ...children: (Node | string)[]): SVGElement => {
  const node = document.createElementNS(NS, tag)
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v))
  node.append(...children)
  return node
}

const ROW = 30
const BAR = 16

/** 横の棒グラフ。箱の幅が変わるたびに描き直す（縮小で文字が小さくならないように） */
export function barChart(): { root: HTMLElement; set: (title: string, items: { label: string; value: string }[]) => void; dispose: () => void } {
  const root = el('div', { class: 'chart' })
  let title = ''
  let items: { label: string; value: string }[] = []
  let width = 0

  const measure = document.createElement('canvas').getContext('2d')
  const fit = (text: string, max: number): string => {
    if (!measure || measure.measureText(text).width <= max) return text
    let s = text.slice(0, 60)
    while (s.length > 1 && measure.measureText(`${s}…`).width > max) s = s.slice(0, -1)
    return `${s}…`
  }

  const draw = () => {
    width = root.clientWidth
    if (width <= 0 || items.length === 0) return root.replaceChildren()
    if (measure) measure.font = `14px ${getComputedStyle(root).fontFamily}`
    const size = (t: string) => measure?.measureText(t).width ?? t.length * 9
    const { bars, zero } = layoutBars(items)
    const labelWidth = Math.min(width * 0.34, Math.max(...items.map((i) => size(i.label))) + 2)
    const valueWidth = Math.max(...items.map((i) => size(withCommas(i.value) || '数なし'))) + 8
    const left = labelWidth + 12
    const plot = Math.max(20, width - left - valueWidth)
    const height = bars.length * ROW
    root.replaceChildren(
      svg(
        'svg',
        { width, height, viewBox: `0 0 ${width} ${height}`, role: 'img', 'aria-label': `${title}。数は下の表にあります。` },
        ...bars.map((b, i) => {
          const y = i * ROW
          const negative = b.text.startsWith('-')
          const x = left + b.start * plot
          const w = Math.max(b.length * plot, b.length > 0 ? 1 : 0)
          const r = Math.min(3, w)
          // 0 の線に接する側は角のまま、先だけ丸める
          const path = negative ? `M${x + w} ${y + 7}H${x + r}q${-r} 0 ${-r} ${r}V${y + 7 + BAR - r}q0 ${r} ${r} ${r}H${x + w}Z` : `M${x} ${y + 7}H${x + w - r}q${r} 0 ${r} ${r}V${y + 7 + BAR - r}q0 ${r} ${-r} ${r}H${x}Z`
          return svg(
            'g',
            { class: 'bar' },
            svg('title', {}, `${b.label}：${withCommas(b.text) || '数なし'}`),
            svg('rect', { class: 'bar-hit', x: 0, y, width, height: ROW }),
            svg('text', { class: 'bar-label', x: labelWidth, y: y + 20, 'text-anchor': 'end' }, fit(b.label, labelWidth)),
            ...(w > 0 ? [svg('path', { class: 'bar-fill', d: path })] : []),
            // 負の棒でも値は 0 の線の右に書く。左に場所を取らないので、狭い画面でも棒が縮まない
            svg('text', { class: 'bar-value', x: x + w + 6, y: y + 20 }, withCommas(b.text) || '数なし'),
          )
        }),
        svg('line', { class: 'bar-zero', x1: left + zero * plot, x2: left + zero * plot, y1: 0, y2: height }),
      ),
    )
  }
  const observer = new ResizeObserver(() => {
    if (root.clientWidth !== width) draw()
  })
  observer.observe(root)
  return {
    root,
    set(t, next) {
      title = t
      items = next
      draw()
    },
    dispose: () => observer.disconnect(),
  }
}
