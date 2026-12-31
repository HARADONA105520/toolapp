import { UserError } from '../../core/files'

export type KindId = 'length' | 'area' | 'weight' | 'volume' | 'temperature' | 'speed' | 'data' | 'time' | 'pressure' | 'energy'

export interface Unit {
  id: string
  name: string
  /** 基準の単位にするには num を掛けて den で割る。分数で持ち、尺（10/33 m）などの端数を丸めない */
  num: number
  den: number
  /** 温度のように 0 の位置が違う単位で、num/den を掛けたあとに足す数 */
  offset?: number
  note?: string
}
export interface Group {
  label: string
  units: Unit[]
}
export interface Kind {
  id: KindId
  label: string
  groups: Group[]
  /** 最初に選んでおく単位と値 */
  initial: { unit: string; value: string }
  note?: string
}

const u = (id: string, name: string, num: number, den = 1, note?: string): Unit => ({ id, name, num, den, note })
const METRIC = 'メートル法'
const JAPAN = '日本の単位'
const YARD = 'ヤード・ポンド法'

export const KINDS: readonly Kind[] = [
  {
    id: 'length', // 基準は m
    label: '長さ',
    initial: { unit: 'cm', value: '170' },
    groups: [
      { label: METRIC, units: [u('um', 'マイクロメートル（µm）', 1, 1e6), u('mm', 'ミリメートル（mm）', 1, 1000), u('cm', 'センチメートル（cm）', 1, 100), u('m', 'メートル（m）', 1), u('km', 'キロメートル（km）', 1000)] },
      {
        label: JAPAN,
        units: [
          u('bu', '分', 1, 330, '寸の10分の1'),
          u('sun', '寸', 1, 33, '尺の10分の1'),
          u('shaku', '尺', 10, 33, '10/33 m'),
          u('kujira', '鯨尺の1尺', 25, 66, '布に使う。尺の1.25倍'),
          u('ken', '間', 20, 11, '6尺'),
          u('cho', '町', 1200, 11, '60間'),
          u('ri', '里', 43200, 11, '36町'),
        ],
      },
      { label: YARD, units: [u('in', 'インチ（in）', 254, 10000), u('ft', 'フィート（ft）', 3048, 10000), u('yd', 'ヤード（yd）', 9144, 10000), u('mi', 'マイル（mi）', 1609344, 1000)] },
      { label: '海と空', units: [u('nmi', '海里', 1852)] },
    ],
  },
  {
    id: 'area', // 基準は m²
    label: '面積',
    initial: { unit: 'm2', value: '70' },
    note: '畳の大きさは地域や建物で違います。ここでは代表的な畳1枚の寸法で計算します。',
    groups: [
      { label: METRIC, units: [u('cm2', '平方センチメートル（cm²）', 1, 10000), u('m2', '平方メートル（m²）', 1), u('a', 'アール（a）', 100), u('ha', 'ヘクタール（ha）', 10000), u('km2', '平方キロメートル（km²）', 1e6)] },
      {
        label: JAPAN,
        units: [
          u('sqshaku', '平方尺', 100, 1089),
          u('tsubo', '坪', 400, 121, '1間四方。400/121 m²'),
          u('se', '畝', 12000, 121, '30坪'),
          u('tan', '反', 120000, 121, '300坪'),
          u('choarea', '町（町歩）', 1200000, 121, '3000坪'),
        ],
      },
      {
        label: '畳',
        units: [
          u('jo-edo', '畳（江戸間）', 15488, 10000, '176 × 88 cm'),
          u('jo-kyo', '畳（京間）', 182405, 100000, '191 × 95.5 cm'),
          u('jo-chukyo', '畳（中京間）', 16562, 10000, '182 × 91 cm'),
          u('jo-danchi', '畳（団地間）', 1445, 1000, '170 × 85 cm'),
          u('jo-ad', '畳（不動産広告）', 162, 100, '1.62 m²以上とする決まり'),
        ],
      },
      {
        label: YARD,
        units: [u('sqin', '平方インチ', 64516, 1e8), u('sqft', '平方フィート', 9290304, 1e8), u('sqyd', '平方ヤード', 83612736, 1e8), u('acre', 'エーカー', 40468564224, 1e7), u('sqmi', '平方マイル', 2589988110336, 1e6)],
      },
    ],
  },
  {
    id: 'weight', // 基準は g
    label: '重さ',
    initial: { unit: 'kg', value: '1' },
    groups: [
      { label: METRIC, units: [u('mg', 'ミリグラム（mg）', 1, 1000), u('g', 'グラム（g）', 1), u('kg', 'キログラム（kg）', 1000), u('t', 'トン（t）', 1e6)] },
      {
        label: JAPAN,
        units: [u('monme', '匁', 15, 4, '3.75 g'), u('ryo', '両', 75, 2, '10匁'), u('kin', '斤', 600, 1, '160匁。食パンの1斤は別で、340 g以上'), u('kan', '貫', 3750, 1, '1000匁')],
      },
      {
        label: YARD,
        units: [
          u('oz', 'オンス（oz）', 28349523125, 1e9),
          u('lb', 'ポンド（lb）', 45359237, 1e5),
          u('st', 'ストーン（st）', 635029318, 1e5, '14ポンド'),
          u('ton-us', '米トン', 90718474, 100, '2000ポンド'),
          u('ton-uk', '英トン', 10160469088, 1e4, '2240ポンド'),
        ],
      },
      { label: '宝石・貴金属', units: [u('ct', 'カラット', 1, 5, '0.2 g'), u('ozt', 'トロイオンス', 311034768, 1e7)] },
    ],
  },
  {
    id: 'volume', // 基準は mL
    label: '体積',
    initial: { unit: 'go', value: '1' },
    groups: [
      { label: METRIC, units: [u('ml', 'ミリリットル（mL・cc）', 1), u('dl', 'デシリットル（dL）', 100), u('l', 'リットル（L）', 1000), u('m3', '立方メートル（m³）', 1e6)] },
      {
        label: JAPAN,
        units: [
          u('shakuv', '勺', 24010, 1331, '合の10分の1'),
          u('go', '合', 240100, 1331, '升の10分の1'),
          u('sho', '升', 2401000, 1331, '2401/1331 L'),
          u('to', '斗', 24010000, 1331, '10升'),
          u('koku', '石', 240100000, 1331, '100升'),
        ],
      },
      {
        label: '料理',
        units: [u('tsp', '小さじ', 5, 1, '5 mL'), u('tbsp', '大さじ', 15, 1, '15 mL'), u('cup', 'カップ', 200, 1, '日本の計量カップ。200 mL'), u('gocup', '米用カップの1合', 180, 1, '炊飯器に付くカップ。180 mL')],
      },
      {
        label: YARD,
        units: [
          u('floz', '米液量オンス', 295735295625, 1e10),
          u('uscup', '米カップ', 2365882365, 1e7),
          u('uspt', '米パイント', 473176473, 1e6),
          u('usgal', '米ガロン', 3785411784, 1e6),
          u('ukpt', '英パイント', 56826125, 1e5),
          u('ukgal', '英ガロン', 454609, 100),
          u('bbl', 'バレル（石油）', 158987294928, 1e6, '42米ガロン'),
        ],
      },
    ],
  },
  {
    id: 'temperature', // 基準は K
    label: '温度',
    initial: { unit: 'c', value: '25' },
    groups: [
      {
        label: '温度',
        units: [
          { id: 'c', name: '摂氏（℃）', num: 1, den: 1, offset: 273.15 },
          { id: 'f', name: '華氏（℉）', num: 5, den: 9, offset: 459.67 * (5 / 9) },
          { id: 'k', name: '絶対温度（K）', num: 1, den: 1, offset: 0 },
        ],
      },
    ],
  },
  {
    id: 'speed', // 基準は m/s
    label: '速さ',
    initial: { unit: 'kmh', value: '60' },
    groups: [
      { label: METRIC, units: [u('ms', '秒速（m/s）', 1), u('mmin', '分速（m/分）', 1, 60), u('kmh', '時速（km/h）', 1000, 3600)] },
      { label: YARD, units: [u('fts', 'フィート毎秒（ft/s）', 3048, 10000), u('mph', 'マイル毎時（mph）', 1609344, 3600000)] },
      { label: '海と空', units: [u('kt', 'ノット', 1852, 3600, '1時間に1海里'), u('mach', 'マッハ', 340.294, 1, '約340.3 m/s。15℃・1気圧の場合')] },
    ],
  },
  {
    id: 'data', // 基準はバイト
    label: 'データ量',
    initial: { unit: 'gb', value: '1' },
    note: 'Windows のファイルの大きさは、GB と書いてあっても 1024 で区切った GiB の値です。',
    groups: [
      { label: '基本', units: [u('bit', 'ビット', 1, 8), u('b', 'バイト（B）', 1)] },
      { label: '1000ずつ区切る', units: [u('kb', 'キロバイト（kB）', 1e3), u('mb', 'メガバイト（MB）', 1e6), u('gb', 'ギガバイト（GB）', 1e9), u('tb', 'テラバイト（TB）', 1e12), u('pb', 'ペタバイト（PB）', 1e15)] },
      {
        label: '1024ずつ区切る',
        units: [u('kib', 'キビバイト（KiB）', 1024), u('mib', 'メビバイト（MiB）', 1024 ** 2), u('gib', 'ギビバイト（GiB）', 1024 ** 3), u('tib', 'テビバイト（TiB）', 1024 ** 4), u('pib', 'ペビバイト（PiB）', 1024 ** 5)],
      },
      { label: '通信でよく使う', units: [u('mbit', 'メガビット（Mbit）', 1e6, 8), u('gbit', 'ギガビット（Gbit）', 1e9, 8)] },
    ],
  },
  {
    id: 'time', // 基準は秒
    label: '時間',
    initial: { unit: 'h', value: '1' },
    note: '月と年は、うるう年をならした平均の長さで計算します。',
    groups: [
      {
        label: '時間',
        units: [
          u('msec', 'ミリ秒', 1, 1000),
          u('sec', '秒', 1),
          u('min', '分', 60),
          u('h', '時間', 3600),
          u('day', '日', 86400),
          u('week', '週', 604800),
          u('month', '月（平均）', 2629746, 1, '30.436875日'),
          u('year', '年（平均）', 31556952, 1, '365.2425日'),
        ],
      },
    ],
  },
  {
    id: 'pressure', // 基準は Pa
    label: '圧力',
    initial: { unit: 'atm', value: '1' },
    groups: [
      { label: '国際単位', units: [u('pa', 'パスカル（Pa）', 1), u('hpa', 'ヘクトパスカル（hPa）', 100), u('kpa', 'キロパスカル（kPa）', 1000), u('mpa', 'メガパスカル（MPa）', 1e6)] },
      {
        label: 'そのほか',
        units: [
          u('bar', 'バール（bar）', 1e5),
          u('atm', '気圧（atm）', 101325),
          u('mmhg', '水銀柱ミリメートル（mmHg）', 101325, 760, '760分の1気圧。血圧に使う'),
          u('kgfcm2', 'kgf/cm²', 98066.5),
          u('mmh2o', '水柱ミリメートル（mmH₂O）', 980665, 1e5),
          u('psi', 'psi', 44482216152605, 6451600000, 'タイヤの空気圧などに使う'),
        ],
      },
    ],
  },
  {
    id: 'energy', // 基準は J
    label: 'エネルギー',
    initial: { unit: 'kcal', value: '100' },
    note: 'カロリーは日本の計量法の値（1 cal = 4.184 J）で計算します。',
    groups: [
      { label: '国際単位', units: [u('j', 'ジュール（J）', 1), u('kj', 'キロジュール（kJ）', 1000), u('mj', 'メガジュール（MJ）', 1e6)] },
      { label: '食べもの', units: [u('cal', 'カロリー（cal）', 4184, 1000), u('kcal', 'キロカロリー（kcal）', 4184)] },
      { label: '電気', units: [u('wh', 'ワット時（Wh）', 3600), u('kwh', 'キロワット時（kWh）', 3.6e6), u('ev', '電子ボルト（eV）', 1.602176634e-19)] },
      { label: 'そのほか', units: [u('kgfm', 'kgf·m', 980665, 1e5), u('btu', '英熱量（BTU）', 105505585262, 1e8)] },
    ],
  },
]

