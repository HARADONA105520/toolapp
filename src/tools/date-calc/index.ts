import './style.css'
import { errorMessage, UserError } from '../../core/files'
import type { ToolModule } from '../../core/types'
import { button, checkbox, el, field, panel, row, segmented, select, stats } from '../../core/ui'
import {
  ageOn, between, birthdayIn, formatDay, formatYmd, fromDay, HOLIDAY_FIRST_YEAR, HOLIDAY_LAST_YEAR, holidayName, holidaysOf, parseAny, parseIso, shift, toDay, today, toIso, toWareki,
  type Unit, warekiYears, weekdayName, type WorkRule, WORKDAY_RANGE,
} from './logic'

type Mode = 'between' | 'shift' | 'lookup' | 'age' | 'holidays'

const dateInput = (day?: number) => el('input', { type: 'date', min: '1873-01-01', max: '9999-12-31', value: day === undefined ? '' : toIso(day) })

/** 入力欄の日付。途中まで打った状態（2月30日など）はブラウザが空にするので、そのときは理由を出す */
function readDate(input: HTMLInputElement): number | null {
  if (input.validity.badInput) throw new UserError('日付として読めません。年・月・日をすべて入れ、実際にある日か確かめてください。')
  return parseIso(input.value)
}

const say = (text: string, kind: '' | 'error' = '') => el('p', { class: kind ? 'message message-error' : 'message' }, text)
const main = (label: string, value: string, sub?: string | null) => el('div', { class: 'answer' }, el('p', { class: 'answer-label' }, label), el('p', { class: 'answer-value' }, value), sub && el('p', { class: 'hint' }, sub))

/** 和暦・祝日名など、日付に添える情報 */
function about(day: number): string {
  return [toWareki(day), holidayName(day)].filter(Boolean).join('・')
}

