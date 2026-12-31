import { readFile } from 'node:fs/promises'
import { expect, test } from '../../../tests/fixtures'

const csv = (name: string, text: string) => ({ name, mimeType: 'text/csv', buffer: Buffer.from(text) })

test('クロス集計して、グラフを出し、CSVで保存する', async ({ page }) => {
  await page.goto('/#/csv-summary')
  await page.locator('input[type=file]').setInputFiles(csv('売上.csv', '店,月,金額\n東店,1月,"¥1,234.1"\n西店,1月,△５０\n東店,2月,0.2\n西店,2月,未定\n'))
  await expect(page.getByLabel('値の列')).toHaveValue('2')
  await expect(page.getByText('読めなかったセルが 1 件')).toContainText('「未定」')
  await expect(page.locator('tbody tr')).toHaveText(['東店1,234.3', '西店-50', '全体1,184.3'])
  await expect(page.locator('.chart svg .bar')).toHaveCount(2)
  await expect(page.locator('.bar-value')).toHaveText(['1,234.3', '-50'])

  await page.getByLabel('列の見出しにする列').selectOption('月')
  await expect(page.locator('thead')).toHaveText('店1月2月全体')
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: '集計表を保存' }).click()])
  expect(download.suggestedFilename()).toBe('売上_集計.csv')
  expect(await readFile(await download.path(), 'utf-8')).toBe('\ufeff店,1月,2月,全体\r\n東店,1234.1,0.2,1234.3\r\n西店,-50,,-50\r\n全体,1184.1,0.2,1184.3\r\n')

  await page.getByLabel('計算').selectOption('件数')
  await expect(page.getByLabel('値の列')).toBeHidden()
  await expect(page.locator('tbody tr').last()).toHaveText('全体224')
  await page.getByRole('radio', { name: '見出しの順' }).check()
  await expect(page.locator('tbody tr').first()).toHaveText('西店112')
})

test('列の種類が多すぎるときは理由を出し、選び直すと戻る', async ({ page }) => {
  await page.goto('/#/csv-summary')
  await page.locator('input[type=file]').setInputFiles(csv('a.csv', `a,b\n${Array.from({ length: 300 }, (_, i) => `x${i % 40},${i}`).join('\n')}`))
  await expect(page.getByText('最初の 20 件だけ')).toBeVisible()
  await page.getByLabel('列の見出しにする列').selectOption('b')
  await expect(page.getByText('200 種類を超える')).toBeVisible()
  await expect(page.getByRole('button', { name: '集計表を保存' })).toBeDisabled()
  await page.getByLabel('列の見出しにする列').selectOption('使わない')
  await expect(page.locator('tbody tr')).toHaveCount(41)
})

test('10万行を集計しても先頭だけを出し、全体の行は残す', async ({ page }) => {
  test.setTimeout(90_000)
  await page.goto('/#/csv-summary')
  await page.locator('input[type=file]').setInputFiles(csv('a.csv', `番号,数\n${Array.from({ length: 100_000 }, (_, i) => `n${i},0.1`).join('\n')}`))
  await expect(page.locator('tbody tr')).toHaveCount(201, { timeout: 30_000 })
  await expect(page.locator('tbody tr').last()).toHaveText('全体10,000')
})
