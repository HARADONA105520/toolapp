import AxeBuilder from '@axe-core/playwright'
import { test as plain } from '@playwright/test'
import { expect, test } from './fixtures'

test('検索して道具を開き、戻れる', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('何をしますか')
  await page.keyboard.press('/')
  await page.keyboard.type('ケツゴウ'.normalize('NFC'))
  await expect(page.getByRole('navigation')).toContainText('合う道具はありません')
  await page.getByRole('searchbox').fill('ｍｅｒｇｅ')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('PDFをつなげる')
  await page.goBack()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('何をしますか')
})

// わざと違反させるので、見張り付きの test ではなく素の test を使う
plain('外への通信はブラウザが止める', async ({ page }) => {
  await page.goto('/')
  const blocked = await page.evaluate(() =>
    new Promise<string>((resolve) => {
      document.addEventListener('securitypolicyviolation', (e) => resolve(e.effectiveDirective), { once: true })
      // 実際には届かない予約済みの名前。CSP が先に止めることを確かめる
      void fetch('https://example.invalid/').catch(() => {})
    }),
  )
  expect(blocked).toBe('connect-src')
})

test('どの道具も開けて、狭い画面で横にはみ出さない', async ({ page }) => {
  test.setTimeout(120_000)
  await page.setViewportSize({ width: 375, height: 780 })
  await page.goto('/')
  const ids = await page.locator('.home-grid a').evaluateAll((as) => as.map((a) => a.getAttribute('href')!))
  expect(ids.length).toBeGreaterThan(2)
  for (const id of ids) {
    await page.goto(`/${id}`)
    await expect(page.locator('.tool-body')).not.toContainText('準備しています')
    await expect(page.locator('.tool-body .message-error[role=alert]:visible')).toHaveCount(0)
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), id).toBeLessThanOrEqual(0)
  }
})

for (const colorScheme of ['light', 'dark'] as const) {
  test(`読み上げやキーボードで使うときの決まりを守っている（${colorScheme}）`, async ({ browserName, page }) => {
    test.skip(browserName !== 'chromium', '中身は同じなので、1つのブラウザで調べれば足りる')
    test.setTimeout(120_000)
    await page.emulateMedia({ colorScheme })
    await page.goto('/')
    const ids = await page.locator('.home-grid a').evaluateAll((as) => as.map((a) => a.getAttribute('href')!))
    const found: string[] = []
    for (const id of ['#/', ...ids]) {
      await page.goto(`/${id}`)
      if (id !== '#/') await expect(page.locator('.tool-body')).not.toContainText('準備しています')
      const { violations } = await new AxeBuilder({ page })
        // 読みにくい組み合わせも見せるための見本なので、色の差は問わない
        .exclude("[data-tool='color-contrast'] .preview")
        .analyze()
      found.push(...violations.flatMap((v) => v.nodes.map((n) => `${id} ${v.id}: ${n.target.join(' ')}`)))
    }
    expect(found).toEqual([])
  })
}

/** Worker の中から外へ送ろうとしたとき、CSP が止めたか */
const leak = (worker: import('@playwright/test').Worker) =>
  worker.evaluate(
    () =>
      new Promise<string>((resolve) => {
        self.addEventListener('securitypolicyviolation', (e) => resolve((e as SecurityPolicyViolationEvent).effectiveDirective), { once: true })
        setTimeout(() => resolve('止まらなかった'), 3000)
        void fetch('https://example.invalid/').catch(() => {})
      }),
  )

plain('裏で動く Worker からも外へ送れない', async ({ page }) => {
  const { PDFDocument } = await import('pdf-lib')
  const doc = await PDFDocument.create()
  doc.addPage([100, 100])
  await page.goto('/#/pdf-to-image')
  await page.locator('input[type=file]').setInputFiles({ name: 'a.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await doc.save()) })
  await expect(page.getByText('1 枚の画像になります')).toBeVisible()
  expect(page.workers()).toHaveLength(1)
  expect(await leak(page.workers()[0]!)).toBe('connect-src')

  await page.goto('/#/text-replace')
  await page.getByLabel('もとの文章').fill('あ')
  await page.getByLabel('探す', { exact: true }).fill('あ')
  await expect.poll(() => page.workers().length).toBe(2)
  expect(await leak(page.workers()[1]!)).toBe('connect-src')
})
