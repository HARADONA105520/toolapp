import type { Page } from '@playwright/test'

/** テスト用の画像をブラウザで作る。左半分が赤、右半分が青。ページを開いたあとに呼ぶ */
export async function makePng(page: Page, width: number, height: number, type = 'image/png'): Promise<Buffer> {
  const base64 = await page.evaluate(
    ([w, h, t]) => {
      const c = document.createElement('canvas')
      c.width = w
      c.height = h
      const g = c.getContext('2d')!
      g.fillStyle = '#d00000'
      g.fillRect(0, 0, w / 2, h)
      g.fillStyle = '#0000d0'
      g.fillRect(w / 2, 0, w / 2, h)
      return c.toDataURL(t).split(',')[1]!
    },
    [width, height, type] as const,
  )
  return Buffer.from(base64, 'base64')
}
