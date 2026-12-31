import type { ToolMeta } from '../../core/types'

export default {
  id: 'image-exif',
  name: '写真の撮影情報を消す',
  description: '写真に入っている撮影日時・機種・場所などを見て、画質を変えずに取り除きます。JPEG・PNG・WebP をまとめて扱えます。',
  category: 'image',
  keywords: ['EXIF', 'GPS', '位置情報', '場所', 'メタデータ', '日時', 'カメラ', 'プライバシー', 'XMP', 'IPTC', 'metadata', '削除'],
  order: 40,
} satisfies ToolMeta
