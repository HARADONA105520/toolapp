import { defineConfig } from '@playwright/test'
import base from './playwright.config'

const port = Number(process.env.PORT ?? 4790)

/** 使う人が開くもの（dist/ と serve.mjs）を、そのまま調べる。先に npm run build が要る */
export default defineConfig({
  ...base,
  projects: undefined,
  testDir: 'tests/built',
  testIgnore: [],
  outputDir: `test-results/${port}`,
  use: { ...base.use, baseURL: `http://127.0.0.1:${port}` },
  webServer: { command: 'node serve.mjs', url: `http://127.0.0.1:${port}`, env: { PORT: String(port), NO_OPEN: '1' }, reuseExistingServer: false, timeout: 30_000 },
})
