import { readFile } from 'node:fs/promises'
import { expect, test } from '../../../tests/fixtures'
import { makePng } from '../../../tests/samples'

test('大きい画像を縮めてJPEGで保存する', async ({ page }) => {
  await page.goto('/#/image-compress')
  await page.locator('input[type=file]').setInputFiles({ name: '写真.png', mimeType: 'image/png', buffer: await makePng(page, 2400, 1200) })
  await expect(page.getByText('1920 × 960')).toBeVisible()
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'まとめて保存' }).click()])
  expect(download.suggestedFilename()).toBe('写真_軽量.jpg')
})

test('軽くならない写真は元のファイルのまま保存し、撮影情報が残ることを知らせる', async ({ page }) => {
  await page.goto('/#/image-compress')
  const buffer = Buffer.from(await page.evaluate(async () => {
    const c = Object.assign(document.createElement('canvas'), { width: 300, height: 200 })
    const ctx = c.getContext('2d')!
    for (let i = 0; i < 600; i++) {
      ctx.fillStyle = `hsl(${(i * 47) % 360} 70% 50%)`
      ctx.fillRect((i * 37) % 300, (i * 53) % 200, 20, 20)
    }
    const blob = await new Promise<Blob>((done) => c.toBlob((b) => done(b!), 'image/jpeg', 0.3))
    return [...new Uint8Array(await blob.arrayBuffer())]
  }))
  await page.locator('input[type=file]').setInputFiles({ name: 'photo.jpg', mimeType: 'image/jpeg', buffer })
  await expect(page.getByText('1 枚は、作り直すとかえって重くなる')).toBeVisible()
  await expect(page.locator('tbody tr')).toContainText('元のまま')
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'まとめて保存' }).click()])
  expect(download.suggestedFilename()).toBe('photo.jpg')
  expect((await readFile(await download.path())).equals(buffer)).toBe(true)
  await page.getByRole('radio', { name: 'PNG' }).check()
  await expect(page.getByText('かえって重くなる')).toBeHidden()
})

test('GIF は最初の1コマだけになると知らせる', async ({ page }) => {
  await page.goto('/#/image-compress')
  await page.locator('input[type=file]').setInputFiles({ name: 'a.gif', mimeType: 'image/gif', buffer: Buffer.from('R0lGODlhAQABAIAAAP8AAAAAACwAAAAAAQABAAACAkQBADs=', 'base64') })
  await expect(page.getByText('最初の1コマだけ')).toBeVisible()
})

test('大きさの書かれていない SVG も開ける', async ({ page }) => {
  await page.goto('/#/image-compress')
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 12"><path d="M0 0h24v12H0z" fill="red"/></svg>'
  await page.locator('input[type=file]').setInputFiles({ name: 'icon.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(svg) })
  await expect(page.getByText('1024 × 512')).toBeVisible()
})

test('WebP を書き出せない Safari では、選択肢に出さない', async ({ page }) => {
  // 検査用の WebKit は WebP を書き出せるので、本物の Safari のように PNG を返させる
  await page.addInitScript(() => {
    const real = HTMLCanvasElement.prototype.toDataURL
    HTMLCanvasElement.prototype.toDataURL = function (type, quality) {
      return real.call(this, type === 'image/webp' ? 'image/png' : type, quality)
    }
  })
  await page.goto('/#/image-compress')
  const buffer = Buffer.from('UklGRiQAAABXRUJQVlA4IBgAAAAwAQCdASoBAAEAAUAmJaQAA3AA/vuUAAA=', 'base64')
  const file = { name: 'a.webp', mimeType: 'image/webp', buffer }
  await page.locator('input[type=file]').setInputFiles(file)
  await expect(page.getByRole('radio', { name: 'JPEG' })).toBeVisible()
  await expect(page.getByRole('radio', { name: 'WebP' })).toHaveCount(0)
  for (const id of ['image-crop', 'image-redact']) {
    await page.goto(`/#/${id}`)
    await page.locator('input[type=file]').setInputFiles(file)
    await expect(page.getByLabel('形式')).toHaveValue('image/png')
    await expect(page.getByLabel('形式').locator('option')).toHaveText(['JPEG', 'PNG'])
  }
})

test('形式を変えた直後は、前の設定で作ったものを保存できない', async ({ page }) => {
  await page.clock.install()
  await page.goto('/#/image-compress')
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="10"><path d="M0 0h20v10H0z" fill="red"/></svg>'
  await page.locator('input[type=file]').setInputFiles({ name: 'a.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(svg) })
  const save = page.getByRole('button', { name: 'まとめて保存' })
  await expect(save).toBeEnabled()
  await page.clock.pauseAt(Date.now() + 60_000)
  await page.getByRole('radio', { name: 'WebP' }).check()
  await expect(save).toBeDisabled()
  await page.clock.resume()
  await expect(save).toBeEnabled()
  const [download] = await Promise.all([page.waitForEvent('download'), save.click()])
  expect(download.suggestedFilename()).toBe('a_軽量.webp')
})
