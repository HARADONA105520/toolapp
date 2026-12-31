import type JSZip from 'jszip'
import { formatBytes, safeFileName, splitName, UserError } from '../../core/files'
import { type ScanEntry, scanZip } from './scan'

/** jszip は ZIP 全体をメモリに読むので、受け取る大きさを決めておく */
export const MAX_ZIP = 1024 ** 3
/** 展開後の合計がこれを超えたら、ほどく前に止める */
export const MAX_UNPACKED = 2 * 1024 ** 3
/** まとめる側の合計の上限 */
export const MAX_INPUT = 1024 ** 3
/** ZIP64 を使わない ZIP に入れられる数 */
export const MAX_COUNT = 65535

export type NameEncoding = 'cp932' | 'utf-8'

/** ブラウザの shift_jis は、Windows の拡張文字（①・㈱・髙 など）も読める CP932 と同じ表 */
const decoder = (encoding: NameEncoding) => new TextDecoder(encoding === 'cp932' ? 'shift_jis' : 'utf-8')

/**
 * UTF-8 と書かれていない名前を、どちらの文字コードで読むか決める。
 * 基本は Windows の CP932。ただし Mac の ZIP は UTF-8 なのに印が付かないので、
 * 全部の名前が UTF-8 として正しく、3バイト以上の文字（かなや漢字）を含むときだけ UTF-8 とみなす。
 * 2バイトの文字（é や ×）だけのときは、半角カナ2文字とも読めるので決め手にしない。
 */
export function guessEncoding(names: Uint8Array[]): NameEncoding {
  let wide = false
  for (const name of names) {
    let text: string
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(name)
    } catch {
      return 'cp932'
    }
    if (/[^\u0000-\u07ff]/.test(text)) wide = true
  }
  return wide ? 'utf-8' : 'cp932'
}

/**
 * Mac の ZIP は「が」を「か」と「゛」に分けて持つので、1文字にまとめる。
 * 「神」「福」「館」の旧字などの互換漢字は、ふつうの NFC では別の字に変わってしまうので、そのまま残す。
 */
export const compose = (s: string): string => s.replace(/[^\uf900-\ufaff\u{2f800}-\u{2fa1f}]+/gu, (part) => part.normalize('NFC'))

/**
 * ZIP の中の名前を、書き出しても安全な名前にする。
 * 「../」「C:\」や先頭の「/」を取り除き、Windows で使えない文字を置き換える。
 */
export function safePath(name: string): string {
  const parts = compose(name)
    .replaceAll('\\', '/')
    .replace(/^[a-z]:(?=\/)/i, '')
    .split('/')
    .filter((p) => p.trim() !== '' && !/^\.+$/.test(p.trim()))
    .map((p) => safeFileName(p))
    .filter((p) => !/^[.\s]*$/.test(p)) // 空白を取ったあとで「..」になるものもある
  return parts.join('/') || 'ファイル'
}

/** 同じ場所に同じ名前が並ばないよう番号を付ける。大文字小文字は区別しない。フォルダと同じ名前のファイルも避ける */
export function uniquePaths(paths: string[]): string[] {
  const used = new Set<string>()
  for (const p of paths) for (let i = p.indexOf('/'); i >= 0; i = p.indexOf('/', i + 1)) used.add(p.slice(0, i).toLowerCase())
  return paths.map((path) => {
    const slash = path.lastIndexOf('/') + 1
    const { base, ext } = splitName(path.slice(slash))
    const tail = ext ? path.slice(slash + base.length) : ''
    let candidate = path
    for (let n = 2; used.has(candidate.toLowerCase()); n++) candidate = `${path.slice(0, slash)}${base} (${n})${tail}`
    used.add(candidate.toLowerCase())
    return candidate
  })
}

// ---- ほどく ----

export interface Entry {
  /** 安全にした名前。フォルダは「/」で区切る */
  path: string
  /** ZIP に書かれていた名前が危ない書き方で、直したか */
  renamed: boolean
  size: number
  packedSize: number
  date: Date
  source: JSZip.JSZipObject
}
export interface Opened {
  entries: Entry[]
  encoding: NameEncoding
  /** 文字コードを選び直す意味があるか（UTF-8 と書かれていない日本語などの名前があるか） */
  ambiguous: boolean
  unpacked: number
  /** 同じ名前が重なっていて、取り出せない数 */
  hidden: number
}

