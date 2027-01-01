import { readFile } from 'node:fs/promises'
import type { Page } from '@playwright/test'
import { expect, test } from '../../../tests/fixtures'

const open = (page: Page) => page.goto('/#/json-format')
async function save(page: Page) {
  const [d] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: '保存', exact: true }).click()])
  return { name: d.suggestedFilename(), text: await readFile(await d.path(), 'utf8') }
}

test('整えても大きな整数が変わらない', async ({ page }) => {
  await open(page)
  await page.getByRole('textbox', { name: 'JSON', exact: true }).fill('{"b":12345678901234567890,"a":[1.10]}')
  await expect(page.getByLabel('結果')).toHaveValue('{\n  "b": 12345678901234567890,\n  "a": [\n    1.10\n  ]\n}')
  await page.getByLabel('キーを文字コード順に並べ替える').check()
  await page.getByLabel('形', { exact: true }).selectOption('1行にまとめる')
  await expect(page.getByLabel('結果')).toHaveValue('{"a":[1.10],"b":12345678901234567890}')
  expect(await save(page)).toEqual({ name: 'データ.json', text: '{"a":[1.10],"b":12345678901234567890}' })
})

test('誤りの場所を日本語で示し、そこへ移れる', async ({ page }) => {
  await open(page)
  const input = page.getByRole('textbox', { name: 'JSON', exact: true })
  await input.fill('{\n  "a": 1,\n  "b": 2,\n}')
  await expect(page.getByText('3 行目の 9 文字目')).toBeVisible()
  await expect(page.getByText('余分なカンマ')).toBeVisible()
  await expect(page.getByRole('button', { name: '保存', exact: true })).toBeHidden()
  await page.getByRole('button', { name: '入力欄のその場所へ' }).click()
  await expect(input).toBeFocused()
  expect(await input.evaluate((t: HTMLTextAreaElement) => t.value.slice(t.selectionStart, t.selectionEnd))).toBe(',')
})

