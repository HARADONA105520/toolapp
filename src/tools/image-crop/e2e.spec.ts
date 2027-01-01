import { readFile } from 'node:fs/promises'
import type { Download, Page } from '@playwright/test'
import { expect, test } from '../../../tests/fixtures'
import { makePng } from '../../../tests/samples'

const open = async (page: Page, width: number, height: number, name = '写真.png') => {
  await page.locator('input[type=file]').setInputFiles({ name, mimeType: 'image/png', buffer: await makePng(page, width, height) })
  await expect(page.locator('.crop-stage canvas')).toBeVisible()
}
const save = async (page: Page): Promise<Download> => (await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: '切り抜いて保存' }).click()]))[0]

/** 保存した画像の大きさと、指定した場所の色 */
async function look(page: Page, download: Download, points: [number, number][]) {
  const base64 = (await readFile(await download.path())).toString('base64')
  return page.evaluate(
    async ([data, at]) => {
      const image = await createImageBitmap(new Blob([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))]))
      const c = document.createElement('canvas')
      c.width = image.width
      c.height = image.height
      const g = c.getContext('2d')!
      g.drawImage(image, 0, 0)
      return { size: [image.width, image.height], colors: at.map(([x, y]) => [...g.getImageData(x, y, 1, 1).data].slice(0, 3).join()) }
    },
    [base64, points] as const,
  )
}
const RED = '208,0,0'
const BLUE = '0,0,208'
const values = (page: Page) => Promise.all(['左から（px）', '上から（px）', '幅（px）', '高さ（px）'].map(async (l) => Number(await page.getByLabel(l).inputValue())))

/** ファイルを開くのを遅くして、読み込みの途中の操作を確かめる */
const slowOpen = (page: Page) =>
  page.evaluate(() => {
    const original = window.createImageBitmap
    window.createImageBitmap = (async (source: ImageBitmapSource, ...rest: never[]) => {
      if (source instanceof File) await new Promise((done) => setTimeout(done, 400))
      return original(source, ...rest)
    }) as typeof createImageBitmap
  })

test.beforeEach(({ page }) => page.goto('/#/image-crop').then(() => {}))

test('数値で決めた範囲を、もとの解像度で切り抜く', async ({ page }) => {
  await open(page, 3000, 2000)
  await page.getByLabel('幅（px）').fill('1001')
  await page.getByLabel('高さ（px）').fill('501')
  await page.getByLabel('左から（px）').fill('1000')
  await page.getByLabel('左から（px）').press('Enter')
  await expect(page.getByRole('status').first()).toContainText('1001 × 501 px で保存します')
  const download = await save(page)
  expect(download.suggestedFilename()).toBe('写真_切り抜き.png')
  // 赤と青の境目は x = 1500。1画素もずれず、にじまない
  expect(await look(page, download, [[0, 0], [499, 250], [500, 250], [1000, 500]])).toEqual({ size: [1001, 501], colors: [RED, RED, BLUE, BLUE] })
})

test('回して反転しても、見えているとおりに切り抜く', async ({ page }) => {
  await open(page, 400, 200)
  await page.getByRole('button', { name: '右に90度回す' }).click() // 上が赤、下が青
  expect(await look(page, await save(page), [[100, 10], [100, 199], [100, 200], [100, 390]])).toEqual({ size: [200, 400], colors: [RED, RED, BLUE, BLUE] })
  await page.getByRole('button', { name: '左に90度回す' }).click()
  await page.getByRole('button', { name: '左右を反転' }).click()
  await page.getByLabel('幅（px）').fill('210')
  await page.getByLabel('幅（px）').press('Enter')
  expect(await look(page, await save(page), [[0, 0], [199, 0], [200, 0]])).toEqual({ size: [210, 200], colors: [BLUE, BLUE, RED] })
})

