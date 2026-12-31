import type { ToolMeta } from '../../core/types'

export default {
  id: 'pdf-split',
  name: 'PDFを分ける',
  description: '必要なページだけを抜き出したり、1ページずつや決まったページ数ごとに分けたりします。',
  category: 'pdf',
  keywords: ['分割', '抜き出す', '抽出', '切り出し', 'バラバラ', 'ページ', 'split', 'extract'],
  order: 20,
} satisfies ToolMeta
