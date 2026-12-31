import './style.css'
import { UserError } from '../../core/files'
import { IMAGE_ACCEPT, makeCanvas, openImage } from '../../core/image'
import type { ToolModule } from '../../core/types'
import { button, copyText, el, fileDrop, panel, progress, row } from '../../core/ui'
import { type Attempt, cameraError, describeContent, type LinkInfo, type Payload, planAttempts } from './logic'
import { createReader, type Reader } from './reader'

/** 1つの見方にかける時間と、1枚の画像にかける時間の上限（ミリ秒） */
const TRY_LIMIT = 4000
const TOTAL_LIMIT = 60_000
const pause = (ms = 0): Promise<void> => new Promise((r) => setTimeout(r, ms))

/** 画像の一部を、余白を足して描く */
function drawPart(image: ImageBitmap, a: Attempt): ImageData {
  const w = Math.max(1, Math.round(a.width * a.scale))
  const h = Math.max(1, Math.round(a.height * a.scale))
  const edge = Math.round(Math.max(w, h) * 0.05) + 8 // ぎりぎりで切り取った画像でも、周りに余白があるようにする
  const { canvas, ctx } = makeCanvas(w + edge * 2, h + edge * 2)
  ctx.fillStyle = a.background
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.imageSmoothingEnabled = a.scale < 2
  ctx.drawImage(image, a.x, a.y, a.width, a.height, edge, edge, w, h)
  return ctx.getImageData(0, 0, canvas.width, canvas.height)
}

function linkView(link: LinkInfo): HTMLElement {
  const asking = (on: boolean) => {
    ask.hidden = !on
    open.hidden = on
    ;(on ? go : open).focus()
  }
  const open = button('このリンクを開く…', { onClick: () => asking(true) })
  const go = el('a', { class: 'btn', href: link.href, target: '_blank', rel: 'noopener noreferrer' }, '開く（新しいタブ）')
  const cancel = button('やめる', { onClick: () => asking(false) })
  const ask = el(
    'div',
    { class: 'ask', hidden: true, role: 'group', 'aria-label': '開く前の確認' },
    el('p', {}, el('strong', {}, link.host), ' を開きます。知っている行き先ですか。'),
    row(go, cancel),
  )
  return el(
    'div',
    { class: 'link' },
    el('div', {}, el('p', { class: 'hint' }, '行き先'), el('p', { class: 'host' }, link.host)),
    el('p', { class: 'href' }, link.before, el('mark', {}, link.host), link.after),
    link.notes.length > 0 && el('ul', { class: 'notes' }, ...link.notes.map((n) => el('li', {}, n))),
    open,
    ask,
  )
}