test('つまみ・枠・枠の外をマウスで引く', async ({ page }) => {
  await open(page, 1000, 800)
  let stage = { x: 0, y: 0, width: 0, height: 0 }
  const measure = async () => {
    await page.locator('.crop-area').evaluate((n) => n.scrollIntoView({ block: 'center' }))
    stage = (await page.locator('.crop-stage').boundingBox())!
  }
  await measure()
  const at = (x: number, y: number) => [stage.x + (x / 1000) * stage.width, stage.y + (y / 800) * stage.height] as const
  const pull = async (from: readonly [number, number], to: readonly [number, number]) => {
    await page.mouse.move(...from)
    await page.mouse.down()
    await page.mouse.move((from[0] + to[0]) / 2, (from[1] + to[1]) / 2)
    await page.mouse.move(...to)
    await page.mouse.up()
  }
  const near = async (want: number[]) => {
    for (const [i, v] of (await values(page)).entries()) expect(Math.abs(v - want[i]!), `${i}: ${v} と ${want[i]}`).toBeLessThanOrEqual(3)
  }
  await pull(at(1000, 800), at(600, 500))
  await near([0, 0, 600, 500])
  await pull(at(300, 250), at(500, 350))
  await near([200, 100, 600, 500])
  await pull(at(200, 350), at(100, 700)) // 左の辺。上下には変わらない
  await near([100, 100, 700, 500])
  await page.mouse.click(...at(950, 750)) // 押しただけでは枠は消えない
  await near([100, 100, 700, 500])
  await pull(at(950, 750), at(850, 650))
  await near([850, 650, 100, 100])
  await page.getByLabel('縦横比').selectOption('1:1')
  await page.getByRole('button', { name: '枠を最大に戻す' }).click()
  expect(await values(page)).toEqual([100, 0, 800, 800])
  await measure() // ボタンを押すと画面が動くことがある
  await pull(at(900, 800), at(500, 400))
  await near([100, 0, 400, 400])
  const [, , w, h] = await values(page)
  expect(w).toBe(h)
})

test('キーボードだけで動かす', async ({ page }) => {
  await open(page, 1000, 800)
  await page.getByLabel('縦横比').selectOption('35:45')
  expect(await values(page)).toEqual([189, 0, 622, 800])
  await page.getByRole('button', { name: '縦と横を入れ替える' }).click()
  expect((await values(page)).slice(2)).toEqual([800, 622].map((v) => expect.closeTo(v, -1)))
  await page.getByLabel('縦横比').selectOption('free')
  await page.getByRole('button', { name: '枠を最大に戻す' }).click()
  await page.getByRole('application', { name: '切り抜く枠' }).focus()
  await page.keyboard.press('Shift+ArrowLeft')
  await page.keyboard.press('Control+Shift+ArrowUp')
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('Control+ArrowLeft')
  expect(await values(page)).toEqual([4, 0, 995, 799])
})

test('おかしな数値は範囲に収め、空なら元に戻す', async ({ page }) => {
  await open(page, 100, 80)
  for (const [text, shown] of [['99999', '100'], ['-3', '1'], ['', '1'], ['40.6', '41']] as const) {
    await page.getByLabel('幅（px）').fill(text)
    await page.getByLabel('幅（px）').blur()
    await expect(page.getByLabel('幅（px）')).toHaveValue(shown)
  }
})

test('読めないファイルは知らせ、開いている画像はそのまま残る', async ({ page }) => {
  await open(page, 100, 80)
  await page.locator('input[type=file]').setInputFiles({ name: '壊れ.png', mimeType: 'image/png', buffer: Buffer.from('not an image') })
  await expect(page.getByText('画像として読めませんでした')).toBeVisible()
  expect((await look(page, await save(page), [])).size).toEqual([100, 80])
})

test('開いている途中で別の道具へ移ったら、失敗の知らせを出さない', async ({ page }) => {
  await slowOpen(page)
  await page.locator('input[type=file]').setInputFiles({ name: '壊れ.png', mimeType: 'image/png', buffer: Buffer.from('x') })
  await page.goto('/#/text-count')
  await expect(page.locator('[data-tool=image-crop]')).toHaveCount(0)
  await page.waitForTimeout(1000)
  await expect(page.locator('.toast')).toHaveCount(0)
})

