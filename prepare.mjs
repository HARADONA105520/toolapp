// 初めてのときと、新しい版を取り込んだときだけ、部品の取得と組み立てをする。start.cmd から呼ぶ
import { execSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'

/** 中身から作る印。ファイルの日時は、取り込み方によって変わるので使わない */
function stampOf(paths) {
  const hash = createHash('sha256')
  const add = (path) => {
    if (!existsSync(path) || path === 'public/pdfjs') return // public/pdfjs は組み立てるときに作られる写し
    if (statSync(path).isDirectory()) for (const name of readdirSync(path).sort()) add(`${path}/${name}`)
    else hash.update(`${path}\0`).update(readFileSync(path))
  }
  paths.forEach(add)
  return hash.digest('hex')
}
const isSame = (file, stamp) => existsSync(file) && readFileSync(file, 'utf8') === stamp
const run = (command) => execSync(command, { stdio: 'inherit' })

const PARTS = ['package.json', 'package-lock.json']
const SOURCE = ['package.json', 'package-lock.json', 'index.html', 'tsconfig.json', 'vite.config.ts', 'src', 'public']
try {
  if (!isSame('dist/.built', stampOf(SOURCE)) || !existsSync('dist/index.html')) {
    if (!isSame('node_modules/.installed', stampOf(PARTS))) {
      console.log('部品を取り寄せています…')
      // npm install は package-lock.json を書き換えることがあり、次に新しい版を取り込むときにぶつかる
      run('npm ci --no-audit --no-fund')
      writeFileSync('node_modules/.installed', stampOf(PARTS))
    }
    console.log('画面を組み立てています…')
    run('npm run build')
    writeFileSync('dist/.built', stampOf(SOURCE))
  }
} catch {
  if (!existsSync('dist/index.html')) {
    console.error('準備ができませんでした。ネットにつながっているか確かめて、もう一度開いてください。')
    process.exit(1)
  }
  console.error('新しい版を組み立てられなかったので、前の版を開きます。')
}
