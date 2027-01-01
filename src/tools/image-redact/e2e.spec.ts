import { readFile } from 'node:fs/promises'
import type { Download, Page } from '@playwright/test'
import { expect, test } from '../../../tests/fixtures'
import { makePng } from '../../../tests/samples'

const MARKER = 'EXIF-TEST-MARKER'

/** 横倒しで撮ったことにした（向き = 6）EXIF を、JPEG の先頭に差し込む */
function withExif(jpeg: Buffer): Buffer {
  const text = Buffer.from(`${MARKER}\0`, 'latin1')
  const tiff = Buffer.alloc(38 + text.length)
  tiff.write('MM\0*', 0, 'latin1')
  tiff.writeUInt32BE(8, 4)
  tiff.writeUInt16BE(2, 8)
  tiff.writeUInt16BE(0x010e, 10) // 説明の文
  tiff.writeUInt16BE(2, 12)
  tiff.writeUInt32BE(text.length, 14)
  tiff.writeUInt32BE(38, 18)
  tiff.writeUInt16BE(0x0112, 22) // 向き
  tiff.writeUInt16BE(3, 24)
  tiff.writeUInt32BE(1, 26)
  tiff.writeUInt16BE(6, 30)
  text.copy(tiff, 38)
  const body = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff])
  const head = Buffer.from([0xff, 0xe1, 0, 0])
  head.writeUInt16BE(body.length + 2, 2)
  return Buffer.concat([jpeg.subarray(0, 2), head, body, jpeg.subarray(2)])
}

/** 1画素ごとの白黒の市松模様。隠し残しがあれば必ず見つかる */
async function checkerPng(page: Page, width: number, height: number): Promise<Buffer> {
  const base64 = await page.evaluate(
    ([w, h]) => {
      const c = document.createElement('canvas')
      c.width = w
      c.height = h
      const g = c.getContext('2d')!
      const d = g.createImageData(w, h)
      for (let i = 0; i < w * h; i++) d.data.set((i + Math.floor(i / w)) % 2 ? [255, 255, 255, 255] : [0, 60, 0, 255], i * 4)
      g.putImageData(d, 0, 0)
      return c.toDataURL().split(',')[1]!
    },
    [width, height] as const,
  )
  return Buffer.from(base64, 'base64')
}

const open = async (page: Page, buffer: Buffer, name = '画面.png', mimeType = 'image/png') => {
  await page.locator('input[type=file]').setInputFiles({ name, mimeType, buffer })
  await expect(page.locator('.redact-stage canvas')).toBeVisible()
}
const save = async (page: Page): Promise<Download> => (await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: '隠して保存' }).click()]))[0]

/** 画像の割合（0〜1）で場所を決めて引く */
async function pull(page: Page, from: [number, number], to: [number, number]) {
  await page.locator('.redact-area').evaluate((n) => n.scrollIntoView({ block: 'center' }))
  const b = (await page.locator('.redact-stage').boundingBox())!
  await page.mouse.move(b.x + from[0] * b.width, b.y + from[1] * b.height)
  await page.mouse.down()
  await page.mouse.move(b.x + ((from[0] + to[0]) / 2) * b.width, b.y + ((from[1] + to[1]) / 2) * b.height)
  await page.mouse.move(b.x + to[0] * b.width, b.y + to[1] * b.height)
  await page.mouse.up()
}

/** 保存した画像の大きさと、四角の中にある色の種類 */
async function look(page: Page, download: Download, rects: [number, number, number, number][]) {
  const base64 = (await readFile(await download.path())).toString('base64')
  return page.evaluate(
    async ([data, areas]) => {
      const image = await createImageBitmap(new Blob([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))]))
      const c = document.createElement('canvas')
      c.width = image.width
      c.height = image.height
      const g = c.getContext('2d')!
      g.drawImage(image, 0, 0)
      const colors = areas.map(([x, y, w, h]) => {
        const d = g.getImageData(x, y, w, h).data
        const set = new Set<string>()
        for (let i = 0; i < d.length; i += 4) set.add(`${d[i]},${d[i + 1]},${d[i + 2]},${d[i + 3]}`)
        return [...set]
      })
      return { size: [image.width, image.height], colors }
    },
    [base64, rects] as const,
  )
}

