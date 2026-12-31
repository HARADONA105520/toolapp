import type { ToolMeta } from '../../core/types'

export default {
  id: 'pdf-to-image',
  name: 'PDFを画像にする',
  description: 'PDF のページを1枚ずつ PNG か JPEG の画像にします。',
  category: 'pdf',
  keywords: ['変換', '画像化', '写真', 'png', 'jpg', 'jpeg', 'convert', 'dpi', '解像度'],
  order: 40,
} satisfies ToolMeta
