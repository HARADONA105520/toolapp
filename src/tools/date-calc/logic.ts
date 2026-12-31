import { UserError } from '../../core/files'
import { daysInMonth, fromDay, toDay, weekday } from './day'
import { HOLIDAY_FIRST, HOLIDAY_LAST_YEAR, holidaysOf } from './holidays'

export { fromDay, toDay, weekday } from './day'
export { HOLIDAY_FIRST_YEAR, HOLIDAY_LAST_YEAR, holidaysOf } from './holidays'

/** 明治6年1月1日。この日から日本でも今と同じ暦（グレゴリオ暦）になった */
export const FIRST_DAY = toDay(1873, 1, 1)
export const LAST_DAY = toDay(9999, 12, 31)
const LAST_HOLIDAY = toDay(HOLIDAY_LAST_YEAR, 12, 31)

const RANGE = '1873年（明治6年）1月1日から9999年12月31日までの日付を扱います。'
const WEEKDAYS = '日月火水木金土'

function inRange(day: number): number {
  if (!(day >= FIRST_DAY && day <= LAST_DAY)) throw new UserError(RANGE)
  return day
}

/** 実在する日付かを確かめてから番号にする（2月30日などを断る） */
export function makeDay(y: number, m: number, d: number): number {
  if (m < 1 || m > 12) throw new UserError(`${m}月はありません。`)
  if (y < 1873 || y > 9999) throw new UserError(RANGE)
  if (d < 1 || d > daysInMonth(y, m)) throw new UserError(`${y}年${m}月${d}日はありません。`)
  return toDay(y, m, d)
}

/** 日付の入力欄の値（2027-01-15）を読む。空なら null */
export function parseIso(value: string): number | null {
  if (!value) return null
  const m = /^(\d{4,})-(\d{2})-(\d{2})$/.exec(value)
  if (!m) throw new UserError('日付として読めません。例: 2027-01-15')
  return makeDay(Number(m[1]), Number(m[2]), Number(m[3]))
}

export function toIso(day: number): string {
  const { y, m, d } = fromDay(day)
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
}

/** 使っている人の時計で今日にあたる日。ここだけは現地の年月日を読む */
export const today = (now = new Date()): number => toDay(now.getFullYear(), now.getMonth() + 1, now.getDate())

export const weekdayName = (day: number): string => `${WEEKDAYS[weekday(day)]}曜日`

export function formatDay(day: number): string {
  const { y, m, d } = fromDay(day)
  return `${y}年${m}月${d}日（${WEEKDAYS[weekday(day)]}）`
}

// ---- 和暦 ----

interface Era {
  name: string
  letter: string
  start: number
  /** 元年の西暦 */
  first: number
}
/** 新しい順。改元の当日は新しい元号に入れる */
const ERAS: readonly Era[] = [
  { name: '令和', letter: 'R', start: toDay(2019, 5, 1), first: 2019 },
  { name: '平成', letter: 'H', start: toDay(1989, 1, 8), first: 1989 },
  { name: '昭和', letter: 'S', start: toDay(1926, 12, 25), first: 1926 },
  { name: '大正', letter: 'T', start: toDay(1912, 7, 30), first: 1912 },
  { name: '明治', letter: 'M', start: toDay(1868, 1, 25), first: 1868 },
]
const eraYear = (era: Era, y: number): string => `${era.name}${y === era.first ? '元' : y - era.first + 1}年`
const eraOf = (day: number): Era => ERAS.find((e) => day >= e.start)!

/** 2027-01-15 → 「令和9年1月15日」 */
export function toWareki(day: number): string {
  const { y, m, d } = fromDay(inRange(day))
  return `${eraYear(eraOf(day), y)}${m}月${d}日`
}

/** その年に使われた元号をすべて返す。1989 → ['昭和64年', '平成元年'] */
export function warekiYears(y: number): string[] {
  const from = eraOf(toDay(y, 1, 1))
  const to = eraOf(toDay(y, 12, 31))
  return (from === to ? [from] : [from, to]).map((e) => eraYear(e, y))
}

export type Lookup = { kind: 'day'; day: number; note?: string } | { kind: 'year'; year: number; note?: string }

/**
 * 西暦・和暦のどちらでも、書かれた日付を読む。
 * 「2027-1-15」「20270115」「令和9年1月15日」「R9.1.15」「昭和50年」など。
 * 「平成35年3月1日」のように元号の期間の外でも、西暦に直したうえで note で知らせる。
 */
