import { splitName } from '../../core/files'
import { type BlockKind, type Format, needsOrientation, openContainer, orientationTiff, startsWith } from './container'
import { type Field, type Group, readBlock } from './metadata'

export const KIND_LABEL: Record<BlockKind, string> = {
  exif: 'EXIF（撮影情報）',
  xmp: 'XMP（編集ソフトなどの記録）',
  iptc: 'IPTC（説明や作者の記録）',
  comment: 'コメント',
  text: 'PNG の文字',
  time: 'PNG の時刻',
  thumbnail: '小さな控えの画像',
  provenance: '来歴の記録（C2PA など）',
  trailing: '画像の後ろに付いたデータ',
  other: 'そのほかの付加データ',
}
const GROUP_LABEL: Record<Group, string> = { place: '場所', date: '日時', camera: '機種', person: '名前や権利', other: 'そのほかの記録' }

export interface Analysis {
  format: Format
  fields: Field[]
  /** 取り除く部分。空なら消すものは無い */
  removed: { label: string; bytes: number }[]
  hasIcc: boolean
  /** 向きだけを残したとき 2〜8。残していなければ 1 */
  keptOrientation: number
  output: Uint8Array
}

const ORDER: Group[] = ['place', 'date', 'camera', 'person', 'other']

/** 画像を読み、見つかった項目と、撮影情報を取り除いたバイト列を返す */
export async function analyze(bytes: Uint8Array): Promise<Analysis> {
  const file = openContainer(bytes)
  const fields: Field[] = []
  const sizes = new Map<BlockKind, number>()
  let orientation = 1
  let sawExif = false
  for (const block of file.blocks) {
    const info = await readBlock(block)
    // 表示に使われるのは1つ目の EXIF だけ。2つ目以降の向きを拾うと、消した後に写真が回ってしまう
    if (block.kind === 'exif' && !sawExif) {
      sawExif = true
      const headed = startsWith(block.data, 'Exif\0')
      // PNG では「Exif」の見出しは規格違反で、付いていると向きが効かない
      if (file.format !== 'png' || !headed) orientation = info.orientation
      // この道具が残した「向きだけの EXIF」は、消すものに数えない
      const tiff = headed ? block.data.subarray(6) : block.data
      const minimal = orientationTiff(orientation)
      if (needsOrientation(orientation) && tiff.length === minimal.length && tiff.every((x, i) => x === minimal[i])) continue
    }
    fields.push(...info.fields)
    sizes.set(block.kind, (sizes.get(block.kind) ?? 0) + block.size)
  }
  const removed = [...sizes].map(([kind, n]) => ({ label: KIND_LABEL[kind], bytes: n }))
  // VP8X の無い WebP のように向きを持てない入れ物では、書き込めなかったことになる
  const output = removed.length ? file.build(orientation) : bytes
  const kept = needsOrientation(orientation) && openContainer(output).blocks.length > 0
  return {
    format: file.format,
    fields: fields.map((f, i) => ({ f, i })).sort((a, b) => ORDER.indexOf(a.f.group) - ORDER.indexOf(b.f.group) || a.i - b.i).map((x) => x.f),
    removed,
    hasIcc: file.hasIcc,
    keptOrientation: kept ? orientation : 1,
    output,
  }
}

export const hasGroup = (a: Pick<Analysis, 'fields'>, group: Group): boolean => a.fields.some((f) => f.group === group)

/** 見出しに出す1行。「場所・日時・機種」のように、大事なものから並べる */
export function summarize(a: Pick<Analysis, 'fields' | 'removed'>): string {
  if (a.removed.length === 0) return '消す情報はありません'
  const found = ORDER.filter((g) => hasGroup(a, g)).map((g) => GROUP_LABEL[g])
  return found.length ? `${found.join('・')}が入っています` : '場所や日時は見つかりませんが、付加データが入っています'
}

/** 向きの番号を言葉にする */
export function describeOrientation(o: number): string {
  return ['', '', '左右を反転', '180度回転', '上下を反転', '左右を反転して回転', '右に90度回転', '左右を反転して回転', '左に90度回転'][o] ?? ''
}

const EXTENSIONS: Record<Format, readonly string[]> = { jpeg: ['jpg', 'jpeg', 'jpe', 'jfif'], png: ['png', 'apng'], webp: ['webp'] }

/** もとの名前に「_情報なし」を付ける。画像の拡張子が中身と違うときは、中身に合わせる */
export function outputName(name: string, format: Format): string {
  const { base, ext } = splitName(name)
  if (EXTENSIONS[format].includes(ext)) return `${base}_情報なし${name.slice(base.length)}`
  const wrong = Object.values(EXTENSIONS).some((list) => list.includes(ext))
  return `${wrong ? base : name}_情報なし.${EXTENSIONS[format][0]}`
}