test('比を固定して左右を反転しても、枠の大きさは変わらない', async ({ page }) => {
  await open(page, 1000, 800)
  await page.getByLabel('縦横比').selectOption('16:9')
  const flip = page.getByRole('button', { name: '左右を反転' })
  await flip.scrollIntoViewIfNeeded()
  const b = (await page.locator('.crop-stage').boundingBox())!
  // 引いた距離の端数しだいで1画素ずれることがあったので、少しずつ変えて何度も試す
  for (let i = 0; i < 70; i++) {
    await page.getByRole('button', { name: '枠を最大に戻す' }).evaluate((n: HTMLElement) => n.click())
    await page.mouse.move(b.x + b.width - 1, b.y + 1)
    await page.mouse.down()
    await page.mouse.move(b.x + b.width - 60 - i * 5, b.y + 60 + i * 3)
    await page.mouse.up()
    const [x, y, w, h] = await values(page)
    await flip.evaluate((n: HTMLElement) => n.click())
    expect(await values(page)).toEqual([1000 - x! - w!, y, w, h])
  }
})

test('とても縦に長い画像は、枠の中でスクロールして見られる幅で出す', async ({ page }) => {
  await open(page, 1080, 12000)
  const stage = page.locator('.crop-stage')
  const area = page.locator('.crop-area')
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
  for (const [i, v] of (await values(page)).entries()) expect(Math.abs(v - [100, 11500, 800, 400][i]!)).toBeLessThanOrEqual(8)
  expect((await look(page, await save(page), [])).size).toEqual((await values(page)).slice(2))
  // キーボードで動かすと、枠が見える所までついてくる
  await page.getByLabel('上から（px）').fill('0')
  await page.getByLabel('上から（px）').blur()
  await page.locator('.crop-box').evaluate((n) => (n as HTMLElement).focus({ preventScroll: true }))
  await page.keyboard.press('ArrowDown')
  await expect(page.locator('.crop-box')).toBeInViewport()
  // 細すぎる画像でも、画面が果てしなく長くならない
  await open(page, 2, 9000)
  await expect(page.getByRole('status').first()).toContainText('もとは 2 × 9000 px')
  expect((await stage.boundingBox())!.height).toBeLessThanOrEqual(8000)
  await open(page, 400, 300)
  await expect(page.getByRole('status').first()).toContainText('もとは 400 × 300 px')
  expect(await area.evaluate((n) => getComputedStyle(n).overflowY)).toBe('visible')
})

test.describe('指での操作', () => {
  test.use({ hasTouch: true, viewport: { width: 375, height: 780 } })
  test('角を引いても画面は動かず、枠だけが変わる', async ({ browserName, page }) => {
    test.skip(browserName !== 'chromium', '指の操作をまねる機能は Chromium にしかない')
    await open(page, 1000, 800)
    const box = page.locator('.crop-stage')
    await box.scrollIntoViewIfNeeded()
    const b = (await box.boundingBox())!
    const before = await page.evaluate(() => scrollY)
    const cdp = await page.context().newCDPSession(page)
    const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', x: number, y: number) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] })
    await touch('touchStart', b.x + b.width - 2, b.y + b.height - 2)
    for (const k of [0.9, 0.7, 0.5]) await touch('touchMove', b.x + b.width * k, b.y + b.height * k)
    await touch('touchEnd', 0, 0)
    const [x, y, w, h] = await values(page)
    expect([x, y]).toEqual([0, 0])
    expect(Math.abs(w! - 500)).toBeLessThan(20)
    expect(Math.abs(h! - 400)).toBeLessThan(20)
    expect(await page.evaluate(() => scrollY)).toBe(before)
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0)
  })
})
