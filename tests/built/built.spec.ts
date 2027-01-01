import { PDFDocument } from 'pdf-lib'
import { expect, test } from '../fixtures'

test('組み立てた版で、どの道具も開ける', async ({ page }) => {
  test.setTimeout(120_000)
  const res = await page.goto('/')
  expect(res!.headers()['content-security-policy']).toContain("connect-src 'self'")
  const links = await page.locator('.home-grid a').evaluateAll((as) => as.map((a) => a.getAttribute('href')!))
  expect(links.length).toBeGreaterThan(20)
  for (const href of links) {
    await page.goto(`/${href}`)
    await expect(page.locator('.tool-body')).not.toContainText('準備しています')
    await expect(page.locator('.tool-body .message-error[role=alert]:visible')).toHaveCount(0)
    await expect(page.locator('.tool-body :is(input, select, textarea, button)').first(), href).toBeAttached()
  }
})

test('組み立てた版で、PDF を画像にできる（Worker と文字の対応表も読める）', async ({ page }) => {
  const doc = await PDFDocument.create()
  doc.addPage([200, 100]).drawText('Hello')
  await page.goto('/#/pdf-to-image')
  await page.locator('input[type=file]').setInputFiles({ name: 'a.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await doc.save()) })
  await expect(page.getByText('1 枚の画像になります')).toBeVisible()
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: '保存' }).first().click()])
  expect(download.suggestedFilename()).toMatch(/\.(png|jpg)$/)
})

// 道具の中身が最初の画面に混ざると、ここが大きくなる（2027年1月で 32 KB）
test('最初の画面で読み込むスクリプトは小さいまま', async ({ page }) => {
  const sizes: number[] = []
  page.on('response', async (r) => { if (r.url().endsWith('.js')) sizes.push((await r.body()).length) })
  await page.goto('/')
  await page.waitForLoadState('networkidle')
  const total = sizes.reduce((a, b) => a + b, 0)
  expect(total).toBeGreaterThan(0)
  expect(total).toBeLessThan(50 * 1024)
})
