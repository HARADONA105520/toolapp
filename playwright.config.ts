import { defineConfig } from '@playwright/test'

const port = Number(process.env.PORT ?? 5173)

export default defineConfig({
  // test-results の中まで探さないよう、調べる場所を2つに限る
  projects: [
    { name: 'tools', testDir: 'src/tools', testMatch: '**/e2e.spec.ts' },
    { name: 'app', testDir: 'tests', testMatch: '**/*.spec.ts' },
  ],
  outputDir: `test-results/${port}`,
  timeout: 30_000,
  workers: process.env.WORKERS ? Number(process.env.WORKERS) : 2,
  reporter: 'list',
  use: { baseURL: `http://127.0.0.1:${port}`, channel: 'msedge', locale: 'ja-JP', acceptDownloads: true, viewport: { width: 1280, height: 860 } },
  webServer: { command: 'npx vite', url: `http://127.0.0.1:${port}`, env: { PORT: String(port), E2E: '1' }, reuseExistingServer: true, timeout: 60_000 },
})
