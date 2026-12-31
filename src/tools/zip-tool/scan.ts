/**
 * ZIP の目次（central directory）だけを読む。中身はほどかない。
 * 展開後の大きさ・パスワードの有無・圧縮の方法を、jszip に渡す前に確かめるために使う。
 */
import { UserError } from '../../core/files'

const BROKEN = 'ZIP として読めませんでした。ファイルが壊れているか、途中で切れているかもしれません。'

export interface ScanEntry {
  rawName: Uint8Array
  /** 名前が UTF-8 だと ZIP に書いてあるか */
  utf8: boolean
  size: number
  packedSize: number
  encrypted: boolean
  method: number
}

export function scanZip(data: Uint8Array): ScanEntry[] {
  if (data.length === 0) throw new UserError('ファイルが空です。')
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  const u16 = (at: number) => view.getUint16(at, true)
  const u32 = (at: number) => view.getUint32(at, true)
  const u64 = (at: number) => u32(at) + u32(at + 4) * 2 ** 32
  try {
    // 目次の終わりの印を後ろから探す。後ろには最大 65535 バイトの注釈が付く
    let end = data.length - 22
    const stop = Math.max(0, end - 65535)
    while (end >= stop && !(u32(end) === 0x06054b50 && end + 22 + u16(end + 20) <= data.length)) end--
    if (end < stop) throw new UserError(u32(0) === 0x04034b50 ? BROKEN : 'ZIP ではないファイルです。中身が ZIP 形式か確かめてください。')

    let size = u32(end + 12)
    let after = end // 目次のすぐ後ろ
    let count = u16(end + 10)
    // 大きい ZIP（ZIP64）では、本当の値が別の場所にある
    if (end >= 20 && u32(end - 20) === 0x07064b50) {
      let at = u64(end - 20 + 8)
      if (at + 56 > data.length || u32(at) !== 0x06064b50) at = end - 20 - 56 // 前に余分なデータが付いて位置がずれた場合
      if (u32(at) !== 0x06064b50) throw new UserError(BROKEN)
      count = u64(at + 32)
      size = u64(at + 40)
      after = at
    } else if (u16(end + 4) !== u16(end + 6) || u16(end + 8) !== count) {
      throw new UserError('分割された ZIP には対応していません。')
    }

    let at = after - size
    const entries: ScanEntry[] = []
    while (at + 46 <= after && u32(at) === 0x02014b50) {
      const flags = u16(at + 8)
      const nameLength = u16(at + 28)
      const extraLength = u16(at + 30)
      const next = at + 46 + nameLength + extraLength + u16(at + 32)
      if (next > after) throw new UserError(BROKEN)
      const entry: ScanEntry = {
        rawName: data.subarray(at + 46, at + 46 + nameLength),
        utf8: (flags & 0x0800) !== 0,
        encrypted: (flags & 1) !== 0,
        method: u16(at + 10),
        packedSize: u32(at + 20),
        size: u32(at + 24),
      }
      // 4 GB を超える大きさは追加の欄に入る
      const extraEnd = at + 46 + nameLength + extraLength
      for (let x = at + 46 + nameLength; x + 4 <= extraEnd; x += 4 + u16(x + 2)) {
        if (u16(x) !== 1) continue
        let p = x + 4
        if (entry.size === 0xffffffff) {
          entry.size = u64(p)
          p += 8
        }
        if (entry.packedSize === 0xffffffff) entry.packedSize = u64(p)
      }
      entries.push(entry)
      at = next
    }
    if (entries.length < count) throw new UserError(BROKEN)
    return entries
  } catch (e) {
    if (e instanceof RangeError) throw new UserError(BROKEN) // 範囲の外を読もうとした
    throw e
  }
}
