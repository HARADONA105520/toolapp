/** 取り出した部品（EXIF・XMP・IPTC・PNG の文字）を、人が読める項目にする。壊れた値は飛ばし、例外を出さない */
import { type Block, startsWith } from './container'

export type Group = 'date' | 'camera' | 'place' | 'person' | 'other'
export interface Field {
  group: Group
  label: string
  value: string
  source: string
}
export interface ExifInfo {
  fields: Field[]
  /** 向き（1〜8）。無い・おかしいときは 1 */
  orientation: number
}

const MAX_TEXT = 300
/** 展開後の大きさの上限。小さなファイルが巨大に膨らむ細工で固まらないようにする */
const MAX_INFLATE = 2_000_000

/* ---------- 文字 ---------- */

/** 規格上は ASCII だが、実際には UTF-8・Shift_JIS・欧文の1バイト文字（© や é）が入っている */
export function decodeText(b: Uint8Array): string {
  const part = b.subarray(0, 4000)
  let text: string
  try {
    // 途中で切ると最後の1文字が欠けるので、stream で欠けを許す
    text = new TextDecoder('utf-8', { fatal: true }).decode(part, { stream: true })
  } catch {
    text = new TextDecoder('shift_jis').decode(part)
    // 欧文を Shift_JIS として読むと、読めない字や、英字に挟まれた1つだけの「ｩ」（©）「ｮ」（®）になる
    const odd = text.match(/[\ufffd\ue000-\uf8ff]|(?<![^ -~])[ｩｮ](?![^\0-~])/g)?.length ?? 0
    const japanese = text.match(/[\u3040-\u30ff\u4e00-\u9fff\uff66-\uff9f]/g)?.length ?? 0
    if (odd > 0 && odd >= japanese) text = new TextDecoder('windows-1252').decode(part)
  }
  return tidy(text)
}

function tidy(text: string): string {
  // eslint-disable-next-line no-control-regex
  const s = text.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]+/g, ' ').trim()
  return s.length > MAX_TEXT ? `${s.slice(0, MAX_TEXT)}…（以下略）` : s
}

/** 「2027:01:02 03:04:05」→「2027-01-02 03:04:05」。日付として空なら '' */
export function tidyDate(text: string): string {
  const m = /^(\d{4})[:/-](\d\d)[:/-](\d\d)(?:[ T](.*))?$/.exec(text.trim())
  if (!m) return /\d/.test(text) ? text.trim() : ''
  if (m[1] === '0000') return ''
  return `${m[1]}-${m[2]}-${m[3]}${m[4] ? ` ${m[4].trim()}` : ''}`
}

export function formatPosition(lat: number, lon: number): string {
  return `${lat < 0 ? '南緯' : '北緯'} ${Math.abs(lat).toFixed(6)}、${lon < 0 ? '西経' : '東経'} ${Math.abs(lon).toFixed(6)}`
}
const UNREADABLE_PLACE = '緯度・経度の欄がありますが、値は読めません'
const validPosition = (lat: number, lon: number): boolean => Math.abs(lat) <= 90 && Math.abs(lon) <= 180

/* ---------- EXIF（TIFF） ---------- */

interface Entry {
  type: number
  count: number
  data: Uint8Array
}
const TYPE_SIZE: Record<number, number> = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8, 129: 1 }

const TEXT_TAGS: Record<number, [Group, string]> = {
  0x010f: ['camera', 'メーカー'],
  0x0110: ['camera', '機種'],
  0xa433: ['camera', 'レンズのメーカー'],
  0xa434: ['camera', 'レンズ'],
  0xa431: ['camera', '本体の製造番号'],
  0xa435: ['camera', 'レンズの製造番号'],
  0x0131: ['other', 'ソフト'],
  0xa430: ['person', '持ち主の名前'],
  0x013b: ['person', '作者'],
  0x8298: ['person', '著作権の表示'],
  0x010e: ['other', '説明'],
  0xa420: ['other', '画像の識別番号'],
}
const XP_TAGS: Record<number, [Group, string]> = {
  0x9c9b: ['other', '題名'],
  0x9c9c: ['other', 'コメント'],
  0x9c9d: ['person', '作者'],
  0x9c9e: ['other', 'キーワード'],
  0x9c9f: ['other', '件名'],
}