export const kindOf = (id: KindId): Kind => KINDS.find((k) => k.id === id)!
export function unitOf(kind: Kind, id: string): Unit {
  const found = kind.groups.flatMap((g) => g.units).find((x) => x.id === id)
  if (!found) throw new Error(`単位がありません: ${kind.id}/${id}`)
  return found
}

/** 「1,234.5」「１２．５」「1.5e3」「－40」を数にする。空なら null */
export function parseNumber(input: string): number | null {
  const text = input.normalize('NFKC').replace(/[−‐‑–—ー]/g, '-').replace(/、/g, ',').replace(/\s+/g, '')
  if (!text) return null
  const plain = /^[+-]?\d{1,3}(,\d{3})+(\.\d*)?$/.test(text) ? text.replaceAll(',', '') : text
  if (!/^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(plain)) throw new UserError('数として読めません。例: 12.5')
  const n = Number(plain)
  if (!Number.isFinite(n)) throw new UserError('数が大きすぎます。')
  return n
}

/** 掛け算を先に済ませてから割り、丸めの誤差を小さくする */
export function convert(value: number, from: Unit, to: Unit): number {
  if (from === to) return value
  if (from.offset === undefined || to.offset === undefined) {
    const direct = (value * from.num * to.den) / (from.den * to.num)
    // 途中の掛け算があふれるほど大きいときは、割りながら計算する
    return Number.isFinite(direct) ? direct : value * (from.num / from.den) * (to.den / to.num)
  }
  const kelvin = (value * from.num) / from.den + from.offset
  if (kelvin < -1e-9) throw new UserError('絶対零度（−273.15 ℃、−459.67 ℉、0 K）より低い温度はありません。')
  return ((kelvin - to.offset) * to.den) / to.num
}

