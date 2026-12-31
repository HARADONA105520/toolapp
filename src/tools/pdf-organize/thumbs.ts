/** 縮小画像を、画面に見えたものから順に描く。何百ページあっても、見ていないページは描かない */
import type { PDFDocumentProxy } from 'pdfjs-dist'
import { renderPage } from '../../core/pdf'

/** 描いた画像を持っておく枚数の上限。超えたら、画面から外れたものから捨てる（また見えたら描き直す） */
const KEEP = 200

export interface Thumbs {
  /** box に pageNumber（1 から）の画像を入れる。見えるまでは描かない */
  watch(box: HTMLElement, pageNumber: number): void
  stop(): void
}

export function createThumbs(doc: PDFDocumentProxy, sidePx: number): Thumbs {
  const numbers = new WeakMap<Element, number>()
  const waiting = new Set<HTMLElement>()
  const drawn = new Set<HTMLElement>()
  const visible = new Set<HTMLElement>()
  let busy = false
  let stopped = false

  const draw = async (box: HTMLElement) => {
    try {
      const pageNumber = numbers.get(box)!
      const { width, height } = (await doc.getPage(pageNumber)).getViewport({ scale: 1 })
      const canvas = await renderPage(doc, pageNumber, (sidePx * Math.min(devicePixelRatio, 2)) / Math.max(width, height, 1))
      if (stopped) return
      box.replaceChildren(canvas)
    } catch {
      if (stopped) return // 途中で閉じたときの失敗は知らせなくてよい
      box.textContent = '表示できないページ'
    }
    drawn.add(box)
  }
  const pump = async () => {
    if (busy) return
    busy = true
    for (let box: HTMLElement | undefined; !stopped && (box = waiting.values().next().value); ) {
      waiting.delete(box)
      await draw(box)
    }
    busy = false
  }
  const observer = new IntersectionObserver(
    (entries) => {
      for (const { target, isIntersecting } of entries) {
        const box = target as HTMLElement
        if (isIntersecting) {
          visible.add(box)
          if (!drawn.has(box)) waiting.add(box)
        } else {
          visible.delete(box)
          waiting.delete(box)
        }
      }
      for (const box of drawn) {
        if (drawn.size <= KEEP) break
        if (visible.has(box)) continue
        drawn.delete(box)
        box.replaceChildren()
      }
      void pump()
    },
    { rootMargin: '200px 0px' },
  )
  return {
    watch(box, pageNumber) {
      numbers.set(box, pageNumber)
      observer.observe(box)
    },
    stop() {
      stopped = true
      observer.disconnect()
      waiting.clear()
      void doc.loadingTask.destroy()
    },
  }
}
