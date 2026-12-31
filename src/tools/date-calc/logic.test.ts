import { afterEach, describe, expect, it } from 'vitest'
import { equinoxDate } from './holidays'
import {
  addMonths, ageOn, between, formatDay, formatYmd, fromDay, holidayName, holidaysOf, isWorkday, makeDay, parseAny, parseIso, shift, toDay, today, toIso, toWareki, warekiYears, type WorkRule,
} from './logic'

const RULE: WorkRule = { saturday: true, holiday: true, yearEnd: false }
const iso = (s: string): number => parseIso(s)!

/** 公表されている祝日・休日を、計算とは別に手で書き起こしたもの。「月/日 名前」 */
const EXPECTED: Record<number, string> = {
  2019: '1/1 元日,1/14 成人の日,2/11 建国記念の日,3/21 春分の日,4/29 昭和の日,4/30 国民の休日,5/1 天皇の即位の日,5/2 国民の休日,5/3 憲法記念日,5/4 みどりの日,5/5 こどもの日,5/6 振替休日,7/15 海の日,8/11 山の日,8/12 振替休日,9/16 敬老の日,9/23 秋分の日,10/14 体育の日,10/22 即位礼正殿の儀の行われる日,11/3 文化の日,11/4 振替休日,11/23 勤労感謝の日',
  2020: '1/1 元日,1/13 成人の日,2/11 建国記念の日,2/23 天皇誕生日,2/24 振替休日,3/20 春分の日,4/29 昭和の日,5/3 憲法記念日,5/4 みどりの日,5/5 こどもの日,5/6 振替休日,7/23 海の日,7/24 スポーツの日,8/10 山の日,9/21 敬老の日,9/22 秋分の日,11/3 文化の日,11/23 勤労感謝の日',
  2021: '1/1 元日,1/11 成人の日,2/11 建国記念の日,2/23 天皇誕生日,3/20 春分の日,4/29 昭和の日,5/3 憲法記念日,5/4 みどりの日,5/5 こどもの日,7/22 海の日,7/23 スポーツの日,8/8 山の日,8/9 振替休日,9/20 敬老の日,9/23 秋分の日,11/3 文化の日,11/23 勤労感謝の日',
  2022: '1/1 元日,1/10 成人の日,2/11 建国記念の日,2/23 天皇誕生日,3/21 春分の日,4/29 昭和の日,5/3 憲法記念日,5/4 みどりの日,5/5 こどもの日,7/18 海の日,8/11 山の日,9/19 敬老の日,9/23 秋分の日,10/10 スポーツの日,11/3 文化の日,11/23 勤労感謝の日',
  2023: '1/1 元日,1/2 振替休日,1/9 成人の日,2/11 建国記念の日,2/23 天皇誕生日,3/21 春分の日,4/29 昭和の日,5/3 憲法記念日,5/4 みどりの日,5/5 こどもの日,7/17 海の日,8/11 山の日,9/18 敬老の日,9/23 秋分の日,10/9 スポーツの日,11/3 文化の日,11/23 勤労感謝の日',
  2024: '1/1 元日,1/8 成人の日,2/11 建国記念の日,2/12 振替休日,2/23 天皇誕生日,3/20 春分の日,4/29 昭和の日,5/3 憲法記念日,5/4 みどりの日,5/5 こどもの日,5/6 振替休日,7/15 海の日,8/11 山の日,8/12 振替休日,9/16 敬老の日,9/22 秋分の日,9/23 振替休日,10/14 スポーツの日,11/3 文化の日,11/4 振替休日,11/23 勤労感謝の日',
  2025: '1/1 元日,1/13 成人の日,2/11 建国記念の日,2/23 天皇誕生日,2/24 振替休日,3/20 春分の日,4/29 昭和の日,5/3 憲法記念日,5/4 みどりの日,5/5 こどもの日,5/6 振替休日,7/21 海の日,8/11 山の日,9/15 敬老の日,9/23 秋分の日,10/13 スポーツの日,11/3 文化の日,11/23 勤労感謝の日,11/24 振替休日',
  2026: '1/1 元日,1/12 成人の日,2/11 建国記念の日,2/23 天皇誕生日,3/20 春分の日,4/29 昭和の日,5/3 憲法記念日,5/4 みどりの日,5/5 こどもの日,5/6 振替休日,7/20 海の日,8/11 山の日,9/21 敬老の日,9/22 国民の休日,9/23 秋分の日,10/12 スポーツの日,11/3 文化の日,11/23 勤労感謝の日',
  2027: '1/1 元日,1/11 成人の日,2/11 建国記念の日,2/23 天皇誕生日,3/21 春分の日,3/22 振替休日,4/29 昭和の日,5/3 憲法記念日,5/4 みどりの日,5/5 こどもの日,7/19 海の日,8/11 山の日,9/20 敬老の日,9/23 秋分の日,10/11 スポーツの日,11/3 文化の日,11/23 勤労感謝の日',
}