test('大きい JSON を開いても、木は開いた枝だけを描く', async ({ page }) => {
  await open(page)
  const items = Array.from({ length: 50_000 }, (_, i) => ({ id: i, name: `<b>品目${i}</b>`, tags: ['x', { y: i }] }))
  await page.locator('input[type=file]').setInputFiles({ name: '一覧.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ items })) })
  await expect(page.getByText('「一覧」を開いています')).toBeVisible()
  await expect(page.getByText('先頭の 200,000 文字だけ')).toBeVisible()
  await page.getByRole('radio', { name: '木（折りたたみ）' }).check()
  const tree = page.locator('.tree')
  await expect(tree.locator('details')).toHaveCount(2)
  await tree.getByText('[ ] 50,000 件').click()
  await expect(tree.locator('details')).toHaveCount(202)
  await tree.getByText('続きの 200 件を出す（残り 49,800 件）').click()
  await expect(tree.locator('details')).toHaveCount(402)
  await tree.locator('summary', { hasText: '0: ' }).first().click()
  await expect(tree.getByText('"<b>品目0</b>"')).toBeVisible()
  await page.getByRole('button', { name: '閉じる' }).click()
  await expect(page.getByRole('textbox', { name: 'JSON', exact: true })).toBeVisible()
})

test('CSV との行き来', async ({ page }) => {
  await open(page)
  await page.getByRole('textbox', { name: 'JSON', exact: true }).fill('[{"番号":12345678901234567890,"名前":"a,b"},{"番号":null,"備考":[1]}]')
  await page.getByRole('radio', { name: 'CSVにする' }).check()
  await expect(page.getByText('16桁以上の数字があります')).toBeVisible()
  expect(await save(page)).toEqual({ name: 'データ.csv', text: '\ufeff番号,名前,備考\r\n12345678901234567890,"a,b",\r\n,,[1]\r\n' })
  await page.getByRole('radio', { name: 'CSVから作る' }).check()
  await page.getByRole('textbox', { name: 'CSV', exact: true }).fill('番号,郵便\n12345678901234567890,0600000')
  await expect(page.getByLabel('結果')).toHaveValue('[\n  {\n    "番号": 12345678901234567890,\n    "郵便": "0600000"\n  }\n]')
  await page.getByRole('radio', { name: '整える' }).check()
  await expect(page.getByRole('textbox', { name: 'JSON', exact: true })).toHaveValue(/a,b/)
})

test('文字でないファイルは断る', async ({ page }) => {
  await open(page)
  await page.locator('input[type=file]').setInputFiles({ name: 'x.json', mimeType: 'application/json', buffer: Buffer.from([0, 1, 255]) })
  await expect(page.locator('.toast-error')).toContainText('文字のファイルとして読めません')
})

test('CRLF のファイルでも、誤りの場所へ正しく移る。画面の外なら見える所まで動く', async ({ page }) => {
  await open(page)
  await page.locator('input[type=file]').setInputFiles({ name: 'a.json', mimeType: 'application/json', buffer: Buffer.from(`[\r\n${'  1,\r\n'.repeat(300)}  😀\r\n]`) })
  await page.getByRole('button', { name: '入力欄のその場所へ' }).click()
  const input = page.getByRole('textbox', { name: 'JSON', exact: true })
  await expect(input).toBeFocused()
  expect(await input.evaluate((t: HTMLTextAreaElement) => t.value.slice(t.selectionStart, t.selectionEnd))).toBe('😀')
  expect(await input.evaluate((t) => t.scrollTop)).toBeGreaterThan(1000)
})

test('横に長い1行の JSON でも、誤りの場所が見える所まで動く', async ({ page }) => {
  await open(page)
  const input = page.getByRole('textbox', { name: 'JSON', exact: true })
  await input.fill(`[${'1,'.repeat(2000)}x,${'1,'.repeat(2000)}1]`)
  await page.getByRole('button', { name: '入力欄のその場所へ' }).click()
  await expect(input).toBeFocused()
  // 誤りはちょうど真ん中なので、見えている範囲に真ん中が入る
  const seen = await input.evaluate((t) => [t.scrollLeft / t.scrollWidth, (t.scrollLeft + t.clientWidth) / t.scrollWidth])
  expect(seen[0]).toBeLessThan(0.5)
  expect(seen[1]).toBeGreaterThan(0.5)
})

test('作れないほど長い結果は、理由を出して保存させない', async ({ page }) => {
  await open(page)
  const deep = '['.repeat(900) + '1,'.repeat(700_000) + '1' + ']'.repeat(900)
  await page.locator('input[type=file]').setInputFiles({ name: '深い.json', mimeType: 'application/json', buffer: Buffer.from(deep) })
  await expect(page.locator('.problem')).toContainText('結果が長くなりすぎ')
  await expect(page.getByRole('button', { name: '保存', exact: true })).toBeHidden()
  await page.getByLabel('形', { exact: true }).selectOption('1行にまとめる')
  await expect(page.getByRole('button', { name: '保存', exact: true })).toBeVisible()
})

test('書き直してすぐ保存しても、前の結果を保存しない', async ({ page }) => {
  await open(page)
  const input = page.getByRole('textbox', { name: 'JSON', exact: true })
  await page.getByLabel('形', { exact: true }).selectOption('1行にまとめる')
  await input.fill('[1]')
  await expect(page.getByLabel('結果')).toHaveValue('[1]')
  // 入力とボタンのあいだに待ち時間を入れない
  const [d] = await Promise.all([
    page.waitForEvent('download'),
    input.evaluate((t: HTMLTextAreaElement) => {
      t.value = '[2]'
      t.dispatchEvent(new Event('input'))
      ;[...document.querySelectorAll('button')].find((b) => b.textContent === '保存')!.click()
    }),
  ])
  expect(await readFile(await d.path(), 'utf8')).toBe('[2]')
})

test('長い文章を貼り付けて切り替えても、説明が崩れない。空のファイルは知らせる', async ({ page }) => {
  await open(page)
  await page.getByRole('textbox', { name: 'JSON', exact: true }).fill(`["${'あ'.repeat(1_100_000)}"]`)
  await page.getByRole('radio', { name: 'CSVから作る' }).check()
  await page.getByRole('radio', { name: '整える' }).check()
  await expect(page.getByText('貼り付けた文章を開いています')).toBeVisible()
  await page.locator('input[type=file]').setInputFiles({ name: 'empty.json', mimeType: 'application/json', buffer: Buffer.from('') })
  await expect(page.locator('.toast-error')).toContainText('空です')
})
