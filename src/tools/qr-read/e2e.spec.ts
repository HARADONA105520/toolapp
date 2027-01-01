import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { Page } from '@playwright/test'
import { create, toBuffer } from 'qrcode'
import { expect, test } from '../../../tests/fixtures'

// 本物のカメラの代わりに、QRコードの映った映像をブラウザに渡す
const VIDEO = resolve('.cache/text-make/camera.y4m')
test.use({ launchOptions: { args: ['--use-fake-device-for-media-stream', `--use-file-for-fake-video-capture=${VIDEO}`] } })

function writeVideo(text: string | null): void {
  const [w, h] = [640, 480]
  const luma = Buffer.alloc(w * h, 235)
  if (text) {
    const { data, size } = create(text, { errorCorrectionLevel: 'M' }).modules
    const s = 8
    const [left, top] = [Math.floor((w - size * s) / 2), Math.floor((h - size * s) / 2)]
    for (let y = 0; y < size * s; y++) for (let x = 0; x < size * s; x++) if (data[Math.floor(y / s) * size + Math.floor(x / s)]) luma[(top + y) * w + left + x] = 16
  }
  const frame = Buffer.concat([Buffer.from('FRAME\n'), luma, Buffer.alloc((w * h) / 2, 128)])
  mkdirSync(resolve(VIDEO, '..'), { recursive: true })
  writeFileSync(VIDEO, Buffer.concat([Buffer.from(`YUV4MPEG2 W${w} H${h} F10:1 Ip A1:1 C420jpeg\n`), ...Array<Buffer>(10).fill(frame)]))
}

/** 使われたカメラをあとから調べられるようにする */
const spyCamera = (page: Page) =>
  page.addInitScript(() => {
    const seen: MediaStreamTrack[] = []
    Object.assign(window, { seenTracks: seen })
    const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices)
    navigator.mediaDevices.getUserMedia = async (c) => {
      const s = await real(c)
      seen.push(...s.getTracks())
      return s
    }
  })
const tracks = (page: Page) => page.evaluate(() => (window as unknown as { seenTracks: MediaStreamTrack[] }).seenTracks.map((t) => t.readyState))

const give = async (page: Page, buffer: Buffer, name = 'qr.png') => page.locator('input[type=file]').setInputFiles({ name, mimeType: 'image/png', buffer })
const content = (page: Page) => page.locator('pre')

/** 大きな白い紙の隅に、小さいQRコードを置いた画像 */
async function onPaper(page: Page, qr: Buffer, width: number, height: number, side: number): Promise<Buffer> {
  const data = await page.evaluate(
    async ([src, w, h, s]) => {
      const img = new Image()
      img.src = `data:image/png;base64,${src}`
      await img.decode()
      const c = document.createElement('canvas')
      c.width = w
      c.height = h
      const g = c.getContext('2d')!
      g.fillStyle = '#e8e4da'
      g.fillRect(0, 0, w, h)
      g.fillStyle = '#444'
      for (let y = 100; y < h - 200; y += 60) g.fillRect(100, y, w * 0.6, 14)
      g.drawImage(img, w - s - 150, h - s - 150, s, s)
      return c.toDataURL('image/png').split(',')[1]!
    },
    [qr.toString('base64'), width, height, side] as const,
  )
  return Buffer.from(data, 'base64')
}

test('リンクは行き先を見せ、確かめてから開く', async ({ page, context }) => {
  await page.goto('/#/qr-read')
  await give(page, await toBuffer('https://example.com@login.example.org/a?b=1'))
  await expect(content(page)).toHaveText('https://example.com@login.example.org/a?b=1')
  await expect(page.locator('.host')).toHaveText('login.example.org')
  await expect(page.locator('.link .notes')).toContainText('「@」より前')
  const link = page.getByRole('link', { name: '開く（新しいタブ）' })
  await expect(link).toBeHidden()
  await page.getByRole('button', { name: 'このリンクを開く…' }).click()
  await expect(link).toBeVisible()
  await expect(link).toHaveAttribute('rel', 'noopener noreferrer')
  await expect(link).toHaveAttribute('href', 'https://example.com@login.example.org/a?b=1')
  await page.getByRole('button', { name: 'やめる' }).click()
  await expect(link).toBeHidden()
  expect(context.pages()).toHaveLength(1)
})

