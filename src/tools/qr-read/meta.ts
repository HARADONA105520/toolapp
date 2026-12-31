import type { ToolMeta } from '../../core/types'

export default {
  id: 'qr-read',
  name: 'QRコードを読む',
  description: '画像かカメラでQRコードを読み、中身を文字で見せます。リンクは開く前に行き先を確かめられます。',
  category: 'make',
  keywords: ['二次元コード', '二次元バーコード', '読み取り', 'スキャン', 'カメラ', 'URL', 'リンク', '解析', 'scan', 'qrcode'],
  order: 20,
} satisfies ToolMeta