/**
 * 太陽の位置から求めた春分・秋分の日（日本時間）。近似式とは別の計算で確かめるためのもの。
 * Meeus "Astronomical Algorithms" 第27章。誤差は1分ほど。
 */
const TERMS = [
  485, 324.96, 1934.136, 203, 337.23, 32964.467, 199, 342.08, 20.186, 182, 27.85, 445267.112, 156, 73.14, 45036.886, 136, 171.52, 22518.443, 77, 222.54, 65928.934, 74, 296.72, 3034.906, 70, 243.58,
  9037.513, 58, 119.81, 33718.147, 52, 297.17, 150.678, 50, 21.02, 2281.226, 45, 247.54, 29929.562, 44, 325.15, 31555.956, 29, 60.93, 4443.417, 18, 155.12, 67555.328, 17, 288.79, 4562.452, 16, 198.04,
  62894.029, 14, 199.76, 31436.921, 12, 95.39, 14577.848, 12, 287.11, 31931.756, 12, 320.81, 34777.259, 9, 227.73, 1222.114, 8, 15.45, 16859.074,
]
function astronomical(year: number, season: 'spring' | 'autumn'): number {
  const Y = (year - 2000) / 1000
  const c = season === 'spring' ? [2451623.80984, 365242.37404, 0.05169, -0.00411, -0.00057] : [2451810.21715, 365242.01767, -0.11575, 0.00337, 0.00078]
  const jde0 = c.reduce((sum, v, i) => sum + v * Y ** i, 0)
  const T = (jde0 - 2451545) / 36525
  const rad = (deg: number) => (deg * Math.PI) / 180
  const W = rad(35999.373 * T - 2.47)
  let S = 0
  for (let i = 0; i < TERMS.length; i += 3) S += TERMS[i]! * Math.cos(rad(TERMS[i + 1]! + TERMS[i + 2]! * T))
  const jde = jde0 + (0.00001 * S) / (1 + 0.0334 * Math.cos(W) + 0.0007 * Math.cos(2 * W))
  return new Date((jde - 2440587.5) * 86_400_000 - 65_000 + 9 * 3_600_000).getUTCDate()
}

describe('祝日', () => {
  it.each(Object.entries(EXPECTED))('%s 年の全部が一覧と同じ', (year, text) => {
    const got = [...holidaysOf(Number(year))].map(([d, name]) => `${fromDay(d).m}/${fromDay(d).d} ${name}`)
    expect(got).toEqual(text.split(','))
  })

  it('春分・秋分の近似式が、太陽の位置からの計算と 1948〜2099 年で合う', () => {
    const wrong: string[] = []
    for (let y = 1948; y <= 2099; y++) {
      for (const s of ['spring', 'autumn'] as const) if (equinoxDate(y, s) !== astronomical(y, s)) wrong.push(`${y} ${s}`)
    }
    expect(wrong).toEqual([])
  })

  it('昔の決まり', () => {
    const name = (s: string) => holidayName(iso(s))
    expect([...holidaysOf(1948)].map(([d]) => toIso(d))).toEqual(['1948-09-23', '1948-11-03', '1948-11-23'])
    expect(name('1949-01-15')).toBe('成人の日')
    expect(name('1959-04-10')).toContain('結婚の儀')
    expect(name('1966-02-11')).toBeUndefined()
    expect(name('1967-02-11')).toBe('建国記念の日')
    expect(name('1973-02-12')).toBeUndefined() // 振替休日の決まりができる前
    expect(name('1973-04-30')).toBe('振替休日') // 最初の振替休日
    expect(name('1986-05-04')).toBeUndefined() // 日曜は国民の休日にしない
    expect(name('1987-05-04')).toBe('振替休日')
    expect(name('1988-05-04')).toBe('国民の休日') // 最初の国民の休日
    expect(name('1989-02-24')).toBe('昭和天皇の大喪の礼')
    expect(name('1990-11-12')).toBe('即位礼正殿の儀')
    expect(name('1993-06-09')).toContain('結婚の儀')
    expect(name('1988-12-23')).toBeUndefined()
    expect(name('1989-12-23')).toBe('天皇誕生日')
    expect(name('1999-10-10')).toBe('体育の日')
    expect(name('2000-10-09')).toBe('体育の日')
    expect(name('2002-07-20')).toBe('海の日')
    expect(name('2003-07-21')).toBe('海の日')
    expect(name('2006-04-29')).toBe('みどりの日')
    expect(name('2008-05-06')).toBe('振替休日') // 5月4日が日曜。連なる祝日の後ろへ送る
    expect(name('2009-05-06')).toBe('振替休日')
    expect(name('2009-09-22')).toBe('国民の休日')
    expect(name('2015-09-22')).toBe('国民の休日')
    expect(name('2032-09-21')).toBe('国民の休日')
    expect(name('2019-12-23')).toBeUndefined()
  })
  it('範囲の外の年は空', () => {
    expect([1947, 2100, 2000.5, NaN].map((y) => holidaysOf(y).size)).toEqual([0, 0, 0, 0])
  })
})

