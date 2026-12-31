import type { ToolMeta } from '../../core/types'

export default {
  id: 'image-redact',
  name: '画像の一部を隠す',
  description: '名前や番号、顔などを四角で囲み、黒塗り・モザイク・ぼかしで隠した画像を保存します。',
  category: 'image',
  keywords: ['黒塗り', '塗りつぶし', 'モザイク', 'ぼかし', 'マスク', '個人情報', '目隠し', 'スクリーンショット', 'redact', 'mosaic', 'blur', 'mask'],
  order: 30,
} satisfies ToolMeta