const SUPER: Record<string, string> = { '-': '⁻', 0: '⁰', 1: '¹', 2: '²', 3: '³', 4: '⁴', 5: '⁵', 6: '⁶', 7: '⁷', 8: '⁸', 9: '⁹' }

/** 有効数字 digits けたに丸める。整数はけたを落とさない（1 GiB = 1,073,741,824 B） */
function round(n: number, digits: number): number {
  const fine = Number(n.toPrecision(15)) // 計算の誤差だけを落とした値
  return Number.isInteger(fine) && Math.abs(fine) < 1e15 ? fine : Number(n.toPrecision(digits))
}

/** コピー用。画面と同じ値を、表計算でも数として読める形（-40、1.5e-7）にする */
export const copyNumber = (n: number): string => String(round(n, 8))

/** 丸めてから3けたごとに区切る。とても大きい数・小さい数は「1.23 × 10⁻⁷」の形にする */
export function formatNumber(n: number, digits = 8): string {
  if (!Number.isFinite(n)) return '大きすぎます'
  if (n === 0) return '0'
  const r = round(n, digits)
  const abs = Math.abs(r)
  if (abs >= 1e15 || abs < 1e-6) {
    const [m, e] = r.toExponential().split('e')
    return `${m!.replace('-', '−')} × 10${[...e!.replace('+', '')].map((c) => SUPER[c]).join('')}`
  }
  return r.toLocaleString('en-US', { maximumSignificantDigits: 15 }).replace('-', '−')
}

export interface Converted {
  label: string
  rows: { unit: Unit; value: number }[]
}

export function convertAll(value: number, kind: Kind, fromId: string): Converted[] {
  const from = unitOf(kind, fromId)
  return kind.groups.map((g) => ({
    label: g.label,
    rows: g.units.map((unit) => {
      const v = convert(value, from, unit)
      // 0 ℃ を華氏・摂氏へ往復したときに出る 1e-14 ほどの端数は 0 とみなす
      return { unit, value: unit.offset !== undefined && Math.abs(v) < 1e-9 ? 0 : v }
    }),
  }))
}
