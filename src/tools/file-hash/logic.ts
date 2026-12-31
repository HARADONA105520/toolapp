import { UserError } from '../../core/files'
import { Md5, Sha256, toHex } from './digest'

export type Algorithm = 'SHA-256' | 'SHA-512' | 'SHA-1' | 'MD5'
export const ALGORITHMS: readonly Algorithm[] = ['SHA-256', 'SHA-512', 'SHA-1', 'MD5']
const HEX_LENGTH: Record<Algorithm, number> = { 'SHA-256': 64, 'SHA-512': 128, 'SHA-1': 40, MD5: 32 }

/** これより大きいファイルは全部を一度に読まず、分けて計算できる SHA-256 と MD5 だけを出す */
export const WHOLE_LIMIT = 512 * 1024 ** 2
const CHUNK = 4 * 1024 ** 2

export type Hashes = Partial<Record<Algorithm, string>>

/** 途中でやめたいときに false を返す。処理した量と全体の量を受け取る */
export type Tick = (done: number, total: number) => boolean | void

/** 途中でやめたら null。読めなくなったら UserError */
export async function hashFile(file: Blob, tick: Tick = () => {}, limit = WHOLE_LIMIT): Promise<Hashes | null> {
  try {
    const md5 = new Md5()
    if (file.size <= limit) {
      const data = await file.arrayBuffer()
      const bytes = new Uint8Array(data)
      const out: Hashes = {}
      for (const name of ['SHA-256', 'SHA-512', 'SHA-1'] as const) {
        if (tick(0, file.size) === false) return null
        out[name] = toHex(new Uint8Array(await crypto.subtle.digest(name, data)))
      }
      for (let at = 0; at < bytes.length; at += CHUNK) {
        md5.update(bytes.subarray(at, at + CHUNK))
        if (tick(Math.min(at + CHUNK, bytes.length), bytes.length) === false) return null
        await breath()
      }
      out.MD5 = md5.hex()
      return out
    }
    const sha = new Sha256()
    for (let at = 0; at < file.size; at += CHUNK) {
      const bytes = new Uint8Array(await file.slice(at, at + CHUNK).arrayBuffer())
      sha.update(bytes)
      md5.update(bytes)
      if (tick(Math.min(at + CHUNK, file.size), file.size) === false) return null
      await breath()
    }
    return { 'SHA-256': sha.hex(), MD5: md5.hex() }
  } catch (e) {
    throw unreadable(e)
  }
}

/** 計算の間も画面が固まらないよう、ときどきブラウザに順番を返す */
const breath = (): Promise<void> => new Promise((r) => setTimeout(r))

function unreadable(e: unknown): unknown {
  const name = (e as Error)?.name
  if (name === 'NotReadableError' || name === 'NotFoundError') return new UserError('ファイルを読めませんでした。選んだあとに動かしたり書き換えたりしていないか確かめ、選び直してください。')
  return e
}

export interface Expected {
  algorithm: Algorithm
  hex: string
}

/**
 * 貼り付けられた値を読む。空白・改行・大文字・「sha256:」「SHA256 (名前) =」の前置き・後ろのファイル名を許す。
 * 空なら null。
 */
export function parseExpected(input: string): Expected | null {
  const text = input.normalize('NFKC').replace(/[\u200b\ufeff]/g, '').trim().toLowerCase()
  if (!text) return null
  const other = /^(sha-?3(?:-\d+)?|shake-?\d+|sha-?(?:224|384)|sha-?512\/\d+|blake\w*(?:-\d+)?|ripemd-?\d*|crc-?\d+|xxh\w*|whirlpool|sm3|md[24])(?=[\s:(=])/.exec(text)
  if (other) throw new UserError(`「${other[1]!.toUpperCase()}」の値は、この道具では確かめられません。SHA-256・SHA-512・SHA-1・MD5 の値を貼ってください。`)
  const head = /^(sha-?(?:1|256|512)|md5)(?![0-9a-z])/.exec(text) ?? /^(sha-?(?:256|512))(?=[0-9a-f]{64})/.exec(text)
  const named = head ? ALGORITHMS.find((a) => a.toLowerCase().replace('-', '') === head[1]!.replace('-', '')) : undefined
  const body = head ? text.slice(head[0].length) : text

  // 空白や「:」で区切られた1つの値（「ab cd ef …」など）
  const joined = body.replace(/[\s:=-]+/g, '')
  if (/^[0-9a-f]+$/.test(joined)) {
    const found = ALGORITHMS.find((a) => HEX_LENGTH[a] === joined.length)
    if (found && (!named || found === named)) return { algorithm: found, hex: joined }
    // 「値  cafe」のように、後ろのファイル名も a〜f と数字だけのことがある。行が分かれているときは、途中で切れた値かもしれないので読まない
    const whole = (body.trim().includes('\n') ? '' : body).split(/[\s:=*]+/).filter((s) => ALGORITHMS.some((a) => HEX_LENGTH[a] === s.length && (!named || a === named)))
    if (whole.length === 1) return { algorithm: ALGORITHMS.find((a) => HEX_LENGTH[a] === whole[0]!.length)!, hex: whole[0]! }
    if (named) throw new UserError(`${named} の値は ${HEX_LENGTH[named]} けたですが、貼られた値は ${joined.length} けたです。途中で切れていないか確かめてください。`)
    throw new UserError(`貼られた値は ${joined.length} けたです。SHA-256 は 64、SHA-512 は 128、SHA-1 は 40、MD5 は 32 けたなので、途中で切れていないか確かめてください。`)
  }

  // ファイル名などが混ざった行から、けた数の合う値だけを拾う
  const values = new Set((body.match(/(?<![0-9a-z])[0-9a-f]{32,128}(?![0-9a-z])/g) ?? []).filter((v) => ALGORITHMS.some((a) => HEX_LENGTH[a] === v.length && (!named || a === named))))
  if (values.size > 1) throw new UserError('値が2つ以上あります。確かめたいファイルの値を1つだけ貼ってください。')
  const [hex] = values
  if (!hex) throw new UserError('確かめる値が見つかりません。0〜9 と a〜f が 32〜128 けた並んだ文字を貼ってください。')
  return { algorithm: ALGORITHMS.find((a) => HEX_LENGTH[a] === hex.length)!, hex }
}

export type Comparison = { same: true } | { same: false; reason: 'size' } | { same: false; reason: 'content'; at: number }

/** 2つの中身を先頭から直に比べる。at は最初に違う場所（0から）。途中でやめたら null */
export async function compareFiles(a: Blob, b: Blob, tick: Tick = () => {}, chunk = CHUNK): Promise<Comparison | null> {
  if (a.size !== b.size) return { same: false, reason: 'size' }
  try {
    for (let at = 0; at < a.size; at += chunk) {
      const [x, y] = await Promise.all([a, b].map(async (f) => new Uint8Array(await f.slice(at, at + chunk).arrayBuffer())))
      for (let i = 0; i < x!.length; i++) if (x![i] !== y![i]) return { same: false, reason: 'content', at: at + i }
      if (tick(Math.min(at + chunk, a.size), a.size) === false) return null
    }
  } catch (e) {
    throw unreadable(e)
  }
  return { same: true }
}
