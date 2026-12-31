import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from '../../../tests/fixtures'

const csv = (name: string, text: string) => ({ name, mimeType: 'text/csv', buffer: Buffer.from(text) })
const open = async (page: Page, left: string, right: string) => {
  await page.goto('/#/csv-join')
  await page.locator('input[type=file]').nth(0).setInputFiles(csv('左.csv', left))
  await expect(page.getByText('もう1つの表を置くと')).toBeVisible()
  await page.locator('input[type=file]').nth(1).setInputFiles(csv('右.csv', right))
}
const save = async (page: Page) => {
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'この表を保存' }).click()])
  return { name: download.suggestedFilename(), text: (await readFile(await download.path(), 'utf-8')).slice(1) }
}
const LEFT = '番号,品名,金額\n001,りんご,100\n002,みかん,"1,000"\n003,もも,300\n005,なし,50\n'
const RIGHT = '番号,金額,産地\n003,350,見本県\n001,100,例の県\n002,1000,見本県\n004,9,例の県\n004,9,例の県\n'

test('違い・片方だけ・同じを分けて保存する', async ({ page }) => {
  await open(page, LEFT, RIGHT)
  await expect(page.getByText('同じキーが2行以上あるものが 1 種類（2 行）')).toContainText('上から順に1行ずつ組にし')
  await expect(page.locator('tbody tr')).toHaveText(['002金額1,000100034', '003金額30035042'])
  await page.getByLabel(/数として同じなら/).check()
  await expect(page.locator('tbody tr')).toHaveText(['003金額30035042'])
  expect(await save(page)).toEqual({ name: '突き合わせ_値が違う.csv', text: '番号,違う列,左の値,右の値,左の行,右の行\r\n003,金額,300,350,4,2\r\n' })
  await page.getByRole('radio', { name: '左だけ 1' }).check()
  await expect(page.locator('tbody tr')).toHaveText(['5005なし50'])
  await page.getByRole('radio', { name: '右だけ 2' }).check()
  expect(await save(page)).toEqual({ name: '突き合わせ_右だけ.csv', text: '番号,金額,産地\r\n004,9,例の県\r\n004,9,例の県\r\n' })
})

test('右の表の列を左に足す', async ({ page }) => {
  await open(page, LEFT, RIGHT)
  await page.getByRole('radio', { name: '右の列を左に足す' }).check()
  await expect(page.getByLabel('産地')).toBeChecked()
  await page.getByLabel('見つからないときに入れる文字').fill('不明')
  await expect(page.getByText('見つからなかったのは 1 行')).toBeVisible()
  await expect(page.locator('tbody tr').last()).toContainText('不明')
  expect(await save(page)).toEqual({ name: '左_列を追加.csv', text: '番号,品名,金額,産地\r\n001,りんご,100,例の県\r\n002,みかん,"1,000",見本県\r\n003,もも,300,見本県\r\n005,なし,50,不明\r\n' })
})

test('キーを2列にできる', async ({ page }) => {
  await open(page, '店,月,数\n東,1,5\n東,2,6\n', '店,月,数\n東,2,6\n東,1,7\n')
  await expect(page.getByText('同じキーが2行以上').first()).toBeVisible()
  await page.getByRole('button', { name: 'キーの列を足す' }).click()
  await expect(page.getByLabel('キー2 の右の列')).toHaveValue('1')
  await expect(page.locator('tbody tr')).toHaveText(['東1数5723'])
  await page.getByRole('button', { name: 'キー2 を外す' }).click()
  await expect(page.getByLabel('キー2 の右の列')).toHaveCount(0)
})

test('貼り付けたファイルは、空いている方の表にだけ入る', async ({ page }) => {
  await page.goto('/#/csv-join')
  await expect(page.locator('.drop')).toHaveCount(2)
  const paste = (name: string) =>
    page.evaluate((n) => {
      const data = new DataTransfer()
      data.items.add(new File(['k,v\na,1\n'], n, { type: 'text/csv' }))
      document.body.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
    }, name)
  await paste('一.csv')
  await expect(page.locator('.source-name')).toHaveText(['一.csv（8 B）', ''])
  await expect(page.getByText('もう1つの表を置くと')).toBeVisible()
  await paste('二.csv')
  await expect(page.locator('.source-name')).toHaveText(['一.csv（8 B）', '二.csv（8 B）'])
  await expect(page.getByText('両方にある行は 1 組')).toBeVisible()
})

