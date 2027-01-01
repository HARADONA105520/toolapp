import { expect, type Page, test as base } from '@playwright/test'

/**
 * どのテストでも、外への通信・画面のエラー・CSP 違反が1件でもあれば失敗にする。
 * 道具のテストは @playwright/test ではなく、必ずここから test と expect を import する。
 */
export const test = base.extend<{ guard: void }>({
  guard: [
    async ({ page, baseURL, browserName }, use) => {
      const problems: string[] = []
      const origin = new URL(baseURL!).origin
      page.on('request', (r) => {
        const u = r.url()
        if (!u.startsWith(origin) && !/^(blob|data|about):/.test(u)) problems.push(`外への通信: ${u}`)
      })
      page.on('pageerror', (e) => problems.push(`画面のエラー: ${e.stack ?? e.message}`))
      page.on('console', (m) => {
        // WebKit は、スクリプトを止めた枠の中をテストが調べるだけでこれを出す
        if (browserName === 'webkit' && m.text().startsWith("Blocked script execution in 'blob:")) return
        if (m.type() === 'error') problems.push(`console.error: ${m.text()}`)
      })
      await use()
      expect(problems).toEqual([])
    },
    { auto: true },
  ],
})
/** クリップボードへ写した文字を、あとから copied() で読めるようにする。読み取りの許可は Chromium にしかない */
export async function watchCopy(page: Page): Promise<() => Promise<string>> {
  await page.addInitScript(() => {
    const write = navigator.clipboard.writeText.bind(navigator.clipboard)
    navigator.clipboard.writeText = async (text) => {
      await write(text)
      Object.assign(window, { copied: text })
    }
  })
  return () => page.evaluate(() => (window as unknown as { copied?: string }).copied ?? '')
}
/** ファイルを貼り付けたことにする。Firefox は、作ったイベントにファイルを入れさせないので後から付ける */
export const pasteFile = (page: Page, name: string, text: string, type = ''): Promise<void> =>
  page.evaluate(
    ([n, body, t]) => {
      const event = new Event('paste', { bubbles: true, cancelable: true })
      Object.defineProperty(event, 'clipboardData', { value: { files: [new File([body], n, { type: t })], items: [], getData: () => '' } })
      document.body.dispatchEvent(event)
    },
    [name, text, type] as const,
  )
export { expect }
