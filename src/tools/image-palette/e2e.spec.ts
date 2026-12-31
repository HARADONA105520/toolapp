import { expect, test } from '../../../tests/fixtures'
import { makePng } from '../../../tests/samples'

test.use({ permissions: ['clipboard-read', 'clipboard-write'] })

test('主な色と割合を出し、押した点・矢印キーで動かした点の色を取る', async ({ page }) => {
  await page.goto('/#/image-palette')
  await page.locator('input[type=file]').setInputFiles({ name: 'flag.png', mimeType: 'image/png', buffer: await makePng(page, 200, 100) })
  const colors = page.locator('.swatches li')
  await expect(colors).toHaveCount(2)
  await expect(colors.filter({ hasText: '#d00000' })).toContainText('50.0%')
  await expect(colors.filter({ hasText: '#0000d0' })).toContainText('rgb(0, 0, 208)')
  await expect(page.getByText('はっきり違う色は 2 色でした')).toBeVisible()

  const picked = page.locator('.picked-text')
  const stage = page.getByRole('application')
  await stage.click({ position: { x: 5, y: 5 } })
  await expect(picked).toContainText('#d00000')
  const box = (await stage.boundingBox())!
  await stage.click({ position: { x: box.width - 3, y: box.height - 3 } })
  // 端まで来たら、それ以上は動かない
  for (const key of ['ArrowRight', 'ArrowDown']) await stage.press(`Shift+${key}`)
  await expect(picked).toContainText('#0000d0')
  await expect(picked).toContainText('左から 200、上から 100 画素目')
  for (let i = 0; i < 10; i++) await stage.press('Shift+ArrowLeft')
  await expect(picked).toContainText('左から 100、')
  await expect(picked).toContainText('#d00000')

  await colors.filter({ hasText: '#0000d0' }).getByRole('button', { name: 'rgb(0, 0, 208) をコピー' }).click()
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('rgb(0, 0, 208)')
  await page.getByRole('button', { name: 'HEX をまとめてコピー' }).click()
  expect((await page.evaluate(() => navigator.clipboard.readText())).split(/\r?\n/).sort()).toEqual(['#0000d0', '#d00000'])
})

test('数を変えると色の数が変わり、読めない画像は理由を出す', async ({ page }) => {
  await page.goto('/#/image-palette')
  const rainbow = await page.evaluate(() => {
    const c = document.createElement('canvas')
    c.width = 360
    c.height = 60
    const g = c.getContext('2d')!
    for (let x = 0; x < 360; x++) {
      g.fillStyle = `hsl(${x} 80% 50%)`
      g.fillRect(x, 0, 1, 60)
    }
    return c.toDataURL().split(',')[1]!
  })
  await page.locator('input[type=file]').setInputFiles({ name: 'r.png', mimeType: 'image/png', buffer: Buffer.from(rainbow, 'base64') })
  await expect(page.locator('.swatches li')).toHaveCount(6)
  await page.getByLabel('取り出す数').selectOption('10')
  await expect(page.locator('.swatches li')).toHaveCount(10)
  await page.locator('input[type=file]').setInputFiles({ name: 'x.png', mimeType: 'image/png', buffer: Buffer.from('broken') })
  await expect(page.getByText('画像として読めませんでした')).toBeVisible()
  await expect(page.locator('.swatches li')).toHaveCount(10)
})
