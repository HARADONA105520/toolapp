import type { ToolMeta } from '../../core/types'

export default {
  id: 'image-palette',
  name: '画像から色を取り出す',
  description: '画像の主な色を 5〜10 色取り出し、割合と HEX・RGB を出します。押した点の色も取れます。',
  category: 'image',
  keywords: ['配色', 'カラー', 'パレット', 'スポイト', 'カラーコード', 'palette', 'color', 'hex', 'rgb', 'picker'],
  order: 60,
} satisfies ToolMeta
