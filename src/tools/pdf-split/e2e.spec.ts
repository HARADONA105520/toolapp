import { readFile } from 'node:fs/promises'
import type { Download, Page } from '@playwright/test'
import JSZip from 'jszip'
import { PDFDocument } from 'pdf-lib'
import { expect, test } from '../../../tests/fixtures'

async function pdf(count: number, encrypted = false): Promise<Buffer> {
  const doc = await PDFDocument.create()
  for (let i = 1; i <= count; i++) doc.addPage([100 + i, 200])
  // 暗号化の印だけを付ける（中身は暗号化しない）。制限付きの PDF を断れるかを見る
  if (encrypted) doc.context.trailerInfo.Encrypt = doc.context.register(doc.context.obj({ Filter: 'Standard' }))
  return Buffer.from(await doc.save({ useObjectStreams: false }))
}
async function open(page: Page, count: number): Promise<void> {
  await page.goto('/#/pdf-split')
  await page.locator('input[type=file]').setInputFiles({ name: '資料.pdf', mimeType: 'application/pdf', buffer: await pdf(count) })
  await expect(page.getByText(`${count} ページ`, { exact: true }).first()).toBeVisible()
}
async function save(page: Page, name: string): Promise<Download> {
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name }).click()])
  return download
}
const widths = async (data: Buffer | Uint8Array) => (await PDFDocument.load(data)).getPages().map((p) => p.getWidth() - 100)
async function unzip(download: Download): Promise<Record<string, number[]>> {
  const zip = await JSZip.loadAsync(await readFile(await download.path()))
  const out: Record<string, number[]> = {}
  for (const f of Object.values(zip.files)) out[f.name] = await widths(await f.async('uint8array'))
  return out
}
const planned = (page: Page) => page.locator('.planned-name')

test('ページを抜き出して1つのPDFにする', async ({ page }) => {
  await open(page, 5)
  await expect(page.getByRole('button', { name: 'PDFを保存' })).toBeDisabled()
  await page.getByLabel('抜き出すページ').fill('4-5, 1')
  await expect(planned(page)).toHaveText(['資料_抜き出し.pdf'])
  await expect(page.getByText('どのファイルにも入らないページ：2-3')).toBeVisible()
  const download = await save(page, 'PDFを保存')
  expect(download.suggestedFilename()).toBe('資料_抜き出し.pdf')
  expect(await widths(await readFile(await download.path()))).toEqual([4, 5, 1])
  await expect(page.getByRole('button', { name: 'PDFを保存' })).toBeEnabled()

  await page.getByLabel('抜き出すページ').fill('4-9')
  await expect(page.getByText('この PDF は 5 ページです。')).toBeVisible()
  await expect(page.getByRole('button', { name: 'PDFを保存' })).toBeDisabled()
  await expect(planned(page)).toHaveCount(0)
})

test('1ページずつ・ページ数ごと・指定した区切りでZIPにする', async ({ page }) => {
  await open(page, 5)
  await page.getByRole('radio', { name: '1ページずつ' }).click()
  await expect(page.getByText('5 個のファイルができます。')).toBeVisible()
  const each = await save(page, 'ZIPで保存')
  expect(each.suggestedFilename()).toBe('資料_分割.zip')
  expect(await unzip(each)).toEqual({ '資料_1.pdf': [1], '資料_2.pdf': [2], '資料_3.pdf': [3], '資料_4.pdf': [4], '資料_5.pdf': [5] })

  await page.getByRole('radio', { name: '数ページごと' }).click()
  await expect(planned(page)).toHaveText(['資料_1-2.pdf', '資料_3-4.pdf', '資料_5.pdf'])
  expect(await unzip(await save(page, 'ZIPで保存'))).toEqual({ '資料_1-2.pdf': [1, 2], '資料_3-4.pdf': [3, 4], '資料_5.pdf': [5] })
  await page.getByLabel('何ページごとに分けるか').fill('0')
  await expect(page.getByText('1 以上の整数')).toBeVisible()

  await page.getByRole('radio', { name: '指定した区切りで' }).click()
  await page.getByLabel('区切り（1行が1つのファイル）').fill('1-3\n4-5')
  await expect(planned(page)).toHaveText(['資料_1-3.pdf', '資料_4-5.pdf'])
  expect(await unzip(await save(page, 'ZIPで保存'))).toEqual({ '資料_1-3.pdf': [1, 2, 3], '資料_4-5.pdf': [4, 5] })
  await page.getByLabel('区切り（1行が1つのファイル）').fill('1-3\nあ')
  await expect(page.getByText('2 行目：「あ」はページの指定として読めません')).toBeVisible()
})

