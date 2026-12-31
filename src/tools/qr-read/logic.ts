import type jsQR from 'jsqr'
import type { QRCode } from 'jsqr'

/* ---------- 読む ---------- */

export interface Payload {
  text: string
  /** 文字として読めず、16進の数で表した */
  binary: boolean
}

function decodeBytes(bytes: number[], charset: string | undefined): Payload {
  const data = Uint8Array.from(bytes)
  // 日本の古いQRコードは Shift_JIS のことがある。UTF-8 として正しくなければ、そちらで読む
  for (const name of charset ? [charset, 'utf-8', 'shift_jis'] : ['utf-8', 'shift_jis']) {
    try {
      return { text: new TextDecoder(name, { fatal: true, ignoreBOM: true }).decode(data), binary: false }
    } catch {
      // 次の文字コードを試す
    }
  }
  return { text: [...data].map((b) => b.toString(16).padStart(2, '0')).join(' '), binary: true }
}

/** QRコードの文字コードの宣言（ECI）の番号 */
const ECI: Record<number, string> = { 20: 'shift_jis', 26: 'utf-8' }

/** 区間ごとの中身を1つの文字列にする。jsqr の data は Shift_JIS の区間を黙って落とすので使わない */
export function readChunks(chunks: QRCode['chunks']): Payload {
  let text = ''
  let binary = false
  let bytes: number[] = []
  let charset: string | undefined
  const flush = () => {
    if (!bytes.length) return
    const part = decodeBytes(bytes, charset)
    text += part.text
    binary ||= part.binary
    bytes = []
  }
  for (const c of chunks) {
    if ('assignmentNumber' in c) {
      flush()
      charset = ECI[c.assignmentNumber]
    } else if (c.type === 'byte' && 'bytes' in c) {
      bytes.push(...c.bytes) // 1つの字が2つの区間にまたがることがあるので、続く分はまとめて読む
    } else {
      flush()
      text += (c as { text: string }).text
    }
  }
  flush()
  return { text, binary }
}

export type Decoder = typeof jsQR

/** 画素から読む。白黒が逆のものも試す。見つからなければ null */
export function scanPixels(decode: Decoder, data: Uint8ClampedArray, width: number, height: number): Payload | null {
  const found = decode(data, width, height, { inversionAttempts: 'attemptBoth' })
  const payload = found && readChunks(found.chunks)
  // 何もない所を模様と見間違えると、中身が空の「読めた」結果になることがある。本物を探し続ける
  return payload?.text ? payload : null
}

export interface Attempt {
  /** もとの画像から切り出す範囲 */
  x: number
  y: number
  width: number
  height: number
  /** 拡大・縮小の倍率 */
  scale: number
  /** 透明なところと周りの余白の色 */
  background: '#ffffff' | '#000000'
}

/**
 * 画像の見方を、見つかりやすい順に並べる。
 * 大きい画像は縮め、小さい画像は広げ、それでもだめなら重なりのある一部分ずつを大きく見る
 */
export function planAttempts(width: number, height: number): Attempt[] {
  const long = Math.max(width, height)
  if (!(long > 0)) return []
  const out: Attempt[] = []
  const add = (x: number, y: number, w: number, h: number, side: number, background: Attempt['background'] = '#ffffff') => {
    const a: Attempt = { x: Math.round(x), y: Math.round(y), width: Math.max(1, Math.round(w)), height: Math.max(1, Math.round(h)), scale: 1, background }
    // 小さい画像は整数倍にすると、マスの境目がにじまない
    const s = side / Math.max(a.width, a.height)
    a.scale = s >= 2 ? Math.floor(s) : s
    if (!out.some((o) => o.x === a.x && o.y === a.y && o.width === a.width && o.height === a.height && o.background === a.background && Math.abs(o.scale / a.scale - 1) < 0.1)) out.push(a)
  }
  const whole = (side: number, background?: Attempt['background']) => add(0, 0, width, height, side, background)
  const tiles = (part: number, steps: number) => {
    for (let r = 0; r < steps; r++) {
      for (let c = 0; c < steps; c++) add((c * width * (1 - part)) / (steps - 1), (r * height * (1 - part)) / (steps - 1), width * part, height * part, Math.min(1600, long * part * 3))
    }
  }
  whole(Math.min(long, 1000))
  if (long > 1000) whole(Math.min(long, 2000))
  if (long < 1000) {
    whole(Math.min(long * 4, 1200))
    whole(Math.min(long * 8, 1200))
  }
  if (long > 600) whole(400) // ざらつきやぼけのある大きい模様は、縮めたほうが読める
  whole(Math.min(long, 1000), '#000000') // 透明な背景に白い模様の画像
  if (long > 400) tiles(1 / 2, 3)
  if (long > 2000) tiles(1 / 4, 7)
  return out
}

