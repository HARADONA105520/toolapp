import { UserError } from '../../core/files'

/* ---------- 中に入れる文字 ---------- */

/** 前後に空白の付いた URL だけは、読んだ側で開けなくなるので空白を取る。ほかは入力のまま */
export function plainText(s: string): string {
  const t = s.trim()
  return /^https?:\/\/\S+$/i.test(t) ? t : t === '' ? '' : s
}

export interface Wifi {
  ssid: string
  security: 'WPA' | 'WEP' | 'nopass'
  password: string
  hidden: boolean
}

/** Wi-Fi の書式で意味を持つ記号の前に \ を付ける */
const escapeWifi = (s: string): string => s.replace(/[\\;,:"]/g, '\\$&')

export function wifiText(w: Wifi): string {
  if (!w.ssid && !w.password) return ''
  if (!w.ssid) throw new UserError('ネットワーク名（SSID）を入れてください。')
  if (new TextEncoder().encode(w.ssid).length > 32) throw new UserError('ネットワーク名（SSID）が長すぎます。英数字で32字、日本語で10字までです。')
  if (w.security !== 'nopass') {
    if (!w.password) throw new UserError('Wi-Fi のパスワードを入れてください。パスワードが無い場合は「なし」を選びます。')
    if (w.security === 'WPA' && !/^(?:[ -~]{8,63}|[0-9a-f]{64})$/i.test(w.password)) throw new UserError('Wi-Fi のパスワードは、半角の英数字と記号で8〜63字です。全角の字や字数を確かめてください。')
  }
  return `WIFI:T:${w.security};S:${escapeWifi(w.ssid)};${w.security === 'nopass' ? '' : `P:${escapeWifi(w.password)};`}${w.hidden ? 'H:true;' : ''};`
}

const EMAIL = /^[^\s@,;:<>()"]+@[^\s@,;:<>()"]+$/
const half = (s: string): string => s.normalize('NFKC').trim()

function checkEmail(address: string): string {
  const a = half(address)
  if (!EMAIL.test(a)) throw new UserError(`「${address.trim()}」はメールアドレスとして読めません。例: info@example.com`)
  return a
}

export interface Mail {
  to: string
  subject: string
  body: string
}

export function mailText(m: Mail): string {
  if (!m.to.trim() && !m.subject && !m.body) return ''
  if (!m.to.trim()) throw new UserError('宛先のメールアドレスを入れてください。')
  const to = m.to.split(/[,，、]/).filter((a) => a.trim()).map(checkEmail)
  const encode = (s: string) => encodeURIComponent(s.toWellFormed())
  const query = [m.subject && `subject=${encode(m.subject)}`, m.body && `body=${encode(m.body.replace(/\r\n?|\n/g, '\r\n'))}`].filter(Boolean).join('&')
  return `mailto:${to.map((a) => encode(a).replace(/%40/g, '@')).join(',')}${query && `?${query}`}`
}

export interface Contact {
  family: string
  given: string
  familyKana: string
  givenKana: string
  company: string
  title: string
  phone: string
  email: string
  url: string
  address: string
  note: string
}

const escapeVcard = (s: string): string => s.trim().replace(/[\\;,]/g, '\\$&').replace(/\r\n?|\n/g, '\\n')

/** 連絡先を vCard 3.0 にする。4.0 は読めない電話が残っているので使わない */
export function contactText(c: Contact): string {
  if (Object.values(c).every((v) => !v.trim())) return ''
  const name = [c.family, c.given].map((s) => s.trim()).filter(Boolean).join(' ')
  if (!name && !c.company.trim()) throw new UserError('姓・名・会社名のどれかを入れてください。')
  const phone = half(c.phone).replace(/[‐‑–—−ー]/g, '-')
  if (phone && !/^\+?[\d\-() .#*]*\d[\d\-() .#*]*$/.test(phone)) throw new UserError(`「${c.phone.trim()}」は電話番号として読めません。例: 03-0000-0000`)
  const url = half(c.url)
  if (url && !/^https?:\/\/[^\s/]+\S*$/i.test(url)) throw new UserError('ウェブサイトは https:// から入れてください。例: https://example.com')
  const lines: [string, string][] = [
    ['N', name ? `${escapeVcard(c.family)};${escapeVcard(c.given)};;;` : ';;;;'],
    ['FN', escapeVcard(name || c.company)],
    ['X-PHONETIC-LAST-NAME', escapeVcard(c.familyKana)],
    ['X-PHONETIC-FIRST-NAME', escapeVcard(c.givenKana)],
    ['ORG', escapeVcard(c.company)],
    ['TITLE', escapeVcard(c.title)],
    ['TEL', phone],
    ['EMAIL', c.email.trim() && checkEmail(c.email)],
    ['ADR', c.address.trim() && `;;${escapeVcard(c.address)};;;;`],
    ['URL', url],
    ['NOTE', escapeVcard(c.note)],
  ]
  return ['BEGIN:VCARD', 'VERSION:3.0', ...lines.filter(([, v]) => v).map(([k, v]) => `${k}:${v}`), 'END:VCARD'].join('\r\n')
}

/* ---------- 模様にする ---------- */

export type Level = 'L' | 'M' | 'Q' | 'H'

export interface Matrix {
  /** 1辺のマスの数 */
  size: number
  /** 左上から右へ、黒いマスが 1 */
  modules: Uint8Array
  /** 1〜40。大きいほど模様が細かい */
  version: number
  bytes: number
}

const LEVELS: Level[] = ['L', 'M', 'Q', 'H']
/** いちばん大きいQRコードに入る量（規格の表の値） */
const CAPACITY: { test: RegExp; when: string; unit: string; max: number[] }[] = [
  { test: /^\d*$/, when: '数字だけなら ', unit: '字', max: [7089, 5596, 3993, 3057] },
  { test: /^[0-9A-Z $%*+\-./:]*$/, when: '大文字と数字だけなら ', unit: '字', max: [4296, 3391, 2420, 1852] },
  { test: /^/, when: ' ', unit: 'バイト', max: [2953, 2331, 1663, 1273] },
]

export async function encodeQr(text: string, level: Level): Promise<Matrix> {
  if (!text) throw new UserError('QRコードにする内容を入れてください。')
  const data = new TextEncoder().encode(text)
  const tooBig = () => {
    const kind = CAPACITY.find((c) => c.test.test(text))!
    const n = (v: number) => v.toLocaleString('ja-JP')
    return new UserError(
      `長すぎて1つのQRコードに入りません。いまは ${n(data.length)} ${kind.unit}で、この訂正の強さで入るのは${kind.when}${n(kind.max[LEVELS.indexOf(level)]!)} ${kind.unit}までです。` +
        (kind.unit === 'バイト' ? '日本語は1字がおよそ3バイトです。' : '') +
        (level === 'L' ? '内容を短くしてください。' : '内容を短くするか、訂正を弱くしてください。'),
    )
  }
  if (data.length > 7089) throw tooBig()
  const { create } = await import('qrcode')
  // 日本語が混じるときは全体を1つの UTF-8 の区間にする。細かく分けると、文字コードの見当を外す読み取り機がある
  const ascii = /^[\u0000-\u007f]*$/.test(text)
  try {
    const qr = create(ascii ? text : [{ data, mode: 'byte' }], { errorCorrectionLevel: level })
    return { size: qr.modules.size, modules: Uint8Array.from(qr.modules.data), version: qr.version, bytes: data.length }
  } catch (e) {
    if (/too big/i.test(String((e as Error)?.message))) throw tooBig()
    throw e
  }
}

/* ---------- 画像にする ---------- */

export interface Look {
  /** 模様の色と背景の色。#rrggbb */
  dark: string
  light: string
  /** 周りの余白。マスの数 */
  margin: number
}

const rgb = (hex: string): [number, number, number] => {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex)
  if (!m) throw new UserError(`「${hex}」は色として読めません。例: #000000`)
  return [parseInt(m[1]!, 16), parseInt(m[2]!, 16), parseInt(m[3]!, 16)]
}

/** 1マスを何ピクセルにするか。にじまないように整数にする */
export const moduleScale = (size: number, margin: number, target: number): number => Math.max(1, Math.floor(target / (size + margin * 2)))

export function toPixels(m: Matrix, look: Look, scale: number): { width: number; data: Uint8ClampedArray<ArrayBuffer> } {
  const width = (m.size + look.margin * 2) * scale
  const data = new Uint8ClampedArray(width * width * 4)
  const dark = rgb(look.dark)
  const light = rgb(look.light)
  for (let y = 0, i = 0; y < width; y++) {
    const my = Math.floor(y / scale) - look.margin
    for (let x = 0; x < width; x++, i += 4) {
      const mx = Math.floor(x / scale) - look.margin
      const on = mx >= 0 && my >= 0 && mx < m.size && my < m.size && m.modules[my * m.size + mx] === 1
      const c = on ? dark : light
      data[i] = c[0]
      data[i + 1] = c[1]
      data[i + 2] = c[2]
      data[i + 3] = 255
    }
  }
  return { width, data }
}

export function toSvg(m: Matrix, look: Look): string {
  rgb(look.dark) // 色の形を確かめてから文字列に入れる
  rgb(look.light)
  const total = m.size + look.margin * 2
  let path = ''
  for (let y = 0; y < m.size; y++) {
    for (let x = 0; x < m.size; x++) {
      if (!m.modules[y * m.size + x]) continue
      let run = 1
      while (x + run < m.size && m.modules[y * m.size + x + run]) run++
      path += `M${x + look.margin} ${y + look.margin}h${run}v1h-${run}z`
      x += run
    }
  }
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${total * 10}" height="${total * 10}" viewBox="0 0 ${total} ${total}" shape-rendering="crispEdges"><rect width="${total}" height="${total}" fill="${look.light}"/><path fill="${look.dark}" d="${path}"/></svg>
`
}

/* ---------- 読めるかどうかの注意 ---------- */

/** 明るさ（0〜1）。WCAG の相対輝度 */
function luminance(hex: string): number {
  const [r, g, b] = rgb(hex).map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4)) as [number, number, number]
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

/** 1（同じ色）〜21（黒と白） */
export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number]
  return (hi + 0.05) / (lo + 0.05)
}

export function warnings(look: Look, scale: number): string[] {
  const out: string[] = []
  const ratio = contrast(look.dark, look.light)
  if (ratio < 4) out.push(`模様と背景の色が近すぎて、読めないおそれがあります（明るさの比 ${(Math.floor(ratio * 10) / 10).toFixed(1)}。4 以上が目安）。`)
  if (ratio > 1 && luminance(look.dark) > luminance(look.light)) out.push('模様が背景より明るくなっています。読めない機械があるので、模様を暗い色にしてください。')
  if (look.margin < 4) out.push('余白が4マスより狭いと、周りの絵や字とくっついて読めないことがあります。')
  if (scale < 3) out.push(`1マスが ${scale} px しかなく、つぶれて読めないことがあります。画像を大きくするか、内容を短くしてください。`)
  return out
}
