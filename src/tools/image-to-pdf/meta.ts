import type { ToolMeta } from '../../core/types'

export default {
  id: 'image-to-pdf',
  name: '画像をPDFにする',
  description: '写真やスキャンした画像を好きな順に並べて、1つの PDF にします。',
  category: 'pdf',
  keywords: ['変換', '写真', 'スキャン', 'まとめる', 'jpg', 'jpeg', 'png', 'webp', 'convert'],
  order: 50,
} satisfies ToolMeta
