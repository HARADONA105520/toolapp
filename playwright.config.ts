import { defineConfig } from '@playwright/test'

const port = Number(process.env.PORT ?? 5173)
/** 既定は Edge。BROWSER に chrome・firefox・webkit（Safari と同じ系統）を入れると、それで調べる。
 * Playwright に付いてくる Chromium は、コピーやカメラの許可の動きと速さが、ふつうの Chrome と違うので使わない */
const browser = process.env.BROWSER === 'firefox' || process.env.BROWSER === 'webkit' ? ({ browserName: process.env.BROWSER } as const) : { channel: process.env.BROWSER ?? 'msedge' }

export default defineConfig({
  // test-results の中まで探さないよう、調べる場所を2つに限る
  projects: [
    { name: 'tools', testDir: 'src/tools', testMatch: '**/e2e.spec.ts' },
    { name: 'app', testDir: 'tests', testMatch: '**/*.spec.ts', testIgnore: '**/built/**' },
  ],
  outputDir: `test-results/${port}`,
  // 画面を出さない Firefox と WebKit は、Edge より何倍も遅い
  timeout: process.env.BROWSER ? 90_000 : 30_000,
  expect: { timeout: process.env.BROWSER ? 15_000 : 5_000 },
  // GitHub の機械は速さにむらがあり、時間の上限を見る検査が1回だけ落ちることがある
  retries: process.env.CI ? 2 : 0,
  workers: process.env.WORKERS ? Number(process.env.WORKERS) : 2,
  reporter: process.env.CI ? [['list'], ['github']] : 'list',
  use: { baseURL: `http://127.0.0.1:${port}`, ...browser, locale: 'ja-JP', acceptDownloads: true, viewport: { width: 1280, height: 860 } },
  webServer: { command: 'npx vite', url: `http://127.0.0.1:${port}`, env: { PORT: String(port), E2E: '1' }, reuseExistingServer: true, timeout: 60_000 },
})
