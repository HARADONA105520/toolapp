import type { ToolMeta } from '../../core/types'

export default {
  id: 'text-diff',
  name: '2つの文章を比べる',
  description: '直す前と直した後を並べて、変わったところに印を付けます。',
  category: 'text',
  keywords: ['差分', '比較', '違い', 'diff', '校正'],
  order: 10,
} satisfies ToolMeta
