import { expect, test } from '../../../tests/fixtures'

test('文字の種類と長さを変えて作り、コピーできる', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.goto('/#/password-make')
  const made = page.locator('.passwords code')
  await expect(made).toHaveText(/^[!-~]{16}$/)
  await expect(page.getByText(/^強い/)).toBeVisible()

  await page.getByLabel('大文字 A–Z').uncheck()
  await page.getByLabel('記号', { exact: true }).uncheck()
  await expect(page.getByLabel('使う記号')).toBeHidden()
  await page.getByLabel('長さ（文字数）', { exact: true }).fill('8')
  await expect(made).toHaveText(/^(?=.*[a-z])(?=.*\d)[a-z\d]{8}$/)
  await expect(page.getByText(/^弱い/)).toBeVisible()

  const before = await made.textContent()
  await page.getByRole('button', { name: '新しく作る' }).click()
  await expect(made).not.toHaveText(before!)
  await page.getByRole('button', { name: 'コピー' }).click()
  await expect(page.getByText('コピーしました。')).toBeVisible()
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(await made.textContent())
})

test('語をつなぐ。まとめて作る', async ({ page }) => {
  await page.goto('/#/password-make')
  await page.getByRole('radio', { name: '覚えやすい語をつなぐ' }).check()
  await page.getByLabel('一度に作る数').selectOption('5')
  const made = page.locator('.passwords code')
  await expect(made).toHaveCount(5)
  await expect(made.first()).toHaveText(/^([A-Z][a-z]+-){6}\d\d$/)
  await expect(page.locator('.passwords .hint').first()).toHaveText(/^[ぁ-んー]+(・[ぁ-んー]+){5}・\d\d$/)
})

test('作れない設定では理由を出し、直すと戻る', async ({ page }) => {
  await page.goto('/#/password-make')
  const length = page.getByLabel('長さ（文字数）', { exact: true })
  await length.fill('')
  await expect(page.getByRole('alert')).toContainText('4 から 128')
  await expect(page.locator('.passwords li')).toHaveCount(0)
  await length.fill('20')
  await page.getByLabel('使う記号').fill('あ')
  await expect(page.getByRole('alert')).toContainText('「あ」は記号として使えません')
  await page.getByLabel('使う記号').fill('_-')
  await expect(page.locator('.passwords code')).toHaveText(/^[A-Za-z\d_-]{20}$/)
  await expect(page.getByRole('alert')).toBeHidden()
})

test('どこにも保存せず、離れると消える', async ({ page }) => {
  await page.goto('/#/password-make')
  const text = (await page.locator('.passwords code').textContent())!
  const stored = await page.evaluate(async () => JSON.stringify([{ ...localStorage }, { ...sessionStorage }, document.cookie, location.href, history.state, await indexedDB.databases()]))
  expect(stored).not.toContain(text)
  await page.evaluate(() => (location.hash = '#/'))
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('何をしますか')
  expect(await page.content()).not.toContain(text)
})