describe('日付の読み取り', () => {
  it('実在しない日を断る', () => {
    expect(() => parseIso('2027-02-29')).toThrow('2027年2月29日はありません')
    expect(iso('2028-02-29')).toBe(toDay(2028, 2, 29))
    expect(() => makeDay(1900, 2, 29)).toThrow() // 100で割れて400で割れない年は平年
    expect(makeDay(2000, 2, 29)).toBeGreaterThan(0)
    expect(() => makeDay(2027, 13, 1)).toThrow('13月はありません')
    expect(() => makeDay(1872, 12, 31)).toThrow('1873年')
    expect(() => parseIso('10000-01-01')).toThrow()
    expect(() => parseIso('abc')).toThrow('読めません')
    expect(parseIso('')).toBeNull()
  })
  it.each(['令和9年1月15日', 'R9.1.15', 'r9/1/15', '令9-1-15', '2027-01-15', '2027/1/15', '20270115', '２０２７年１月１５日', '西暦2027年1月15日', ' 令和 9年 1月15日（金） '])('%s', (text) => {
    expect(parseAny(text)).toEqual({ kind: 'day', day: toDay(2027, 1, 15) })
  })
  it('年だけ', () => {
    expect(parseAny('昭和50年')).toEqual({ kind: 'year', year: 1975, note: undefined })
    expect(parseAny('令和元年')).toMatchObject({ kind: 'year', year: 2019 })
    expect(parseAny('平成35年')).toMatchObject({ year: 2023, note: expect.stringContaining('令和5年') })
    expect(warekiYears(1989)).toEqual(['昭和64年', '平成元年'])
    expect(warekiYears(2027)).toEqual(['令和9年'])
  })
  it.each(['', 'あ', '1/15/2027', '20271-15', '27-1-15', '令和0年1月1日', '令和9年2月30日', '明治5年12月2日', '1872-12-31', '2027-1', '20271301', '令和9年1月'])('読めない: %s', (text) => {
    expect(() => parseAny(text)).toThrow()
  })
})

describe('和暦', () => {
  it('改元の境目', () => {
    const cases: [string, string][] = [
      ['1873-01-01', '明治6年1月1日'],
      ['1912-07-29', '明治45年7月29日'],
      ['1912-07-30', '大正元年7月30日'],
      ['1926-12-24', '大正15年12月24日'],
      ['1926-12-25', '昭和元年12月25日'],
      ['1989-01-07', '昭和64年1月7日'],
      ['1989-01-08', '平成元年1月8日'],
      ['2019-04-30', '平成31年4月30日'],
      ['2019-05-01', '令和元年5月1日'],
      ['2027-01-01', '令和9年1月1日'],
    ]
    for (const [seireki, wareki] of cases) {
      expect(toWareki(iso(seireki))).toBe(wareki)
      expect(parseAny(wareki)).toEqual({ kind: 'day', day: iso(seireki) })
    }
  })
  it('元号の期間の外は、西暦に直したうえで知らせる', () => {
    expect(parseAny('平成35年3月1日')).toMatchObject({ day: iso('2023-03-01'), note: expect.stringMatching(/2019年4月30日.*までです.*令和5年3月1日/) })
    expect(parseAny('昭和64年1月8日')).toMatchObject({ day: iso('1989-01-08'), note: expect.stringMatching(/1989年1月7日.*平成元年1月8日/) })
    expect(parseAny('令和元年4月30日')).toMatchObject({ day: iso('2019-04-30'), note: expect.stringMatching(/からです.*平成31年4月30日/) })
    expect(parseAny('明治45年7月30日').note).toContain('どちらでも')
    expect(parseAny('大正15年12月25日').note).toContain('どちらでも')
    expect(parseAny('大正15年12月26日').note).toMatch(/1926年12月25日.*までです/)
  })
  it('1873〜2100 年の毎日を和暦にして戻すと同じ日になる', () => {
    for (let d = toDay(1873, 1, 1); d <= toDay(2100, 1, 1); d++) {
      const r = parseAny(toWareki(d))
      if (r.kind !== 'day' || r.day !== d || r.note) throw new Error(toWareki(d))
    }
  })
})

