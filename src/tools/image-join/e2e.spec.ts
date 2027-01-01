import { readFile } from 'node:fs/promises'
import type { Download, Page } from '@playwright/test'
import { expect, test } from '../../../tests/fixtures'
import { makePng } from '../../../tests/samples'

const add = async (page: Page, list: [string, number, number][]) => {
  const files = []
  for (const [name, w, h] of list) files.push({ name, mimeType: 'image/png', buffer: await makePng(page, w, h) })
  await page.locator('input[type=file]').setInputFiles(files)
}
const save = async (page: Page): Promise<Download> => (await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: '並べて保存' }).click()]))[0]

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
      return { size: [image.width, image.height], colors: at.map(([x, y]) => [...g.getImageData(x, y, 1, 1).data].join()) }
    },
    [base64, points] as const,
  )
}
const RED = '208,0,0,255'
const BLUE = '0,0,208,255'

/** ファイルを開くのを遅くして、読み込みの途中の操作を確かめる */
const slowOpen = (page: Page, ms = 400) =>
  page.evaluate((wait) => {
    const original = window.createImageBitmap
    window.createImageBitmap = (async (source: ImageBitmapSource, ...rest: never[]) => {
      if (source instanceof File) await new Promise((done) => setTimeout(done, wait))
      return original(source, ...rest)
    }) as typeof createImageBitmap
  }, ms)

test.beforeEach(({ page }) => page.goto('/#/image-join').then(() => {}))

test('順番を入れ替えて縦に並べ、JPEG で保存する', async ({ page }) => {
  await add(page, [['1.png', 400, 100]])
  await expect(page.getByText('もう1枚以上加えると')).toBeVisible()
  await expect(page.getByRole('button', { name: '並べて保存' })).toBeHidden()
  await add(page, [['2.png', 200, 200]])
  await expect(page.getByText('2 枚を並べて、200 × 250 px で保存します')).toBeVisible()
  await page.getByRole('button', { name: '2.png を上へ' }).click()
  const download = await save(page)
  expect(download.suggestedFilename()).toBe('並べた画像.jpg')
  expect((await look(page, download, [])).size).toEqual([200, 250])
})

test('横に並べ、間隔と背景の色を付ける', async ({ page }) => {
  await add(page, [['1.png', 100, 100], ['2.png', 100, 100]])
  await page.getByRole('radio', { name: '横' }).check()
  await page.getByLabel('間隔（px）').fill('20')
  await page.getByLabel('まわりにも間隔をあける').check()
  await page.getByLabel('背景の色').fill('#00ff00')
  await page.getByLabel('形式').selectOption('image/png')
  await page.getByLabel('保存する名前').fill('比較.jpg')
  await expect(page.getByText('260 × 140 px')).toBeVisible()
  const download = await save(page)
  expect(download.suggestedFilename()).toBe('比較.png')
  const GREEN = '0,255,0,255'
  expect(await look(page, download, [[19, 70], [20, 70], [119, 70], [120, 70], [139, 70], [140, 20], [140, 19]])).toEqual({
    size: [260, 140],
    colors: [GREEN, RED, BLUE, GREEN, GREEN, RED, GREEN],
  })
})

test('格子の空いたマスを透明にし、端を切ってマスを埋める', async ({ page }) => {
  await add(page, [['1.png', 100, 100], ['2.png', 200, 100], ['3.png', 100, 100]])
  await page.getByRole('radio', { name: '格子' }).check()
  await page.getByLabel('形式').selectOption('image/png')
  await page.getByLabel('背景を透明にする').check()
  await expect(page.getByText('3 枚を並べて、200 × 200 px')).toBeVisible()
  // 2枚目は横長なので、収めると上下が空く
  expect((await look(page, await save(page), [[150, 10], [180, 50], [150, 150]])).colors).toEqual(['0,0,0,0', BLUE, '0,0,0,0'])
  await page.getByLabel('マスいっぱいに広げ').check()
  expect((await look(page, await save(page), [[110, 2], [190, 2]])).colors).toEqual([RED, BLUE])
  await page.getByLabel('列の数').fill('3')
  await expect(page.getByText('300 × 100 px')).toBeVisible()
  // JPEG に戻すと透明は使えないので、白い背景になる
  await page.getByLabel('形式').selectOption('image/jpeg')
  await expect(page.getByLabel('背景を透明にする')).toBeHidden()
  await expect(page.getByLabel('背景の色')).toBeEnabled()
})

