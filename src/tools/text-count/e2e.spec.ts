import { expect, test } from '../../../tests/fixtures'

test('書くと数が変わり、目標との差が出る', async ({ page }) => {
  await page.goto('/#/text-count')
  await page.getByLabel('数える文章').fill('今日は 晴れ。\n👨‍👩‍👧とデータ')
  const counts = page.getByRole('table', { name: '文字数' })
  await expect(counts.getByRole('row', { name: /改行・空白を含む/ }).getByRole('cell')).toHaveText(['17', '13'])
  await expect(counts.getByRole('row', { name: /^改行を除く/ }).getByRole('cell')).toHaveText(['16', '12'])
  await expect(counts.getByRole('row', { name: /空白を除く/ }).getByRole('cell')).toHaveText(['15', '11'])
  await expect(page.getByRole('table', { name: '文字の種類の割合' }).getByRole('row', { name: /カタカナ/ })).toContainText('20.0%')
  await expect(page.getByText('毎分500字')).toBeVisible()
  await expect(page.getByText('表せない文字が')).toBeVisible()

  const target = page.getByLabel('目標の文字数')
  await target.fill('20')
  await expect(page.getByText('あと 4 字です')).toBeVisible()
  await page.getByLabel('目標と比べる数え方').selectOption('改行・空白を除く')
  await expect(page.getByText('あと 5 字です')).toBeVisible()
  await target.fill('0')
  await expect(page.getByText('1 以上の整数')).toBeVisible()
  await target.fill('')
  await expect(page.getByText('1 以上の整数')).toBeHidden()
})

test('Shift_JIS のファイルを開く。長い文章でも止まらない', async ({ page }) => {
  await page.goto('/#/text-count')
  await page.locator('input[type=file]').setInputFiles({ name: 'a.txt', mimeType: 'text/plain', buffer: Buffer.from([0x82, 0xa0, 0x0d, 0x0a, 0x82, 0xa2]) })
  await expect(page.getByLabel('数える文章')).toHaveValue('あ\nい')
  await page.locator('input[type=file]').setInputFiles({ name: 'b.txt', mimeType: 'text/plain', buffer: Buffer.from('吾輩は猫である。\n'.repeat(50_000)) })
  await expect(page.getByRole('row', { name: /^改行を除く/ })).toContainText('400,000')
  await expect(page.getByText('2,500枚')).toBeVisible()
})

test('絵文字の混ざった大きいファイルでも、数え直しが短く済む', async ({ page }) => {
  await page.goto('/#/text-count')
  await page.getByLabel('数える文章').waitFor()
  const line = '家族é👨‍👩‍👧の話をする。今日は晴れ。\n'
  await page.locator('input[type=file]').setInputFiles({ name: 'a.txt', mimeType: 'text/plain', buffer: Buffer.from(line.repeat(60_000)) })
  await expect(page.getByRole('row', { name: /^改行を除く/ })).toContainText('1,200,000', { timeout: 20_000 })
  const ms = await page.getByLabel('数える文章').evaluate(async (t: HTMLTextAreaElement) => {
    const start = performance.now()
    t.dispatchEvent(new Event('input'))
    await new Promise((r) => setTimeout(r, 200))
    return performance.now() - start
  })
  expect(ms).toBeLessThan(6000)
})
