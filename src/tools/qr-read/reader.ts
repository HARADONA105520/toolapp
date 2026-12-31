import type { Payload } from './logic'
import { startWorker } from '../../core/worker'
import type { Answer } from './worker'
import workerUrl from './worker.ts?worker&url'

export interface Reader {
  /** 読めなければ null。limit ミリ秒を過ぎたら、その画像はあきらめて null を返す */
  read: (pixels: ImageData, limit: number) => Promise<Payload | null>
  /** 途中でも止める。待っている read は null で終わる */
  close: () => void
}

export function createReader(): Reader {
  let worker: Worker | undefined
  let closed = false
  let giveUp: (() => void) | undefined
  const stop = () => {
    worker?.terminate()
    worker = undefined
  }
  return {
    read: (pixels, limit) =>
      new Promise((resolve, reject) => {
        if (closed) return resolve(null)
        const w = (worker ??= startWorker(workerUrl))
        const finish = (settle: () => void) => {
          clearTimeout(timer)
          giveUp = undefined
          settle()
        }
        giveUp = () => {
          stop() // 計算の途中では止められないので、丸ごと捨てて次は作り直す
          finish(() => resolve(null))
        }
        const timer = setTimeout(giveUp, limit)
        w.onmessage = ({ data }: MessageEvent<Answer>) => finish(() => ('failed' in data ? reject(new Error(data.failed)) : resolve(data.found)))
        w.onerror = (e) => {
          stop()
          finish(() => reject(new Error(e.message || '読み取りの部品を動かせませんでした')))
        }
        w.postMessage(pixels, [pixels.data.buffer])
      }),
    close() {
      closed = true
      giveUp?.()
      stop()
    },
  }
}
