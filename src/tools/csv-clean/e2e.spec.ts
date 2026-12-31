import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from '../../../tests/fixtures'
import { encodeText } from './table'

const csv = (name: string, text: string, code: 'utf-8' | 'shift_jis' = 'utf-8') => ({ name, mimeType: 'text/csv', buffer: Buffer.from(encodeText(text, code)) })
const save = async (page: Page) => {
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: '整えて保存' }).click()])
  return { name: download.suggestedFilename(), bytes: await readFile(await download.path()) }
}

test('Shift_JIS を読み、整えて UTF-8 と Shift_JIS で保存する', async ({ page }) => {
  await page.goto('/#/csv-clean')
  await page.locator('input[type=file]').setInputFiles(csv('名簿.csv', '番号,名前,メモ\r\n0123, 見本 ,=1+1\r\n,,\r\n0123,見本,=1+1\r\n0456,例,-5\r\n', 'shift_jis'))
  await expect(page.getByLabel('文字コード', { exact: true })).toContainText('自動（Shift_JIS）')
  await expect(page.locator('tbody tr')).toHaveCount(3)
  await page.getByLabel('重複した行を消す').check()
  await page.getByLabel("' を付ける").check()
  await expect(page.locator('tbody tr')).toHaveCount(2)
  await page.getByRole('button', { name: 'メモ を前へ' }).click()
  await page.getByLabel('番号 の新しい名前').fill('会員番号')
  await expect(page.locator('thead')).toHaveText('行会員番号メモ名前')
  const utf8 = await save(page)
  expect(utf8.name).toBe('名簿_整形.csv')
  expect(utf8.bytes.toString('utf-8')).toBe("\ufeff会員番号,メモ,名前\r\n0123,'=1+1,見本\r\n0456,-5,例\r\n")

  await page.getByLabel('保存する文字コード').selectOption('shift_jis')
  await page.getByLabel('改行').selectOption('LF（Mac・Linux）')
  await expect(page.getByText('すべての文字を Shift_JIS で表せます')).toBeVisible()
  const sjis = await save(page)
  expect(new TextDecoder('shift_jis').decode(sjis.bytes)).toBe("会員番号,メモ,名前\n0123,'=1+1,見本\n0456,-5,例\n")
})

test('Shift_JIS で表せない文字を、保存の前に知らせる', async ({ page }) => {
  await page.goto('/#/csv-clean')
  await page.locator('input[type=file]').setInputFiles(csv('a.csv', '字,数\n𠮷😀,1\n'))
  await page.getByLabel('保存する文字コード').selectOption('shift_jis')
  await expect(page.locator('.message-error')).toContainText('2 個あります（𠮷 😀）')
  await expect(page.locator('.message-error')).toContainText('2 行目の「字」')
})

test('文字コード・区切り・見出しを手で選び直せる。HTML は文字のまま出る', async ({ page }) => {
  await page.goto('/#/csv-clean')
  await page.locator('input[type=file]').setInputFiles(csv('a.txt', '<b>名</b>\t1,5\n例\t2,5\n', 'shift_jis'))
  await expect(page.locator('thead')).toHaveText('行<b>名</b>1,5')
  await page.getByLabel('文字コード', { exact: true }).selectOption('UTF-8')
  await expect(page.getByText(/読めない文字が \d+ 個/)).toBeVisible()
  await page.getByLabel('文字コード', { exact: true }).selectOption('auto')
  await page.getByLabel('1行目は見出し').uncheck()
  await expect(page.locator('tbody tr')).toHaveCount(2)
  await page.getByLabel('区切り').selectOption('カンマ')
  await expect(page.locator('tbody tr').first()).toContainText('<b>名</b>')
  expect((await save(page)).bytes.toString('utf-8')).toBe('\ufeff<b>名</b>\t1,5\r\n例\t2,5\r\n')
})

test('空のファイルと Excel のファイルを断り、列を全部外すと保存できない', async ({ page }) => {
  await page.goto('/#/csv-clean')
  const input = page.locator('input[type=file]')
  await input.setInputFiles({ name: 'a.csv', mimeType: 'text/csv', buffer: Buffer.alloc(0) })
  await expect(page.locator('.toast').last()).toContainText('空です')
  await input.setInputFiles({ name: 'a.csv', mimeType: 'text/csv', buffer: Buffer.from('PK\u0003\u0004xx') })
  await expect(page.locator('.toast').last()).toContainText('Excel')
  await input.setInputFiles(csv('b.csv', 'a,b\n1,2\n'))
  await page.getByRole('button', { name: '全部外す' }).click()
  await expect(page.getByText('残す列を1つ以上')).toBeVisible()
  await expect(page.getByRole('button', { name: '整えて保存' })).toBeDisabled()
})