/** 目次を見て、ほどいてよい ZIP か確かめる。だめなら理由を投げる */
export function checkScan(entries: ScanEntry[], max = MAX_UNPACKED): number {
  if (entries.some((e) => e.encrypted)) throw new UserError('パスワード付きの ZIP には対応していません。Windows では、エクスプローラーや、作った人が使ったソフトで開いてください。')
  const unpacked = entries.reduce((n, e) => n + e.size, 0)
  if (unpacked > max) {
    throw new UserError(`ほどくと合計 ${formatBytes(unpacked)} になるので止めました。上限は ${formatBytes(max)} です。小さい ZIP が極端に大きくなるときは、パソコンを止めるために作られたファイルかもしれません。`)
  }
  if (entries.some((e) => e.method !== 0 && e.method !== 8)) throw new UserError('この ZIP は、対応していない圧縮の方法（Deflate64 など）を使っています。エクスプローラーなどで開いてください。')
  return unpacked
}

/** jszip が ZipObject に持っている、公開されていない値 */
interface Packed {
  _data: { uncompressedSize?: number; compressedSize?: number; crc32?: number }
  internalStream(type: 'uint8array'): JSZip.JSZipStreamHelper<Uint8Array>
}
const packed = (o: JSZip.JSZipObject): Packed => o as unknown as Packed

export async function openZip(data: Uint8Array, encoding?: NameEncoding): Promise<Opened> {
  const scanned = scanZip(data)
  const unpacked = checkScan(scanned)
  const unmarked = scanned.filter((e) => !e.utf8).map((e) => e.rawName)
  const chosen = encoding ?? guessEncoding(unmarked)
  const { default: Zip } = await import('jszip')
  let zip: JSZip
  try {
    zip = await new Zip().loadAsync(data, { decodeFileName: (bytes) => decoder(chosen).decode(bytes as Uint8Array) })
  } catch {
    throw new UserError('ZIP を開けませんでした。ファイルが壊れているか、途中で切れているかもしれません。')
  }
  const all = Object.values(zip.files)
  const files = all.filter((f) => !f.dir && !/[\\/]$/.test(f.name))
  const names = files.map((f) => f.unsafeOriginalName ?? f.name)
  const paths = uniquePaths(names.map(safePath))
  return {
    encoding: chosen,
    ambiguous: unmarked.some((n) => n.some((b) => b >= 0x80)),
    unpacked,
    hidden: Math.max(0, scanned.filter((e) => e.rawName.at(-1) !== 0x2f).length - all.filter((f) => !f.name.endsWith('/')).length),
    entries: files.map((source, i) => ({
      path: paths[i]!,
      renamed: paths[i] !== compose(names[i]!).replaceAll('\\', '/'),
      size: packed(source)._data.uncompressedSize ?? 0,
      packedSize: packed(source)._data.compressedSize ?? 0,
      date: fromZipDate(source.date),
      source,
    })),
  }
}

const CRC_TABLE = Int32Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1
  return n
})
/** ZIP に書かれた検査用の値（CRC-32）。続きから計算できるよう前の値を受ける */
export function crc32(bytes: Uint8Array, before = 0): number {
  let c = ~before
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]!) & 255]! ^ (c >>> 8)
  return ~c >>> 0
}

/**
 * 1つをほどきながら write に少しずつ渡す。write が終わるまで次を出さないので、メモリにためない。
 * 目次に書かれた大きさを超えたら、うその大きさを書いた ZIP とみなして止める。
 */
export function extract(entry: Entry, write: (chunk: Uint8Array) => void | Promise<void>, stopped: () => boolean = () => false): Promise<void> {
  const { uncompressedSize, crc32: want } = packed(entry.source)._data
  if (uncompressedSize === undefined) return Promise.resolve() // 空のファイル
  const broken = () => new UserError(`${entry.path}：中身が壊れていて、正しく取り出せませんでした。`)
  return new Promise((resolve, reject) => {
    const stream = packed(entry.source).internalStream('uint8array')
    let size = 0
    let crc = 0
    let failed = false
    // jszip は止めたあとも知らせを送ってくることがあるので、失敗したら以後は無視する
    const fail = (e: unknown) => {
      failed = true
      stream.pause()
      reject(e)
    }
    let writing: Promise<void> = Promise.resolve()
    let waiting = 0
    stream
      .on('data', (chunk) => {
        if (failed) return
        if (stopped()) return fail(new Stopped())
        size += chunk.length
        if (size > uncompressedSize) return fail(broken())
        crc = crc32(chunk, crc)
        // 止めても、読み込み済みの分は続けて届く。全部書き終わるまで次を読ませない
        stream.pause()
        waiting++
        writing = writing.then(() => write(chunk))
        writing.then(() => {
          if (--waiting === 0 && !failed) stream.resume()
        }, fail)
      })
      .on('error', () => !failed && fail(broken()))
      .on('end', () => {
        writing.then(() => {
          if (failed) return
          if (size !== uncompressedSize || (want !== undefined && crc !== want >>> 0)) fail(broken())
          else resolve()
        }, fail)
      })
      .resume()
  })
}

/** 途中でやめたことを表す。画面には出さない */
export class Stopped extends Error {}

