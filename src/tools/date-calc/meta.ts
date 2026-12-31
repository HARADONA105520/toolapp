import type { ToolMeta } from '../../core/types'

export default {
  id: 'date-calc',
  name: '日付を計算する',
  description: '2つの日付の間の日数、何日後・何営業日後、和暦と西暦、年齢、日本の祝日を調べます。',
  category: 'make',
  keywords: ['日数', '営業日', '和暦', '西暦', '令和', '平成', '昭和', '年齢', '曜日', '祝日', '休日', 'カレンダー', '何日後', 'date', 'calendar', 'holiday'],
  order: 40,
} satisfies ToolMeta
