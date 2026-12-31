import { expect, test } from '../../../tests/fixtures'

// 夏時間のある地域でも1日ずれないことを、画面を通して確かめる
test.use({ timezoneId: 'America/New_York' })

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(new Date('2027-01-15T23:30:00-05:00'))
  await page.goto('/#/date-calc')
})
const answer = (page: import('@playwright/test').Page) => page.locator('.answer-value')

test('間の日数と営業日。両端を数える切り替え', async ({ page }) => {
  await expect(page.getByLabel('始まりの日', { exact: true })).toHaveValue('2027-01-15')
  await page.getByLabel('始まりの日', { exact: true }).fill('2027-04-30')
  await page.getByLabel('終わりの日').fill('2027-05-07')
  await expect(answer(page)).toHaveText('7 日')
  await expect(page.locator('.stats')).toContainText('営業日2日')
  await page.getByRole('radio', { name: '両端の日も数える' }).check()
  await expect(answer(page)).toHaveText('8 日')
  await expect(page.locator('.stats')).toContainText('営業日3日')
  await page.getByLabel('日本の祝日も休み').uncheck()
  await expect(page.locator('.stats')).toContainText('営業日6日')
  await page.getByLabel('終わりの日').fill('2027-04-01')
  await expect(page.getByText('入れ替えて数えました')).toBeVisible()
})

test('何日後・何営業日後', async ({ page }) => {
  await page.getByRole('radio', { name: '何日後・何日前' }).check()
  await page.getByLabel('もとの日').fill('2027-03-13')
  await page.getByLabel('数', { exact: true }).fill('2')
  await expect(answer(page)).toHaveText('2027年3月15日（月）')
  await page.getByLabel('もとの日').fill('2027-04-30')
  await page.getByLabel('数', { exact: true }).fill('1')
  await page.getByLabel('単位').selectOption({ label: '営業日' })
  await expect(answer(page)).toHaveText('2027年5月6日（木）')
  await page.getByLabel('単位').selectOption({ label: 'か月' })
  await page.getByLabel('もとの日').fill('2027-03-31')
  await page.getByRole('radio', { name: '前', exact: true }).check()
  await expect(answer(page)).toHaveText('2027年2月28日（日）')
  await expect(page.getByText('月の最後の日にしました')).toBeVisible()
  await page.getByLabel('数', { exact: true }).fill('1.5')
  await expect(page.locator('.message-error')).toContainText('整数')
})

test('和暦と西暦', async ({ page }) => {
  await page.getByRole('radio', { name: '西暦・和暦・曜日' }).check()
  const input = page.getByLabel('日付か年')
  await expect(input).toHaveValue('令和9年1月15日')
  await expect(page.locator('.stats')).toContainText('金曜日')
  await input.fill('S64.1.7')
  await expect(answer(page)).toHaveText(['1989年1月7日', '昭和64年1月7日'])
  await input.fill('平成35年3月1日')
  await expect(page.locator('.message')).toContainText('令和5年3月1日')
  await input.fill('1989')
  await expect(answer(page)).toHaveText(['1989年', '昭和64年・平成元年'])
  await input.fill('2027-02-30')
  await expect(page.locator('.message-error')).toHaveText('2027年2月30日はありません。')
})

test('年齢と、2月29日生まれの扱い', async ({ page }) => {
  await page.getByRole('radio', { name: '年齢', exact: true }).check()
  await page.getByLabel('生まれた日').fill('2000-02-29')
  await page.getByLabel('いつの年齢か').fill('2027-02-28')
  await expect(answer(page)).toHaveText('満 26 歳')
  await expect(page.getByText('3月1日に1歳加えています')).toBeVisible()
  await page.getByLabel('いつの年齢か').fill('2027-03-01')
  await expect(answer(page)).toHaveText('満 27 歳')
})

test('祝日の一覧', async ({ page }) => {
  await page.getByRole('radio', { name: '祝日の一覧' }).check()
  await expect(page.locator('tbody tr')).toHaveCount(17)
  await expect(page.locator('tbody')).toContainText('3月22日月振替休日')
  await page.getByRole('button', { name: '前の年' }).click()
  await expect(page.locator('tbody')).toContainText('9月22日火国民の休日')
  await page.getByLabel('西暦の年').fill('1900')
  await expect(page.locator('.message-error')).toContainText('1948年から2099年')
})
