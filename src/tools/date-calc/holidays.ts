/**
 * 日本の祝日・休日を「国民の祝日に関する法律」の決まりから求める。
 * 春分の日・秋分の日は近似式で出す（実際の日付は前の年の2月に官報で決まる）。
 */
import { toDay, weekday } from './day'

export const HOLIDAY_FIRST = toDay(1948, 7, 20) // 法律が始まった日
export const HOLIDAY_FIRST_YEAR = 1948
export const HOLIDAY_LAST_YEAR = 2099

const SUBSTITUTE_FROM = toDay(1973, 4, 12) // 振替休日の決まりができた日
const BETWEEN_FROM = toDay(1985, 12, 27) // 祝日に挟まれた日を休みにする決まりができた日

/** その月の n 回目の月曜日 */
function nthMonday(year: number, month: number, n: number): number {
  const first = toDay(year, month, 1)
  return first + ((8 - weekday(first)) % 7) + (n - 1) * 7
}

/** 春分・秋分の日にち。係数は 1979 年までと 1980 年からで違う（1900〜2099 年用） */
export function equinoxDate(year: number, season: 'spring' | 'autumn'): number {
  const old = year < 1980
  const base = season === 'spring' ? (old ? 20.8357 : 20.8431) : old ? 23.2588 : 23.2488
  return Math.floor(base + 0.242194 * (year - 1980) - Math.trunc((year - (old ? 1983 : 1980)) / 4))
}

/** 法律や特別法で名前の決まっている祝日 */
function namedHolidays(y: number): Map<number, string> {
  const out = new Map<number, string>()
  const add = (month: number, date: number, name: string) => out.set(toDay(y, month, date), name)
  const monday = (month: number, n: number, name: string) => out.set(nthMonday(y, month, n), name)

  if (y >= 1949) {
    add(1, 1, '元日')
    if (y < 2000) add(1, 15, '成人の日')
    else monday(1, 2, '成人の日')
    if (y >= 1967) add(2, 11, '建国記念の日')
    if (y >= 2020) add(2, 23, '天皇誕生日')
    add(3, equinoxDate(y, 'spring'), '春分の日')
    add(4, 29, y < 1989 ? '天皇誕生日' : y < 2007 ? 'みどりの日' : '昭和の日')
    add(5, 3, '憲法記念日')
    if (y >= 2007) add(5, 4, 'みどりの日')
    add(5, 5, 'こどもの日')
  }

  // 2020 年と 2021 年は東京オリンピックの特別法で3つの祝日が動いた
  if (y === 2020) {
    add(7, 23, '海の日')
    add(7, 24, 'スポーツの日')
    add(8, 10, '山の日')
  } else if (y === 2021) {
    add(7, 22, '海の日')
    add(7, 23, 'スポーツの日')
    add(8, 8, '山の日')
  } else {
    if (y >= 2003) monday(7, 3, '海の日')
    else if (y >= 1996) add(7, 20, '海の日')
    if (y >= 2016) add(8, 11, '山の日')
    if (y >= 2000) monday(10, 2, y >= 2022 ? 'スポーツの日' : '体育の日')
    else if (y >= 1966) add(10, 10, '体育の日')
  }

  if (y >= 2003) monday(9, 3, '敬老の日')
  else if (y >= 1966) add(9, 15, '敬老の日')
  add(9, equinoxDate(y, 'autumn'), '秋分の日')
  add(11, 3, '文化の日')
  add(11, 23, '勤労感謝の日')
  if (y >= 1989 && y <= 2018) add(12, 23, '天皇誕生日')

  if (y === 1959) add(4, 10, '皇太子明仁親王の結婚の儀')
  if (y === 1989) add(2, 24, '昭和天皇の大喪の礼')
  if (y === 1990) add(11, 12, '即位礼正殿の儀')
  if (y === 1993) add(6, 9, '皇太子徳仁親王の結婚の儀')
  if (y === 2019) {
    add(5, 1, '天皇の即位の日')
    add(10, 22, '即位礼正殿の儀の行われる日')
  }
  return out
}

const cache = new Map<number, ReadonlyMap<number, string>>()

/** その年の祝日と休日。日付順。決まりの無い年は空を返す */
export function holidaysOf(year: number): ReadonlyMap<number, string> {
  const hit = cache.get(year)
  if (hit) return hit
  if (!Number.isInteger(year) || year < HOLIDAY_FIRST_YEAR || year > HOLIDAY_LAST_YEAR) return new Map()
  const named = namedHolidays(year)
  const all = new Map(named)
  for (const day of named.keys()) {
    if (weekday(day) !== 0 || day < SUBSTITUTE_FROM) continue
    // 2007 年からは、翌日も祝日なら、その次の祝日でない日まで送る
    let next = day + 1
    if (year >= 2007) while (named.has(next)) next++
    if (!named.has(next)) all.set(next, '振替休日')
  }
  for (const day of named.keys()) {
    const middle = day + 1
    if (middle < BETWEEN_FROM || all.has(middle) || !named.has(day + 2)) continue
    if (year < 2007 && weekday(middle) === 0) continue // 2006 年までは日曜を除いていた
    all.set(middle, '国民の休日')
  }
  const sorted = new Map([...all].sort((a, b) => a[0] - b[0]))
  cache.set(year, sorted)
  return sorted
}
