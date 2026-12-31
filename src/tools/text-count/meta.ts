import type { ToolMeta } from '../../core/types'

export default {
  id: 'text-count',
  name: '文字数を数える',
  description: '文字数・バイト数・原稿用紙の枚数・読む時間の目安を、書きながら確かめます。',
  category: 'text',
  keywords: ['カウント', '字数', '行数', 'バイト', '原稿用紙', '漢字', '割合', 'count', 'words', 'レポート'],
  order: 20,
} satisfies ToolMeta
