import type { ToolMeta } from '../../core/types'

export default {
  id: 'csv-summary',
  name: 'CSVを集計する',
  description: '行と列の見出しを選んで、件数・合計・平均などの集計表と棒グラフを作ります。',
  category: 'table',
  keywords: ['ピボット', 'クロス集計', '合計', '平均', '件数', '最大', '最小', 'グラフ', 'pivot', 'Excel', 'エクセル'],
  order: 20,
} satisfies ToolMeta
