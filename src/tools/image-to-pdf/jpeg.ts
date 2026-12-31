/** JPEG の中身を読む。画素には触らず、PDF に入れるのに必要な情報だけを取り出す。 */

export interface Jpeg {
  /** PDF に入れるデータ。画像本体はもとのままで、撮影場所などの付加情報と末尾の余分だけを除いてある */
  data: Uint8Array
  /** 記録されている向きのままの大きさ（EXIF の向きを反映する前） */
  width: number
  height: number
  /** 1 = 白黒、3 = カラー、4 = CMYK */
  components: 1 | 3 | 4
  /** EXIF の向き。1〜8 */
  orientation: number
  /** 色の定義（ICC プロファイル）。無いか、色の数と合わなければ undefined */
  icc?: Uint8Array
}

const ascii = (b: Uint8Array, at: number, text: string): boolean => at + text.length <= b.length && [...text].every((c, i) => b[at + i] === c.charCodeAt(0))

/** Exif の区画の中身（「Exif\0\0」から始まる）から、向きの値を読む。読めなければ 1 */
export function readOrientation(app1: Uint8Array): number {
  if (!ascii(app1, 0, 'Exif\0\0') || app1.length < 14) return 1
  const tiff = new DataView(app1.buffer, app1.byteOffset + 6, app1.length - 6)
  const little = tiff.getUint16(0) === 0x4949
  if (!little && tiff.getUint16(0) !== 0x4d4d) return 1
  const ifd = tiff.getUint32(4, little)
  if (ifd + 2 > tiff.byteLength) return 1
  const count = tiff.getUint16(ifd, little)
  for (let i = 0; i < count; i++) {
    const at = ifd + 2 + i * 12
    if (at + 12 > tiff.byteLength) return 1
    if (tiff.getUint16(at, little) !== 0x0112) continue
    const value = tiff.getUint16(at + 8, little)
    return value >= 1 && value <= 8 ? value : 1
  }
  return 1
}

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const p of parts) {
    out.set(p, at)
    at += p.length
  }
  return out
}

/** 分割して入っている ICC プロファイルをつなぐ */
function joinIcc(chunks: { no: number; bytes: Uint8Array }[], components: number): Uint8Array | undefined {
  if (chunks.length === 0) return undefined
  const icc = concat(chunks.sort((a, b) => a.no - b.no).map((c) => c.bytes))
  const wanted = components === 3 ? 'RGB ' : components === 1 ? 'GRAY' : ''
  return wanted && ascii(icc, 16, wanted) ? icc : undefined
}

/** JPEG でない、または大きさが読めないときは undefined */
export function readJpeg(bytes: Uint8Array): Jpeg | undefined {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return undefined
  const kept: Uint8Array[] = [bytes.subarray(0, 2)]
  const icc: { no: number; bytes: Uint8Array }[] = []
  let frame: { width: number; height: number; components: number } | undefined
  let orientation: number | undefined
  let at = 2
  while (at < bytes.length) {
    if (bytes[at] !== 0xff) return undefined
    while (bytes[at + 1] === 0xff) at++ // 詰め物
    const marker = bytes[at + 1]
    if (marker === undefined) break
    if (marker === 0xd9) break // 終わり。この後ろに動画などが付いていることがあるので捨てる
    const length = ((bytes[at + 2] ?? 0) << 8) | (bytes[at + 3] ?? 0)
    if (length < 2 || at + 2 + length > bytes.length) return undefined
    const body = bytes.subarray(at + 4, at + 2 + length)
    let end = at + 2 + length
    let keep = true
    if (marker === 0xe1) {
      if (orientation === undefined && ascii(body, 0, 'Exif\0\0')) orientation = readOrientation(body)
      keep = false
    } else if (marker === 0xed || marker === 0xfe) {
      keep = false
    } else if (marker === 0xe2) {
      keep = ascii(body, 0, 'ICC_PROFILE\0')
      if (keep) icc.push({ no: body[12] ?? 0, bytes: body.subarray(14) })
    } else if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      if (body.length < 6) return undefined
      frame = { height: (body[1]! << 8) | body[2]!, width: (body[3]! << 8) | body[4]!, components: body[5]! }
    } else if (marker === 0xda) {
      // 画像本体。FF 00 と FF D0〜D7 以外の FF が次の区画の始まり
      for (;;) {
        const next = bytes.indexOf(0xff, end)
        if (next < 0 || next + 1 >= bytes.length) {
          end = bytes.length
          break
        }
        end = next
        const m = bytes[next + 1]!
        if (m !== 0 && !(m >= 0xd0 && m <= 0xd7)) break
        end = next + 2
      }
    }
    if (keep) kept.push(bytes.subarray(at, end))
    at = end
  }
  if (!frame || !frame.width || !frame.height) return undefined
  const { width, height, components } = frame
  if (components !== 1 && components !== 3 && components !== 4) return undefined
  kept.push(new Uint8Array([0xff, 0xd9]))
  return { data: concat(kept), width, height, components, orientation: orientation ?? 1, icc: joinIcc(icc, components) }
}
