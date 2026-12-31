import type { ToolMeta } from '../../core/types'

export default {
  id: 'markdown-view',
  name: 'Markdownを読みやすくする',
  description: 'Markdown の文章を整えて表示し、1つの HTML ファイルとして保存したり印刷したりします。',
  category: 'text',
  keywords: ['マークダウン', 'md', 'markdown', 'html', '変換', '表示', '印刷', 'プレビュー', 'README'],
  order: 50,
} satisfies ToolMeta
