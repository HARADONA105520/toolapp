import { readFile } from 'node:fs/promises'
import type { Page } from '@playwright/test'
import { degrees, PDFDocument, StandardFonts } from 'pdf-lib'
import { expect, test } from '../../../tests/fixtures'

async function pdf(count: number): Promise<Buffer> {
  const doc = await PDFDocument.create()
  const font = await doc.embedFont(StandardFonts.HelveticaBold)
  for (let i = 1; i <= count; i++) {
    const page = doc.addPage([300 + i, 420])
    page.drawText(String(i), { x: 100, y: 180, size: 90, font })
  }
  doc.getPage(0).setRotation(degrees(90))
  return Buffer.from(await doc.save())
}
async function open(page: Page, count: number): Promise<void> {
  await page.goto('/#/pdf-organize')
  await page.locator('input[type=file]').setInputFiles({ name: '資料.pdf', mimeType: 'application/pdf', buffer: await pdf(count) })
  await expect(page.getByRole('option')).toHaveCount(count)
}
/** 画面の並びを、もとのページ番号で返す */
const order = (page: Page) =>
  page.getByRole('option').evaluateAll((tiles) => tiles.map((t, i) => Number(/もとは (\d+)/.exec(t.getAttribute('aria-label')!)?.[1] ?? i + 1)))
async function saved(page: Page): Promise<[number, number][]> {
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'この順番で保存' }).click()])
  expect(download.suggestedFilename()).toBe('資料_並べ替え.pdf')
  const doc = await PDFDocument.load(await readFile(await download.path()))
  return doc.getPages().map((p) => [p.getWidth() - 300, p.getRotation().angle])
}
const tile = (page: Page, n: number) => page.getByRole('option').nth(n - 1)

test('ボタンで並べ替え・回転・削除・元に戻すをして保存する', async ({ page }) => {
  await open(page, 4)
  await expect(page.locator('.thumb canvas')).toHaveCount(4)
  await expect(page.getByRole('button', { name: '選んだページを削除' })).toBeDisabled()
  await tile(page, 1).click()
  await page.getByRole('button', { name: '選んだページを1つ後ろへ' }).click()
  expect(await order(page)).toEqual([2, 1, 3, 4])
  await page.getByRole('button', { name: '選んだページを右へ90度回す' }).click()
  await tile(page, 2).click() // 選択を外す
  await tile(page, 3).click()
  await page.getByRole('button', { name: '選んだページを削除' }).click()
  expect(await order(page)).toEqual([2, 1, 4])
  await page.getByRole('button', { name: '元に戻す' }).click()
  expect(await order(page)).toEqual([2, 1, 3, 4])
  await tile(page, 4).click()
  await page.getByLabel('移す先の番号').fill('1')
  await page.getByRole('button', { name: '番目へ移す' }).click()
  expect(await order(page)).toEqual([4, 2, 1, 3])
  // もともと90度回っている1ページ目は、足して180度になる
  expect(await saved(page)).toEqual([[4, 0], [2, 0], [1, 180], [3, 0]])
  await expect(page.getByRole('button', { name: 'この順番で保存' })).toBeEnabled()
})

test('ドラッグで動かす。選んだページはまとめて動く', async ({ page }) => {
  await open(page, 5)
  const box = (await tile(page, 1).boundingBox())!
  await tile(page, 4).dragTo(tile(page, 1), { targetPosition: { x: 10, y: 60 } })
  expect(await order(page)).toEqual([4, 1, 2, 3, 5])
  await tile(page, 1).click()
  await tile(page, 3).click()
  await tile(page, 3).dragTo(tile(page, 5), { targetPosition: { x: box.width - 10, y: 60 } })
  expect(await order(page)).toEqual([1, 3, 5, 4, 2])
  await expect(page.locator('.drop-before, .drop-after, .is-dragging')).toHaveCount(0)
  await page.keyboard.press('Control+z')
  await page.keyboard.press('Control+z')
  expect(await order(page)).toEqual([1, 2, 3, 4, 5])
  await expect(page.getByRole('button', { name: '元に戻す' })).toBeDisabled()
})

