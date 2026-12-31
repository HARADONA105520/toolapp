import type { ToolMeta } from '../../core/types'

export default {
  id: 'image-crop',
  name: '画像を切り抜く',
  description: '写真の要る所だけを四角く残します。縦横比の固定、回転、左右反転もできます。',
  category: 'image',
  keywords: ['トリミング', 'クロップ', '回転', '反転', '証明写真', '正方形', '縦横比', 'crop', 'trim', 'rotate', 'flip'],
  order: 20,
} satisfies ToolMeta
