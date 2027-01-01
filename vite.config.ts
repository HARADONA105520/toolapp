import { cpSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { defineConfig } from 'vitest/config'

const port = Number(process.env.PORT ?? 5173)

/** pdf.js が実行時に読む文字の対応表・標準フォント・画像の復号器を、外から取らずに自分の中から配る */
function copyPdfAssets() {
  const mark = 'public/pdfjs/version.txt'
  const { version } = JSON.parse(readFileSync('node_modules/pdfjs-dist/package.json', 'utf8')) as { version: string }
  if (existsSync(mark) && readFileSync(mark, 'utf8') === version) return
  // 版が変わったときと、前の写しが途中で切れていたときは、丸ごと作り直す。印は最後に書く
  rmSync('public/pdfjs', { recursive: true, force: true })
  for (const dir of ['cmaps', 'standard_fonts', 'wasm', 'iccs']) cpSync(`node_modules/pdfjs-dist/${dir}`, `public/pdfjs/${dir}`, { recursive: true })
  writeFileSync(mark, version)
}

export default defineConfig({
  base: './',
  // 複数の開発サーバーを同時に動かしても、互いの作業ファイルを壊さないように分ける
  cacheDir: `.cache/vite-${port}`,
  plugins: [{ name: 'copy-pdf-assets', buildStart: copyPdfAssets, configureServer: copyPdfAssets }],
  // 画面のテスト中にファイルが変わっても、読み込み直して操作を途中で壊さない
  server: { port, strictPort: true, host: '127.0.0.1', ...(process.env.E2E ? { hmr: false, watch: null } : {}) },
  worker: { format: 'es' },
  optimizeDeps: {
    // 先にまとめておく。途中で部品が見つかって画面が再読み込みされるのを防ぐ
    include: ['pdf-lib', 'pdfjs-dist', 'jszip', 'qrcode', 'jsqr', 'papaparse', 'diff', 'encoding-japanese', 'marked', 'dompurify'],
  },
  build: { target: 'es2023', chunkSizeWarningLimit: 1500 },
  test: { include: ['src/**/*.test.ts'], environment: 'node', coverage: { include: ['src/**/*.ts'], exclude: ['**/*.spec.ts', '**/*.test.ts'], reporter: ['text', 'html'], reportsDirectory: '.cache/coverage', thresholds: { 'src/tools/*/logic.ts': { lines: 85 } } } },
})
