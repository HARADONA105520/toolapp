import type { ToolMeta } from '../../core/types'

export default {
  id: 'image-compress',
  name: '画像を軽くする',
  description: '写真の容量や大きさを減らし、JPEG・WebP・PNG に変えます。何枚でもまとめて処理できます。',
  category: 'image',
  keywords: ['圧縮', '縮小', 'リサイズ', '変換', '容量', 'compress', 'resize', 'webp', 'jpg', 'png'],
  order: 10,
} satisfies ToolMeta