/** ファイルを開くのを遅くして、読み込みの途中の操作を確かめる */
const slowOpen = (page: Page) =>
  page.evaluate(() => {
    const original = window.createImageBitmap
    window.createImageBitmap = (async (source: ImageBitmapSource, ...rest: never[]) => {
      if (source instanceof File) await new Promise((done) => setTimeout(done, 400))
      return original(source, ...rest)
    }) as typeof createImageBitmap
  })

test.beforeEach(({ page }) => page.goto('/#/image-redact').then(() => {}))

test('囲んだ所を、もとの解像度で1画素も残さず黒く塗る', async ({ page }) => {
  await open(page, await checkerPng(page, 2400, 1600))
  await expect(page.getByRole('button', { name: '隠して保存' })).toBeDisabled()
  await pull(page, [0.25, 0.25], [0.5, 0.5])
  await expect(page.getByText('1 か所を隠して、2400 × 1600 px で保存します')).toBeVisible()
  const download = await save(page)
  expect(download.suggestedFilename()).toBe('画面_隠した画像.png')
  const { size, colors } = await look(page, download, [[606, 406, 588, 388], [0, 0, 2400, 390]])
  expect(size).toEqual([2400, 1600])
  expect(colors[0]).toEqual(['0,0,0,255'])
  expect(colors[1]!.sort()).toEqual(['0,60,0,255', '255,255,255,255']) // 囲みの外は変わらない
})

for (const kind of ['モザイク', 'ぼかし']) {
  test(`${kind}の中に、もとの画素の色が残らない`, async ({ page }) => {
    await open(page, await checkerPng(page, 800, 600))
    await page.getByRole('radio', { name: kind }).check()
    await pull(page, [0.25, 0.25], [0.75, 0.75])
    const { colors } = await look(page, await save(page), [[202, 152, 396, 296]])
    // 細かい白黒は、どこを取っても同じ平均の色になる
    for (const c of colors[0]!) {
      const [r, g, b] = c.split(',').map(Number)
      expect(Math.abs(r! - 127.5)).toBeLessThan(6)
      expect(Math.abs(g! - 157.5)).toBeLessThan(6)
      expect(Math.abs(b! - 127.5)).toBeLessThan(6)
    }
  })
}

test('写真の向きを直して隠し、EXIF を残さない', async ({ page }) => {
  const jpeg = withExif(await makePng(page, 600, 400, 'image/jpeg'))
  expect(jpeg.includes(MARKER)).toBe(true)
  await open(page, jpeg, '写真.jpg', 'image/jpeg')
  await page.getByRole('button', { name: '中央に囲みを足す' }).click()
  for (const [type, ext] of [['image/jpeg', 'jpg'], ['image/png', 'png'], ['image/webp', 'webp']] as const) {
    await page.getByLabel('形式').selectOption(type)
    const download = await save(page)
    expect(download.suggestedFilename()).toBe(`写真_隠した画像.${ext}`)
    const bytes = await readFile(await download.path())
    for (const mark of [MARKER, 'Exif', 'eXIf', 'EXIF', 'http://ns.adobe.com/xap']) expect(bytes.includes(mark), `${ext} に ${mark}`).toBe(false)
    expect((await look(page, download, [])).size).toEqual([400, 600])
  }
})

test('元に戻す・個別に消す・隠し方を変える', async ({ page }) => {
  await open(page, await checkerPng(page, 800, 600))
  await pull(page, [0.1, 0.1], [0.3, 0.3])
  await pull(page, [0.5, 0.5], [0.8, 0.8])
  const boxes = page.locator('.redact-box')
  await expect(boxes).toHaveCount(2)
  await pull(page, [0.2, 0.2], [0.3, 0.2]) // 1つ目を右へ動かす
  await expect(boxes).toHaveCount(2)
  const left = () => boxes.first().evaluate((n) => parseFloat(n.style.left))
  expect(Math.abs((await left()) - 20)).toBeLessThan(1)
  await page.keyboard.press('Control+z')
  expect(Math.abs((await left()) - 10)).toBeLessThan(1)

  await page.getByLabel('2 の隠し方').focus()
  await page.getByLabel('2 の隠し方').selectOption('mosaic')
  await expect(page.getByLabel('2 の隠し方')).toBeFocused()
  await page.getByRole('button', { name: '隠す場所 1 を消す' }).click()
  await expect(boxes).toHaveCount(1)
  await expect(page.getByLabel('1 の隠し方')).toHaveValue('mosaic')
  await page.getByRole('button', { name: '元に戻す' }).click()
  await page.getByRole('button', { name: '元に戻す' }).click()
  await expect(page.getByLabel('2 の隠し方')).toHaveValue('fill')
  await page.getByRole('button', { name: 'すべて消す' }).click()
  await expect(boxes).toHaveCount(0)
  await page.getByRole('button', { name: '元に戻す' }).click()
  await expect(boxes).toHaveCount(2)
  for (let i = 0; i < 2; i++) await page.getByRole('button', { name: '元に戻す' }).click()
  await expect(boxes).toHaveCount(0)
  await expect(page.getByRole('button', { name: '元に戻す' })).toBeDisabled()
})

