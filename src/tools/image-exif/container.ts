/**
 * 画像ファイルの入れ物（JPEG・PNG・WebP）を部品に分け、撮影情報だけを外して組み直す。
 * 画像の本体は1バイトも変えない。どの繰り返しも必ず前へ進み、長さは使う前に範囲を確かめる。
 */
import { UserError } from '../../core/files'

export type Format = 'jpeg' | 'png' | 'webp'
export type BlockKind = 'exif' | 'xmp' | 'iptc' | 'comment' | 'text' | 'time' | 'thumbnail' | 'provenance' | 'trailing' | 'other'

/** 取り除く部分。data は中身、size は見出しも含めた大きさ */
export interface Block {
  kind: BlockKind
  /** 'tEXt' や 'APP13' など、もとの形式での呼び名 */
  tag: string
  data: Uint8Array
  size: number
}

export interface Container {
  format: Format
  blocks: Block[]
  hasIcc: boolean
  /** 残す部分だけで組み直す。orientation が 2〜8 なら、向きだけを持つ最小の EXIF を入れる */
  build: (orientation: number) => Uint8Array
}

const broken = (what: string): never => {
  throw new UserError(`${what} として読めませんでした。ファイルが壊れているか、途中で切れています。`)
}

const latin = (b: Uint8Array, from: number, to: number): string => String.fromCharCode(...b.subarray(from, to))
export const startsWith = (b: Uint8Array, text: string): boolean => b.length >= text.length && latin(b, 0, text.length) === text
const view = (b: Uint8Array): DataView => new DataView(b.buffer, b.byteOffset, b.byteLength)

export function concat(parts: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const p of parts) {
    out.set(p, at)
    at += p.length
  }
  return out
}

const PNG_SIGNATURE = '\x89PNG\r\n\x1a\n'

export function detectFormat(b: Uint8Array): Format | null {
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpeg'
  if (startsWith(b, PNG_SIGNATURE)) return 'png'
  if (startsWith(b, 'RIFF') && b.length >= 12 && latin(b, 8, 12) === 'WEBP') return 'webp'
  return null
}

/** 断るときに、何の形式だったかを伝えるための名前 */
export function nameOtherFormat(b: Uint8Array): string | null {
  if (startsWith(b, 'GIF8')) return 'GIF'
  if (startsWith(b, 'II*\0') || startsWith(b, 'MM\0*')) return 'TIFF（または RAW）'
  if (startsWith(b, 'BM')) return 'BMP'
  if (b.length >= 12 && latin(b, 4, 8) === 'ftyp') return latin(b, 8, 11) === 'avi' ? 'AVIF' : /^(hei|hev|mif|msf)/.test(latin(b, 8, 12)) ? 'HEIC' : '動画など'
  return null
}

/** 向きだけを持つ最小の TIFF（26 バイト） */
export const orientationTiff = (orientation: number): Uint8Array =>
  new Uint8Array([0x4d, 0x4d, 0, 0x2a, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, orientation, 0, 0, 0, 0, 0, 0])
const EXIF_HEAD = new Uint8Array([0x45, 0x78, 0x69, 0x66, 0, 0])
export const needsOrientation = (o: number): boolean => o >= 2 && o <= 8

/* ---------- JPEG ---------- */

/** from 以降で最初の区切り（FF xx）の位置。データ中の FF00 と RST は飛ばす。無ければ -1 */
function nextMarker(b: Uint8Array, from: number): number {
  let i = from
  for (;;) {
    i = b.indexOf(0xff, i)
    if (i < 0 || i + 1 >= b.length) return -1
    const n = b[i + 1]!
    if (n === 0 || (n >= 0xd0 && n <= 0xd7)) i += 2
    else if (n === 0xff) i += 1
    else return i
  }
}

/** 消す部分なら種類を、残すなら null を返す */
function jpegKind(marker: number, data: Uint8Array): BlockKind | null {
  if (marker === 0xfe) return 'comment'
  if (marker < 0xe0 || marker > 0xef) return null
  if (marker === 0xe0) return startsWith(data, 'JFIF\0') && data.length >= 14 ? null : 'thumbnail'
  if (marker === 0xe1) return startsWith(data, 'Exif\0') ? 'exif' : startsWith(data, 'http://ns.adobe.com/x') ? 'xmp' : 'other'
  if (marker === 0xe2) return startsWith(data, 'ICC_PROFILE\0') ? null : 'other'
  if (marker === 0xeb) return 'provenance'
  if (marker === 0xed) return 'iptc'
  // Adobe の印は色の変換方法を示す。消すと CMYK などの写真で色が壊れる
  if (marker === 0xee && startsWith(data, 'Adobe')) return null
  return 'other'
}

