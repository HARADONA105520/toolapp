import type { ToolMeta } from '../../core/types'

export default {
  id: 'unit-convert',
  name: '単位を換える',
  description: '長さ・面積・重さ・体積・温度などを、坪・畳・合・尺も含めたほかの単位にまとめて直します。',
  category: 'make',
  keywords: ['換算', '変換', '坪', '畳', '合', '升', '貫', '尺', '寸', 'インチ', 'ポンド', 'マイル', '摂氏', '華氏', 'カロリー', 'バイト', '気圧', 'convert', 'unit'],
  order: 50,
} satisfies ToolMeta