test('名前を打ってすぐ保存しても、新しい名前で保存する', async ({ page }) => {
  await page.goto('/#/csv-clean')
  await page.locator('input[type=file]').setInputFiles(csv('a.csv', 'a,b\n1,2\n'))
  const name = page.getByLabel('a の新しい名前')
  for (const [i, text] of ['あ', 'い', 'う'].entries()) {
    await name.fill(text)
    if (i < 2) await expect(page.locator('thead')).toHaveText(`行${text}b`)
  }
  expect((await save(page)).bytes.toString('utf-8')).toBe('\ufeffう,b\r\n1,2\r\n')
})

test('読み込んでいる間に扱えないファイルを入れても、前の表はそのまま開く', async ({ page }) => {
  test.setTimeout(60_000)
  await page.goto('/#/csv-clean')
  const input = page.locator('input[type=file]')
  const status = page.locator('.source-settings [role=status]')
  await input.setInputFiles(csv('a.csv', `番号,字\n${Array.from({ length: 50_000 }, (_, i) => `${i},あ`).join('\n')}`))
  await expect(status).toHaveText('50,000 行 × 2 列（見出しを除く）')
  // 読み直しを始めた直後に、空のファイルを落とす
  await page.evaluate(() => {
    const header = [...document.querySelectorAll('label.check')].find((l) => l.textContent === '1行目は見出し')!.querySelector('input')!
    header.click()
    const data = new DataTransfer()
    data.items.add(new File([], '空.csv', { type: 'text/csv' }))
    document.querySelector('.drop')!.dispatchEvent(new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true }))
  })
  await expect(page.locator('.toast').last()).toContainText('空です')
  await expect(status).toHaveText('50,001 行 × 2 列')
})

test('Shift_JIS で表せるか調べ終わるまで、保存ボタンを押せない', async ({ page }) => {
  await page.goto('/#/csv-clean')
  await page.locator('input[type=file]').setInputFiles(csv('a.csv', '字\n😀\n'))
  const button = page.getByRole('button', { name: '整えて保存' })
  await expect(button).toBeEnabled()
  const during = await page.getByLabel('保存する文字コード').evaluate((s: HTMLSelectElement) => {
    s.value = 'shift_jis'
    s.dispatchEvent(new Event('change'))
    return document.querySelector<HTMLButtonElement>('.btn-primary')!.disabled
  })
  expect(during).toBe(true)
  await expect(page.locator('.message-error')).toBeVisible()
  await expect(button).toBeEnabled()
})

test('10万行でも固まらず、画面には先頭だけを出す', async ({ page }) => {
  test.setTimeout(90_000)
  await page.goto('/#/csv-clean')
  await page.evaluate(() => {
    const w = window as unknown as { longest: number; blob?: Blob }
    w.longest = 0
    const original = URL.createObjectURL
    URL.createObjectURL = (b: Blob) => {
      w.blob = b
      return original(b)
    }
    new PerformanceObserver((l) => l.getEntries().forEach((e) => (w.longest = Math.max(w.longest, e.duration)))).observe({ type: 'longtask' })
  })
  const lines = Array.from({ length: 100_000 }, (_, i) => `${String(i).padStart(7, '0')},見本 ${i % 500},東京都,${i * 3},　備考の文章　,2027-01-01`)
  // 中身を直接渡すと、テストの道具がページの中で復号する時間まで測ってしまう。ファイルにしてから選ぶ
  const path = resolve('.cache/table/large.csv')
  await mkdir(resolve('.cache/table'), { recursive: true })
  await writeFile(path, encodeText(`番号,名前,住所,金額,備考,日付\r\n${lines.join('\r\n')}\r\n`, 'shift_jis'))
  await page.locator('input[type=file]').setInputFiles(path)
  await expect(page.getByText('全 100,000 行')).toBeVisible({ timeout: 30_000 })
  await expect(page.locator('tbody tr')).toHaveCount(200)
  await page.getByLabel('重複した行を消す').check()
  await page.getByLabel('保存する文字コード').selectOption('shift_jis')
  await expect(page.getByText('すべての文字を Shift_JIS で表せます')).toBeVisible({ timeout: 30_000 })
  // 自動テスト用の Edge は約 2 MB を超える Blob の保存を取り消すので、ここでは保存に渡した中身を見る
  await page.getByRole('button', { name: '整えて保存' }).click()
  await expect(page.locator('.toast').last()).toContainText('100,000 行を保存しました')
  const longest = await page.evaluate(() => (window as unknown as { longest: number }).longest)
  const saved = await page.evaluate(async () => {
    const text = new TextDecoder('shift_jis').decode(await (window as unknown as { blob: Blob }).blob.arrayBuffer())
    const lines = text.split('\r\n')
    return { count: lines.length, first: lines[1], last: lines[100_000] }
  })
  expect(saved).toEqual({ count: 100_002, first: '0000000,見本 0,東京都,0,備考の文章,2027-01-01', last: '0099999,見本 499,東京都,299997,備考の文章,2027-01-01' })
  console.log(`いちばん長く止まった時間: ${Math.round(longest)} ms`)
  expect(longest).toBeLessThan(1000)
})