function readJpeg(b: Uint8Array): Container {
  const parts: Uint8Array[] = [b.subarray(0, 2)]
  const blocks: Block[] = []
  let insertAt = 1
  let hasIcc = false
  let sawScan = false
  let at = 2
  for (;;) {
    const i = nextMarker(b, at)
    if (i < 0) {
      // 画像の途中で切れた写真は、読める分だけ表示できるので受け入れる
      if (!sawScan) broken('JPEG')
      break
    }
    const gap = b.subarray(at, i)
    if (gap.some((x) => x !== 0xff)) blocks.push({ kind: 'other', tag: '区切りの間', data: gap, size: gap.length })
    const marker = b[i + 1]!
    if (marker === 0xd8 && sawScan) {
      at = i // 終わりの印が無いまま別の画像が始まっている。その中の撮影情報を残さないよう、ここで終える
      break
    }
    if (marker === 0xd9) {
      if (!sawScan) broken('JPEG')
      parts.push(b.subarray(i, i + 2))
      at = i + 2
      break
    }
    const length = i + 4 <= b.length ? b[i + 2]! * 256 + b[i + 3]! : 0
    let end = i + 2 + length
    if (length < 2 || end > b.length) {
      if (!sawScan) broken('JPEG')
      at = i // 途中で切れた部品は表示に使えない。撮影情報かもしれないので捨てる
      break
    }
    const data = b.subarray(i + 4, end)
    const kind = jpegKind(marker, data)
    if (kind) {
      blocks.push({ kind, tag: marker === 0xfe ? 'COM' : `APP${marker - 0xe0}`, data, size: end - i })
    } else if (marker === 0xe0) {
      const [w, h] = [data[12]!, data[13]!]
      if (w || h || data.length > 14) {
        // JFIF の中の縮小画像。見出しだけを残す
        blocks.push({ kind: 'thumbnail', tag: 'APP0', data: data.subarray(14), size: data.length - 14 })
        const head = new Uint8Array(18)
        head.set([0xff, 0xe0, 0, 16])
        head.set(data.subarray(0, 12), 4)
        parts.push(head)
      } else parts.push(b.subarray(i, end))
      if (parts.length === 2) insertAt = 2
    } else {
      if (marker === 0xe2) hasIcc = true
      if (marker === 0xda) {
        sawScan = true
        const next = nextMarker(b, end)
        end = next < 0 ? b.length : next
      }
      parts.push(b.subarray(i, end))
    }
    at = end
    if (at >= b.length) {
      if (!sawScan) broken('JPEG')
      break
    }
  }
  if (at < b.length) blocks.push({ kind: 'trailing', tag: '画像の後ろ', data: b.subarray(at), size: b.length - at })
  return {
    format: 'jpeg',
    blocks,
    hasIcc,
    build(orientation) {
      if (!needsOrientation(orientation)) return concat(parts)
      const body = concat([EXIF_HEAD, orientationTiff(orientation)])
      return concat([...parts.slice(0, insertAt), new Uint8Array([0xff, 0xe1, 0, body.length + 2]), body, ...parts.slice(insertAt)])
    },
  }
}

/* ---------- PNG ---------- */

/** 見た目に関わるので残す補助の部品。必須の部品（先頭が大文字）は常に残す */
const PNG_KEEP = new Set(['tRNS', 'cHRM', 'gAMA', 'iCCP', 'sBIT', 'sRGB', 'cICP', 'mDCV', 'mDCv', 'cLLI', 'cLLi', 'bKGD', 'hIST', 'pHYs', 'sPLT', 'oFFs', 'sTER', 'acTL', 'fcTL', 'fdAT'])
const PNG_KIND: Record<string, BlockKind> = { eXIf: 'exif', tEXt: 'text', iTXt: 'text', zTXt: 'text', tIME: 'time', caBX: 'provenance' }

function crc32(b: Uint8Array): number {
  let c = ~0
  for (const x of b) {
    c ^= x
    for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1
  }
  return ~c >>> 0
}

export function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length)
  const v = view(out)
  v.setUint32(0, data.length)
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i)
  out.set(data, 8)
  v.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)))
  return out
}

