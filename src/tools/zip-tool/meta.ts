import type { ToolMeta } from '../../core/types'

export default {
  id: 'zip-tool',
  name: 'ZIPを作る・ほどく',
  description: 'ファイルやフォルダを1つの ZIP にまとめたり、ZIP の中身を見て取り出したりします。Windows で作られた日本語の名前も読めます。',
  category: 'make',
  keywords: ['圧縮', '解凍', '展開', '文字化け', 'アーカイブ', 'フォルダ', 'zip', 'unzip', 'archive'],
  order: 80,
} satisfies ToolMeta
