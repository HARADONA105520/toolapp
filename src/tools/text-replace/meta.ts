import type { ToolMeta } from '../../core/types'

export default {
  id: 'text-replace',
  name: 'まとめて置き換える',
  description: '複数の置き換えを上から順にかけて、変わったところに印を付けます。正規表現も使えます。',
  category: 'text',
  keywords: ['置換', '検索', '正規表現', '一括', '空行', '伏せる', '電話番号', '日付', 'regex', 'replace'],
  order: 40,
} satisfies ToolMeta