test('大きすぎるときは縮めると知らせ、そのとおりに保存する', async ({ page }) => {
  await add(page, [['1.png', 100, 9000], ['2.png', 100, 9000]])
  await expect(page.getByText('全体を 91% に縮めます')).toBeVisible()
  await page.getByLabel('形式').selectOption('image/webp')
  await expect(page.getByText('91 × 16383 px')).toBeVisible()
  expect((await look(page, await save(page), [])).size).toEqual([91, 16383])
})

test('読めないファイルだけをはずし、おかしな数は直す', async ({ page }) => {
  await page.locator('input[type=file]').setInputFiles([
    { name: '壊れ.png', mimeType: 'image/png', buffer: Buffer.from('x') },
    { name: '1.png', mimeType: 'image/png', buffer: await makePng(page, 50, 50) },
    { name: '2.png', mimeType: 'image/png', buffer: await makePng(page, 50, 50) },
  ])
  await expect(page.getByText('壊れ.png：画像として読めませんでした')).toBeVisible()
  await expect(page.getByText('2 枚を並べて、50 × 100 px')).toBeVisible()
  const gap = page.getByLabel('間隔（px）')
  await gap.fill('99999')
  await gap.blur()
  await expect(gap).toHaveValue('1000')
  await expect(page.getByText('50 × 1100 px')).toBeVisible()
  await gap.fill('')
  await gap.blur()
  await expect(gap).toHaveValue('1000')
  await page.getByRole('button', { name: '全部外す' }).click()
  await expect(page.getByRole('button', { name: '並べて保存' })).toBeHidden()
})

test('開いている途中で別の道具へ移ったら、失敗の知らせを出さない', async ({ page }) => {
  await slowOpen(page)
  await page.locator('input[type=file]').setInputFiles({ name: '壊れ.png', mimeType: 'image/png', buffer: Buffer.from('x') })
  await page.goto('/#/text-count')
  await expect(page.locator('[data-tool=image-join]')).toHaveCount(0)
  await page.waitForTimeout(1000)
  await expect(page.locator('.toast')).toHaveCount(0)
})

test('読み込みの進み具合を出し、続けて加えても渡した順に並べる', async ({ page }) => {
  await slowOpen(page, 1500)
  await add(page, [['1.png', 50, 50], ['2.png', 50, 50]])
  await expect(page.getByText('2 枚のうち 1 枚を読みました')).toBeVisible()
  await add(page, [['3.png', 50, 50], ['4.png', 50, 50]])
  await expect(page.locator('.file-name')).toHaveText(['1.png', '2.png', '3.png', '4.png'])
  await expect(page.getByText('枚を読みました')).toBeHidden()
})

test('読み込みの途中で「全部外す」を押したら、残りも加えない', async ({ page }) => {
  await add(page, [['1.png', 50, 50], ['2.png', 50, 50]])
  await expect(page.locator('.file-name')).toHaveCount(2)
  await slowOpen(page)
  await add(page, [['3.png', 50, 50], ['4.png', 50, 50], ['5.png', 50, 50]])
  await page.waitForTimeout(600)
  await page.getByRole('button', { name: '全部外す' }).click()
  await page.waitForTimeout(1200)
  await expect(page.locator('.file-name')).toHaveCount(0)
  await add(page, [['6.png', 50, 50]])
  await expect(page.locator('.file-name')).toHaveText(['6.png'])
})

test('格子でそろえないときは、端を切る設定を隠し、もとの大きさで置く', async ({ page }) => {
  await add(page, [['1.png', 100, 100], ['2.png', 300, 300]])
  await page.getByRole('radio', { name: '格子' }).check()
  await page.getByLabel('マスいっぱいに広げ').check()
  await page.getByLabel('大きさのそろえ方').selectOption('none')
  await expect(page.getByLabel('マスいっぱいに広げ')).toBeHidden()
  await page.getByLabel('形式').selectOption('image/png')
  expect((await look(page, await save(page), [[99, 150], [100, 150], [199, 150], [200, 150]])).colors).toEqual(['255,255,255,255', RED, BLUE, '255,255,255,255'])
})

test('一覧をドラッグで並べ替えると、仕上がりの順番も変わる', async ({ page }) => {
  await add(page, [['1.png', 50, 50], ['2.png', 50, 100], ['3.png', 50, 200]])
  await page.locator('.file-list li').nth(0).dragTo(page.locator('.file-list li').nth(2))
  await expect(page.locator('.file-name')).toHaveText(['2.png', '3.png', '1.png'])
  await expect(page.getByText('3 枚を並べて、50 × 350 px')).toBeVisible()
})
