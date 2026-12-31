/** テスト用の部品。中身はすべて架空の値 */
import { concat } from './container'

type Value = { type: number; count: number; bytes: number[] }
const be = (n: number, size: number): number[] => Array.from({ length: size }, (_, i) => Math.floor(n / 256 ** (size - 1 - i)) % 256)
export const ascii = (s: string): Value => {
  const bytes = [...new TextEncoder().encode(s), 0]
  return { type: 2, count: bytes.length, bytes }
}
export const short = (n: number): Value => ({ type: 3, count: 1, bytes: be(n, 2) })
export const byte = (n: number): Value => ({ type: 1, count: 1, bytes: [n] })
export const rational = (...pairs: [number, number][]): Value => ({ type: 5, count: pairs.length, bytes: pairs.flatMap(([a, b]) => [...be(a, 4), ...be(b, 4)]) })
export const undef = (bytes: number[]): Value => ({ type: 7, count: bytes.length, bytes })

export type Ifd = Record<number, Value>
/** ビッグエンディアンの TIFF を組み立てる。thumb を渡すと IFD1 も付ける */
export function tiff(main: Ifd, sub: { exif?: Ifd; gps?: Ifd; thumb?: Ifd } = {}): Uint8Array {
  const out: number[] = [0x4d, 0x4d, 0, 42, 0, 0, 0, 8]
  const write = (ifd: Ifd): number => {
    const start = out.length
    const list = Object.entries(ifd).map(([t, v]) => [Number(t), v] as const)
    let extra = start + 2 + list.length * 12 + 4
    const tail: number[] = []
    out.push(...be(list.length, 2))
    for (const [tag, v] of list) {
      out.push(...be(tag, 2), ...be(v.type, 2), ...be(v.count, 4))
      if (v.bytes.length <= 4) out.push(...v.bytes, ...Array<number>(4 - v.bytes.length).fill(0))
      else {
        out.push(...be(extra, 4))
        tail.push(...v.bytes)
        extra += v.bytes.length
      }
    }
    out.push(0, 0, 0, 0, ...tail)
    return start
  }
  const patch = (at: number, value: number) => out.splice(at, 4, ...be(value, 4))
  const long: Value = { type: 4, count: 1, bytes: [0, 0, 0, 0] }
  const root: Ifd = { ...main }
  if (sub.exif) root[0x8769] = long
  if (sub.gps) root[0x8825] = long
  write(root)
  const slot = (tag: number) => 10 + Object.keys(root).map(Number).indexOf(tag) * 12 + 8
  if (sub.exif) patch(slot(0x8769), write(sub.exif))
  if (sub.gps) patch(slot(0x8825), write(sub.gps))
  if (sub.thumb) patch(10 + Object.keys(root).length * 12, write(sub.thumb))
  return new Uint8Array(out)
}

/** 北緯 35度30分36秒・西経 120度15分、右に90度回して見る写真、という架空の情報 */
export const sampleTiff = (orientation = 6): Uint8Array =>
  tiff(
    { 0x010f: ascii('Example Camera'), 0x0110: ascii('EX-100'), 0x0112: short(orientation), 0x0132: ascii('2027:01:03 10:00:00') },
    {
      exif: { 0x9003: ascii('2027:01:02 03:04:05'), 0x9011: ascii('+09:00'), 0x829a: rational([1, 250]), 0x829d: rational([28, 10]), 0x8827: short(200) },
      gps: { 1: ascii('N'), 2: rational([35, 1], [30, 1], [36, 1]), 3: ascii('W'), 4: rational([120, 1], [15, 1], [0, 1]) },
    },
  )

export const text = (s: string): Uint8Array => new TextEncoder().encode(s)
export const segment = (marker: number, ...data: Uint8Array[]): Uint8Array => {
  const body = concat(data)
  return concat([new Uint8Array([0xff, marker, (body.length + 2) >> 8, (body.length + 2) & 255]), body])
}
export const exifSegment = (t: Uint8Array): Uint8Array => segment(0xe1, text('Exif\0\0'), t)
export const xmpSegment = (xml: string): Uint8Array => segment(0xe1, text('http://ns.adobe.com/xap/1.0/\0'), text(xml))
export function iptcSegment(sets: [number, string][]): Uint8Array {
  const body = concat(sets.flatMap(([id, s]) => [new Uint8Array([0x1c, 2, id, text(s).length >> 8, text(s).length & 255]), text(s)]))
  return segment(0xed, text('Photoshop 3.0\0'), text('8BIM'), new Uint8Array([4, 4, 0, 0, ...be(body.length, 4)]), body, new Uint8Array(body.length & 1))
}

/** 本物の JPEG の先頭（FFD8）のすぐ後ろに部品を差し込む */
export const insertAfterSoi = (jpeg: Uint8Array, ...segments: Uint8Array[]): Uint8Array => concat([jpeg.subarray(0, 2), ...segments, jpeg.subarray(2)])
/** 本物の PNG の IHDR のすぐ後ろに部品を差し込む */
export const insertAfterIhdr = (png: Uint8Array, ...chunks: Uint8Array[]): Uint8Array => concat([png.subarray(0, 33), ...chunks, png.subarray(33)])