function readPng(b: Uint8Array): Container {
  const v = view(b)
  const parts: Uint8Array[] = [b.subarray(0, 8)]
  const blocks: Block[] = []
  let hasIcc = false
  let sawImage = false
  let exifAt = 0
  let at = 8
  for (;;) {
    if (at + 12 > b.length) broken('PNG')
    const length = v.getUint32(at)
    const end = at + 12 + length
    const type = latin(b, at + 4, at + 8)
    if (end > b.length || !/^[A-Za-z]{4}$/.test(type) || (at === 8) !== (type === 'IHDR')) broken('PNG')
    const data = b.subarray(at + 8, end - 4)
    if (type === 'IDAT') sawImage = true
    if (type === 'iCCP') hasIcc = true
    if (type === 'eXIf' && exifAt === 0) exifAt = parts.length
    if (/^[A-Z]/.test(type) || PNG_KEEP.has(type)) parts.push(b.subarray(at, end))
    else blocks.push({ kind: PNG_KIND[type] ?? 'other', tag: type, data, size: end - at })
    at = end
    if (type === 'IEND') break
  }
  if (!sawImage) broken('PNG')
  // 切り抜いた残りが後ろに残っている画像もあるので、終わりの印より後ろは捨てる
  if (at < b.length) blocks.push({ kind: 'trailing', tag: '画像の後ろ', data: b.subarray(at), size: b.length - at })
  return {
    format: 'png',
    blocks,
    hasIcc,
    // 画像より後ろにある EXIF の向きは、効くソフトと効かないソフトがある。見え方を変えないよう、もとの場所に入れる
    build: (orientation) => concat(needsOrientation(orientation) ? [...parts.slice(0, exifAt || 2), pngChunk('eXIf', orientationTiff(orientation)), ...parts.slice(exifAt || 2)] : parts),
  }
}

/* ---------- WebP ---------- */

const WEBP_KEEP = new Set(['VP8X', 'VP8 ', 'VP8L', 'ALPH', 'ANIM', 'ANMF', 'ICCP'])
const WEBP_KIND: Record<string, BlockKind> = { EXIF: 'exif', 'XMP ': 'xmp', C2PA: 'provenance' }
const FLAG_EXIF = 0x08
const FLAG_XMP = 0x04

export function webpChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(8 + data.length + (data.length & 1))
  for (let i = 0; i < 4; i++) out[i] = type.charCodeAt(i)
  view(out).setUint32(4, data.length, true)
  out.set(data, 8)
  return out
}

export function webpFile(chunks: readonly Uint8Array[]): Uint8Array {
  const body = concat(chunks)
  const head = new Uint8Array(12)
  head.set(new TextEncoder().encode('RIFF'))
  view(head).setUint32(4, body.length + 4, true)
  head.set(new TextEncoder().encode('WEBP'), 8)
  return concat([head, body])
}

function readWebp(b: Uint8Array): Container {
  const v = view(b)
  const fileEnd = 8 + v.getUint32(4, true)
  if (fileEnd > b.length || fileEnd < 12) broken('WebP')
  const chunks: { type: string; data: Uint8Array }[] = []
  const blocks: Block[] = []
  let at = 12
  while (at + 8 <= fileEnd) {
    const type = latin(b, at, at + 4)
    const size = v.getUint32(at + 4, true)
    const end = at + 8 + size
    if (end > fileEnd) broken('WebP')
    const data = b.subarray(at + 8, end)
    if (WEBP_KEEP.has(type)) chunks.push({ type, data })
    else blocks.push({ kind: WEBP_KIND[type] ?? 'other', tag: type.trim(), data, size: 8 + size + (size & 1) })
    at = end + (size & 1)
  }
  const header = chunks.find((c) => c.type === 'VP8X')
  if (!chunks.some((c) => c.type === 'VP8 ' || c.type === 'VP8L' || c.type === 'ANMF') || (header && header.data.length < 10)) broken('WebP')
  if (fileEnd < b.length) blocks.push({ kind: 'trailing', tag: '画像の後ろ', data: b.subarray(fileEnd), size: b.length - fileEnd })
  return {
    format: 'webp',
    blocks,
    hasIcc: chunks.some((c) => c.type === 'ICCP'),
    build(orientation) {
      // 拡張の見出し（VP8X）が無い WebP は EXIF を持てない
      const keep = needsOrientation(orientation) && header !== undefined
      const out = chunks.map((c) => {
        if (c !== header) return webpChunk(c.type, c.data)
        const data = c.data.slice()
        data[0] = (data[0]! & ~(FLAG_EXIF | FLAG_XMP)) | (keep ? FLAG_EXIF : 0)
        return webpChunk(c.type, data)
      })
      if (keep) out.push(webpChunk('EXIF', orientationTiff(orientation)))
      return webpFile(out)
    },
  }
}

export function openContainer(b: Uint8Array): Container {
  const format = detectFormat(b)
  if (format === 'jpeg') return readJpeg(b)
  if (format === 'png') return readPng(b)
  if (format === 'webp') return readWebp(b)
  if (b.length === 0) throw new UserError('中身が空のファイルです。')
  const other = nameOtherFormat(b)
  throw new UserError(other ? `${other} の画像には対応していません。JPEG・PNG・WebP だけを扱えます。` : 'JPEG・PNG・WebP のどれでもないファイルです。')
}