/** 少しずつ受け取って1つの Blob にする。32 MB ごとに Blob へまとめ、ブラウザがメモリの外へ逃がせるようにする */
function blobSink(): { add: (chunk: Uint8Array) => void; done: (type?: string) => Blob } {
  const blobs: Blob[] = []
  let chunks: Uint8Array<ArrayBuffer>[] = []
  let size = 0
  const flush = () => {
    blobs.push(new Blob(chunks))
    chunks = []
    size = 0
  }
  return {
    add(chunk) {
      chunks.push(chunk as Uint8Array<ArrayBuffer>)
      size += chunk.length
      if (size >= 32 * 1024 ** 2) flush()
    },
    done(type) {
      flush()
      return new Blob(blobs, { type })
    },
  }
}

export async function extractBlob(entry: Entry, stopped?: () => boolean): Promise<Blob> {
  const sink = blobSink()
  await extract(entry, sink.add, stopped)
  return sink.done()
}

// ---- 作る ----

export interface Input {
  /** フォルダも含む名前 */
  path: string
  file: Blob & { lastModified?: number }
}

/**
 * ZIP の日時は時差を持たず、作った場所の時計の値が入る。jszip は UTC の値を書くので、
 * 時計の値が同じになるようにずらす。1980〜2107 年しか入らないので、外れたら端に寄せる。
 */
export function toZipDate(d: Date): Date {
  const t = Date.UTC(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes(), d.getSeconds())
  return new Date(Math.min(Date.UTC(2107, 11, 31), Math.max(Date.UTC(1980, 0, 1), t || 0)))
}
export const fromZipDate = (d: Date): Date => new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds())

/** すでに圧縮されていて、もう一度縮めても小さくならない形式 */
const PACKED = new Set(['jpg', 'jpeg', 'png', 'gif', 'webp', 'avif', 'heic', 'mp4', 'mov', 'webm', 'mkv', 'mp3', 'm4a', 'aac', 'ogg', 'zip', '7z', 'rar', 'gz', 'docx', 'xlsx', 'pptx'])

export function checkInputs(files: Input[]): number {
  const total = files.reduce((n, f) => n + f.file.size, 0)
  if (total > MAX_INPUT) throw new UserError(`合計が ${formatBytes(total)} あります。まとめられるのは ${formatBytes(MAX_INPUT)} までです。いくつかに分けてください。`)
  if (files.length > MAX_COUNT) throw new UserError(`ファイルが ${files.length.toLocaleString('ja-JP')} 個あります。まとめられるのは ${MAX_COUNT.toLocaleString('ja-JP')} 個までです。`)
  return total
}

/** stopped が true を返すようになったら、途中でやめて Stopped を投げる */
export async function makeZip(files: Input[], onPercent: (percent: number) => void = () => {}, stopped: () => boolean = () => false): Promise<Blob> {
  if (files.length === 0) throw new UserError('ZIP に入れるファイルを選んでください。')
  checkInputs(files)
  const { default: Zip } = await import('jszip')
  const zip = new Zip()
  const paths = uniquePaths(files.map((f) => safePath(f.path)))
  for (const [i, f] of files.entries()) {
    if (stopped()) throw new Stopped()
    let data: ArrayBuffer
    try {
      data = await f.file.arrayBuffer()
    } catch {
      throw new UserError(`${f.path}：読めませんでした。選んだあとに動かしたり消したりしていないか確かめてください。`)
    }
    zip.file(paths[i]!, data, { date: toZipDate(new Date(f.file.lastModified ?? Date.now())), compression: PACKED.has(splitName(paths[i]!).ext) ? 'STORE' : 'DEFLATE', createFolders: false })
  }
  const sink = blobSink()
  let timer: ReturnType<typeof setInterval> | undefined
  try {
    await new Promise<void>((resolve, reject) => {
      const stream = zip.generateInternalStream({ type: 'uint8array' })
      const check = () => {
        if (!stopped()) return
        stream.pause()
        reject(new Stopped())
      }
      // jszip は1つのファイルを縮め終わるまで何も知らせないので、別に見張る
      timer = setInterval(check, 100)
      stream
        .on('data', (chunk, meta) => {
          sink.add(chunk)
          onPercent(meta.percent)
          check()
        })
        .on('error', reject)
        .on('end', resolve)
        .resume()
    })
  } finally {
    clearInterval(timer)
  }
  return sink.done('application/zip')
}

/** 保存する ZIP の名前。全部が1つのフォルダの中ならその名前、ファイル1つならその名前 */
export function suggestName(files: Input[]): string {
  const tops = new Set(files.map((f) => f.path.split('/')[0]!))
  const [top] = tops
  if (tops.size !== 1 || !top) return 'まとめ.zip'
  return `${files[0]!.path.includes('/') ? top : splitName(top).base}.zip`
}
