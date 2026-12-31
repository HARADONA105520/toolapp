import { readFile } from 'node:fs/promises'
import type { Page } from '@playwright/test'
import { degrees, PDFDocument, PDFName, rgb } from 'pdf-lib'
import { expect, test } from '../../../tests/fixtures'

async function sample(pages: { rotation?: number; offset?: boolean }[]): Promise<Buffer> {
  const doc = await PDFDocument.create()
  for (const p of pages) {
    const page = doc.addPage([400, 600])
    if (p.offset) {
      page.setMediaBox(-100, 50, 700, 900)
      page.setCropBox(37, 123, 400, 600)
    }
    page.setRotation(degrees(p.rotation ?? 0))
    page.drawRectangle({ x: p.offset ? 187 : 150, y: p.offset ? 373 : 250, width: 40, height: 40, color: rgb(1, 1, 0) })
  }
  return Buffer.from(await doc.save())
}
const upload = (page: Page, buffer: Buffer, name = '資料.pdf') => page.locator('input[type=file]').setInputFiles({ name, mimeType: 'application/pdf', buffer })

async function save(page: Page) {
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: '書き込んで保存' }).click()])
  return { name: download.suggestedFilename(), bytes: await readFile(await download.path()) }
}

/** 保存した PDF を画面と同じ方法で開き、文字の位置と向き、暗い画素の範囲を調べる（値はページの幅・高さに対する割合、上が 0） */
function inspect(page: Page, bytes: Buffer) {
  return page.evaluate(async (base64) => {
    const path = '/src/core/pdf.ts'
    const { openPdfForView, renderPage } = (await import(path)) as typeof import('../../core/pdf')
    const doc = await openPdfForView(Uint8Array.from(atob(base64), (c) => c.charCodeAt(0)))
    const out = []
    for (let n = 1; n <= doc.numPages; n++) {
      const p = await doc.getPage(n)
      const v = p.getViewport({ scale: 1 })
      const items = (await p.getTextContent()).items.flatMap((i) => ('str' in i && i.str.trim() ? [i] : []))
      const [a, b, c, d, e, f] = v.transform as number[]
      const texts = items.map((i) => {
        const t = i.transform as number[]
        return {
          str: i.str,
          right: Math.round(a! * t[0]! + c! * t[1]!) + 0, // 文字の進む向きの横の成分。まっすぐなら文字の大きさと同じ
          down: Math.round(b! * t[0]! + d! * t[1]!) + 0, // + 0 は -0 を 0 にするため
          x: (a! * t[4]! + c! * t[5]! + e!) / v.width,
          y: (b! * t[4]! + d! * t[5]! + f!) / v.height,
        }
      })
      const canvas = await renderPage(doc, n, 1)
      const { width, height } = canvas
      const px = canvas.getContext('2d')!.getImageData(0, 0, width, height).data
      const dark = { left: 1, right: 0, top: 1, bottom: 0, topRight: 0, bottomLeft: 0 }
      for (let y = 0; y < height; y++)
        for (let x = 0; x < width; x++) {
          const i = (y * width + x) * 4
          if (px[i]! > 235 || px[i + 2]! < 30) continue // 白い紙と、黄色い四角は数えない
          dark.left = Math.min(dark.left, x / width)
          dark.right = Math.max(dark.right, x / width)
          dark.top = Math.min(dark.top, y / height)
          dark.bottom = Math.max(dark.bottom, y / height)
          if (x > width / 2 && y < height / 2) dark.topRight++
          if (x < width / 2 && y > height / 2) dark.bottomLeft++
        }
      out.push({ width: v.width, height: v.height, texts, dark })
    }
    await doc.loadingTask.destroy()
    return out
  }, bytes.toString('base64'))
}

const TURNS = [0, 90, 180, 270].flatMap((rotation) => [{ rotation }, { rotation, offset: true }])

test('回転したページや切り抜かれたページでも、番号が見たままの隅にまっすぐ出る', async ({ page }) => {
  await page.goto('/#/pdf-stamp')
  await upload(page, await sample(TURNS))
  for (const [label, right, bottom] of [['下の右', true, true], ['上の左', false, false]] as const) {
    await page.getByLabel('位置').selectOption({ label })
    const { name, bytes } = await save(page)
    expect(name).toBe('資料_番号入り.pdf')
    const pages = await inspect(page, bytes)
    expect(pages.map((p) => p.texts.map((t) => t.str))).toEqual(TURNS.map((_, i) => [`${i + 1}`]))
    for (const p of pages) {
      expect(p.texts[0]).toMatchObject({ right: 10, down: 0 })
      if (right) expect(p.dark.left).toBeGreaterThan(0.85)
      else expect(p.dark.right).toBeLessThan(0.15)
      if (bottom) expect(p.dark.top).toBeGreaterThan(0.9)
      else expect(p.dark.bottom).toBeLessThan(0.1)
      expect(p.dark.right - p.dark.left).toBeGreaterThan(0) // 見える範囲の中に描かれている
    }
  }
})

test('透かしは回転したページでも正しい向きで中央に出る', async ({ page }) => {
  await page.goto('/#/pdf-stamp')
  await upload(page, await sample(TURNS))
  await page.getByLabel('ページ番号を入れる').uncheck()
  await page.getByLabel('透かしを入れる').check()
  await page.getByLabel('文字').fill('L')
  await page.getByRole('radio', { name: '横', exact: true }).check()
  await page.getByLabel('濃さ').fill('100')
  const { name, bytes } = await save(page)
  expect(name).toBe('資料_透かし入り.pdf')
  for (const p of await inspect(page, bytes)) {
    expect(p.texts).toEqual([])
    expect(p.dark.left + p.dark.right).toBeCloseTo(1, 1)
    expect(p.dark.top + p.dark.bottom).toBeCloseTo(1, 1)
    // L は左下に線があり、右上は空いている
    expect(p.dark.bottomLeft).toBeGreaterThan(500)
    expect(p.dark.topRight).toBeLessThan(p.dark.bottomLeft / 10)
  }
})

