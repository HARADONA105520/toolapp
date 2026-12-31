import type { ToolMeta } from '../../core/types'

export default {
  id: 'pdf-organize',
  name: 'PDFのページを並べ替える',
  description: 'ページの縮小画像を見ながら、順番を変えたり、向きを直したり、いらないページを消したりします。',
  category: 'pdf',
  keywords: ['順番', '入れ替え', '回転', '向き', '削除', '消す', '整理', 'rotate', 'reorder', 'delete'],
  order: 30,
} satisfies ToolMeta
