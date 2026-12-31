import { readFile } from 'node:fs/promises'
import { expect, test } from '../../../tests/fixtures'

const DOT = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
const SAMPLE = `---
title: 手引き
---
# はじめに

[次へ](#使い方) [外](https://example.com/) [別](./b.md) これは**「重要」**です

![外の図](https://example.com/a.png) ![中の図](${DOT}) ![近くの図](img/a.png)

<img src="//example.com/b.png" srcset="https://example.com/c.png 2x" onerror="alert(1)">
<script>alert(1)</script><style>body{background:url(https://example.com/d.png)}</style>
<div style="background:url(https://example.com/e.png)">囲み</div>
<video poster="https://example.com/f.png" src="https://example.com/g.mp4"></video>
<svg><image href="https://example.com/h.png"/></svg>
<a href="javascript:alert(1)">だめ</a>

## 使い方

- [x] 済んだこと
- [ ] まだのこと
`

test('整えて表示し、外のものは読み込まない', async ({ page }) => {
  await page.goto('/#/markdown-view')
  await page.getByLabel('Markdown の文章').fill(SAMPLE)
  const inside = page.frameLocator('iframe')
  await expect(inside.getByRole('heading', { name: 'はじめに' })).toBeVisible()
  await expect(inside.locator('strong')).toHaveText('「重要」')
  await expect(inside.locator('img')).toHaveCount(1)
  await expect(inside.locator('script, video, svg, [style], [onerror]')).toHaveCount(0)
  const image = inside.getByRole('link', { name: '［画像：外の図］' })
  await expect(image).toHaveAttribute('href', 'https://example.com/a.png')
  await expect(image).toHaveAttribute('rel', /noopener/)
  await expect(inside.getByRole('link', { name: '外', exact: true })).toHaveAttribute('target', '_blank')
  await expect(inside.getByText('別', { exact: true })).not.toHaveAttribute('href')
  await expect(inside.getByText('だめ')).not.toHaveAttribute('href')
  await expect(page.getByText('画像 3 件は読み込まず')).toBeVisible()
  await expect(page.getByText('設定欄は、本文に出していません')).toBeVisible()
  // 見出しへのリンクで、道具の画面そのものが切り替わらない
  await inside.getByRole('link', { name: '次へ' }).click()
  await expect(page).toHaveURL(/#\/markdown-view$/)
  await expect(page.locator('iframe')).toHaveCount(1)
  await expect(inside.locator('.sidebar')).toHaveCount(0)
  await expect(inside.getByRole('heading', { name: '使い方' })).toBeInViewport()
})

test('保存した HTML だけで見た目が整い、印刷は文章だけを対象にする', async ({ page, context }) => {
  await page.goto('/#/markdown-view')
  await page.locator('input[type=file]').setInputFiles({ name: '手引き書.md', mimeType: 'text/markdown', buffer: Buffer.from(SAMPLE) })
  await expect(page.frameLocator('iframe').getByRole('heading', { name: 'はじめに' })).toBeVisible()
  const [d] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'HTMLとして保存' }).click()])
  expect(d.suggestedFilename()).toBe('手引き書.html')
  const html = await readFile(await d.path(), 'utf8')
  expect(html).not.toMatch(/<link|<script|\ssrc="(?!data:)/)

  // 印刷の画面は開けないので、枠の中の印刷が呼ばれることだけを確かめる
  const printed = await page.evaluate(() => {
    const w = document.querySelector('iframe')!.contentWindow!
    return new Promise((done) => {
      w.print = () => done(w.document.title)
      ;[...document.querySelectorAll('button')].find((b) => b.textContent === '印刷')!.click()
    })
  })
  expect(printed).toBe('手引き')

  const saved = await context.newPage()
  const outside: string[] = []
  saved.on('request', (r) => /^https?:/.test(r.url()) && outside.push(r.url()))
  await saved.setContent(html)
  await expect(saved).toHaveTitle('手引き')
  expect(await saved.locator('article').evaluate((a) => getComputedStyle(a).maxWidth)).not.toBe('none')
  expect(outside).toEqual([])
})

test('改行の扱いを切り替えられ、空にすると結果が消える', async ({ page }) => {
  await page.goto('/#/markdown-view')
  await page.getByLabel('Markdown の文章').fill('一行目\n二行目')
  const inside = page.frameLocator('iframe')
  await expect(inside.getByText('一行目')).toBeVisible()
  await expect(inside.locator('br')).toHaveCount(0)
  await page.getByLabel('改行を、そのまま改行として表示する').check()
  await expect(inside.locator('br')).toHaveCount(1)
  await page.getByLabel('Markdown の文章').fill('')
  await expect(page.locator('iframe')).toBeHidden()
})

test('入れ子が深すぎて読めないときは知らせ、前の文章を残さない', async ({ page }) => {
  await page.goto('/#/markdown-view')
  const input = page.getByLabel('Markdown の文章')
  await input.fill('# 前の文章')
  await expect(page.frameLocator('iframe').getByRole('heading', { name: '前の文章' })).toBeVisible()
  await input.fill(`${'>'.repeat(5000)}a`)
  await expect(page.getByText('入れ子が深すぎ')).toBeVisible()
  await expect(page.locator('iframe')).toBeHidden()
  await expect(page.getByRole('button', { name: 'HTMLとして保存' })).toBeHidden()
  await input.fill('# 次の文章')
  await expect(page.frameLocator('iframe').getByRole('heading', { name: '次の文章' })).toBeVisible()
  await expect(page.getByText('入れ子が深すぎ')).toBeHidden()
})

test('書き直してすぐ保存・印刷しても、前の文章にならない', async ({ page }) => {
  await page.goto('/#/markdown-view')
  await page.getByLabel('Markdown の文章').fill('# 一つ目')
  await expect(page.frameLocator('iframe').getByRole('heading', { name: '一つ目' })).toBeVisible()
  const press = (text: string, name: string) =>
    page.evaluate(
      ([text, name]) => {
        const t = document.querySelector('textarea')!
        t.value = text!
        t.dispatchEvent(new Event('input'))
        ;[...document.querySelectorAll('button')].find((b) => b.textContent === name)!.click()
      },
      [text, name],
    )
  const [d] = await Promise.all([page.waitForEvent('download'), press('# 二つ目', 'HTMLとして保存')])
  expect(await readFile(await d.path(), 'utf8')).toContain('二つ目</h1>')
  await page.evaluate(() => {
    // 枠の中の文書が入れ替わっても効くように、印刷を呼ぶ側で差し替える
    const frame = document.querySelector('iframe')!
    const get = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, 'contentWindow')!.get!
    Object.defineProperty(frame, 'contentWindow', { get: () => {
      const w = get.call(frame) as Window
      w.print = () => (document.title = `印刷:${w.document.querySelector('h1')?.textContent}`)
      return w
    } })
  })
  await press('# 三つ目', '印刷')
  await expect(page).toHaveTitle('印刷:三つ目')
})
