import type { ToolMeta } from '../../core/types'

export default {
  id: 'file-hash',
  name: 'ファイルが同じか確かめる',
  description: '配布元に書かれた SHA-256 などの値と比べたり、2つのファイルの中身が同じかを調べたりします。',
  category: 'make',
  keywords: ['ハッシュ', 'チェックサム', 'SHA-256', 'SHA-1', 'SHA-512', 'MD5', 'hash', 'checksum', '改ざん', '比較', '一致', '検証'],
  order: 70,
} satisfies ToolMeta
