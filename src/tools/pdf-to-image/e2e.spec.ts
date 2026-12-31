import { readFile } from 'node:fs/promises'
import type { Page } from '@playwright/test'
import JSZip from 'jszip'
import { PDFDocument, rgb } from 'pdf-lib'
import { expect, test } from '../../../tests/fixtures'

async function sample(sizes: [number, number][]): Promise<Buffer> {
  const doc = await PDFDocument.create()
  for (const s of sizes) doc.addPage(s).drawRectangle({ x: 0, y: 0, width: s[0] / 2, height: s[1], color: rgb(1, 0, 0) })
  return Buffer.from(await doc.save())
}
const upload = (page: Page, buffer: Buffer, name = '資料.pdf') => page.locator('input[type=file]').setInputFiles({ name, mimeType: 'application/pdf', buffer })
const convert = (page: Page) => page.getByRole('button', { name: '画像にして保存' })
const pngSize = (b: Buffer) => [b.readUInt32BE(16), b.readUInt32BE(20)]

test('選んだページだけを PNG にして ZIP で保存する', async ({ page }) => {
  await page.goto('/#/pdf-to-image')
  await upload(page, await sample([[72, 144], [72, 72], [144, 72]]))
  await expect(page.getByText('3 枚の画像になります。1 ページ目は 150 × 300 px です。')).toBeVisible()
  await page.getByLabel('ページ', { exact: true }).fill('3, 1')
  await page.getByRole('radio', { name: '300dpi', exact: true }).check()
  await expect(page.getByText('2 枚の画像になります。3 ページ目は 600 × 300 px です。')).toBeVisible()
  const [download] = await Promise.all([page.waitForEvent('download'), convert(page).click()])
  expect(download.suggestedFilename()).toBe('資料_画像.zip')
  const zip = await JSZip.loadAsync(await readFile(await download.path()))
  expect(Object.keys(zip.files)).toEqual(['資料_3.png', '資料_1.png'])
  const png = await zip.file('資料_3.png')!.async('nodebuffer')
  expect(pngSize(png)).toEqual([600, 300])
  expect(png.toString('latin1').split('pHYs').length).toBe(2) // 細かさの記録は1つだけ
  await expect(page.getByText('2 枚を保存しました')).toBeVisible()
  // 細かさを書き足しても画像として読め、左が赤、右が白のまま
  const colors = await page.evaluate(async (base64) => {
    const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${base64}`)).blob())
    const c = document.createElement('canvas')
    const g = c.getContext('2d')!
    c.width = image.width
    g.drawImage(image, 0, 0)
    return [[...g.getImageData(10, 10, 1, 1).data], [...g.getImageData(590, 10, 1, 1).data]]
  }, png.toString('base64'))
  expect(colors).toEqual([[255, 0, 0, 255], [255, 255, 255, 255]])
})

test('1枚だけなら JPEG をそのまま保存する', async ({ page }) => {
  await page.goto('/#/pdf-to-image')
  await upload(page, await sample([[72, 72]]))
  await page.getByRole('radio', { name: 'JPEG', exact: true }).check()
  const [download] = await Promise.all([page.waitForEvent('download'), convert(page).click()])
  expect(download.suggestedFilename()).toBe('資料_1.jpg')
  const jpg = await readFile(await download.path())
  expect([...jpg.subarray(0, 2), ...jpg.subarray(13, 18)]).toEqual([0xff, 0xd8, 1, 0, 150, 0, 150])
})

test('大きすぎるページ・範囲の外・読めないファイルは理由を出して断る', async ({ page }) => {
  await page.goto('/#/pdf-to-image')
  await upload(page, Buffer.from('PDF ではない'), '壊れ.pdf')
  await expect(page.getByText('PDF として読めませんでした')).toBeVisible()
  await upload(page, await sample([[72, 72], [5000, 5000]]))
  await page.getByRole('radio', { name: '300dpi', exact: true }).check()
  await convert(page).click()
  await expect(page.getByText('2 ページ目は 300dpi だと 20833 × 20833 px になり')).toBeVisible()
  await page.getByLabel('ページ', { exact: true }).fill('2')
  await expect(convert(page)).toBeDisabled()
  await page.getByLabel('ページ', { exact: true }).fill('3')
  await expect(page.getByText('この PDF は 2 ページです')).toBeVisible()
  await page.getByLabel('ページ', { exact: true }).fill('1')
  await expect(convert(page)).toBeEnabled()
})

test('途中で中止すると保存されず、もう一度始められる', async ({ page }) => {
  await page.goto('/#/pdf-to-image')
  await upload(page, await sample(Array.from({ length: 40 }, () => [842, 1191])))
  await page.getByRole('radio', { name: '300dpi', exact: true }).check()
  let downloads = 0
  page.on('download', () => downloads++)
  await convert(page).click()
  await expect(page.getByText(/^[1-9]\d* \/ 40 枚$/)).toBeVisible()
  await expect(page.getByRole('button', { name: '中止' })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.getByText('中止しました。画像は保存していません。')).toBeVisible()
  expect(downloads).toBe(0)
  await page.getByLabel('ページ', { exact: true }).fill('2')
  await expect(page.getByText('1 枚の画像になります')).toBeVisible()
  const [download] = await Promise.all([page.waitForEvent('download'), convert(page).click()])
  expect(download.suggestedFilename()).toBe('資料_02.png')
})

test('処理中に別の道具へ移っても、エラーにならない', async ({ page }) => {
  await page.goto('/#/pdf-to-image')
  await upload(page, await sample(Array.from({ length: 20 }, () => [842, 1191])))
  await page.getByRole('radio', { name: '300dpi', exact: true }).check()
  await convert(page).click()
  await expect(page.getByText(/^[1-9]\d* \/ 20 枚$/)).toBeVisible()
  await page.goto('/#/pdf-merge')
  await expect(page.getByRole('heading', { name: 'PDFをつなげる' })).toBeVisible()
  await page.waitForTimeout(1500)
  await expect(page.locator('.toast')).toHaveCount(0)
})

test('ZIP にまとめている間に中止しても、保存されない', async ({ page }) => {
  await page.goto('/#/pdf-to-image')
  await upload(page, await sample([[72, 72], [72, 72]]))
  await expect(page.getByText('2 枚の画像になります')).toBeVisible()
  // できた画像の読み出しを遅らせて、まとめている途中を作る
  await page.evaluate(() => {
    const read = Blob.prototype.arrayBuffer
    Blob.prototype.arrayBuffer = async function () {
      if (this.size > 33) await new Promise((r) => setTimeout(r, 1000))
      return read.call(this)
    }
  })
  let downloads = 0
  page.on('download', () => downloads++)
  await convert(page).click()
  await expect(page.getByText('ZIP にまとめています')).toBeVisible()
  await page.getByRole('button', { name: '中止' }).click()
  await expect(page.getByText('中止しました。画像は保存していません。')).toBeVisible()
  await page.waitForTimeout(3000)
  expect(downloads).toBe(0)
})
