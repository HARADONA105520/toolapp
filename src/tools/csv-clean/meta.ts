import type { ToolMeta } from '../../core/types'

export default {
  id: 'csv-clean',
  name: 'CSVを整える',
  description: '文字コードを変え、空白・空行・重複を取り、列を選んで並べ替えます。',
  category: 'table',
  keywords: ['文字化け', '文字コード', 'Shift_JIS', 'SJIS', 'UTF-8', 'BOM', '変換', '重複', '空行', '列', '並べ替え', 'Excel', 'エクセル', 'TSV'],
  order: 10,
} satisfies ToolMeta
