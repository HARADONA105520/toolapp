import { expect, test as base } from '@playwright/test'

/**
 * どのテストでも、外への通信・画面のエラー・CSP 違反が1件でもあれば失敗にする。
 * 道具のテストは @playwright/test ではなく、必ずここから test と expect を import する。
 */
export const test = base.extend<{ guard: void }>({
  guard: [
    async ({ page, baseURL }, use) => {
      const problems: string[] = []
      const origin = new URL(baseURL!).origin
      page.on('request', (r) => {
        const u = r.url()
        if (!u.startsWith(origin) && !/^(blob|data|about):/.test(u)) problems.push(`外への通信: ${u}`)
      })
      page.on('pageerror', (e) => problems.push(`画面のエラー: ${e.stack ?? e.message}`))
      page.on('console', (m) => {
        if (m.type() === 'error') problems.push(`console.error: ${m.text()}`)
      })
      await use()
      expect(problems).toEqual([])
    },
    { auto: true },
  ],
})
export { expect }