test('壊れたPDFと制限付きのPDFを断り、開いていたPDFは残す', async ({ page }) => {
  await open(page, 2)
  await page.locator('input[type=file]').setInputFiles({ name: 'x.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.7 broken') })
  await expect(page.locator('.toast-error')).toContainText('壊れているかもしれません')
  await page.locator('input[type=file]').setInputFiles({ name: 'y.pdf', mimeType: 'application/pdf', buffer: await pdf(1, true) })
  await expect(page.locator('.toast-error').last()).toContainText('制限を外してから')
  await expect(page.getByText('資料.pdf', { exact: true })).toBeVisible()
})

test('200ページを1ページずつに分けられる', async ({ page }) => {
  await open(page, 200)
  await page.getByRole('radio', { name: '1ページずつ' }).click()
  await expect(planned(page).last()).toHaveText('資料_200.pdf')
  const files = await unzip(await save(page, 'ZIPで保存'))
  expect(Object.keys(files)).toHaveLength(200)
  expect(files['資料_007.pdf']).toEqual([7])
})

/** 名前が slow で始まるファイルの読み込みを、window.release() を呼ぶまで止める */
const holdSlowFiles = (page: Page) =>
  page.addInitScript(() => {
    const read = File.prototype.arrayBuffer
    const gate = new Promise<void>((resolve) => Object.assign(window, { release: resolve }))
    File.prototype.arrayBuffer = async function () {
      if (this.name.startsWith('slow')) await gate
      return read.call(this)
    }
  })

test('次のファイルを読み込む間に保存しても、どちらも消えない', async ({ page }) => {
  await holdSlowFiles(page)
  await open(page, 3)
  await page.getByLabel('抜き出すページ').fill('2')
  await expect(page.getByRole('button', { name: 'PDFを保存' })).toBeEnabled()
  await page.locator('input[type=file]').setInputFiles({ name: 'slow.pdf', mimeType: 'application/pdf', buffer: await pdf(7) })
  await expect(page.getByText('PDF を読み込んでいます')).toBeVisible()
  const download = await save(page, 'PDFを保存')
  expect(download.suggestedFilename()).toBe('資料_抜き出し.pdf')
  await page.evaluate(() => (window as unknown as { release(): void }).release())
  await expect(page.getByText('7 ページ', { exact: true })).toBeVisible()
  await expect(page.getByText('PDF を読み込んでいます')).toBeHidden()
  await expect(planned(page)).toHaveText(['slow_抜き出し.pdf'])
})

test('保存の途中で読めないファイルを入れても、保存は続く。道具を離れたらやめる', async ({ page }) => {
  await open(page, 200)
  await page.getByRole('radio', { name: '1ページずつ' }).click()
  const button = page.getByRole('button', { name: 'ZIPで保存' })
  const bad = { name: 'x.pdf', mimeType: 'application/pdf', buffer: Buffer.from('broken') }
  const [download] = await Promise.all([page.waitForEvent('download'), button.click().then(() => page.locator('input[type=file]').setInputFiles(bad)).then(() => expect(page.locator('.toast-error')).toBeVisible({ timeout: 20_000 }))])
  expect(Object.keys(await unzip(download))).toHaveLength(200)
  await expect(button).toBeEnabled()

  let extra = 0
  page.on('download', () => extra++)
  await page.evaluate(() => {
    document.querySelector<HTMLButtonElement>('.btn-primary')!.click()
    location.hash = '#/'
  })
  await expect(page.getByRole('heading', { name: '何をしますか' })).toBeVisible()
  await page.waitForTimeout(1500)
  expect(extra).toBe(0)
})
