import type { ToolMeta } from '../../core/types'

export default {
  id: 'text-convert',
  name: '文字の種類をそろえる',
  description: '全角と半角、ひらがなとカタカナ、改行、行の並びなどをまとめて直します。',
  category: 'text',
  keywords: ['全角', '半角', 'カタカナ', 'ひらがな', '大文字', '小文字', '改行', '削除', '並べ替え', '重複', '行番号', '空行', 'PDF', '変換', 'convert', 'sort'],
  order: 30,
} satisfies ToolMeta
