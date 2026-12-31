import { UserError } from '../../core/files'
import { copyPages, openSource } from '../../core/pdf-copy'

export interface MergeInput {
  name: string
  data: ArrayBuffer | Uint8Array
}

/** 渡した順につなげる。どのファイルで失敗したか分かるよう、エラーに名前を入れる */
export async function mergePdfs(inputs: MergeInput[], onProgress?: (done: number) => void): Promise<Uint8Array> {
  if (inputs.length === 0) throw new UserError('PDF を選んでください。')
  const { PDFDocument } = await import('pdf-lib')
  const out = await PDFDocument.create()
  for (const [i, input] of inputs.entries()) {
    try {
      const src = await openSource(input.data)
      await copyPages(src, src.getPageIndices(), out)
    } catch (e) {
      throw new UserError(`${input.name}：${e instanceof UserError ? e.message : 'つなげられませんでした。'}`)
    }
    onProgress?.(i + 1)
  }
  return out.save()
}

/** 入力欄の文字を保存名にする。「報告書 v1.2」の「.2」を拡張子と間違えないよう、外すのは末尾の .pdf だけ */
export const outputName = (input: string): string => `${input.trim().replace(/\.pdf$/i, '').trim() || '結合'}.pdf`