export default {
  mount(root) {
    let run = 0 // 画像を選び直したり離れたりしたら、古い処理の結果を捨てるための番号
    let camera = 0 // カメラを止めたり離れたりしたら、許可待ちや読み取りを捨てるための番号
    let stream: MediaStream | undefined
    let reader: Reader | undefined // いま動いている読み取り。画像とカメラのどちらか一方だけ

    const bar = progress()
    const status = el('p', { class: 'message', role: 'status', hidden: true })
    const result = el('div', { class: 'result' })
    const say = (text: string, isError = false) => {
      status.textContent = text
      status.classList.toggle('message-error', isError)
      status.hidden = !text
    }

    const show = (p: Payload) => {
      const c = describeContent(p)
      result.replaceChildren(
        panel(
          '読み取った中身',
          el('p', { class: 'kind' }, '種類：', el('strong', {}, c.label)),
          el('pre', { tabindex: '0', 'aria-label': '読み取った中身' }, p.text),
          c.notes.length > 0 && el('ul', { class: 'notes' }, ...c.notes.map((n) => el('li', {}, n))),
          row(button('中身をコピー', { onClick: () => copyText(p.text) })),
          c.link && linkView(c.link),
        ),
      )
    }

    /* ---------- 画像 ---------- */

    const quit = button('探すのをやめる', {
      onClick: () => {
        stopSearch()
        say('探すのをやめました。')
        start.focus()
      },
    })
    quit.hidden = true

    function stopSearch(): void {
      run++
      reader?.close()
      bar.hide()
      quit.hidden = true
    }

    const readFile = async (file: File) => {
      stopSearch()
      stopCamera()
      const mine = run
      const own = (reader = createReader())
      result.replaceChildren()
      say('')
      bar.set(0, 1, '画像を開いています…')
      quit.hidden = false
      let image: ImageBitmap | undefined
      try {
        image = await openImage(file)
        const plan = planAttempts(image.width, image.height)
        const deadline = performance.now() + TOTAL_LIMIT
        for (const [i, a] of plan.entries()) {
          bar.set(i, plan.length, '見方を変えながら探しています…')
          await pause() // 進み具合を画面に出し、ほかの操作も受ける
          if (mine !== run) return
          if (performance.now() > deadline) break
          const found = await own.read(drawPart(image, a), TRY_LIMIT)
          if (mine !== run) return
          if (found) {
            say(`「${file.name}」から読み取りました。`)
            show(found)
            return
          }
        }
        say(`「${file.name}」からQRコードを見つけられませんでした。QRコードのまわりだけを切り取るか、正面から明るく撮り直してください。`, true)
      } catch (e) {
        if (mine !== run) return
        if (!(e instanceof UserError)) console.error(e)
        say(e instanceof UserError ? e.message : '画像を読めませんでした。別の画像で試してください。', true)
      } finally {
        image?.close()
        own.close()
        if (mine === run) {
          bar.hide()
          quit.hidden = true
        }
      }
    }

    /* ---------- カメラ ---------- */

    const video = el('video', { playsinline: true, 'aria-label': 'カメラの映像' })
    video.muted = true
    const view = el('div', { class: 'camera', hidden: true }, video, el('p', { class: 'hint' }, 'QRコードを画面の中ほどに大きく映してください。見つかると自動で止まります。映像は保存しません。'))
    const start = button('カメラで読む', { onClick: () => startCamera() })
    const stop = button('カメラを止める', { onClick: () => (stopCamera(), say('カメラを止めました。'), start.focus()) })
    stop.hidden = true

    function stopCamera(): void {
      camera++
      reader?.close()
      for (const t of stream?.getTracks() ?? []) t.stop()
      stream = undefined
      video.srcObject = null
      view.hidden = stop.hidden = true
      start.hidden = false
    }

    async function startCamera(): Promise<void> {
      stopSearch()
      stopCamera()
      result.replaceChildren()
      const mine = camera
      say('カメラの使用を許可するか、ブラウザが尋ねます。')
      let got: MediaStream
      try {
        if (!navigator.mediaDevices) throw new DOMException('', 'NotFoundError')
        got = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } } })
      } catch (e) {
        if (mine === camera) say(cameraError((e as Error)?.name), true)
        return
      }
      // 許可を待つ間に離れたり画像を選んだりしていたら、点いたカメラをすぐ消す
      if (mine !== camera) {
        for (const t of got.getTracks()) t.stop()
        return
      }
      stream = got
      // 許可を待つ間に別のタブへ移っていたら、点いたままにしない
      if (document.hidden) return onHide()
      got.getVideoTracks()[0]?.addEventListener('ended', () => {
        if (mine !== camera) return
        stopCamera()
        say('カメラが外れたか、使えなくなりました。', true)
      })
      video.srcObject = got
      view.hidden = stop.hidden = false
      start.hidden = true
      stop.focus()
      say('QRコードを探しています…')
      void watch(mine)
    }

    async function watch(mine: number): Promise<void> {
      try {
        const own = (reader = createReader())
        await video.play()
        const { canvas, ctx } = makeCanvas(1, 1)
        for (let n = 0; mine === camera; n++) {
          const { videoWidth: vw, videoHeight: vh } = video
          if (vw && vh) {
            // 全体と、中央だけを大きく見るのを交互に行う（遠くの小さいQRコードのため）
            const part = n % 2 ? 0.5 : 1
            const k = Math.min(1, 800 / (Math.max(vw, vh) * part))
            canvas.width = Math.round(vw * part * k)
            canvas.height = Math.round(vh * part * k)
            ctx.drawImage(video, (vw * (1 - part)) / 2, (vh * (1 - part)) / 2, vw * part, vh * part, 0, 0, canvas.width, canvas.height)
            const found = await own.read(ctx.getImageData(0, 0, canvas.width, canvas.height), TRY_LIMIT)
            if (mine !== camera) return
            if (found) {
              stopCamera()
              say('カメラから読み取りました。カメラは止めました。')
              show(found)
              start.focus({ preventScroll: true })
              result.scrollIntoView({ block: 'nearest' })
              return
            }
          }
          await pause(100)
        }
      } catch (e) {
        if (mine !== camera) return // 止めたために再生が中断されただけ
        console.error(e)
        stopCamera()
        say(cameraError((e as Error)?.name), true)
      }
    }

    // 別のタブへ移ったり窓を隠したりしたら止める
    const onHide = () => {
      if (!document.hidden || !stream) return
      stopCamera()
      say('画面が隠れたので、カメラを止めました。')
    }
    document.addEventListener('visibilitychange', onHide)
    window.addEventListener('pagehide', stopCamera)

    root.append(
      fileDrop({
        accept: IMAGE_ACCEPT,
        title: 'QRコードの画像をここに置く',
        hint: 'クリックして選ぶか、ドラッグするか、画面の写しを Ctrl+V で貼り付けます',
        onFiles: ([file]) => readFile(file!),
      }),
      panel(null, row(start, stop, quit), el('p', { class: 'hint' }, 'カメラは、上のボタンを押したときだけ使います。1枚に複数のQRコードがあるときは、1つだけ読みます。細かい模様の多い写真では、探すのに1分ほどかかることがあります。'), bar.root, status, view),
      result,
    )
    return () => {
      stopSearch()
      stopCamera()
      document.removeEventListener('visibilitychange', onHide)
      window.removeEventListener('pagehide', stopCamera)
    }
  },
} satisfies ToolModule
