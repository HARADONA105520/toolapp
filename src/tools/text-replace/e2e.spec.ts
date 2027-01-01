import { readFile } from 'node:fs/promises'
import { expect, test } from '../../../tests/fixtures'

test('規則を上から順にかけ、印を付け、順番を変えると結果も変わる', async ({ page }) => {
  await page.goto('/#/text-replace')
  await page.getByLabel('もとの文章').fill('犬と<b>猫</b>')
  const first = page.getByRole('listitem', { name: '1 番目の規則' })
  await first.getByLabel('探す').fill('犬')
  await first.getByLabel('置き換え後').fill('猫')
  await page.getByRole('button', { name: '規則を足す' }).click()
  const second = page.getByRole('listitem', { name: '2 番目の規則' })
  await expect(second.getByLabel('探す')).toBeFocused()
  await second.getByLabel('探す').fill('猫')
  await second.getByLabel('置き換え後').fill('鳥')
  const output = page.getByRole('region', { name: '置き換えた文章' })
  await expect(output.locator('ins')).toHaveText(['鳥', '鳥'])
  await expect(output.locator('del')).toHaveText(['犬', '猫'])
  await expect(second).toContainText('2 か所')
  await page.getByRole('radio', { name: '結果だけ' }).check()
  await expect(output).toHaveText('鳥と<b>鳥</b>')
  await second.getByRole('button', { name: 'この規則を上へ' }).click()
  await expect(output).toHaveText('猫と<b>鳥</b>')
  await page.getByRole('listitem', { name: '1 番目の規則' }).getByLabel('使う').uncheck()
  await expect(output).toHaveText('猫と<b>猫</b>')
})

test('よく使う型と $1 の参照。改行コードを保って保存する', async ({ page }) => {
  await page.goto('/#/text-replace')
  await page.locator('input[type=file]').setInputFiles({ name: '予定.txt', mimeType: 'text/plain', buffer: Buffer.from('2027/1/5\r\n\r\n\r\n\r\n03-0000-0000') })
  await page.getByLabel('よく使う型').selectOption('続く空行を1つにまとめる')
  await page.getByLabel('よく使う型').selectOption('電話番号を伏せる')
  await expect(page.getByRole('listitem', { name: /番目の規則/ })).toHaveCount(2)
  await page.getByLabel('よく使う型').selectOption('日付を 2027/1/5 から 2027年1月5日 に')
  await expect(page.getByText('合わせて 3 か所')).toBeVisible()
  await page.setViewportSize({ width: 375, height: 780 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(375)
  const [d] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: '保存', exact: true }).click()])
  expect(d.suggestedFilename()).toBe('予定-置き換え後.txt')
  expect(await readFile(await d.path(), 'utf8')).toBe('2027年1月5日\r\n\r\n（電話番号）')
})

test('重い正規表現は2秒で止まり、その間も画面は動く。直せば続けて使える', async ({ browserName, page }) => {
  await page.goto('/#/text-replace')
  // 終わりの行には当たるので、黙って打ち切られて「当たりなし」になっていないかも分かる
  await page.getByLabel('もとの文章').fill(`${'a'.repeat(40)}!\na`)
  await page.getByLabel('正規表現', { exact: true }).check()
  await page.getByRole('textbox', { name: '探す' }).fill('(a+)+$')
  await expect(page.locator('[aria-busy=true]')).toBeVisible()
  const lag = await page.evaluate(async () => {
    let worst = 0
    let last = performance.now()
    for (let i = 0; i < 30; i++) {
      await new Promise((r) => setTimeout(r, 20))
      worst = Math.max(worst, performance.now() - last)
      last = performance.now()
    }
    return worst
  })
  expect(lag).toBeLessThan(500)
  // WebKit は2秒より前に自分から打ち切ることがある
  await expect(page.getByText(browserName === 'webkit' ? /2秒たっても終わらない|調べるのをやめた/ : '2秒たっても終わらない').first()).toBeVisible()
  await page.getByRole('textbox', { name: '探す' }).fill('a+')
  await page.getByLabel('置き換え後').fill('b')
  await expect(page.getByRole('region', { name: '置き換えた文章' }).locator('ins')).toHaveText(['b', 'b'])
  await page.getByRole('textbox', { name: '探す' }).fill('(a')
  await expect(page.getByRole('status').filter({ hasText: '1 番目の規則' })).toContainText('「(」が閉じていません')
  await expect(page.getByRole('textbox', { name: '探す' })).toHaveAttribute('aria-invalid', 'true')
})

test('計算が済むまで、前の結果は保存できない', async ({ page }) => {
  await page.goto('/#/text-replace')
  await page.getByLabel('もとの文章').fill('aaa')
  await page.getByRole('textbox', { name: '探す' }).fill('a')
  await page.getByLabel('置き換え後').fill('b')
  const save = page.getByRole('button', { name: '保存', exact: true })
  await expect(save).toBeEnabled()
  await page.getByLabel('もとの文章').evaluate((t: HTMLTextAreaElement) => {
    t.value = 'xax'
    t.dispatchEvent(new Event('input'))
    const b = [...document.querySelectorAll('button')].find((x) => x.textContent === '保存') as HTMLButtonElement
    document.title = String(b.disabled)
  })
  await expect(page).toHaveTitle('true')
  const [d] = await Promise.all([page.waitForEvent('download'), save.click()])
  expect(await readFile(await d.path(), 'utf8')).toBe('xbx')
})

test('保存するとき、BOM と拡張子を保つ。空にしたら前のファイルの名前を引きずらない', async ({ page }) => {
  await page.goto('/#/text-replace')
  await page.getByRole('textbox', { name: '探す' }).fill('a')
  await page.locator('input[type=file]').setInputFiles({ name: '表.csv', mimeType: 'text/csv', buffer: Buffer.from('\ufeffa,1\r\n') })
  const save = async () => {
    const [d] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: '保存', exact: true }).click()])
    return [d.suggestedFilename(), await readFile(await d.path(), 'utf8')]
  }
  await expect(page.getByText('合わせて 1 か所')).toBeVisible()
  expect(await save()).toEqual(['表-置き換え後.csv', '\ufeff,1\r\n'])
  await page.getByLabel('もとの文章').fill('')
  await page.getByLabel('もとの文章').fill('xa\ny')
  await expect(page.getByText('合わせて 1 か所')).toBeVisible()
  expect(await save()).toEqual(['置き換え後.txt', 'x\ny'])
})

test('ファイルを読む間に道具を離れても、計算を始めない', async ({ page }) => {
  await page.goto('/#/text-replace')
  await page.getByRole('textbox', { name: '探す' }).fill('a')
  await page.evaluate(() => {
    const read = File.prototype.arrayBuffer
    File.prototype.arrayBuffer = async function () {
      await new Promise((r) => setTimeout(r, 400))
      return read.call(this)
    }
  })
  await page.locator('input[type=file]').setInputFiles({ name: 'a.txt', mimeType: 'text/plain', buffer: Buffer.from('aaa') })
  await page.evaluate(() => (location.hash = '#/'))
  await page.waitForTimeout(1500)
  expect(page.workers()).toHaveLength(0)
})