export function readExif(raw: Uint8Array, source = 'EXIF'): ExifInfo {
  // JPEG では先頭に「Exif」の印が付く。WebP・PNG でも付けてしまうソフトがある
  const t = startsWith(raw, 'Exif\0') ? raw.subarray(6) : raw
  const info: ExifInfo = { fields: [], orientation: 1 }
  if (t.length < 8) return info
  const v = new DataView(t.buffer, t.byteOffset, t.byteLength)
  const little = startsWith(t, 'II')
  if ((!little && !startsWith(t, 'MM')) || v.getUint16(2, little) !== 42) return info

  const seen = new Set<number>()
  let next = 0
  const readIfd = (offset: number): Map<number, Entry> => {
    const map = new Map<number, Entry>()
    next = 0
    if (offset < 8 || offset + 2 > t.length || seen.has(offset)) return map
    seen.add(offset)
    const n = v.getUint16(offset, little)
    for (let i = 0; i < n; i++) {
      const at = offset + 2 + i * 12
      if (at + 12 > t.length) return map
      const type = v.getUint16(at + 2, little)
      const count = v.getUint32(at + 4, little)
      const bytes = (TYPE_SIZE[type] ?? 0) * count
      if (bytes === 0) continue
      const start = bytes <= 4 ? at + 8 : v.getUint32(at + 8, little)
      if (start + bytes > t.length) continue
      const tag = v.getUint16(at, little)
      if (!map.has(tag)) map.set(tag, { type, count, data: t.subarray(start, start + bytes) })
    }
    const tail = offset + 2 + n * 12
    if (tail + 4 <= t.length) next = v.getUint32(tail, little)
    return map
  }
  const num = (e: Entry | undefined, i = 0): number => {
    if (!e || i >= e.count) return NaN
    const d = new DataView(e.data.buffer, e.data.byteOffset, e.data.byteLength)
    if (e.type === 3) return d.getUint16(i * 2, little)
    if (e.type === 4) return d.getUint32(i * 4, little)
    if (e.type === 5) return d.getUint32(i * 8, little) / d.getUint32(i * 8 + 4, little)
    if (e.type === 9) return d.getInt32(i * 4, little)
    if (e.type === 10) return d.getInt32(i * 8, little) / d.getInt32(i * 8 + 4, little)
    return e.type === 1 || e.type === 7 ? e.data[i]! : NaN
  }
  const text = (e: Entry | undefined): string => (e ? decodeText(e.data) : '')
  const add = (group: Group, label: string, value: string) => {
    if (value) info.fields.push({ group, label, value, source })
  }

  const main = readIfd(v.getUint32(4, little))
  const thumbnailAt = next
  const exif = readIfd(num(main.get(0x8769)) || 0)
  const gps = readIfd(num(main.get(0x8825)) || 0)
  const all = new Map([...exif, ...main])

  const turn = main.get(0x0112)
  // 規格と違う型や個数の向きは、ブラウザでは無視される
  const orientation = turn?.type === 3 && turn.count === 1 ? num(turn) : 1
  if (orientation >= 1 && orientation <= 8) info.orientation = orientation

  const zone = text(exif.get(0x9011)) || text(exif.get(0x9010))
  const taken = tidyDate(text(exif.get(0x9003)))
  add('date', '撮影日時', taken && `${taken}${/^[+-]\d\d:\d\d$/.test(zone) ? `（${zone}）` : ''}`)
  add('date', '取り込んだ日時', tidyDate(text(exif.get(0x9004))))
  add('date', '書き換えた日時', tidyDate(text(main.get(0x0132))))

  // 分や秒の空欄（0/0）は 0 とみなす。度まで空欄なら読めない
  const [lat, lon] = [gps.get(2), gps.get(4)].map((e) => (e ? num(e, 0) + (num(e, 1) || 0) / 60 + (num(e, 2) || 0) / 3600 : undefined))
  if (lat !== undefined || lon !== undefined) {
    const y = (lat ?? NaN) * (/^s/i.test(text(gps.get(1))) ? -1 : 1)
    const x = (lon ?? NaN) * (/^w/i.test(text(gps.get(3))) ? -1 : 1)
    add('place', '場所', validPosition(y, x) ? formatPosition(y, x) : UNREADABLE_PLACE)
  }
  const altitude = num(gps.get(6))
  if (Number.isFinite(altitude)) add('place', '高度', `${num(gps.get(5)) === 1 ? '海面下 ' : ''}${altitude.toFixed(1)} m`)
  const time = gps.get(7)
  const clock = time?.count === 3 ? [0, 1, 2].map((i) => Math.floor(num(time, i))) : []
  const gpsDate = [tidyDate(text(gps.get(0x1d))), clock.length && clock.every(Number.isFinite) ? clock.map((n) => String(n).padStart(2, '0')).join(':') : ''].filter(Boolean).join(' ')
  add('date', 'GPS の日時（世界標準時）', gpsDate)
  add('place', 'GPS の地名など', text(gps.get(0x1c)).replace(/^(ASCII|UNICODE|JIS)\s*/, ''))

  for (const [tag, [group, label]] of Object.entries(TEXT_TAGS)) add(group, label, text(all.get(Number(tag))))
  for (const [tag, [group, label]] of Object.entries(XP_TAGS)) {
    const e = main.get(Number(tag))
    if (e) add(group, label, tidy(new TextDecoder('utf-16le').decode(e.data.subarray(0, 4000))))
  }
  const comment = exif.get(0x9286)
  if (comment && comment.data.length > 8) {
    const body = comment.data.subarray(8, 4008)
    add('other', 'コメント', startsWith(comment.data, 'UNICODE') ? tidy(new TextDecoder(little ? 'utf-16le' : 'utf-16be').decode(body)) : decodeText(body))
  }

  const shutter = num(exif.get(0x829a))
  if (Number.isFinite(shutter) && shutter > 0) add('other', 'シャッター速度', shutter < 0.3 ? `1/${Math.round(1 / shutter)} 秒` : `${Number(shutter.toFixed(1))} 秒`)
  const f = num(exif.get(0x829d))
  if (Number.isFinite(f) && f > 0) add('other', '絞り', `F${Number(f.toFixed(1))}`)
  const iso = num(exif.get(0x8827))
  if (iso > 0) add('other', 'ISO 感度', String(iso))
  const focal = num(exif.get(0x920a))
  if (Number.isFinite(focal) && focal > 0) add('other', '焦点距離', `${Number(focal.toFixed(1))} mm`)
  if (exif.has(0x927c)) add('other', 'メーカー独自の記録', `あり（${exif.get(0x927c)!.data.length} バイト。中身は読めません）`)
  if (readIfd(thumbnailAt).size > 0) add('other', '小さな控えの画像', 'あり（加工する前の絵が残っていることがあります）')
  return info
}