test('キーボードだけで操作する', async ({ page }) => {
  await open(page, 5)
  await tile(page, 4).focus()
  await page.keyboard.press('Home')
  await expect(tile(page, 1)).toBeFocused()
  await page.keyboard.press('ArrowRight')
  await expect(tile(page, 2)).toBeFocused()
  await page.keyboard.press('Control+ArrowRight')
  expect(await order(page)).toEqual([1, 3, 2, 4, 5])
  await expect(tile(page, 3)).toBeFocused()
  await page.keyboard.press('r')
  await expect(tile(page, 3)).toHaveAccessibleName('3 番目、もとは 2 ページ、右へ 90 度回転')
  await page.keyboard.press('Shift+R')
  await expect(tile(page, 3)).toHaveAccessibleName('3 番目、もとは 2 ページ')
  await page.keyboard.press('Space')
  await page.keyboard.press('End')
  await page.keyboard.press('Shift+Space')
  await expect(page.getByText('5 ページのうち 3 ページを選択中')).toBeVisible()
  await page.keyboard.press('Delete')
  expect(await order(page)).toEqual([1, 3])
  await expect(tile(page, 2)).toBeFocused()
  await page.keyboard.press('Control+a')
  await page.keyboard.press('Delete')
  await expect(page.getByText('すべてのページを削除しました')).toBeVisible()
  await expect(page.getByRole('button', { name: 'この順番で保存' })).toBeDisabled()
  await expect(page.getByRole('button', { name: '元に戻す' })).toBeFocused()
  await page.keyboard.press('Enter')
  await page.keyboard.press('Control+z')
  expect(await order(page)).toEqual([1, 3, 2, 4, 5])
})

test('300ページでも、見えているところだけを描いて操作できる', async ({ page }) => {
  await open(page, 300)
  await expect(tile(page, 1).locator('canvas')).toBeVisible()
  expect(await page.locator('.thumb canvas').count()).toBeLessThan(100)
  await tile(page, 300).scrollIntoViewIfNeeded()
  await expect(tile(page, 300).locator('canvas')).toBeVisible({ timeout: 15_000 }) // 画面を出さない Firefox と WebKit は1枚に 0.1 秒以上かかる
  await tile(page, 300).click()
  const ms = await page.evaluate(() => {
    const start = performance.now()
    document.querySelector<HTMLButtonElement>('[aria-label="選んだページを1つ前へ"]')!.click()
    document.body.getBoundingClientRect()
    return performance.now() - start
  })
  expect(ms).toBeLessThan(500)
  await page.getByLabel('移す先の番号').fill('1')
  await page.getByLabel('移す先の番号').press('Enter')
  await expect(tile(page, 1)).toBeInViewport()
  const result = await saved(page)
  expect(result).toHaveLength(300)
  expect(result.slice(0, 2)).toEqual([[300, 0], [1, 90]])
})

test('保存の間に並びや名前を変えても、押したときの内容で1回だけ保存する', async ({ page }) => {
  await open(page, 200)
  await tile(page, 1).click()
  const downloads: string[] = []
  page.on('download', (d) => downloads.push(d.suggestedFilename()))
  const [download, disabled] = await Promise.all([
    page.waitForEvent('download'),
    page.evaluate(() => {
      const button = (label: string) => document.querySelector<HTMLButtonElement>(`[aria-label="${label}"]`)!
      const save = document.querySelector<HTMLButtonElement>('.btn-primary')!
      save.click()
      button('選んだページを1つ後ろへ').click()
      document.querySelector<HTMLInputElement>('.field input')!.value = 'あとの名前.pdf'
      const disabled = save.disabled
      save.click()
      return disabled
    }),
  ])
  expect(disabled).toBe(true)
  expect(download.suggestedFilename()).toBe('資料_並べ替え.pdf')
  const doc = await PDFDocument.load(await readFile(await download.path()))
  expect(doc.getPage(0).getWidth()).toBe(301)
  await expect(page.getByRole('button', { name: 'この順番で保存' })).toBeEnabled()
  expect(downloads).toHaveLength(1)

  await page.evaluate(() => {
    document.querySelector<HTMLButtonElement>('.btn-primary')!.click()
    location.hash = '#/'
  })
  await expect(page.getByRole('heading', { name: '何をしますか' })).toBeVisible()
  await page.waitForTimeout(1000)
  expect(downloads).toHaveLength(1)
})

test('読めないファイルを断り、別の道具へ移っても問題が出ない', async ({ page }) => {
  await page.goto('/#/pdf-organize')
  await page.locator('input[type=file]').setInputFiles({ name: 'x.pdf', mimeType: 'application/pdf', buffer: Buffer.from('これはPDFではない') })
  await expect(page.locator('.toast-error')).toContainText('壊れているかもしれません')
  await expect(page.getByText('PDF を読み込んでいます')).toBeHidden()
  await page.locator('input[type=file]').setInputFiles({ name: '資料.pdf', mimeType: 'application/pdf', buffer: await pdf(80) })
  await expect(page.getByRole('option')).toHaveCount(80)
  await page.goto('/#/pdf-split') // 描いている途中で離れる
  await expect(page.getByText('PDFをここに置く')).toBeVisible()
  await page.waitForTimeout(500)
})
