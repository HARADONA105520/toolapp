import type { ToolMeta } from '../../core/types'

export default {
  id: 'json-format',
  name: 'JSONを整える',
  description: '字下げ・1行化・キーの並べ替え、誤りの場所の表示、CSV との変換をします。',
  category: 'table',
  keywords: ['整形', 'フォーマット', '検証', '圧縮', 'CSV', 'ツリー', '木', 'json', 'format', 'pretty', 'minify'],
  order: 40,
} satisfies ToolMeta
