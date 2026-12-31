import { expect, test } from '../../../tests/fixtures'

test('直し方を重ねると、結果が隣に出る', async ({ page }) => {
  await page.goto('/#/text-convert')
  const output = page.getByLabel('結果', { exact: true })
  await page.getByLabel('もとの文').fill('ｶﾞｲﾄﾞ １０\nｱｲｳ ２\n<b>\nｱｲｳ ２')
  await page.getByLabel('カナ', { exact: true }).selectOption({ label: '全角にする' })
  await page.getByLabel('英字と数字').selectOption({ label: '半角にする' })
  await page.getByLabel('同じ行を1つにする').check()
  await expect(output).toHaveValue('ガイド 10\nアイウ 2\n<b>')
  await page.getByLabel('行番号').selectOption('dot')
  await expect(output).toHaveValue('1. ガイド 10\n2. アイウ 2\n3. <b>')

  // 結果を移すと設定が戻り、番号が二重に付かない
  await page.getByRole('button', { name: '結果をもとの文に移す' }).click()
  await expect(page.getByLabel('もとの文')).toHaveValue('1. ガイド 10\n2. アイウ 2\n3. <b>')
  await expect(output).toHaveValue('1. ガイド 10\n2. アイウ 2\n3. <b>')
  await expect(page.getByLabel('行番号')).toHaveValue('none')
})

test('PDFから写した文の改行をつなぎ、コピーできる', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.goto('/#/text-convert')
  await expect(page.getByRole('button', { name: '結果をコピー' })).toBeDisabled()
  await page.getByLabel('もとの文').fill('会議は来週の\n月曜日に行い\nます。\n\n場所は未定です。')
  await page.getByLabel('改行', { exact: true }).selectOption('join')
  await page.getByRole('button', { name: '結果をコピー' }).click()
  await expect(page.getByText('コピーしました。')).toBeVisible()
  expect((await page.evaluate(() => navigator.clipboard.readText())).replace(/\r/g, '')).toBe('会議は来週の月曜日に行います。\n\n場所は未定です。')
})