test('CSV でないファイルの貼り付けは断る', async ({ page }) => {
  await page.goto('/#/csv-join')
  await expect(page.locator('.drop')).toHaveCount(2)
  await page.evaluate(() => {
    const data = new DataTransfer()
    data.items.add(new File(['\u0089PNG...'], 'image.png', { type: 'image/png' }))
    document.body.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
  })
  await expect(page.locator('.toast')).toHaveText(['この道具で扱えないファイルを 1 件はずしました。'])
  await expect(page.locator('.source-name').first()).toBeHidden()
})

test('見つからないときの文字を打ってすぐ保存しても、結果に入る', async ({ page }) => {
  await open(page, LEFT, RIGHT)
  await page.getByRole('radio', { name: '右の列を左に足す' }).check()
  await expect(page.getByText('見つからなかったのは 1 行')).toBeVisible()
  await page.getByLabel('見つからないときに入れる文字').fill('不明')
  expect((await save(page)).text).toContain('005,なし,50,不明')
})

test('違いが100万か所あっても、画面が長く止まらない', async ({ page }) => {
  test.setTimeout(90_000)
  await page.goto('/#/csv-join')
  await page.evaluate(() => {
    const w = window as unknown as { longest: number }
    w.longest = 0
    new PerformanceObserver((l) => l.getEntries().forEach((e) => (w.longest = Math.max(w.longest, e.duration)))).observe({ type: 'longtask' })
  })
  await mkdir(resolve('.cache/table'), { recursive: true })
  for (const [i, name] of ['left', 'right'].entries()) {
    const path = resolve(`.cache/table/${name}.csv`)
    const rows = Array.from({ length: 100_000 }, (_, r) => `${r},${Array.from({ length: 11 }, (_, c) => r + c + i).join(',')}`)
    await writeFile(path, `番号,${Array.from({ length: 11 }, (_, c) => `値${c}`).join(',')}\n${rows.join('\n')}\n`)
    await page.locator('input[type=file]').nth(i).setInputFiles(path)
  }
  await expect(page.getByText('1,100,000 か所')).toBeVisible({ timeout: 60_000 })
  await expect(page.locator('tbody tr')).toHaveCount(200, { timeout: 30_000 })
  await page.getByRole('radio', { name: '左だけ 0' }).check()
  await expect(page.getByText('当てはまる行はありません')).toBeVisible()
  await page.getByRole('radio', { name: '値が違う 100,000' }).check()
  await expect(page.locator('tbody tr')).toHaveCount(200, { timeout: 30_000 })
  const longest = await page.evaluate(() => (window as unknown as { longest: number }).longest)
  console.log(`いちばん長く止まった時間: ${Math.round(longest)} ms`)
  expect(longest).toBeLessThan(1000)
})

test('列が300あっても突き合わせられ、比べる列を選び直せる', async ({ page }) => {
  const wide = (d: number) => `番号,${Array.from({ length: 299 }, (_, i) => `項目${i}`).join(',')}\n1,${Array.from({ length: 299 }, (_, i) => i + (i === 5 ? d : 0)).join(',')}\n`
  await open(page, wide(0), wide(1))
  await expect(page.locator('tbody tr')).toHaveText(['1項目55622'])
  // 閉じている間は、9万個の選択肢を作らない
  expect(await page.locator('.compare-list option').count()).toBe(0)
  await page.getByText('比べる列（299 組）').click()
  await page.locator('.compare-list').getByLabel('項目5', { exact: true }).selectOption('比べない')
  await expect(page.getByText('そのうち 0 組で値が違います')).toBeVisible()
  await expect(page.getByText('比べる列（298 組）')).toBeVisible()
})

test('10万行どうしを突き合わせられる', async ({ page }) => {
  test.setTimeout(90_000)
  const make = (from: number) => `番号,値\n${Array.from({ length: 100_000 }, (_, i) => `${String(i + from).padStart(6, '0')},${(i + from) % 7}`).join('\n')}`
  await open(page, make(0), make(10))
  await expect(page.getByText('両方にある行は 99,990 組')).toBeVisible({ timeout: 30_000 })
  await page.getByRole('radio', { name: '同じ 99,990' }).check()
  await expect(page.locator('tbody tr')).toHaveCount(200)
})
