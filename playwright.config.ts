import { defineConfig } from '@playwright/test'

const port = Number(process.env.PORT ?? 5173)
/** 既定は Edge。BROWSER=firefox か webkit（Safari と同じ系統）で、ほかのブラウザでも調べる */
const browser = process.env.BROWSER === 'firefox' || process.env.BROWSER === 'webkit' ? { browserName: process.env.BROWSER } as const : { channel: 'msedge' }

export default defineConfig({
  // test-results の中まで探さないよう、調べる場所を2つに限る
  projects: [
    { name: 'tools', testDir: 'src/tools', testMatch: '**/e2e.spec.ts' },
    { name: 'app', testDir: 'tests', testMatch: '**/*.spec.ts' },
  ],
  outputDir: `test-results/${port}`,
  // 画面を出さない Firefox と WebKit は、Edge より何倍も遅い
  timeout: process.env.BROWSER ? 90_000 : 30_000,
  expect: { timeout: process.env.BROWSER ? 15_000 : 5_000 },
  workers: process.env.WORKERS ? Number(process.env.WORKERS) : 2,
  reporter: 'list',
  use: { baseURL: `http://127.0.0.1:${port}`, ...browser, locale: 'ja-JP', acceptDownloads: true, viewport: { width: 1280, height: 860 } },
  webServer: { command: 'npx vite', url: `http://127.0.0.1:${port}`, env: { PORT: String(port), E2E: '1' }, reuseExistingServer: true, timeout: 60_000 },
})
