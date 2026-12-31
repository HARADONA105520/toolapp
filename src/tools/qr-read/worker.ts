/** 読み取りを画面とは別の場所で行う。細かい模様の多い写真では1回に何秒もかかり、画面で行うと固まるため */
import jsQR from 'jsqr'
import { type Payload, scanPixels } from './logic'

export type Answer = { found: Payload | null } | { failed: string }

const scope = self as unknown as { onmessage: ((e: MessageEvent<ImageData>) => void) | null; postMessage: (m: Answer) => void }

scope.onmessage = ({ data: { data, width, height } }) => {
  try {
    scope.postMessage({ found: scanPixels(jsQR, data, width, height) })
  } catch (e) {
    scope.postMessage({ failed: String(e) })
  }
}
