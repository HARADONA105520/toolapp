import { readFile } from 'node:fs/promises'
import { PDFDocument } from 'pdf-lib'
import { expect, test } from '../../../tests/fixtures'

async function pdf(width: number): Promise<Buffer> {
  const doc = await PDFDocument.create()
  doc.addPage([width, 300])
  return Buffer.from(await doc.save())
}

test('2つのPDFを並べ替えてつなげる', async ({ page }) => {
  await page.goto('/#/pdf-merge')
  await page.locator('input[type=file]').setInputFiles([
    { name: '1.pdf', mimeType: 'application/pdf', buffer: await pdf(100) },
    { name: '2.pdf', mimeType: 'application/pdf', buffer: await pdf(200) },
  ])
  await expect(page.getByText('合計 2 ページ')).toBeVisible()
  await page.getByRole('button', { name: '2.pdf を上へ' }).click()
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'つなげて保存' }).click()])
  expect(download.suggestedFilename()).toBe('結合.pdf')
  const doc = await PDFDocument.load(await readFile(await download.path()))
  expect(doc.getPages().map((p) => p.getWidth())).toEqual([200, 100])
})

test('保存中に一覧を変えても二重に実行できず、押したときの内容で保存する', async ({ page }) => {
  await page.goto('/#/pdf-merge')
  await page.locator('input[type=file]').setInputFiles(await Promise.all([1, 2, 3].map(async (n) => ({ name: `${n}.pdf`, mimeType: 'application/pdf', buffer: await pdf(n * 100) }))))
  await expect(page.getByText('合計 3 ページ')).toBeVisible()
  // ファイルの読み込みを止めて、処理中の状態を保つ
  await page.evaluate(() => {
    const real = Blob.prototype.arrayBuffer
    const gate = new Promise<void>((open) => ((window as unknown as { open: () => void }).open = open))
    Blob.prototype.arrayBuffer = async function () {
      await gate
      return real.call(this)
    }
  })
  let saved = 0
  page.on('download', () => saved++)
  const run = page.getByRole('button', { name: 'つなげて保存' })
  await run.click()
  await expect(run).toBeDisabled()
  await page.getByRole('button', { name: '3.pdf を外す' }).click()
  await expect(run).toBeDisabled()
  await page.getByRole('button', { name: '2.pdf を外す' }).click()
  const [download] = await Promise.all([page.waitForEvent('download'), page.evaluate(() => (window as unknown as { open: () => void }).open())])
  expect((await PDFDocument.load(await readFile(await download.path()))).getPageCount()).toBe(3)
  // 残りが1つなので、終わっても押せないまま
  await expect(run).not.toHaveAttribute('aria-busy')
  await expect(run).toBeDisabled()
  expect(saved).toBe(1)
})
