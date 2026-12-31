import type { ToolMeta } from '../../core/types'

export default {
  id: 'password-make',
  name: 'パスワードを作る',
  description: '推測されにくいパスワードを、このブラウザの中で作ります。どこにも保存しません。',
  category: 'make',
  keywords: ['乱数', 'ランダム', '暗証番号', 'パスフレーズ', '合言葉', 'password', 'passphrase', '生成'],
  order: 30,
} satisfies ToolMeta
