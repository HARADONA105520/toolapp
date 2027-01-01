import { readFile } from 'node:fs/promises'
import JSZip from 'jszip'
import type { Page } from '@playwright/test'
import { expect, test } from '../../../tests/fixtures'
import { makePng } from '../../../tests/samples'
import { concat, pngChunk, webpChunk, webpFile } from './container'
import { analyze } from './logic'
import { exifSegment, insertAfterIhdr, insertAfterSoi, sampleTiff, text } from './test-samples'

const URL = '/#/image-exif'

/** ブラウザで開いたときの幅・高さと、画素の並び（向きを反映した後） */
const decode = (page: Page, bytes: Uint8Array) =>
  page.evaluate(async (list) => {
    const image = await createImageBitmap(new Blob([new Uint8Array(list)]), { imageOrientation: 'from-image' })
    const c = document.createElement('canvas')
    c.width = image.width
    c.height = image.height
    const g = c.getContext('2d')!
    g.drawImage(image, 0, 0)
    const hash = await crypto.subtle.digest('SHA-256', g.getImageData(0, 0, c.width, c.height).data)
    return { width: image.width, height: image.height, hash: [...new Uint8Array(hash)].join() }
  }, [...bytes])

test('場所・日時・機種を見せ、画素と向きを変えずに消して保存する', async ({ page }) => {
  await page.goto(URL)
  const photo = insertAfterSoi(await makePng(page, 80, 40, 'image/jpeg'), exifSegment(sampleTiff(6)))
  await page.locator('input[type=file]').setInputFiles({ name: '散歩.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(photo) })
  const row = (name: string) => page.getByRole('row').filter({ has: page.getByRole('rowheader', { name, exact: true }) })
  await expect(row('場所')).toContainText('北緯 35.510000、西経 120.250000')
  await expect(row('撮影日時')).toContainText('2027-01-02 03:04:05')
  await expect(row('機種')).toContainText('EX-100')
  await expect(page.getByText('写真の向き（右に90度回転）だけは残しています')).toBeVisible()
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: '撮影情報を消して保存' }).click()])
  expect(download.suggestedFilename()).toBe('散歩_情報なし.jpg')
  const saved = new Uint8Array(await readFile(await download.path()))
  expect((await analyze(saved)).removed).toEqual([])
  const before = await decode(page, photo)
  expect(before).toMatchObject({ width: 40, height: 80 }) // 向きが効いて縦長に見える
  expect(await decode(page, saved)).toEqual(before)
})

test('PNGとWebPも、画素と向きを変えずに消す', async ({ browserName, page }) => {
  await page.goto(URL)
  const png = insertAfterIhdr(await makePng(page, 60, 30), pngChunk('eXIf', sampleTiff(6)), pngChunk('tEXt', text('Author\0Example Author')))
  const plain = new Uint8Array(await makePng(page, 60, 30, 'image/webp'))
  const image = plain.subarray(12) // Edge が書き出す WebP は、画像の部品だけか、VP8X 付き
  const chunks = Buffer.from(image.subarray(0, 4)).toString() === 'VP8X' ? image.subarray(18) : image
  const webp = webpFile([webpChunk('VP8X', new Uint8Array([8, 0, 0, 0, 59, 0, 0, 29, 0, 0])), chunks, webpChunk('EXIF', sampleTiff(6))])
  // PNG の向きは Edge でも効く。WebP の向きは Edge では無視されるが、ほかのソフトのために残す
  if (browserName === 'chromium') expect(await decode(page, png)).toMatchObject({ width: 30, height: 60 })
  for (const input of [png, webp]) {
    const output = (await analyze(input)).output
    expect(output.length).toBeLessThan(input.length)
    expect(await decode(page, output)).toEqual(await decode(page, input))
  }
})

test('複数をまとめて扱い、扱えないものは理由を出して残りをZIPにする', async ({ page }) => {
  await page.goto(URL)
  const jpeg = await makePng(page, 20, 20, 'image/jpeg')
  await page.locator('input[type=file]').setInputFiles([
    { name: 'a.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(insertAfterSoi(jpeg, exifSegment(sampleTiff(1)))) },
    { name: 'b.jpg', mimeType: 'image/jpeg', buffer: jpeg },
    { name: 'c.heic', mimeType: 'image/heic', buffer: Buffer.from(concat([new Uint8Array([0, 0, 0, 24]), text('ftypheic0000')])) },
    { name: 'd.jpg', mimeType: 'image/jpeg', buffer: jpeg.subarray(0, 30) },
  ])
  await expect(page.getByText('HEIC の画像には対応していません')).toBeVisible()
  await expect(page.getByText('JPEG として読めませんでした')).toBeVisible()
  await expect(page.getByText('消す情報はありません')).toBeVisible()
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: '撮影情報を消して保存' }).click()])
  const zip = await JSZip.loadAsync(await readFile(await download.path()))
  expect(Object.keys(zip.files)).toEqual(['a_情報なし.jpg', 'b_情報なし.jpg'])
  await page.getByRole('button', { name: '全部外す' }).click()
  await expect(page.getByRole('heading', { name: '見つかった情報' })).toBeHidden()
})

test('消す情報が無い写真だけなら、保存は押せない', async ({ page }) => {
  await page.goto(URL)
  await page.locator('input[type=file]').setInputFiles({ name: 'b.jpg', mimeType: 'image/jpeg', buffer: await makePng(page, 20, 20, 'image/jpeg') })
  await expect(page.getByText('消す情報はありません')).toBeVisible()
  await expect(page.getByRole('button', { name: '撮影情報を消して保存' })).toBeDisabled()
})

test('保存している間に写真を足しても二重に保存できず、終わった後のボタンの状態も正しい', async ({ page }) => {
  await page.goto(URL)
  const jpeg = await makePng(page, 20, 20, 'image/jpeg')
  const photo = (name: string) => ({ name, mimeType: 'image/jpeg', buffer: Buffer.from(insertAfterSoi(jpeg, exifSegment(sampleTiff(1)))) })
  const input = page.locator('input[type=file]')
  const save = page.getByRole('button', { name: '撮影情報を消して保存' })
  await input.setInputFiles([photo('a.jpg'), photo('b.jpg')])
  await expect(save).toBeEnabled()
  // ZIP を作る所（結果の Blob を読む所）だけを待たせる
  await page.evaluate(() => {
    const read = Blob.prototype.arrayBuffer
    const gate = new Promise<void>((open) => Object.assign(window, { openGate: open }))
    Blob.prototype.arrayBuffer = async function () {
      if (!(this instanceof File)) await gate
      return read.call(this)
    }
  })
  const download = page.waitForEvent('download')
  await save.click()
  await input.setInputFiles(photo('c.jpg'))
  await expect(page.locator('.photo summary')).toHaveCount(3)
  await expect(save).toBeDisabled()
  await page.getByRole('button', { name: '全部外す' }).click()
  await input.setInputFiles({ name: 'clean.jpg', mimeType: 'image/jpeg', buffer: jpeg })
  await expect(page.getByText('消す情報はありません')).toBeVisible()
  await page.evaluate(() => (window as unknown as { openGate: () => void }).openGate())
  await download
  await expect(save).not.toHaveAttribute('aria-busy')
  await page.waitForTimeout(200)
  await expect(save).toBeDisabled()
})
