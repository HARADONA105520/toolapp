import type { Rule } from './logic'
import { startWorker } from '../../core/worker'
import type { Request, Response } from './worker'
import workerUrl from './worker.ts?worker&url'

export type Answer = Exclude<Response, { type: 'started' }>

/** この時間で終わらなければ打ち切る（ミリ秒） */
export const TIME_LIMIT = 2000

/** Worker に計算を頼む。新しく頼むと、終わっていない前の計算は捨てる */
export function createRunner(onAnswer: (a: Answer) => void): { run: (text: string, rules: Rule[]) => void; stop: () => void } {
  let worker: Worker | null = null
  let busy = false
  let id = 0
  let timer: ReturnType<typeof setTimeout> | undefined

  const stop = () => {
    clearTimeout(timer)
    worker?.terminate()
    worker = null
    busy = false
  }
  const fail = (message: string) => {
    stop()
    onAnswer({ id, type: 'error', message, rule: null })
  }
  const start = (): Worker => {
    const w = startWorker(workerUrl)
    w.addEventListener('message', (e: MessageEvent<Response>) => {
      if (w !== worker || e.data.id !== id) return
      if (e.data.type === 'started') {
        timer = setTimeout(() => fail(`${TIME_LIMIT / 1000}秒たっても終わらないので止めました。(a+)+ のような繰り返しの重なりを減らすか、文章を短く分けてください。`), TIME_LIMIT)
        return
      }
      clearTimeout(timer)
      busy = false
      onAnswer(e.data)
    })
    w.addEventListener('error', (e) => {
      e.preventDefault()
      if (w === worker) fail('置き換えの準備ができませんでした。ページを読み込み直してください。')
    })
    return w
  }
  return {
    run(text, rules) {
      if (busy) stop()
      worker ??= start()
      busy = true
      worker.postMessage({ id: ++id, text, rules } satisfies Request)
    },
    stop,
  }
}