test('危ない形のリンクは開けず、HTMLは文字のまま出る', async ({ page }) => {
  await page.goto('/#/qr-read')
  await give(page, await toBuffer('javascript:alert(1)'))
  await expect(page.locator('.kind')).toContainText('開けないリンク')
  await expect(page.locator('.tool-body a')).toHaveCount(0)
  await give(page, await toBuffer('<img src=x onerror=alert(1)>日本語'))
  await expect(content(page)).toHaveText('<img src=x onerror=alert(1)>日本語')
  await expect(page.locator('.tool-body img')).toHaveCount(0)
})

test('とても小さい画像、余白のない画像、大きい写真の隅の小さいQRコードを読む', async ({ page }) => {
  test.setTimeout(90_000)
  await page.goto('/#/qr-read')
  await give(page, await toBuffer('ちいさい', { scale: 1, margin: 0 }), '小.png')
  await expect(page.locator('.message')).toContainText('「小.png」から読み取りました')
  await expect(content(page)).toHaveText('ちいさい')
  await give(page, await onPaper(page, await toBuffer('https://example.com/corner', { scale: 8 }), 4000, 3000, 180), '大.png')
  await expect(page.locator('.message')).toContainText('「大.png」から読み取りました', { timeout: 60_000 })
  await expect(content(page)).toHaveText('https://example.com/corner')
})

/** 細かい字がびっしり並んだ、大きい書類の写真。side を渡すと隅にQRコードを置く */
async function densePage(page: Page, qr?: Buffer): Promise<Buffer> {
  const data = await page.evaluate(async (src) => {
    const c = document.createElement('canvas')
    c.width = 4000
    c.height = 3000
    const g = c.getContext('2d')!
    g.fillStyle = '#eee'
    g.fillRect(0, 0, 4000, 3000)
    g.fillStyle = '#222'
    g.font = '24px sans-serif'
    for (let y = 30, n = 0; y < 3000; y += 34) {
      let t = ''
      for (let i = 0; i < 165; i++) t += String.fromCharCode(0x4e00 + ((n = (n * 1103 + 12345) % 65536) % 3000))
      g.fillText(t, 20, y)
    }
    if (src) {
      const img = new Image()
      img.src = `data:image/png;base64,${src}`
      await img.decode()
      g.drawImage(img, 3400, 2400, 420, 420)
    }
    return c.toDataURL('image/jpeg', 0.9).split(',')[1]!
  }, qr?.toString('base64'))
  return Buffer.from(data, 'base64')
}

test('時間のかかる画像でも画面が固まらず、途中でやめられる', async ({ page }) => {
  test.setTimeout(120_000)
  await page.goto('/#/qr-read')
  await give(page, await toBuffer('準備')) // 部品の読み込みを先に済ませる
  await expect(content(page)).toHaveText('準備')
  const [plain, marked] = [await densePage(page), await densePage(page, await toBuffer('https://example.com/dense', { scale: 8 }))]
  await page.evaluate(() => {
    let last = performance.now()
    Object.assign(window, { longest: 0 })
    setInterval(() => {
      const now = performance.now()
      const w = window as unknown as { longest: number }
      w.longest = Math.max(w.longest, now - last)
      last = now
    }, 10)
  })
  await give(page, plain, '書類.jpg')
  await expect(page.locator('.progress')).toBeVisible()
  await page.waitForTimeout(8000)
  await page.getByRole('button', { name: '探すのをやめる' }).click()
  await expect(page.locator('.message')).toContainText('やめました')
  await expect(page.locator('.progress')).toBeHidden()
  await expect(page.getByRole('button', { name: '探すのをやめる' })).toBeHidden()
  // 画像を開いて縮める間だけは少し待つ
  expect(await page.evaluate(() => (window as unknown as { longest: number }).longest)).toBeLessThan(2000)

  await give(page, marked, '印つき.jpg')
  await expect(content(page)).toHaveText('https://example.com/dense', { timeout: 70_000 })
})

