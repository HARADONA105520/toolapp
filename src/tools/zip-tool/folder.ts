/** フォルダの読み書き。ブラウザごとの違いをここに集める */
import { safeFileName } from '../../core/files'
import type { Input } from './logic'

type Picker = (options: { mode: 'readwrite'; id: string }) => Promise<FileSystemDirectoryHandle>

/** 保存先のフォルダを選ぶ画面。対応していないブラウザ（Firefox など）では undefined */
export function showDirectoryPicker(): Picker | undefined {
  const w = window as unknown as { showDirectoryPicker?: Picker }
  return w.showDirectoryPicker?.bind(window)
}

/** parent の中に新しいフォルダを作る。同じ名前があれば番号を付け、すでにあるものには触らない */
export async function createFolder(parent: FileSystemDirectoryHandle, name: string): Promise<FileSystemDirectoryHandle> {
  const base = safeFileName(name, 'ZIPの中身')
  for (let n = 1; ; n++) {
    const candidate = n === 1 ? base : `${base} (${n})`
    try {
      await parent.getDirectoryHandle(candidate)
    } catch (e) {
      const kind = (e as Error)?.name
      if (kind === 'NotFoundError') return parent.getDirectoryHandle(candidate, { create: true })
      if (kind !== 'TypeMismatchError') throw e // 同じ名前のファイルがあるだけなら次の番号へ
    }
  }
}

/** path の途中のフォルダを作り、書き込む準備をする。discard は書くのをやめ、作りかけのファイルを消す */
export async function writerFor(root: FileSystemDirectoryHandle, path: string): Promise<{ out: FileSystemWritableFileStream; discard: () => Promise<void> }> {
  const parts = path.split('/')
  const name = parts.pop()!
  let dir = root
  for (const p of parts) dir = await dir.getDirectoryHandle(p, { create: true })
  const out = await (await dir.getFileHandle(name, { create: true })).createWritable()
  return {
    out,
    async discard() {
      await out.abort().catch(() => {})
      await dir.removeEntry(name).catch(() => {}) // abort だけでは、空のファイルが残る
    },
  }
}

/** ドロップされたもの。イベントの処理が終わると読めなくなるので、その場で取り出す */
export function droppedEntries(e: DragEvent): FileSystemEntry[] {
  return [...(e.dataTransfer?.items ?? [])].flatMap((i) => i.webkitGetAsEntry() ?? [])
}

/** フォルダの中を最後までたどり、フォルダも含む名前の付いたファイルの並びにする */
export async function readDropped(entries: FileSystemEntry[]): Promise<Input[]> {
  const out: Input[] = []
  const walk = async (entry: FileSystemEntry): Promise<void> => {
    if (entry.isFile) {
      const file = await new Promise<File>((ok, ng) => (entry as FileSystemFileEntry).file(ok, ng))
      out.push({ path: entry.fullPath.replace(/^\//, ''), file })
      return
    }
    const reader = (entry as FileSystemDirectoryEntry).createReader()
    // 一度に返るのは 100 個までなので、空になるまで繰り返す
    for (;;) {
      const some = await new Promise<FileSystemEntry[]>((ok, ng) => reader.readEntries(ok, ng))
      if (some.length === 0) break
      for (const child of some) await walk(child)
    }
  }
  for (const entry of entries) await walk(entry)
  return out
}
