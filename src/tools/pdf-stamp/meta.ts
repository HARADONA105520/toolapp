import type { ToolMeta } from '../../core/types'

export default {
  id: 'pdf-stamp',
  name: 'PDFにページ番号や透かしを入れる',
  description: 'PDF の全ページに、ページ番号や「社外秘」などの透かし文字を書き込みます。',
  category: 'pdf',
  keywords: ['ノンブル', 'ウォーターマーク', 'スタンプ', '社外秘', 'コピー禁止', '番号', 'watermark', 'stamp', 'page number'],
  order: 60,
} satisfies ToolMeta