/* ---------- XMP ---------- */

const XMP_NAMES: [string, Group, string][] = [
  ['exif:DateTimeOriginal', 'date', '撮影日時'],
  ['photoshop:DateCreated', 'date', '作成した日時'],
  ['xmp:CreateDate', 'date', '作成した日時'],
  ['xmp:ModifyDate', 'date', '書き換えた日時'],
  ['tiff:Make', 'camera', 'メーカー'],
  ['tiff:Model', 'camera', '機種'],
  ['aux:SerialNumber', 'camera', '本体の製造番号'],
  ['aux:Lens', 'camera', 'レンズ'],
  ['photoshop:City', 'place', '地名（市区町村）'],
  ['photoshop:State', 'place', '地名（都道府県・州）'],
  ['photoshop:Country', 'place', '地名（国）'],
  ['Iptc4xmpCore:Location', 'place', '地名'],
  ['dc:creator', 'person', '作者'],
  ['dc:rights', 'person', '著作権の表示'],
  ['aux:OwnerName', 'person', '持ち主の名前'],
  ['dc:title', 'other', '題名'],
  ['dc:description', 'other', '説明'],
  ['dc:subject', 'other', 'キーワード'],
  ['xmp:CreatorTool', 'other', 'ソフト'],
]

/** 属性（a:b="…"）と要素（<a:b>…</a:b>）のどちらの書き方でも値を取る。前から1回ずつ探すだけなので遅くならない */
function xmpValue(xml: string, name: string): string {
  const attr = new RegExp(`\\s${name}\\s{0,4}=\\s{0,4}(["'])`).exec(xml)
  let raw = ''
  if (attr) {
    const from = attr.index + attr[0].length
    const to = xml.indexOf(attr[1]!, from)
    if (to > 0) raw = xml.slice(from, to)
  } else {
    const open = xml.search(new RegExp(`<${name}[\\s>]`))
    const from = open < 0 ? -1 : xml.indexOf('>', open)
    const to = from < 0 ? -1 : xml.indexOf(`</${name}>`, from)
    if (to > 0) raw = xml.slice(from + 1, Math.min(to, from + 8000)).replace(/<\/rdf:li>\s*<rdf:li[^<>]*>/g, '、').replace(/<[^<>]*>/g, ' ')
  }
  const entities: Record<string, string> = { lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' }
  return tidy(raw.replace(/&(lt|gt|quot|apos|amp);/g, (_, k: string) => entities[k]!).replace(/\s+/g, ' '))
}

/** 「35,40.874N」「35,40,52N」「35.68」を度にする。読めなければ NaN */
export function parseXmpAngle(s: string): number {
  const m = /^(-?[\d.]+)(?:,([\d.]+))?(?:,([\d.]+))?\s*([NSEW])?$/i.exec(s.trim())
  if (!m) return NaN
  const value = Number(m[1]) + Number(m[2] ?? 0) / 60 + Number(m[3] ?? 0) / 3600
  return /[sw]/i.test(m[4] ?? '') ? -value : value
}

export function readXmp(b: Uint8Array): Field[] {
  const xml = new TextDecoder().decode(b.subarray(0, MAX_INFLATE))
  const fields: Field[] = []
  for (const [name, group, label] of XMP_NAMES) {
    const text = xmpValue(xml, name)
    const value = group === 'date' ? tidyDate(text) : text
    if (value) fields.push({ group, label, value, source: 'XMP' })
  }
  const [lat, lon] = [xmpValue(xml, 'exif:GPSLatitude'), xmpValue(xml, 'exif:GPSLongitude')]
  if (lat || lon) {
    const [y, x] = [parseXmpAngle(lat), parseXmpAngle(lon)]
    fields.push({ group: 'place', label: '場所', value: validPosition(y, x) ? formatPosition(y, x) : UNREADABLE_PLACE, source: 'XMP' })
  }
  return fields
}

/* ---------- IPTC（Photoshop の入れ物の中） ---------- */

const IPTC_NAMES: Record<number, [Group, string]> = {
  5: ['other', '題名'],
  25: ['other', 'キーワード'],
  55: ['date', '作成した日'],
  80: ['person', '作者'],
  90: ['place', '地名（市区町村）'],
  92: ['place', '地名'],
  95: ['place', '地名（都道府県・州）'],
  101: ['place', '地名（国）'],
  116: ['person', '著作権の表示'],
  120: ['other', '説明'],
}

export function readIptc(b: Uint8Array): Field[] {
  const fields: Field[] = []
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength)
  let at = startsWith(b, 'Photoshop 3.0\0') ? 14 : 0
  while (at + 12 <= b.length && startsWith(b.subarray(at, at + 4), '8BIM')) {
    const id = v.getUint16(at + 4)
    const name = 1 + b[at + 6]!
    const sizeAt = at + 6 + name + (name & 1)
    if (sizeAt + 4 > b.length) break
    const size = v.getUint32(sizeAt)
    const end = sizeAt + 4 + size
    if (end > b.length) break
    if (id === 0x0404) {
      for (let p = sizeAt + 4; p + 5 <= end && b[p] === 0x1c; ) {
        const length = v.getUint16(p + 3)
        const to = p + 5 + length
        if (length >= 0x8000 || to > end) break
        const known = b[p + 1] === 2 ? IPTC_NAMES[b[p + 2]!] : undefined
        if (known) {
          let value = decodeText(b.subarray(p + 5, to))
          if (known[0] === 'date') value = tidyDate(value.replace(/^(\d{4})(\d\d)(\d\d)$/, '$1-$2-$3'))
          const same = fields.find((f) => f.label === known[1])
          if (same && value) same.value = tidy(`${same.value}、${value}`)
          else if (value) fields.push({ group: known[0], label: known[1], value, source: 'IPTC' })
        }
        p = to
      }
    }
    at = end + (size & 1)
  }
  return fields
}

