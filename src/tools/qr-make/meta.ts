import type { ToolMeta } from '../../core/types'

export default {
  id: 'qr-make',
  name: 'QRコードを作る',
  description: '文字やURL、Wi-Fiの設定、メール、連絡先をQRコードにして、PNGかSVGで保存します。',
  category: 'make',
  keywords: ['二次元コード', '二次元バーコード', 'URL', 'リンク', 'Wi-Fi', 'ワイファイ', '無線', '名刺', '連絡先', 'vCard', 'メール', 'svg', 'png', 'qrcode'],
  order: 10,
} satisfies ToolMeta