describe('間の日数', () => {
  it('両端の切り替え', () => {
    const a = iso('2027-01-01')
    const b = iso('2027-01-31')
    expect(between(a, b, false, RULE)).toMatchObject({ days: 30, weeks: 4, restDays: 2, ymd: { years: 0, months: 0, days: 30 }, swapped: false })
    expect(between(a, b, true, RULE)).toMatchObject({ days: 31, ymd: { years: 0, months: 1, days: 0 } })
    expect(between(b, a, false, RULE)).toMatchObject({ days: 30, swapped: true })
    expect(between(a, a, false, RULE).days).toBe(0)
    expect(between(a, a, true, RULE).days).toBe(1)
  })
  it('うるう年と月末', () => {
    expect(between(iso('2028-02-28'), iso('2028-03-01'), false, RULE).days).toBe(2)
    expect(between(iso('2027-02-28'), iso('2027-03-01'), false, RULE).days).toBe(1)
    expect(between(iso('2027-01-31'), iso('2027-02-28'), false, RULE).ymd).toEqual({ years: 0, months: 1, days: 0 })
    expect(between(iso('2027-01-31'), iso('2027-03-01'), false, RULE).ymd).toEqual({ years: 0, months: 1, days: 1 })
    expect(between(iso('2024-02-29'), iso('2027-02-28'), false, RULE).ymd).toEqual({ years: 3, months: 0, days: 0 })
    expect(between(iso('2026-12-31'), iso('2027-01-01'), false, RULE).ymd).toEqual({ years: 0, months: 0, days: 1 })
    expect(formatYmd({ years: 1, months: 0, days: 3 })).toBe('1年3日')
    expect(formatYmd({ years: 0, months: 0, days: 0 })).toBe('0日')
  })
  it('営業日', () => {
    // 2027年5月: 3〜5日が祝日。7日は金曜
    expect(between(iso('2027-04-30'), iso('2027-05-07'), false, RULE).workdays).toBe(2)
    expect(between(iso('2027-04-30'), iso('2027-05-07'), true, RULE).workdays).toBe(3)
    expect(between(iso('2027-04-30'), iso('2027-05-07'), false, { ...RULE, holiday: false }).workdays).toBe(5)
    expect(between(iso('2027-04-30'), iso('2027-05-07'), false, { ...RULE, saturday: false }).workdays).toBe(3)
    expect(between(iso('1948-07-19'), iso('1949-01-01'), false, RULE).workdays).toBeNull()
    expect(between(iso('2099-12-01'), iso('2100-01-01'), false, RULE).workdays).toBeNull()
  })
})