export function parseAny(input: string): Lookup {
  const text = input
    .normalize('NFKC')
    .replace(/\s+/g, '')
    .replace(/[(（].*?[)）]/g, '')
    .replace(/元年?/g, (s) => (s === '元年' ? '1年' : '1'))
    .replace(/[‐‑–—−ー]/g, '-')
    .toUpperCase()
  if (!text) throw new UserError('日付を入れてください。例: 令和9年1月15日、2027-01-15')
  const compact = /^(\d{4})(\d{2})(\d{2})$/.exec(text)
  if (compact) return { kind: 'day', day: makeDay(Number(compact[1]), Number(compact[2]), Number(compact[3])) }

  const m = /^(西暦|明治|大正|昭和|平成|令和|明|大|昭|平|令|[MTSHR])?(\d{1,4})(?:年?|(?:年|[-/.])(\d{1,2})(?:月|[-/.])(\d{1,2})日?)$/.exec(text)
  if (!m) throw new UserError('日付として読めません。例: 令和9年1月15日、R9.1.15、2027-01-15、昭和50年')
  const era = m[1] && m[1] !== '西暦' ? ERAS.find((e) => e.letter === m[1] || e.name.startsWith(m[1]!)) : undefined
  const n = Number(m[2])
  if (era && n < 1) throw new UserError(`${era.name}0年はありません。最初の年は元年（1年）です。`)
  const year = era ? era.first + n - 1 : n
  if (year < 1873) {
    throw new UserError(
      era ? '明治5年までは今と違う暦（旧暦）なので、月日をそのまま西暦に直せません。明治6年から後を入れてください。' : year < 100 ? '西暦は4けたで入れてください。例: 2027-01-15' : RANGE,
    )
  }
  if (year > 9999) throw new UserError(RANGE)

  if (!m[3]) {
    const names = warekiYears(year)
    const outside = era && !names.some((s) => s.startsWith(era.name))
    return { kind: 'year', year, note: outside ? `${era.name}${n}年という年は実際にはありません。${names.join('・')}にあたります。` : undefined }
  }
  const day = makeDay(year, Number(m[3]), Number(m[4]))
  if (!era || eraOf(day) === era) return { kind: 'day', day }
  const index = ERAS.indexOf(era)
  const next = ERAS[index - 1]
  // 大正と昭和は、改元の当日が前の元号でも呼ばれる（明治45年7月30日・大正15年12月25日）
  if (next && day === next.start && (era.name === '明治' || era.name === '大正')) {
    return { kind: 'day', day, note: `この日に${next.name}へ改元されました。${era.name}${n}年と${next.name}元年のどちらでも呼ばれる日です。` }
  }
  const why = day < era.start ? `${era.name}は${formatDay(era.start)}からです。` : `${era.name}は${formatDay(next!.start - (era.name === '明治' || era.name === '大正' ? 0 : 1))}までです。`
  return { kind: 'day', day, note: `${why}この日は${toWareki(day)}にあたります。` }
}

// ---- 祝日と営業日 ----

/** 祝日・休日の名前。無ければ undefined */
export const holidayName = (day: number): string | undefined => holidaysOf(fromDay(day).y).get(day)

export interface WorkRule {
  /** 土曜日を休みにするか（日曜日はいつも休み） */
  saturday: boolean
  /** 日本の祝日を休みにするか */
  holiday: boolean
  /** 12月29日〜1月3日を休みにするか */
  yearEnd: boolean
}

export function isWorkday(day: number, rule: WorkRule): boolean {
  const w = weekday(day)
  if (w === 0 || (rule.saturday && w === 6)) return false
  if (rule.yearEnd) {
    const { m, d } = fromDay(day)
    if ((m === 12 && d >= 29) || (m === 1 && d <= 3)) return false
  }
  return !(rule.holiday && holidayName(day) !== undefined)
}

export const WORKDAY_RANGE = `営業日は、祝日の決まりがある1948年7月20日から${HOLIDAY_LAST_YEAR}年までの範囲で数えます。`
const workRange = (day: number): boolean => day >= HOLIDAY_FIRST && day <= LAST_HOLIDAY

// ---- 足し引き ----

export type Unit = 'day' | 'week' | 'month' | 'year' | 'work'