test('キーボードだけで囲み、動かし、消す', async ({ page }) => {
  await open(page, await checkerPng(page, 800, 600))
  await page.getByRole('button', { name: '中央に囲みを足す' }).focus()
  await page.keyboard.press('Enter')
  const box = page.getByRole('application', { name: '隠す場所 1（黒塗り）' })
  await expect(box).toBeFocused()
  await expect(page.getByText('200 × 150', { exact: true })).toBeVisible()
  await page.keyboard.press('Shift+ArrowRight')
  await page.keyboard.press('Shift+ArrowDown')
  await page.keyboard.press('Control+Shift+ArrowRight')
  await expect(page.getByText('205 × 154', { exact: true })).toBeVisible()
  for (let i = 0; i < 100; i++) await page.keyboard.press('ArrowLeft')
  const { colors } = await look(page, await save(page), [[0, 225, 205, 154]])
  expect(colors[0]).toEqual(['0,0,0,255'])
  await box.focus()
  await page.keyboard.press('Delete')
  await expect(box).toHaveCount(0)
  await expect(page.getByRole('button', { name: '中央に囲みを足す' })).toBeFocused()
})

test('角のつまみで大きさを変える。押しただけでは囲みはできない', async ({ page }) => {
  await open(page, await checkerPng(page, 800, 600))
  await pull(page, [0.2, 0.2], [0.2, 0.2])
  await expect(page.locator('.redact-box')).toHaveCount(0)
  await pull(page, [0.2, 0.2], [0.4, 0.4])
  const b = (await page.locator('.redact-handle.is-right.is-bottom').boundingBox())!
  const s = (await page.locator('.redact-stage').boundingBox())!
  await page.mouse.move(b.x + 14, b.y + 14)
  await page.mouse.down()
  await page.mouse.move(b.x + 14 + s.width * 0.3, b.y + 14 + s.height * 0.3)
  await page.mouse.up()
  const width = await page.locator('.redact-box').evaluate((n) => parseFloat(n.style.width))
  expect(Math.abs(width - 50)).toBeLessThan(1)
})

test('読めないファイルは知らせる', async ({ page }) => {
  await page.locator('input[type=file]').setInputFiles({ name: '壊れ.jpg', mimeType: 'image/jpeg', buffer: Buffer.from([0xff, 0xd8, 0xff]) })
  await expect(page.getByText('画像として読めませんでした')).toBeVisible()
  await expect(page.getByRole('button', { name: '隠して保存' })).toBeHidden()
})

test('狭い画面でも、囲みを足して横にはみ出さない', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 780 })
  await open(page, await checkerPng(page, 1600, 900))
  await page.getByRole('button', { name: '中央に囲みを足す' }).click()
  for (let i = 0; i < 100; i++) await page.keyboard.press('ArrowRight')
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0)
})

test('開いている途中で別の道具へ移ったら、失敗の知らせを出さない', async ({ page }) => {
  await slowOpen(page)
  await page.locator('input[type=file]').setInputFiles({ name: '壊れ.png', mimeType: 'image/png', buffer: Buffer.from('x') })
  await page.goto('/#/text-count')
  await expect(page.locator('[data-tool=image-redact]')).toHaveCount(0)
  await page.waitForTimeout(1000)
  await expect(page.locator('.toast')).toHaveCount(0)
})

