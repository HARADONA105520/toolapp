import { createHash } from 'node:crypto'
import { expect, test } from '../../../tests/fixtures'

const file = (name: string, text: string) => ({ name, mimeType: 'application/octet-stream', buffer: Buffer.from(text) })
const sha256 = createHash('sha256').update('abc').digest('hex')

test('配布元の値と比べる', async ({ page }) => {
  await page.goto('/#/file-hash')
  await page.locator('input[type=file]').setInputFiles(file('sample.zip', 'abc'))
  await expect(page.locator('[data-algorithm="MD5"]')).toHaveText('900150983cd24fb0d6963f7d28e17f72')
  await expect(page.locator('[data-algorithm="SHA-256"]')).toHaveText(sha256)
  await expect(page.locator('[data-algorithm]')).toHaveCount(4)
  const expected = page.getByLabel('配布元に書いてある値')
  await expected.fill(`  SHA256: ${sha256.toUpperCase()}  \n`)
  await expect(page.locator('.verdict')).toContainText('一致しました（SHA-256）')
  await expected.fill(sha256.replace(/^./, (c) => (c === 'b' ? 'c' : 'b')))
  await expect(page.locator('.verdict')).toContainText('一致しません')
  await expected.fill(sha256.slice(3))
  await expect(page.locator('.verdict')).toContainText('61 けた')
  // 別のファイルに替えたら、前の結果は残らない
  await expected.fill(sha256)
  await page.locator('input[type=file]').setInputFiles(file('other.zip', 'abcd'))
  await expect(page.locator('.verdict')).toContainText('一致しません')
})

test('2つのファイルを比べる', async ({ page }) => {
  await page.goto('/#/file-hash')
  await page.getByRole('radio', { name: '2つのファイルを比べる' }).check()
  const inputs = page.locator('input[type=file]')
  await inputs.nth(0).setInputFiles(file('a.txt', 'hello world'))
  await inputs.nth(1).setInputFiles(file('b.txt', 'hello world'))
  await expect(page.locator('.verdict')).toContainText('まったく同じ')
  await inputs.nth(1).setInputFiles(file('b.txt', 'hello_world'))
  await expect(page.locator('.verdict')).toContainText('6 バイト目')
  await inputs.nth(1).setInputFiles(file('b.txt', 'hello'))
  await expect(page.locator('.verdict')).toContainText('大きさが違います')
  await inputs.nth(0).setInputFiles([file('c.txt', 'x'), file('d.txt', 'x')])
  await expect(page.locator('.verdict')).toContainText('まったく同じ')
  await expect(page.locator('.picked')).toHaveText([/c\.txt/, /d\.txt/])
})

test('貼り付けた1つのファイルが、両方の欄に入らない', async ({ page }) => {
  await page.goto('/#/file-hash')
  await page.getByRole('radio', { name: '2つのファイルを比べる' }).check()
  const paste = (name: string) =>
    page.evaluate((n) => {
      const data = new DataTransfer()
      data.items.add(new File(['x'], n))
      document.body.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
    }, name)
  await paste('1.txt')
  await expect(page.locator('.picked')).toHaveText([/1\.txt/, 'まだ選んでいません'])
  await paste('2.txt')
  await expect(page.locator('.picked')).toHaveText([/1\.txt/, /2\.txt/])
  await expect(page.locator('.verdict')).toContainText('まったく同じ')
})