/** n か月後の同じ日。その日が無い月では月の最後の日にする */
export function addMonths(day: number, n: number): { day: number; clamped: boolean } {
  const { y, m, d } = fromDay(day)
  const total = y * 12 + (m - 1) + n
  const ny = Math.floor(total / 12)
  const nm = total - ny * 12 + 1
  if (ny < 1873 || ny > 9999) throw new UserError(RANGE)
  const last = daysInMonth(ny, nm)
  return { day: toDay(ny, nm, Math.min(d, last)), clamped: d > last }
}

/** n が負なら前へ。営業日は、始まりの日を0日目として次の営業日を1と数える */
export function shift(day: number, n: number, unit: Unit, rule: WorkRule): { day: number; clamped: boolean } {
  if (!Number.isInteger(n)) throw new UserError('数は整数で入れてください。例: 30')
  if (unit === 'month' || unit === 'year') return addMonths(day, unit === 'year' ? n * 12 : n)
  if (unit !== 'work') return { day: inRange(day + n * (unit === 'week' ? 7 : 1)), clamped: false }
  if (!workRange(day)) throw new UserError(WORKDAY_RANGE)
  const step = n < 0 ? -1 : 1
  let at = day
  for (let left = Math.abs(n); left > 0; ) {
    at += step
    if (!workRange(at)) throw new UserError(WORKDAY_RANGE)
    if (isWorkday(at, rule)) left--
  }
  return { day: at, clamped: false }
}

export interface Span {
  /** 早い方・遅い方の日 */
  from: number
  to: number
  swapped: boolean
  days: number
  weeks: number
  restDays: number
  ymd: { years: number; months: number; days: number }
  /** 数えられる範囲の外なら null */
  workdays: number | null
}

/** 満の年・月・日。月は「同じ日まで来たら1か月」、同じ日が無ければ月末で1か月とする */
export function elapsed(from: number, to: number): { years: number; months: number; days: number } {
  const a = fromDay(from)
  const b = fromDay(to)
  let n = (b.y - a.y) * 12 + (b.m - a.m)
  const reach = (k: number): number => {
    const total = a.y * 12 + (a.m - 1) + k
    const y = Math.floor(total / 12)
    const m = total - y * 12 + 1
    return toDay(y, m, Math.min(a.d, daysInMonth(y, m)))
  }
  if (reach(n) > to) n--
  return { years: Math.floor(n / 12), months: n % 12, days: to - reach(n) }
}

/** 2つの日の間。both が false なら始まりの日を数えず、true なら両方の日を数える */
export function between(a: number, b: number, both: boolean, rule: WorkRule): Span {
  const from = Math.min(a, b)
  const to = Math.max(a, b)
  const days = to - from + (both ? 1 : 0)
  let workdays: number | null = null
  if (workRange(from) && workRange(to)) {
    workdays = 0
    for (let d = both ? from : from + 1; d <= to; d++) if (isWorkday(d, rule)) workdays++
  }
  return { from, to, swapped: a > b, days, weeks: Math.floor(days / 7), restDays: days % 7, ymd: elapsed(from, both ? to + 1 : to), workdays }
}

/** 0 の部分を省いて「1年2か月3日」にする。全部0なら「0日」 */
export function formatYmd(v: { years: number; months: number; days: number }): string {
  return `${v.years ? `${v.years}年` : ''}${v.months ? `${v.months}か月` : ''}${v.days ? `${v.days}日` : ''}` || '0日'
}

// ---- 年齢 ----

export interface Age {
  years: number
  months: number
  /** 数え年 */
  kazoe: number
  /** 生まれた日を0日目とした日数 */
  livedDays: number
  nextBirthday: number
  daysToNext: number
}

/** その年の誕生日。2月29日生まれは、平年では3月1日とする */
export function birthdayIn(birth: number, year: number): number {
  const { m, d } = fromDay(birth)
  return toDay(year, m, d) // 2月29日が無い年は Date.UTC が3月1日にする
}

export function ageOn(birth: number, on: number): Age {
  if (on < birth) throw new UserError('生まれた日より前の日付です。日付を確かめてください。')
  const y = fromDay(on).y
  const reached = birthdayIn(birth, y) <= on
  const last = birthdayIn(birth, reached ? y : y - 1)
  const nextBirthday = birthdayIn(birth, reached ? y + 1 : y)
  return { years: fromDay(last).y - fromDay(birth).y, months: elapsed(last, on).months, kazoe: y - fromDay(birth).y + 1, livedDays: on - birth, nextBirthday, daysToNext: nextBirthday - on }
}
