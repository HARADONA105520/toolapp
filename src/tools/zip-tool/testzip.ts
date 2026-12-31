/** テスト専用。Windows などが作る ZIP を1バイトずつ組み立てる（jszip では印の無い CP932 の名前を作れないため） */
import { crc32, deflateRawSync } from 'node:zlib'
import Encoding from 'encoding-japanese'

export interface TestEntry {
  name: string
  data?: Uint8Array | string
  /** 名前の書き方。'cp932' と 'mac' は UTF-8 の印を付けない */
  as?: 'utf-8' | 'cp932' | 'mac'
  deflate?: boolean
  encrypted?: boolean
  method?: number
  /** 目次に書くうその値 */
  size?: number
  crc?: number
  /** 大きさを ZIP64 の追加の欄に書く */
  zip64?: boolean
}

export const cp932 = (s: string): Uint8Array => Uint8Array.from(Encoding.convert(Encoding.stringToCode(s), { to: 'SJIS', from: 'UNICODE' }))

export function buildZip(entries: TestEntry[], options: { prefix?: number; zip64?: boolean } = {}): Buffer<ArrayBuffer> {
  const parts: Buffer[] = [Buffer.alloc(options.prefix ?? 0)]
  const directory: Buffer[] = []
  let at = 0
  for (const e of entries) {
    const raw = Buffer.from(e.data ?? '')
    const body = e.deflate ? deflateRawSync(raw) : raw
    const as = e.as ?? 'utf-8'
    const name = Buffer.from(as === 'cp932' ? cp932(e.name) : as === 'mac' ? Buffer.from(e.name.normalize('NFD')) : Buffer.from(e.name))
    const size = e.size ?? raw.length
    const common = Buffer.alloc(26)
    common.writeUInt16LE(20, 0)
    common.writeUInt16LE((as === 'utf-8' ? 0x0800 : 0) | (e.encrypted ? 1 : 0), 2)
    common.writeUInt16LE(e.method ?? (e.deflate ? 8 : 0), 4)
    common.writeUInt16LE((9 << 11) | (30 << 5), 6) // 9:30:00
    common.writeUInt16LE((47 << 9) | (1 << 5) | 2, 8) // 2027-01-02
    common.writeUInt32LE(e.crc ?? crc32(raw), 10)
    common.writeUInt32LE(body.length, 14)
    common.writeUInt32LE(e.zip64 ? 0xffffffff : size, 18)
    common.writeUInt16LE(name.length, 22)
    const extra = Buffer.alloc(e.zip64 ? 12 : 0)
    if (e.zip64) {
      extra.writeUInt16LE(1, 0)
      extra.writeUInt16LE(8, 2)
      extra.writeBigUInt64LE(BigInt(size), 4)
    }
    const central = Buffer.from(common)
    central.writeUInt16LE(extra.length, 24)
    const tail = Buffer.alloc(14)
    tail.writeUInt32LE(at, 10)
    directory.push(Buffer.from([0x50, 0x4b, 1, 2, 20, 0]), central, tail, name, extra)
    const local = Buffer.concat([Buffer.from([0x50, 0x4b, 3, 4]), common, name, body])
    parts.push(local)
    at += local.length
  }
  const dir = Buffer.concat(directory)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(options.zip64 ? 0xffff : entries.length, 8)
  end.writeUInt16LE(options.zip64 ? 0xffff : entries.length, 10)
  end.writeUInt32LE(options.zip64 ? 0xffffffff : dir.length, 12)
  end.writeUInt32LE(options.zip64 ? 0xffffffff : at, 16)
  if (!options.zip64) return Buffer.concat([...parts, dir, end])
  const big = Buffer.alloc(56 + 20)
  big.writeUInt32LE(0x06064b50, 0)
  big.writeBigUInt64LE(44n, 4)
  big.writeBigUInt64LE(BigInt(entries.length), 24)
  big.writeBigUInt64LE(BigInt(entries.length), 32)
  big.writeBigUInt64LE(BigInt(dir.length), 40)
  big.writeBigUInt64LE(BigInt(at), 48)
  big.writeUInt32LE(0x07064b50, 56)
  big.writeBigUInt64LE(BigInt(at + dir.length), 64)
  big.writeUInt32LE(1, 72)
  return Buffer.concat([...parts, dir, big, end])
}
