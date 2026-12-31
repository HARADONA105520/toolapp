import type { ToolMeta } from '../../core/types'

export default {
  id: 'csv-join',
  name: '2つの表を突き合わせる',
  description: '2つの CSV を番号などで照らし合わせ、片方だけの行と値の違いを探します。右の表の列を左に足すこともできます。',
  category: 'table',
  keywords: ['照合', '突合', '比較', '結合', 'VLOOKUP', 'XLOOKUP', 'join', '差分', 'CSV', 'Excel', 'エクセル'],
  order: 30,
} satisfies ToolMeta
