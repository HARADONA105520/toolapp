import { readFile } from 'node:fs/promises'
import type { Page } from '@playwright/test'
import { PDFDocument } from 'pdf-lib'
import { expect, test } from '../../../tests/fixtures'
import { makePng } from '../../../tests/samples'

/** 四隅の色が違う画像。向きの間違いや裏返しを見つけるために使う。右下は透明にもできる */
async function corners(page: Page, type: string, clear = false): Promise<Buffer> {
  const base64 = await page.evaluate(
    ([t, hole]) => {
      const c = document.createElement('canvas')
      c.width = 320
      c.height = 160
      const g = c.getContext('2d')!
      const colors = ['#ff0000', '#00c000', '#0000ff', '#ffc000']
      colors.forEach((color, i) => {
        if (hole && i === 3) return
        g.fillStyle = color
        g.fillRect((i % 2) * 160, i > 1 ? 80 : 0, 160, 80)
      })
      return c.toDataURL(t).split(',')[1]!
    },
    [type, clear] as const,
  )
  return Buffer.from(base64, 'base64')
}

/** JPEG の先頭に、向きだけを書いた EXIF を足す */
function withOrientation(jpeg: Buffer, value: number): Buffer {
  const body = Buffer.from([...Buffer.from('Exif\0\0MM'), 0, 42, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, value, 0, 0, 0, 0, 0, 0])
  return Buffer.concat([jpeg.subarray(0, 2), Buffer.from([0xff, 0xe1, 0, body.length + 2]), body, jpeg.subarray(2)])
}

type Corner = [number, number, number]
/** PDF の各ページを描き、四隅に近い点の色を返す */
function pdfCorners(page: Page, bytes: Buffer): Promise<{ width: number; height: number; colors: Corner[] }[]> {
  return page.evaluate(async (base64) => {
    const path = '/src/core/pdf.ts'
    const { openPdfForView, renderPage } = (await import(path)) as typeof import('../../core/pdf')
    const doc = await openPdfForView(Uint8Array.from(atob(base64), (c) => c.charCodeAt(0)))
    const out = []
    for (let n = 1; n <= doc.numPages; n++) {
      const c = await renderPage(doc, n, 1)
      const g = c.getContext('2d')!
      const at = (x: number, y: number) => [...g.getImageData(Math.round(c.width * x), Math.round(c.height * y), 1, 1).data].slice(0, 3) as [number, number, number]
      out.push({ width: c.width, height: c.height, colors: [at(0.2, 0.2), at(0.8, 0.2), at(0.2, 0.8), at(0.8, 0.8)] })
    }
    await doc.loadingTask.destroy()
    return out
  }, bytes.toString('base64'))
}
/** ブラウザが画像として表示したときの、同じ点の色 */
function browserCorners(page: Page, jpeg: Buffer): Promise<{ width: number; height: number; colors: Corner[] }> {
  return page.evaluate(async (base64) => {
    const img = new Image()
    img.src = `data:image/jpeg;base64,${base64}`
    await img.decode()
    const c = document.createElement('canvas')
    c.width = img.naturalWidth
    c.height = img.naturalHeight
    const g = c.getContext('2d')!
    g.drawImage(img, 0, 0)
    const at = (x: number, y: number) => [...g.getImageData(Math.round(c.width * x), Math.round(c.height * y), 1, 1).data].slice(0, 3) as [number, number, number]
    return { width: c.width, height: c.height, colors: [at(0.2, 0.2), at(0.8, 0.2), at(0.2, 0.8), at(0.8, 0.8)] }
  }, jpeg.toString('base64'))
}
const near = (a: Corner[], b: Corner[]) => a.every((c, i) => c.every((v, k) => Math.abs(v - b[i]![k]!) <= 12))

async function save(page: Page): Promise<Buffer> {
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'PDFにして保存' }).click()])
  return readFile(await download.path())
}

test('EXIF の向き 1〜8 が、ブラウザで見たとおりの向きになる', async ({ page }) => {
  await page.goto('/#/image-to-pdf')
  const plain = await corners(page, 'image/jpeg')
  const files = Array.from({ length: 8 }, (_, i) => withOrientation(plain, i + 1))
  await page.locator('input[type=file]').setInputFiles(files.map((buffer, i) => ({ name: `${i + 1}.jpg`, mimeType: 'image/jpeg', buffer })))
  await expect(page.getByText('8 ページの PDF になります。')).toBeVisible()
  const bytes = await save(page)
  const pages = await pdfCorners(page, bytes)
  const seen = []
  for (const [i, file] of files.entries()) {
    const want = await browserCorners(page, file)
    seen.push(JSON.stringify(want.colors.map((c) => c.map((v) => Math.round(v / 32)))))
    expect([pages[i]!.width, pages[i]!.height], `向き ${i + 1} の大きさ`).toEqual([want.width * 0.75, want.height * 0.75])
    expect(near(pages[i]!.colors, want.colors), `向き ${i + 1}: ${JSON.stringify([pages[i]!.colors, want.colors])}`).toBe(true)
  }
  expect(new Set(seen).size).toBe(8) // 8通りが本当に別の見え方をしている（テスト自体の確かめ）
  // 再圧縮していない（もとのデータがそのまま入っている）
  expect(bytes.indexOf(plain)).toBeGreaterThan(0)
})