/* ---------- 中身を説明する ---------- */

export interface LinkInfo {
  href: string
  /** 画面で分けて見せるための区切り。つなぐと href になる */
  before: string
  host: string
  after: string
  notes: string[]
}

export interface Content {
  label: string
  link?: LinkInfo
  notes: string[]
}

const SHORTENERS = ['bit.ly', 't.co', 'tinyurl.com', 'goo.gl', 'is.gd', 'ow.ly', 'x.gd']

/** http と https の URL だけをリンクとして扱う。ほかの種類は絶対に開けるようにしない */
export function parseLink(text: string): LinkInfo | undefined {
  const t = text.trim()
  if (!/^https?:\/\/\S+$/i.test(t) || !URL.canParse(t)) return undefined
  const url = new URL(t)
  if ((url.protocol !== 'https:' && url.protocol !== 'http:') || !url.hostname) return undefined
  const notes: string[] = []
  const user = url.username || url.password
  if (user) notes.push('「@」より前は行き先ではありません。本当の行き先は、上に大きく出した名前です。')
  if (/(^|\.)xn--/.test(url.hostname)) notes.push('英数字以外の字を使った名前です。有名な名前に似せた偽物のことがあります。')
  if (/^(\d+\.){3}\d+$|^\[/.test(url.hostname)) notes.push('名前ではなく番号の行き先です。心当たりがなければ開かないでください。')
  if (SHORTENERS.includes(url.hostname.replace(/^www\./, ''))) notes.push('短縮URLです。最後にどこへ着くかは、ここからは分かりません。')
  if (url.protocol === 'http:') notes.push('暗号化されていない接続（http）です。パスワードなどを入れないでください。')
  // href の中の「//利用者@」の直後が行き先
  const start = url.protocol.length + 2 + (user ? url.href.slice(url.protocol.length + 2).indexOf('@') + 1 : 0)
  return { href: url.href, before: url.href.slice(0, start), host: url.host, after: url.href.slice(start + url.host.length), notes }
}

const KINDS: [RegExp, string, string?][] = [
  [/^WIFI:/i, 'Wi-Fiの設定', 'パスワードが含まれていることがあります。見せる相手に気を付けてください。'],
  [/^(mailto|MATMSG|SMTP):/i, 'メール'],
  [/^(BEGIN:VCARD|MECARD:)/i, '連絡先'],
  [/^BEGIN:(VCALENDAR|VEVENT)/i, '予定'],
  [/^(tel|sms|smsto):/i, '電話番号'],
  [/^geo:/i, '地図の位置'],
  [/^otpauth(-migration)?:/i, '2段階認証の鍵', 'ログインに使う秘密の鍵です。ほかの人に見せないでください。'],
]

export function describeContent(p: Payload): Content {
  if (p.binary) return { label: '文字ではないデータ', notes: ['文字として読めないので、16進の数で表しています。'] }
  const notes: string[] = []
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u200b\u200c\u200e\u200f\u202a-\u202e\u2060-\u2069\ufeff]/.test(p.text)) {
    notes.push('目に見えない文字や、並び順を変える文字が混じっています。見えているとおりの内容とは限りません。')
  }
  const link = parseLink(p.text)
  if (link) return { label: 'リンク（URL）', link, notes }
  // 空白や改行をはさんで隠しても見つける
  // eslint-disable-next-line no-control-regex
  const scheme = /^(javascript|vbscript|data|file|blob|intent):/i.exec(p.text.replace(/[\u0000-\u0020]/g, ''))
  if (scheme) {
    notes.push(`「${scheme[1]!.toLowerCase()}:」で始まる、危険なことのある形です。開けるようにはしていません。`)
    return { label: '開けないリンク', notes }
  }
  for (const [re, label, note] of KINDS) if (re.test(p.text.trimStart())) return { label, notes: note ? [...notes, note] : notes }
  return { label: p.text === '' ? '空' : '文字', notes }
}

/** カメラを使えない理由を言葉にする */
export function cameraError(name: string | undefined): string {
  if (name === 'NotAllowedError' || name === 'SecurityError') return 'カメラの使用が許可されていません。アドレス欄の左の印から許可するか、写真を撮って画像から読んでください。'
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'カメラが見つかりません。つないでから試すか、画像から読んでください。'
  if (name === 'NotReadableError' || name === 'AbortError') return 'カメラを使えませんでした。ほかのアプリがカメラを使っていれば、閉じてから試してください。'
  return 'カメラを使えませんでした。画像から読んでください。'
}