test('保存している間は、囲みを動かしても二重に保存できず、囲みがなくなれば押せないまま', async ({ page }) => {
  await page.evaluate(() => {
    const original = HTMLCanvasElement.prototype.toBlob
    HTMLCanvasElement.prototype.toBlob = function (...args) {
      setTimeout(() => original.apply(this, args), 2000)
    }
  })
  await open(page, await checkerPng(page, 400, 300))
  await page.getByRole('button', { name: '中央に囲みを足す' }).click()
  const button = page.getByRole('button', { name: '隠して保存' })
  const done = page.waitForEvent('download')
  await button.click()
  await page.locator('.redact-box').press('ArrowLeft')
  expect(await button.isDisabled()).toBe(true)
  await page.getByRole('button', { name: 'すべて消す' }).click()
  await done
  await expect(button).not.toHaveAttribute('aria-busy', 'true')
  await page.waitForTimeout(100)
  expect(await button.isDisabled()).toBe(true)
  await page.getByRole('button', { name: '元に戻す' }).click()
  await expect(button).toBeEnabled()
})

test('端に着いた囲みを同じ向きへ動かしても、「元に戻す」は空振りしない', async ({ page }) => {
  await open(page, await checkerPng(page, 400, 300))
  await page.getByRole('button', { name: '中央に囲みを足す' }).click()
  const box = page.locator('.redact-box')
  for (let i = 0; i < 80; i++) await page.keyboard.press('ArrowLeft')
  expect(await box.evaluate((n) => n.style.left)).toBe('0%')
  await page.getByRole('button', { name: '元に戻す' }).focus()
  await box.press('ArrowLeft')
  await page.getByRole('button', { name: '元に戻す' }).click()
  expect(await box.evaluate((n) => n.style.left)).toBe('37.5%')
})

test('とても縦に長い画像は、枠の中でスクロールして囲める幅で出す', async ({ page }) => {
  await open(page, await checkerPng(page, 1080, 12000))
  const stage = page.locator('.redact-stage')
  const area = page.locator('.redact-area')
  expect((await stage.boundingBox())!.width).toBeGreaterThan(300)
  expect((await area.boundingBox())!.height).toBeLessThan(860)
  await area.evaluate((n) => n.scrollIntoView({ block: 'center' }))
  await area.evaluate((n) => (n.scrollTop = n.scrollHeight))
  const b = (await stage.boundingBox())!
  const at = (x: number, y: number) => [b.x + (x / 1080) * b.width, b.y + (y / 12000) * b.height] as const
  await page.mouse.move(...at(100, 11500))
  await page.mouse.down()
  await page.mouse.move(...at(500, 11700))
  await page.mouse.move(...at(900, 11900))
  await page.mouse.up()
  const { size, colors } = await look(page, await save(page), [[105, 11505, 790, 390], [0, 0, 1080, 11490]])
  expect(size).toEqual([1080, 12000])
  expect(colors[0]).toEqual(['0,0,0,255'])
  expect(colors[1]!.length).toBe(2)
  await page.getByRole('button', { name: '中央に囲みを足す' }).click()
  await expect(page.locator('.redact-box').nth(1)).toBeInViewport()
})

test.describe('指での操作', () => {
  test.use({ hasTouch: true, viewport: { width: 375, height: 780 } })
  test('指で引いて囲む間、画面は動かない', async ({ browserName, page }) => {
    test.skip(browserName !== 'chromium', '指の操作をまねる機能は Chromium にしかない')
    await open(page, await checkerPng(page, 4000, 3000))
    await page.locator('.redact-area').evaluate((n) => n.scrollIntoView({ block: 'center' }))
    const b = (await page.locator('.redact-stage').boundingBox())!
    const before = await page.evaluate(() => scrollY)
    const cdp = await page.context().newCDPSession(page)
    const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', k: number) =>
      cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: b.x + b.width * k, y: b.y + b.height * k }] })
    await touch('touchStart', 0.2)
    for (const k of [0.4, 0.6, 0.8]) await touch('touchMove', k)
    await touch('touchEnd', 0)
    await expect(page.locator('.redact-box')).toHaveCount(1)
    expect(await page.evaluate(() => scrollY)).toBe(before)
    // 4桁どうしの大きさでも、一覧の × が枠の中に収まる
    const [li, x] = await Promise.all([page.locator('.file-list li').boundingBox(), page.getByRole('button', { name: '隠す場所 1 を消す' }).boundingBox()])
    expect(x!.x + x!.width).toBeLessThanOrEqual(li!.x + li!.width)
  })
})
