/** PDF を読むための共通の入口。pdf.js と pdf-lib は重いので、必要になったときに読み込む。 */
import type { PDFDocumentProxy, PDFWorker } from 'pdfjs-dist'
import { UserError } from './files'
import { checkCanvas, MAX_PIXELS, MAX_SIDE } from './image'
import { startWorker } from './worker'

interface Engine {
  port: Worker
  worker: PDFWorker
  broken: boolean
}
/** 手の空いている Worker。起動に時間がかかるので、閉じた文書のものを次の文書で使う */
let idle: Engine | undefined

async function takeEngine(): Promise<Engine> {
  const ready = idle
  idle = undefined
  if (ready && !ready.broken) return ready
  const { PDFWorker } = await import('pdfjs-dist')
  const { default: url } = await import('pdfjs-dist/build/pdf.worker.min.mjs?url')
  const port = startWorker(url)
  const engine: Engine = { port, worker: new PDFWorker({ port } as unknown as ConstructorParameters<typeof PDFWorker>[0]), broken: false }
  port.addEventListener('error', () => (engine.broken = true))
  return engine
}

function discard(engine: Engine): void {
  engine.worker.destroy()
  engine.port.terminate()
}

/** 文書を閉じ、Worker が元気なら次のために取っておく。計算が終わらない Worker は 3 秒で見切って止める */
async function release(engine: Engine, close: () => Promise<void>): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const closed = await Promise.race([
    close().then(
      () => true,
      () => false,
    ),
    new Promise<boolean>((resolve) => (timer = setTimeout(() => resolve(false), 3000))),
  ])
  clearTimeout(timer)
  if (closed && !engine.broken && !idle) idle = engine
  else discard(engine)
}

/** 表示・画像化用に開く。使い終わったら必ず doc.loadingTask.destroy() を呼ぶ */
export async function openPdfForView(data: ArrayBuffer | Uint8Array, password?: string): Promise<PDFDocumentProxy> {
  const { getDocument } = await import('pdfjs-dist')
  const engine = await takeEngine()
  const base = new URL('./pdfjs/', document.baseURI).href
  const task = getDocument({
    // pdf.js は渡した配列をワーカーへ移して空にするので、写しを渡す
    data: new Uint8Array(data instanceof Uint8Array ? data : new Uint8Array(data)),
    password,
    worker: engine.worker,
    cMapUrl: `${base}cmaps/`,
    cMapPacked: true,
    standardFontDataUrl: `${base}standard_fonts/`,
    wasmUrl: `${base}wasm/`,
    iccUrl: `${base}iccs/`,
  })
  const close = task.destroy.bind(task)
  let closing: Promise<void> | undefined
  task.destroy = () => (closing ??= release(engine, close))
  // Worker がメモリ不足などで落ちると、pdf.js は返事を待ち続ける。ここで失敗にする
  const crashed = new Promise<never>((_, reject) => engine.port.addEventListener('error', () => reject(new Error('PDF の読み取りが途中で止まりました')), { once: true }))
  crashed.catch(() => {})
  try {
    return await Promise.race([task.promise, crashed])
  } catch (e) {
    void task.destroy()
    const name = (e as Error)?.name
    if (name === 'PasswordException') throw new UserError('パスワード付きの PDF です。パスワードを外してから使ってください。')
    if (name === 'InvalidPDFException') throw new UserError('PDF として読めませんでした。ファイルが壊れているかもしれません。')
    throw e
  }
}

/** 1ページを canvas に描く。scale 1 で 72dpi 相当。pageNumber は1から */
export async function renderPage(doc: PDFDocumentProxy, pageNumber: number, scale: number, rotation = 0): Promise<HTMLCanvasElement> {
  const page = await doc.getPage(pageNumber)
  const viewport = page.getViewport({ scale, rotation: (page.rotate + rotation) % 360 })
  const width = Math.max(1, Math.round(viewport.width))
  const height = Math.max(1, Math.round(viewport.height))
  // 上限を超えた canvas は、エラーも出さずに真っ白になる
  if (width > MAX_SIDE || height > MAX_SIDE || width * height > MAX_PIXELS) throw new UserError(`${pageNumber} ページ目が大きすぎて画像にできません（${width} × ${height}）。`)
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  // 後から同じ canvas を使う pdf.js の指定は無視されるので、同じ指定（透明を使わない）で取る
  const ctx = canvas.getContext('2d', { alpha: false, willReadFrequently: true })
  if (ctx) checkCanvas(canvas, ctx)
  await page.render({ canvas, viewport, background: '#ffffff' }).promise
  page.cleanup()
  return canvas
}

/** 編集用に開く（pdf-lib） */
export async function openPdfForEdit(data: ArrayBuffer | Uint8Array) {
  const { PDFDocument, EncryptedPDFError } = await import('pdf-lib')
  try {
    return await PDFDocument.load(data, { updateMetadata: false })
  } catch (e) {
    if (e instanceof EncryptedPDFError || /encrypted/i.test(String((e as Error)?.message))) {
      throw new UserError('パスワードや編集制限の付いた PDF です。制限を外してから使ってください。')
    }
    throw new UserError('PDF として読めませんでした。ファイルが壊れているかもしれません。')
  }
}

/**
 * 「1-3, 5, 8-」のようなページ指定を、0 から始まる番号の並びにする。
 * 全角の数字・カンマ・波線も受ける。書いた順を保ち、重なりもそのまま残す。
 * 「1 3」は 13 とも 1,3 とも読めるので、推測せずに断る。
 */
export function parsePageRanges(input: string, pageCount: number): number[] {
  const gap = /\d\s+\d/.exec(input.normalize('NFKC'))
  if (gap) throw new UserError(`「${gap[0]}」の間に区切りがありません。ページの間は「,」で区切ってください。例: 1-3, 5`)
  const text = input.normalize('NFKC').replace(/[、，]/g, ',').replace(/[〜~–—ー−]/g, '-').replace(/\s+/g, '')
  if (!text) throw new UserError('ページを指定してください。例: 1-3, 5')
  const out: number[] = []
  for (const part of text.split(',').filter(Boolean)) {
    const m = /^(\d+)?(-)?(\d+)?$/.exec(part)
    if (!m || (!m[1] && !m[3])) throw new UserError(`「${part}」はページの指定として読めません。例: 1-3, 5`)
    const from = m[1] ? Number(m[1]) : 1
    const to = m[2] ? (m[3] ? Number(m[3]) : pageCount) : from
    if (from < 1 || to < 1 || from > pageCount || to > pageCount) throw new UserError(`この PDF は ${pageCount} ページです。「${part}」は範囲の外です。`)
    const step = from <= to ? 1 : -1
    for (let p = from; p !== to + step; p += step) out.push(p - 1)
  }
  if (out.length === 0) throw new UserError('ページを指定してください。例: 1-3, 5')
  return out
}