/* ---------- PNG の文字 ---------- */

async function inflate(data: Uint8Array): Promise<Uint8Array> {
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    const reader = new Blob([data as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new DecompressionStream('deflate')).getReader()
    while (total < MAX_INFLATE) {
      const { done, value } = await reader.read()
      if (done) break
      chunks.push(value)
      total += value.length
    }
    if (total >= MAX_INFLATE) await reader.cancel()
  } catch {
    // 途中で壊れていても、読めたところまで使う
  }
  const out = new Uint8Array(total)
  let at = 0
  for (const c of chunks) {
    out.set(c, at)
    at += c.length
  }
  return out
}

const PNG_NAMES: Record<string, [Group, string]> = {
  Author: ['person', '作者'],
  Copyright: ['person', '著作権の表示'],
  'Creation Time': ['date', '作成した日時'],
  'date:create': ['date', '作成した日時'],
  'date:modify': ['date', '書き換えた日時'],
  Title: ['other', '題名'],
  Description: ['other', '説明'],
  Comment: ['other', 'コメント'],
  Software: ['other', 'ソフト'],
  Source: ['camera', '撮影した機器'],
}

/** ImageMagick などが EXIF を 16 進の文字にして入れたもの。「\nexif\n  長さ\n45786966…」の形 */
function rawProfile(text: string): Uint8Array {
  const m = /^\s*\S+\s+\d+\s+/.exec(text.slice(0, 200))
  const hex = text.slice(m?.[0].length ?? 0).replace(/\s+/g, '')
  const out = new Uint8Array(/^[0-9a-f]*$/i.test(hex) ? hex.length >> 1 : 0)
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16)
  return out
}