describe('何日後', () => {
  it('日・週・月・年', () => {
    const s = (from: string, n: number, unit: 'day' | 'week' | 'month' | 'year' | 'work') => toIso(shift(iso(from), n, unit, RULE).day)
    expect(s('2027-12-31', 1, 'day')).toBe('2028-01-01')
    expect(s('2027-01-01', -1, 'day')).toBe('2026-12-31')
    expect(s('2027-01-01', 2, 'week')).toBe('2027-01-15')
    expect(s('2027-01-31', 1, 'month')).toBe('2027-02-28')
    expect(s('2028-01-31', 1, 'month')).toBe('2028-02-29')
    expect(s('2027-03-31', -1, 'month')).toBe('2027-02-28')
    expect(s('2027-01-15', -1, 'month')).toBe('2026-12-15')
    expect(s('2027-12-15', 1, 'month')).toBe('2028-01-15')
    expect(s('2024-02-29', 1, 'year')).toBe('2025-02-28')
    expect(s('2027-04-30', 1, 'work')).toBe('2027-05-06')
    expect(s('2027-05-06', -1, 'work')).toBe('2027-04-30')
    expect(s('2027-05-01', 0, 'work')).toBe('2027-05-01')
    expect(addMonths(iso('2027-01-31'), 1).clamped).toBe(true)
    expect(addMonths(iso('2027-01-31'), 2).clamped).toBe(false)
  })
  it('営業日の間と足し引きが食い違わない', () => {
    const from = iso('2026-12-28')
    for (let n = 1; n <= 300; n++) expect(between(from, shift(from, n, 'work', RULE).day, false, RULE).workdays).toBe(n)
  })
  it('年末年始の休み', () => {
    const rule = { ...RULE, yearEnd: true }
    expect(isWorkday(iso('2026-12-28'), rule)).toBe(true)
    expect(isWorkday(iso('2026-12-29'), rule)).toBe(false)
    expect(isWorkday(iso('2025-01-03'), rule)).toBe(false)
    expect(isWorkday(iso('2027-01-04'), rule)).toBe(true)
    expect(toIso(shift(iso('2026-12-28'), 1, 'work', rule).day)).toBe('2027-01-04')
  })
  it('範囲の外・整数でない数', () => {
    for (const [d, n, u] of [['9999-12-31', 1, 'day'], ['1873-01-01', -1, 'day'], ['2027-01-01', 1e9, 'month'], ['2099-12-31', 1, 'work'], ['1900-01-01', 1, 'work'], ['2027-01-01', 1.5, 'day'], ['2027-01-01', NaN, 'day']] as const) {
      expect(() => shift(iso(d), n, u, RULE)).toThrow()
    }
    // 整数だが大きすぎる数に「整数で入れてください」とは言わない
    for (const u of ['day', 'week', 'month', 'year', 'work'] as const) expect(() => shift(iso('2027-01-01'), 1e20, u, RULE)).toThrow(/範囲|扱います/)
  })
})

describe('年齢', () => {
  it('誕生日の前日と当日', () => {
    const b = iso('1990-05-10')
    expect(ageOn(b, iso('2027-05-09'))).toMatchObject({ years: 36, months: 11, kazoe: 38, daysToNext: 1 })
    expect(ageOn(b, iso('2027-05-10'))).toMatchObject({ years: 37, months: 0, daysToNext: 366 }) // 2028年2月29日をまたぐ
    expect(ageOn(b, b)).toMatchObject({ years: 0, months: 0, kazoe: 1, livedDays: 0 })
    expect(() => ageOn(b, b - 1)).toThrow('生まれた日より前')
  })
  it('2月29日生まれは、平年では3月1日に1歳加わる', () => {
    const b = iso('2000-02-29')
    expect(ageOn(b, iso('2027-02-28'))).toMatchObject({ years: 26, daysToNext: 1, nextBirthday: iso('2027-03-01') })
    expect(ageOn(b, iso('2027-03-01')).years).toBe(27)
    expect(ageOn(b, iso('2028-02-28')).years).toBe(27)
    expect(ageOn(b, iso('2028-02-29')).years).toBe(28)
    expect(ageOn(b, iso('2027-12-31')).nextBirthday).toBe(iso('2028-02-29'))
  })
})

describe('時差', () => {
  const original = process.env.TZ
  afterEach(() => {
    if (original === undefined) delete process.env.TZ
    else process.env.TZ = original
  })
  it.each(['Asia/Tokyo', 'America/New_York', 'Pacific/Apia', 'America/Sao_Paulo', 'UTC'])('%s でも同じ答え', (tz) => {
    process.env.TZ = tz
    // 夏時間の切り替え（米国 2027-03-14）と、サモアで無くなった日（2011-12-30）をまたぐ
    expect(between(iso('2027-03-13'), iso('2027-03-15'), false, RULE).days).toBe(2)
    expect(between(iso('2011-12-29'), iso('2011-12-31'), false, RULE).days).toBe(2)
    expect(formatDay(iso('2027-01-01'))).toBe('2027年1月1日（金）')
    expect(toIso(today(new Date(2027, 0, 1, 0, 0)))).toBe('2027-01-01')
    expect(toIso(today(new Date(2027, 0, 1, 23, 59)))).toBe('2027-01-01')
  })
})