test('カメラが点くのを待つ間に画面が隠れたら、点いてもすぐ止める', async ({ browserName, page, context }) => {
  test.skip(browserName !== 'chromium', 'カメラの代わりの映像は Chromium でしか使えない')
  writeVideo(null)
  await context.grantPermissions(['camera'])
  await spyCamera(page)
  await page.goto('/#/qr-read')
  await page.getByRole('button', { name: 'カメラで読む' }).evaluate((b: HTMLButtonElement) => {
    b.click()
    Object.defineProperty(document, 'hidden', { value: true, configurable: true })
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await expect.poll(() => tracks(page)).toEqual(['ended'])
  await expect(page.locator('.message')).toContainText('カメラを止めました')
  await expect(page.getByRole('button', { name: 'カメラで読む' })).toBeVisible()
})

test('QRコードのない画像と壊れた画像では理由を出す', async ({ page }) => {
  await page.goto('/#/qr-read')
  await give(page, await onPaper(page, await toBuffer('x'), 500, 400, 1))
  await expect(page.locator('.message-error')).toContainText('見つけられませんでした')
  await give(page, Buffer.from('こわれた画像'))
  await expect(page.locator('.message-error')).toContainText('画像として読めませんでした')
  await expect(page.locator('.progress')).toBeHidden()
})

test('カメラは押したときだけ使い、読めたら止まる', async ({ browserName, page, context }) => {
  test.skip(browserName !== 'chromium', 'カメラの代わりの映像は Chromium でしか使えない')
  writeVideo('カメラのテスト')
  await context.grantPermissions(['camera'])
  await spyCamera(page)
  await page.goto('/#/qr-read')
  await expect(page.getByRole('button', { name: 'カメラで読む' })).toBeVisible()
  expect(await tracks(page)).toEqual([])
  await page.getByRole('button', { name: 'カメラで読む' }).click()
  await expect(content(page)).toHaveText('カメラのテスト', { timeout: 15_000 })
  expect(await tracks(page)).toEqual(['ended'])
  await expect(page.locator('video')).toBeHidden()
})

test('止めたとき、道具を離れたときにカメラが止まる', async ({ browserName, page, context }) => {
  test.skip(browserName !== 'chromium', 'カメラの代わりの映像は Chromium でしか使えない')
  writeVideo(null)
  await context.grantPermissions(['camera'])
  await spyCamera(page)
  await page.goto('/#/qr-read')
  await page.getByRole('button', { name: 'カメラで読む' }).click()
  await expect(page.locator('video')).toBeVisible()
  expect(await tracks(page)).toEqual(['live'])
  await page.getByRole('button', { name: 'カメラを止める' }).click()
  expect(await tracks(page)).toEqual(['ended'])

  await page.getByRole('button', { name: 'カメラで読む' }).click()
  await expect(page.locator('video')).toBeVisible()
  await page.evaluate(() => (location.hash = '#/'))
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('何をしますか')
  expect(await tracks(page)).toEqual(['ended', 'ended'])

  // 画面が隠れたとき
  await page.goto('/#/qr-read')
  await page.getByRole('button', { name: 'カメラで読む' }).click()
  await expect(page.locator('video')).toBeVisible()
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { value: true, configurable: true })
    document.dispatchEvent(new Event('visibilitychange'))
  })
  expect(await tracks(page)).toEqual(['ended', 'ended', 'ended'])
  await expect(page.locator('.message')).toContainText('カメラを止めました')
  await page.evaluate(() => {
    delete (document as unknown as { hidden?: boolean }).hidden
    location.hash = '#/'
  })
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('何をしますか')

  // 許可を待つ間に離れても、点いたままにならない
  await page.goto('/#/qr-read')
  await page.getByRole('button', { name: 'カメラで読む' }).evaluate((b: HTMLButtonElement) => {
    b.click()
    location.hash = '#/'
  })
  await expect.poll(() => tracks(page)).toEqual(['ended', 'ended', 'ended', 'ended'])
})

test('カメラが許可されないときは、代わりの方法を示す', async ({ page }) => {
  await page.addInitScript(() => {
    // 検査用の WebKit には mediaDevices が無いので、丸ごと差し替える
    Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia: () => Promise.reject(new DOMException('', 'NotAllowedError')) } })
  })
  await page.goto('/#/qr-read')
  await page.getByRole('button', { name: 'カメラで読む' }).click()
  await expect(page.locator('.message-error')).toContainText('許可されていません')
  await expect(page.getByRole('button', { name: 'カメラで読む' })).toBeEnabled()
})
