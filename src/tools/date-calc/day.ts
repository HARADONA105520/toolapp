/**
 * 日付を「1970-01-01 から何日目か」の整数で扱う。
 * 時刻を持たず UTC だけで計算するので、時差や夏時間で1日ずれることがない。
 */
const MS = 86_400_000

export interface Ymd {
  y: number
  m: number
  d: number
}

/** 年月日 → 日の番号。m は1から。年は 100 以上を渡すこと */
export const toDay = (y: number, m: number, d: number): number => Date.UTC(y, m - 1, d) / MS

export function fromDay(day: number): Ymd {
  const t = new Date(day * MS)
  return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() }
}

/** 0 が日曜日。1970-01-01 は木曜日 */
export const weekday = (day: number): number => (((day + 4) % 7) + 7) % 7

export const daysInMonth = (y: number, m: number): number => new Date(Date.UTC(y, m, 0)).getUTCDate()