async function readPngText(type: string, data: Uint8Array): Promise<ExifInfo> {
  const none = { fields: [], orientation: 1 }
  const zero = data.indexOf(0)
  if (zero < 1) return none
  const keyword = decodeText(data.subarray(0, zero))
  let body = data.subarray(zero + 1)
  let packed = false
  if (type === 'zTXt') {
    packed = true
    body = body.subarray(1)
  } else if (type === 'iTXt') {
    packed = body[0] === 1
    const lang = body.indexOf(0, 2)
    const translated = lang < 0 ? -1 : body.indexOf(0, lang + 1)
    if (translated < 0) return none
    body = body.subarray(translated + 1)
  }
  if (packed) body = await inflate(body)
  if (keyword === 'XML:com.adobe.xmp') return { fields: readXmp(body), orientation: 1 }
  const profile = /^Raw profile type (exif|app1|xmp|iptc|8bim)$/i.exec(keyword)?.[1]?.toLowerCase()
  if (profile) {
    const raw = rawProfile(new TextDecoder().decode(body))
    if (startsWith(raw, 'Exif\0') || startsWith(raw, 'II') || startsWith(raw, 'MM')) return readExif(raw)
    return { fields: profile === 'iptc' || profile === '8bim' ? readIptc(raw) : readXmp(raw), orientation: 1 }
  }
  const known = PNG_NAMES[keyword]
  return { fields: [{ group: known?.[0] ?? 'other', label: known?.[1] ?? `文字（${keyword}）`, value: decodeText(body) || '（空）', source: 'PNG の文字' }], orientation: 1 }
}

/** 1つの部品を項目にする。読めない部品は空になる（それでも取り除く対象には入る） */
export async function readBlock(block: Block): Promise<ExifInfo> {
  const only = (fields: Field[]): ExifInfo => ({ fields, orientation: 1 })
  const { data } = block
  if (block.kind === 'exif') return readExif(data)
  if (block.kind === 'xmp') return only(readXmp(data))
  if (block.kind === 'iptc') return only(readIptc(data))
  if (block.kind === 'text') return readPngText(block.tag, data)
  if (block.kind === 'comment') {
    const value = decodeText(data)
    return only(value ? [{ group: 'other', label: 'コメント', value, source: 'コメント' }] : [])
  }
  if (block.kind === 'time' && data.length === 7) {
    const [y, mo, d, h, mi, s] = [data[0]! * 256 + data[1]!, ...data.subarray(2)].map((n) => String(n).padStart(2, '0'))
    return only([{ group: 'date', label: '書き換えた日時', value: `${y}-${mo}-${d} ${h}:${mi}:${s}`, source: 'PNG の時刻' }])
  }
  return only([])
}
