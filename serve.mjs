// できあがった dist/ を、このパソコンの中だけに配る小さなサーバー。外からは見えない（127.0.0.1 のみ）
import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { extname, join, normalize, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawn } from 'node:child_process'

const root = join(fileURLToPath(new URL('.', import.meta.url)), 'dist')
const port = Number(process.env.PORT ?? 4780)
const url = `http://127.0.0.1:${port}/`
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.wasm': 'application/wasm', '.json': 'application/json', '.webmanifest': 'application/manifest+json' }

if (!existsSync(join(root, 'index.html'))) {
  console.error('dist/ がありません。先に npm run build を実行してください。')
  process.exit(1)
}
// ページの meta と同じ決まりを、応答の全部に付ける
const csp = /http-equiv="Content-Security-Policy" content="([^"]+)"/.exec(readFileSync(join(root, 'index.html'), 'utf8'))?.[1] ?? "default-src 'self'"
const open = () => {
  if (process.env.NO_OPEN) return
  if (process.platform === 'win32') spawn('cmd', ['/c', 'start', '', url], { detached: true, stdio: 'ignore' }).unref()
  else console.log(`ブラウザで ${url} を開いてください。`)
}
createServer((req, res) => {
  // 別のサイトが名前を細工してこのサーバーに触れるのを防ぐ
  if (req.headers.host !== `127.0.0.1:${port}` && req.headers.host !== `localhost:${port}`) return void res.writeHead(403).end()
  let path
  try {
    path = normalize(decodeURIComponent(new URL(req.url ?? '/', url).pathname))
  } catch {
    return void res.writeHead(400).end()
  }
  const file = join(root, path === sep ? 'index.html' : path)
  if (!file.startsWith(root + sep) || !existsSync(file) || !statSync(file).isFile()) return void res.writeHead(404).end('Not found')
  res.writeHead(200, { 'content-type': types[extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-cache', 'x-content-type-options': 'nosniff', 'content-security-policy': csp })
  // 作り直している最中などで読めなくても、サーバーは止めない
  createReadStream(file).on('error', () => res.destroy()).pipe(res)
})
  .on('error', (e) => {
    if (e.code !== 'EADDRINUSE') throw e
    // 同じ番号を、自分ではない別のアプリが使っていることもある。題を見て確かめる
    fetch(url)
      .then((r) => r.text())
      .catch(() => '')
      .then((html) => {
        if (html.includes('<title>道具箱</title>')) {
          console.log('すでに動いているので、そのまま開きます。')
          open()
        } else {
          console.error(`${port} 番は別のアプリが使っています。PORT に別の番号を入れて起動してください。`)
          process.exitCode = 1
        }
      })
  })
  .listen(port, '127.0.0.1', () => {
    console.log(`道具箱: ${url}\nこの窓を閉じると終わります。`)
    open()
  })
