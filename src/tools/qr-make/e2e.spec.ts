import { readFile } from 'node:fs/promises'
import type { Page } from '@playwright/test'
import jsQR from 'jsqr'
import { expect, test } from '../../../tests/fixtures'

/** 画像をブラウザで開いて画素にし、ブラウザの外で読む */
async function readImage(page: Page, file: Buffer, type: string): Promise<{ text: string | undefined; width: number }> {
  const { width, height, base64 } = await page.evaluate(
    async ([data, mime]) => {
      const img = new Image()
      img.src = `data:${mime};base64,${data}`
      await img.decode()
      const c = document.createElement('canvas')
      c.width = img.naturalWidth
      c.height = img.naturalHeight
      const g = c.getContext('2d')!
      g.drawImage(img, 0, 0)
      const px = g.getImageData(0, 0, c.width, c.height).data
      let s = ''
      for (let i = 0; i < px.length; i += 8192) s += String.fromCharCode(...px.subarray(i, i + 8192))
      return { width: c.width, height: c.height, base64: btoa(s) }
    },
    [file.toString('base64'), type] as const,
  )
  return { width, text: jsQR(new Uint8ClampedArray(Buffer.from(base64, 'base64')), width, height, { inversionAttempts: 'dontInvert' })?.data }
}

async function save(page: Page, name: string): Promise<{ file: Buffer; name: string }> {
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name }).click()])
  return { file: await readFile(await download.path()), name: download.suggestedFilename() }
}

test('日本語のPNGとSVGを保存し、読み戻せる', async ({ page }) => {
  await page.goto('/#/qr-make')
  await expect(page.getByText('内容を入れると')).toBeVisible()
  await expect(page.getByRole('button', { name: 'PNGで保存' })).toBeHidden()
  await page.getByLabel('文字かURL').fill('道具箱：https://example.com/案内 <b>👍')
  const png = await save(page, 'PNGで保存')
  expect(png.name).toBe('QRコード.png')
  expect((await readImage(page, png.file, 'image/png')).text).toBe('道具箱：https://example.com/案内 <b>👍')
  const svg = await save(page, 'SVGで保存')
  expect(svg.name).toBe('QRコード.svg')
  expect((await readImage(page, svg.file, 'image/svg+xml')).text).toBe('道具箱：https://example.com/案内 <b>👍')

  await page.getByLabel('PNGの大きさ').selectOption('1200')
  await expect(page.locator('.stats')).toContainText(/11\d\d × 11\d\d|1200 × 1200/)
})

test('Wi-Fiの記号をエスケープし、足りない入力を知らせる', async ({ page }) => {
  await page.goto('/#/qr-make')
  await page.getByRole('radio', { name: 'Wi-Fi' }).check()
  await page.getByLabel('ネットワーク名').fill('cafe;1F')
  await expect(page.locator('.message-error')).toContainText('パスワードを入れてください')
  await page.getByLabel('パスワード', { exact: true }).fill('pa:ss,"wo\\rd')
  const { file } = await save(page, 'PNGで保存')
  expect((await readImage(page, file, 'image/png')).text).toBe('WIFI:T:WPA;S:cafe\\;1F;P:pa\\:ss\\,\\"wo\\\\rd;;')
  await page.getByLabel('暗号化の種類').selectOption('nopass')
  await expect(page.getByLabel('パスワード', { exact: true })).toBeHidden()
  await page.getByText('中に入っている文字を見る').click()
  await expect(page.locator('pre')).toHaveText('WIFI:T:nopass;S:cafe\\;1F;;')
})

test('メールと連絡先', async ({ page }) => {
  await page.goto('/#/qr-make')
  await page.getByRole('radio', { name: 'メール' }).check()
  await page.getByLabel('宛先').fill('info@example.com')
  await page.getByLabel('件名').fill('予約')
  expect((await readImage(page, (await save(page, 'PNGで保存')).file, 'image/png')).text).toBe('mailto:info@example.com?subject=%E4%BA%88%E7%B4%84')
  await page.getByRole('radio', { name: '連絡先' }).check()
  await page.getByLabel('姓', { exact: true }).fill('見本')
  await page.getByLabel('会社・団体').fill('架空商店')
  await expect(page.locator('pre')).toContainText('ORG:架空商店')
  const { text } = await readImage(page, (await save(page, 'PNGで保存')).file, 'image/png')
  expect(text).toBe('BEGIN:VCARD\r\nVERSION:3.0\r\nN:見本;;;;\r\nFN:見本\r\nORG:架空商店\r\nEND:VCARD')
})

test('読めない配色と、容量を超えたことを知らせる', async ({ page }) => {
  await page.goto('/#/qr-make')
  const box = page.getByLabel('文字かURL')
  await box.fill('あ')
  await expect(page.locator('.picture canvas')).toBeVisible()
  await expect(page.locator('.cautions li')).toHaveCount(0)
  await page.getByLabel('模様の色').fill('#ffee88')
  await expect(page.locator('.cautions')).toContainText('色が近すぎて')
  await box.fill('あ'.repeat(1000))
  await expect(page.locator('.message-error')).toContainText('3,000 バイト')
  await expect(page.locator('.picture canvas')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'PNGで保存' })).toBeHidden()
})