test('表紙を除いた見本と、日本語の透かし', async ({ page }) => {
  await page.goto('/#/pdf-stamp')
  await upload(page, await sample([{}, {}, {}]))
  await expect(page.getByRole('img', { name: '1 ページ目の見本（番号 1）' })).toBeVisible()
  await page.getByRole('radio', { name: '1 / 10', exact: true }).check()
  await page.getByLabel('表紙（1ページ目）には書かない').check()
  await expect(page.getByRole('img', { name: '1 ページ目の見本', exact: true })).toBeVisible()
  await page.getByRole('button', { name: '次のページ' }).click()
  await expect(page.getByRole('img', { name: '2 ページ目の見本（番号 1 / 2）' })).toBeVisible()
  await page.getByLabel('透かしを入れる').check()
  await page.getByLabel('文字').fill('複製を禁じます')
  const { name, bytes } = await save(page)
  expect(name).toBe('資料_番号・透かし入り.pdf')
  const pages = await inspect(page, bytes)
  expect(pages.map((p) => p.texts.map((t) => t.str))).toEqual([[], ['1 / 2'], ['2 / 2']])
  expect(pages[0]!.dark.right - pages[0]!.dark.left).toBeGreaterThan(0.5)
})

test('足りない指定や読めないファイルは、理由を出して保存させない', async ({ page }) => {
  await page.goto('/#/pdf-stamp')
  await upload(page, Buffer.from('PDF ではない'), '壊れ.pdf')
  await expect(page.getByText('PDF として読めませんでした')).toBeVisible()
  await upload(page, await sample([{}]))
  const run = page.getByRole('button', { name: '書き込んで保存' })
  await expect(run).toBeEnabled()
  await page.getByLabel('開始番号').fill('-1')
  await expect(page.getByRole('alert')).toContainText('0〜99999 の整数')
  await expect(run).toBeDisabled()
  await page.getByLabel('開始番号').fill('3')
  await expect(page.getByRole('img', { name: '（番号 3）' })).toBeVisible()
  await page.getByLabel('表紙（1ページ目）には書かない').check()
  await expect(page.getByRole('alert')).toContainText('1ページしかない')
  await page.getByLabel('ページ番号を入れる').uncheck()
  await expect(page.getByRole('alert')).toContainText('どちらかを選んで')
  await page.getByLabel('透かしを入れる').check()
  await page.getByLabel('文字').fill(' ')
  await expect(page.getByRole('alert')).toContainText('透かしの文字')
})

test('保存の途中で別の PDF を入れても、もとの PDF に正しい番号が入る', async ({ page }) => {
  await page.goto('/#/pdf-stamp')
  await upload(page, await sample([{}, {}, {}]))
  await page.getByRole('radio', { name: '1 / 10', exact: true }).check()
  await expect(page.getByRole('img', { name: '（番号 1 / 3）' })).toBeVisible()
  // 1つ目の PDF の読み出しだけを遅らせて、保存の途中を作る
  await page.evaluate(() => {
    const read = Blob.prototype.arrayBuffer
    Blob.prototype.arrayBuffer = async function () {
      if (this instanceof File && this.name === '資料.pdf') await new Promise((r) => setTimeout(r, 4000))
      return read.call(this)
    }
  })
  const run = page.getByRole('button', { name: '書き込んで保存' })
  const waiting = page.waitForEvent('download')
  await run.click()
  await upload(page, await sample([{}]), '別.pdf')
  await expect(page.getByRole('img', { name: '（番号 1 / 1）' })).toBeVisible()
  await expect(run).toBeDisabled() // 見本ができても、保存が終わるまでは二重に押せない
  const download = await waiting
  expect(download.suggestedFilename()).toBe('資料_番号入り.pdf')
  const pages = await inspect(page, await readFile(await download.path()))
  expect(pages.map((p) => p.texts.map((t) => t.str))).toEqual([['1 / 3'], ['2 / 3'], ['3 / 3']])
  await expect(run).toBeEnabled()
})

test('図の状態の保存と復元が釣り合わないページや、大きさの書かれていないページでも、番号が正しい位置に出る', async ({ page }) => {
  const doc = await PDFDocument.create()
  const contents = ['2 0 0 2 50 50 cm q', 'Q 2 0 0 2 50 50 cm', '2 0 0 2 50 50 cm Q 1 1 0 rg 10 10 40 40 re f q q', '']
  for (const c of contents) doc.addPage([400, 600]).node.set(PDFName.Contents, doc.context.register(doc.context.stream(c)))
  doc.getPage(3).node.delete(PDFName.MediaBox)
  await page.goto('/#/pdf-stamp')
  await upload(page, Buffer.from(await doc.save()))
  const pages = await inspect(page, (await save(page)).bytes)
  expect(pages.map((p) => p.texts.map((t) => t.str))).toEqual([['1'], ['2'], ['3'], ['4']])
  for (const p of pages) {
    expect(p.texts[0]).toMatchObject({ right: 10, down: 0 })
    expect(p.texts[0]!.x).toBeCloseTo(0.5, 1)
    expect(p.texts[0]!.y).toBeGreaterThan(0.95)
  }
  expect([pages[3]!.width, pages[3]!.height]).toEqual([612, 792])
})