test('色の定義（ICC）が付いた JPEG の色が変わらない', async ({ browserName, page }) => {
  test.skip(browserName === 'firefox', 'Firefox は canvas の色の定義を JPEG に書かない')
  await page.goto('/#/image-to-pdf')
  const jpeg = Buffer.from(
    await page.evaluate(() => {
      const c = document.createElement('canvas')
      c.width = c.height = 80
      const g = c.getContext('2d', { colorSpace: 'display-p3' })!
      g.fillStyle = 'color(display-p3 0.3 0.7 0.4)'
      g.fillRect(0, 0, 80, 80)
      return c.toDataURL('image/jpeg', 1).split(',')[1]!
    }),
    'base64',
  )
  expect(jpeg.includes('ICC_PROFILE')).toBe(true)
  await page.locator('input[type=file]').setInputFiles({ name: 'p3.jpg', mimeType: 'image/jpeg', buffer: jpeg })
  await expect(page.getByText('1 ページの PDF になります。')).toBeVisible()
  const [got] = await pdfCorners(page, await save(page))
  const want = await browserCorners(page, jpeg)
  expect(Math.abs(want.colors[0]![0] - 77)).toBeGreaterThan(15) // 定義を無視したときの色（赤 77）とは離れている
  expect(near(got!.colors, want.colors), JSON.stringify([got!.colors[0], want.colors[0]])).toBe(true)
})

test('PNG の透明は白になり、WebP も入る', async ({ page }) => {
  await page.goto('/#/image-to-pdf')
  await page.locator('input[type=file]').setInputFiles([
    { name: 'a.png', mimeType: 'image/png', buffer: await corners(page, 'image/png', true) },
    { name: 'b.webp', mimeType: 'image/webp', buffer: await corners(page, 'image/webp', true) },
  ])
  await expect(page.getByText('2 ページの PDF になります。')).toBeVisible()
  const want: Corner[] = [[255, 0, 0], [0, 192, 0], [0, 0, 255], [255, 255, 255]]
  const pages = await pdfCorners(page, await save(page))
  expect(pages[0]!.colors).toEqual(want)
  expect(near(pages[1]!.colors, want), JSON.stringify(pages[1])).toBe(true)
})

test('並べ替え・用紙・向き・余白・名前を反映する', async ({ page }) => {
  await page.goto('/#/image-to-pdf')
  await page.locator('input[type=file]').setInputFiles([
    { name: '横.png', mimeType: 'image/png', buffer: await makePng(page, 400, 200) },
    { name: '縦.png', mimeType: 'image/png', buffer: await makePng(page, 200, 400) },
  ])
  await page.getByRole('button', { name: '縦.png を上へ' }).click()
  await page.getByLabel('大きさ').selectOption('a4')
  await page.getByRole('radio', { name: '10 mm', exact: true }).check()
  await page.getByLabel('保存する名前').fill('旅.の記録')
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'PDFにして保存' }).click()])
  expect(download.suggestedFilename()).toBe('旅.の記録.pdf')
  const sizes = async (b: Buffer) => (await PDFDocument.load(b)).getPages().map((p) => [Math.round(p.getWidth()), Math.round(p.getHeight())])
  expect(await sizes(await readFile(await download.path()))).toEqual([[595, 842], [842, 595]])
  await page.getByRole('radio', { name: '横', exact: true }).check()
  expect(await sizes(await save(page))).toEqual([[842, 595], [842, 595]])
})

test('読めない画像だけをはずして、名前を知らせる', async ({ page }) => {
  await page.goto('/#/image-to-pdf')
  await page.locator('input[type=file]').setInputFiles([
    { name: '壊れ.jpg', mimeType: 'image/jpeg', buffer: Buffer.from([0xff, 0xd8, 1, 2, 3]) },
    { name: '良い.png', mimeType: 'image/png', buffer: await makePng(page, 40, 20) },
  ])
  await expect(page.getByText('壊れ.jpg：画像として読めませんでした')).toBeVisible()
  await expect(page.getByText('1 ページの PDF になります。')).toBeVisible()
  await page.getByRole('button', { name: '良い.png を外す' }).click()
  await expect(page.getByRole('button', { name: 'PDFにして保存' })).toBeHidden()
})

test('読み込み中に続けて入れても、入れた順に並び、そろうまで保存できない', async ({ page }) => {
  await page.goto('/#/image-to-pdf')
  const buffer = await makePng(page, 40, 20)
  await page.evaluate(() => {
    const open = window.createImageBitmap
    window.createImageBitmap = (async (source: ImageBitmapSource, options?: ImageBitmapOptions) => {
      if (source instanceof File && source.name.startsWith('先')) await new Promise((r) => setTimeout(r, 700))
      return open(source, options)
    }) as typeof window.createImageBitmap
  })
  const input = page.locator('input[type=file]')
  const files = (names: string[]) => names.map((name) => ({ name, mimeType: 'image/png', buffer }))
  await input.setInputFiles(files(['先1.png', '先2.png', '先3.png']))
  await input.setInputFiles(files(['後1.png', '後2.png']))
  const run = page.getByRole('button', { name: 'PDFにして保存' })
  await expect(page.getByText('画像を読み込んでいます')).toBeVisible()
  await expect(run).toBeDisabled()
  await expect(page.getByText('5 ページの PDF になります。')).toBeVisible()
  await expect(page.locator('.file-name')).toHaveText(['先1.png', '先2.png', '先3.png', '後1.png', '後2.png'])
  await expect(run).toBeEnabled()
})
