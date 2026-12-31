import type { ToolMeta } from '../../core/types'

export default {
  id: 'color-contrast',
  name: '色の読みやすさを確かめる',
  description: '文字色と背景色のコントラスト比を計算し、WCAG の基準に届くかを示します。足りないときは近い色を挙げます。',
  category: 'make',
  keywords: ['コントラスト', '配色', 'アクセシビリティ', '文字色', '背景色', '見やすさ', 'contrast', 'wcag', 'AA', 'AAA', 'a11y', 'color'],
  order: 60,
} satisfies ToolMeta
