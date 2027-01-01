/** ファイルの読み書きと名前の扱い。どれもブラウザの中だけで完結する。 */

/** 1024 区切りで「1.2 MB」の形にする */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '—'
  if (bytes < 1024) return `${bytes} B`
  const units = ['KB', 'MB', 'GB', 'TB']
  let value = bytes / 1024
  let i = 0
  while (value >= 1024 && i < units.length - 1) {
    value /= 1024
    i++
  }
  // 1023.96 KB が「1024.0 KB」にならないよう、丸めたあとにもう一度繰り上げる
  if (Number(value.toFixed(1)) >= 1024 && i < units.length - 1) {
    value /= 1024
    i++
  }
  return `${value.toFixed(value >= 100 ? 0 : 1)} ${units[i]}`
}

/** 「報告書.final.pdf」→ { base: '報告書.final', ext: 'pdf' }。拡張子は小文字にそろえる */
export function splitName(name: string): { base: string; ext: string } {
  const dot = name.lastIndexOf('.')
  if (dot <= 0 || dot === name.length - 1) return { base: name, ext: '' }
  return { base: name.slice(0, dot), ext: name.slice(dot + 1).toLowerCase() }
}

/** Windows で使えない文字を置き換える。空になったら fallback を使う */
export function safeFileName(name: string, fallback = 'ファイル'): string {
  const cleaned = name
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f<>:"/\\|?*]/g, '_')
    .replace(/[. ]+$/g, '')
    .trim()
  if (!cleaned) return fallback
  return /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(cleaned) ? `_${cleaned}` : cleaned
}

/** 同じ名前が並ばないように「名前 (2).png」の形で番号を付ける。大文字小文字は区別しない */
export function uniqueNames(names: string[]): string[] {
  const used = new Set<string>()
  return names.map((name) => {
    const { base, ext } = splitName(name)
    const tail = ext ? name.slice(base.length) : ''
    let candidate = name
    for (let n = 2; used.has(candidate.toLowerCase()); n++) candidate = `${base} (${n})${tail}`
    used.add(candidate.toLowerCase())
    return candidate
  })
}

/** ファイルとして保存する */
export function downloadBlob(blob: Blob, fileName: string): void {
  // Firefox は、WebP と AVIF を保存せずに新しいタブで開いてしまう（種類を伏せても、拡張子で見分けて開く）。
  // 自分では開けない種類だと伝えると、名前はそのままで保存になる。
  // Android 版は、種類に合わせて拡張子を .zip に変えるおそれがあるので対象にしない
  const opensInTab = /^(?!.*Android).*Firefox\//.test(navigator.userAgent) && (/^image\/(webp|avif)$/.test(blob.type) || /\.(webp|avif)$/i.test(fileName))
  const url = URL.createObjectURL(opensInTab ? new Blob([blob], { type: 'application/zip' }) : blob)
  const a = document.createElement('a')
  a.href = url
  a.download = safeFileName(fileName)
  document.body.append(a)
  a.click()
  a.remove()
  // すぐに消すと、大きいファイルで保存が始まる前に参照が切れることがある
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

/** Uint8Array などを Blob にする（TypeScript の ArrayBufferLike の食い違いをここで吸収する） */
export function bytesToBlob(bytes: Uint8Array, type: string): Blob {
  return new Blob([bytes as Uint8Array<ArrayBuffer>], { type })
}

/** もう縮まない形式。ZIP の中でもう一度圧縮しても、時間がかかるだけで小さくならない */
const PACKED = /^image\/(jpeg|png|webp|avif|gif)$/

/** 複数のファイルを1つの ZIP にする。名前の重なりは番号で避ける */
export async function zipFiles(files: { name: string; blob: Blob }[]): Promise<Blob> {
  const { default: JSZip } = await import('jszip')
  const zip = new JSZip()
  const names = uniqueNames(files.map((f) => safeFileName(f.name)))
  for (const [i, f] of files.entries()) zip.file(names[i]!, await f.blob.arrayBuffer(), { compression: PACKED.test(f.blob.type) ? 'STORE' : 'DEFLATE' })
  return zip.generateAsync({ type: 'blob' })
}

/** 1つならそのまま、複数なら ZIP にして保存する */
export async function downloadAll(files: { name: string; blob: Blob }[], zipName: string): Promise<void> {
  if (files.length === 0) return
  if (files.length === 1) return downloadBlob(files[0]!.blob, files[0]!.name)
  downloadBlob(await zipFiles(files), zipName)
}

/** 画面に見せてよい日本語の文だけを持つエラー。利用者の入力が原因のときに投げる */
export class UserError extends Error {
  override name = 'UserError'
}

/** エラーを利用者向けの1文にする。UserError 以外は中身を console に残す */
export function errorMessage(e: unknown, fallback = '処理できませんでした。ファイルが壊れていないか確かめてください。'): string {
  if (e instanceof UserError) return e.message
  console.error(e)
  return fallback
}
