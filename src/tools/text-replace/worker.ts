/** 置き換えの計算を画面と別の流れで行う。重い正規表現でも画面は固まらず、外から打ち切れる */
import { UserError } from '../../core/files'
import { applyRules, limitPieces, type Piece, type Rule, RuleError } from './logic'

export interface Request {
  id: number
  text: string
  rules: Rule[]
}
export type Response =
  | { id: number; type: 'started' }
  | { id: number; type: 'done'; result: string; counts: number[]; shown: Piece[]; cut: boolean }
  | { id: number; type: 'error'; message: string; rule: number | null }

const send = (r: Response) => self.postMessage(r)

self.addEventListener('message', (e: MessageEvent<Request>) => {
  const { id, text, rules } = e.data
  // ここから時間を計ってもらう。Worker の読み込みにかかった時間は含めない
  send({ id, type: 'started' })
  try {
    const { pieces, counts } = applyRules(text, rules)
    const { shown, cut } = limitPieces(pieces, 3000, 100_000)
    send({ id, type: 'done', result: pieces.map((p) => p.after).join(''), counts, shown, cut })
  } catch (err) {
    send({ id, type: 'error', message: err instanceof UserError ? err.message : '置き換えの途中で失敗しました。文章を短く分けて試してください。', rule: err instanceof RuleError ? err.rule : null })
  }
})