export default {
  mount(root) {
    const now = today()
    const thisYear = fromDay(now).y
    const rule: WorkRule = { saturday: true, holiday: true, yearEnd: false }
    const body = el('div', { class: 'mode' })

    /** 入力の面と結果の面を並べ、入力が変わるたびに結果を作り直す */
    const screen = (inputs: (update: () => void) => Node[], result: () => Node[] | null) => {
      const out = el('div', { class: 'result', role: 'status' })
      const outPanel = panel('結果', out)
      const update = () => {
        let nodes: Node[] | null
        try {
          nodes = result()
        } catch (e) {
          nodes = [say(errorMessage(e, '計算できませんでした。日付を確かめてください。'), 'error')]
        }
        outPanel.hidden = nodes === null
        out.replaceChildren(...(nodes ?? []))
      }
      body.replaceChildren(panel(null, ...inputs(update)), outPanel)
      update()
    }
    const listen = <T extends HTMLElement>(node: T, fn: () => void): T => {
      node.addEventListener('input', fn)
      return node
    }
    const workRules = (update: () => void) =>
      el(
        'fieldset',
        { class: 'rules' },
        el('legend', {}, '営業日の数え方（日曜は休み）'),
        row(
          checkbox('土曜も休み', rule.saturday, (v) => ((rule.saturday = v), update())),
          checkbox('日本の祝日も休み', rule.holiday, (v) => ((rule.holiday = v), update())),
          checkbox('12月29日〜1月3日も休み', rule.yearEnd, (v) => ((rule.yearEnd = v), update())),
        ),
      )

    const screens: Record<Mode, () => void> = {
      between() {
        const a = dateInput(now)
        const b = dateInput()
        let both = false
        screen(
          (update) => [
            row(field('始まりの日', listen(a, update)), field('終わりの日', listen(b, update))),
            segmented(
              '数え方',
              [
                { value: 'one', label: '始まりの日は数えない' },
                { value: 'both', label: '両端の日も数える' },
              ],
              'one',
              (v) => {
                both = v === 'both'
                update()
              },
            ),
            workRules(update),
          ],
          () => {
            const from = readDate(a)
            const to = readDate(b)
            if (from === null || to === null) return [say('始まりの日と終わりの日を入れると、間の日数が出ます。')]
            const s = between(from, to, both, rule)
            return [
              main(`${formatDay(s.from)} から ${formatDay(s.to)} まで`, `${s.days.toLocaleString('ja-JP')} 日`),
              stats([
                { label: '週', value: s.weeks ? `${s.weeks.toLocaleString('ja-JP')}週${s.restDays ? `と${s.restDays}日` : ''}` : `${s.restDays}日` },
                { label: '年月日', value: formatYmd(s.ymd) },
                { label: '営業日', value: s.workdays === null ? '—' : `${s.workdays.toLocaleString('ja-JP')}日` },
              ]),
              ...(s.swapped ? [el('p', { class: 'hint' }, '終わりの日の方が早いので、入れ替えて数えました。')] : []),
              ...(s.workdays === null ? [el('p', { class: 'hint' }, WORKDAY_RANGE)] : []),
            ]
          },
        )
      },

      shift() {
        const base = dateInput(now)
        const count = el('input', { type: 'number', min: 0, step: 1, value: '10', inputmode: 'numeric' })
        let unit: Unit = 'day'
        let back = false
        screen(
          (update) => {
            const rules = workRules(update)
            rules.hidden = true
            return [
              row(
                field('もとの日', listen(base, update)),
                field('数', listen(count, update)),
                field(
                  '単位',
                  select<Unit>(
                    [
                      { value: 'day', label: '日' },
                      { value: 'week', label: '週' },
                      { value: 'month', label: 'か月' },
                      { value: 'year', label: '年' },
                      { value: 'work', label: '営業日' },
                    ],
                    unit,
                    (v) => {
                      unit = v
                      rules.hidden = v !== 'work'
                      update()
                    },
                  ),
                ),
                segmented(
                  '向き',
                  [
                    { value: 'after', label: '後' },
                    { value: 'before', label: '前' },
                  ],
                  'after',
                  (v) => {
                    back = v === 'before'
                    update()
                  },
                ),
              ),
              rules,
            ]
          },
          () => {
            const from = readDate(base)
            if (from === null) return [say('もとの日を入れてください。')]
            if (count.value === '') return [say('数を整数で入れてください。例: 30')]
            const n = Number(count.value)
            if (n < 0) throw new UserError('数は 0 以上で入れ、前か後ろかは「向き」で選んでください。')
            const r = shift(from, back ? -n : n, unit, rule)
            const unitName = { day: '日', week: '週間', month: 'か月', year: '年', work: '営業日' }[unit]
            return [
              main(`${formatDay(from)} の ${n.toLocaleString('ja-JP')}${unitName}${back ? '前' : '後'}`, formatDay(r.day), about(r.day)),
              ...(r.clamped ? [el('p', { class: 'hint' }, '同じ日が無い月なので、月の最後の日にしました。')] : []),
              el('p', { class: 'hint' }, unit === 'work' ? 'もとの日は数えず、次の営業日を1日目とします。' : 'もとの日は数えず、翌日を1日目とします。契約の期限などは数え方が違うことがあります。'),
            ]
          },
        )
      },

      lookup() {
        const text = el('input', { type: 'text', value: toWareki(now), autocomplete: 'off', spellcheck: 'false' })
        screen(
          (update) => [field('日付か年（西暦でも和暦でも）', listen(text, update), '例: 令和9年1月15日、R9.1.15、2027-01-15、昭和50年')],
          () => {
            if (!text.value.trim()) return null
            const r = parseAny(text.value)
            const note = r.note ? [say(r.note)] : []
            if (r.kind === 'year') return [main('西暦', `${r.year}年`), main('和暦', warekiYears(r.year).join('・')), ...note]
            const name = holidayName(r.day)
            const { y } = fromDay(r.day)
            return [
              main('西暦', formatDay(r.day).replace(/（.*/, '')),
              main('和暦', toWareki(r.day)),
              stats([
                { label: '曜日', value: weekdayName(r.day) },
                { label: '祝日', value: y > HOLIDAY_LAST_YEAR || y < HOLIDAY_FIRST_YEAR ? '調べられません' : (name ?? 'なし') },
                { label: '今日から', value: r.day === now ? '今日' : `${Math.abs(r.day - now).toLocaleString('ja-JP')}日${r.day > now ? '後' : '前'}` },
              ]),
              ...note,
            ]
          },
        )
      },

      age() {
        const birth = dateInput()
        const on = dateInput(now)
        screen(
          (update) => [row(field('生まれた日', listen(birth, update)), field('いつの年齢か', listen(on, update)))],
          () => {
            const b = readDate(birth)
            const o = readDate(on)
            if (b === null || o === null) return [say('生まれた日を入れると、年齢が出ます。')]
            const a = ageOn(b, o)
            const leap = fromDay(b).m === 2 && fromDay(b).d === 29
            return [
              main(`${formatDay(o)} の年齢`, `満 ${a.years} 歳`, a.years < 7 ? `${a.years}歳${a.months}か月` : null),
              stats([
                { label: '次の誕生日', value: `${a.daysToNext.toLocaleString('ja-JP')}日後` },
                { label: '数え年', value: `${a.kazoe}歳` },
                { label: '生まれてから', value: `${a.livedDays.toLocaleString('ja-JP')}日` },
              ]),
              el('p', { class: 'hint' }, `生まれた日は ${formatDay(b)}・${toWareki(b)}。次の誕生日は ${formatDay(a.nextBirthday)} で、満 ${fromDay(a.nextBirthday).y - fromDay(b).y} 歳になります。`),
              ...(leap
                ? [say(`2月29日生まれは、2月29日が無い年では3月1日に1歳加えています（${fromDay(o).y}年は${fromDay(birthdayIn(b, fromDay(o).y)).m}月${fromDay(birthdayIn(b, fromDay(o).y)).d}日）。法律では、どの年も2月28日が終わる時に1歳加わります。`)]
                : []),
            ]
          },
        )
      },

      holidays() {
        const year = el('input', { type: 'number', min: HOLIDAY_FIRST_YEAR, max: HOLIDAY_LAST_YEAR, step: 1, value: String(thisYear), inputmode: 'numeric' })
        screen(
          (update) => {
            const go = (by: number) => {
              const y = (Number(year.value) || thisYear) + by
              year.value = String(Math.min(HOLIDAY_LAST_YEAR, Math.max(HOLIDAY_FIRST_YEAR, y)))
              update()
            }
            return [row(field('西暦の年', listen(year, update)), button('前の年', { onClick: () => go(-1) }), button('次の年', { onClick: () => go(1) }))]
          },
          () => {
            const y = Number(year.value)
            if (!Number.isInteger(y) || y < HOLIDAY_FIRST_YEAR || y > HOLIDAY_LAST_YEAR) {
              throw new UserError(`${HOLIDAY_FIRST_YEAR}年から${HOLIDAY_LAST_YEAR}年までの年を入れてください。`)
            }
            const list = [...holidaysOf(y)]
            // 春分・秋分の日は、前の年の2月1日ごろに官報で決まる
            const settled = now >= toDay(y - 1, 2, 1)
            return [
              el('p', {}, `${y}年（${warekiYears(y).join('・')}）の祝日と休日は ${list.length} 日です。`),
              el(
                'div',
                { class: 'table-wrap holiday-table' },
                el(
                  'table',
                  {},
                  el('thead', {}, el('tr', {}, el('th', {}, '日付'), el('th', {}, '曜日'), el('th', {}, '名前'))),
                  el('tbody', {}, ...list.map(([d, name]) => el('tr', {}, el('td', {}, `${fromDay(d).m}月${fromDay(d).d}日`), el('td', {}, weekdayName(d).slice(0, 1)), el('td', {}, name)))),
                ),
              ),
              el(
                'p',
                { class: 'hint' },
                settled
                  ? '法律の決まりから計算しています。春分の日と秋分の日は近似式で求めた日付です。'
                  : '今の法律の決まりから計算した見込みです。春分の日と秋分の日は前の年の2月に正式に決まります。法律が変われば、ほかの祝日も変わります。',
              ),
            ]
          },
        )
      },
    }

    root.append(
      segmented<Mode>(
        '調べること',
        [
          { value: 'between', label: '間の日数' },
          { value: 'shift', label: '何日後・何日前' },
          { value: 'lookup', label: '西暦・和暦・曜日' },
          { value: 'age', label: '年齢' },
          { value: 'holidays', label: '祝日の一覧' },
        ],
        'between',
        (m) => screens[m](),
      ),
      body,
    )
    screens.between()
  },
} satisfies ToolModule
