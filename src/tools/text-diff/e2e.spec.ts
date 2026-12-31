import { expect, test } from '../../../tests/fixtures'

test('違いに印が付き、HTMLは文字のまま出る', async ({ page }) => {
  await page.goto('/#/text-diff')
  await page.getByLabel('直す前').fill('会議は月曜日です\n<b>同じ</b>')
  await page.getByLabel('直した後').fill('会議は火曜日です\n<b>同じ</b>')
  await expect(page.locator('.diff del')).toContainText('月')
  await expect(page.locator('.diff ins')).toContainText('火')
  await expect(page.locator('.diff')).toContainText('<b>同じ</b>')
})
