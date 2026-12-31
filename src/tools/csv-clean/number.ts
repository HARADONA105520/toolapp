/** 表のセルを数として読む。誤差を出さないため、小数も BigInt の整数と桁数で持つ。 */

/** 値は digits ÷ 10^scale */
export interface Decimal {
  digits: bigint
  scale: number
}

const NUMBER = /^([-+△▲]?)\s*([¥\\]?)\s*([-+△▲]?)\s*(\d{1,3}(?:,\d{3})+|\d*)(?:\.(\d*))?(?:[eE]([-+]?\d{1,2}))?\s*円?$/

/** 「¥1,234」「△5」「(5)」「１２．５」「1.5E+3」を読む。読めなければ null */
export function parseNumber(cell: string): Decimal | null {
  let s = cell.replace(/[！-～]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0)).replace(/￥/g, '¥').replace(/−/g, '-').trim()
  let negative = false
  const paren = /^([¥\\]?)\s*\(([^()]*)\)$/.exec(s)
  if (paren) {
    negative = true
    s = paren[1]! + paren[2]!.trim()
  }
  const m = NUMBER.exec(s)
  if (!m) return null
  const [, sign1, , sign2, whole = '', fraction = '', exponent] = m
  if (whole === '' && fraction === '') return null
  const sign = sign1 || sign2
  if ((sign1 && sign2) || (sign && negative)) return null
  if (sign && sign !== '+') negative = true
  if (whole.length + fraction.length > 60) return null
  let digits = BigInt(whole.replaceAll(',', '') + fraction)
  let scale = fraction.length - Number(exponent ?? 0)
  if (scale < 0) {
    digits *= 10n ** BigInt(-scale)
    scale = 0
  }
  return { digits: negative ? -digits : digits, scale }
}

export const rescale = (d: Decimal, scale: number): bigint => d.digits * 10n ** BigInt(scale - d.scale)

/** a が小さければ負、同じなら 0 */
export function compareNumbers(a: Decimal, b: Decimal): number {
  const scale = Math.max(a.scale, b.scale)
  const [x, y] = [rescale(a, scale), rescale(b, scale)]
  return x < y ? -1 : x > y ? 1 : 0
}
export const sameNumber = (a: Decimal, b: Decimal): boolean => compareNumbers(a, b) === 0

/** 四捨五入した割り算（0 から遠い方へ丸める） */
export function divideRound(a: bigint, b: bigint): bigint {
  const half = a < 0n ? -b : b
  return (a * 2n + half) / (b * 2n)
}

/** 小数の終わりの 0 は落とす。例: 1230 と scale 2 → 12.3 */
export function formatDecimal(digits: bigint, scale: number): string {
  const s = (digits < 0n ? -digits : digits).toString().padStart(scale + 1, '0')
  const whole = s.slice(0, s.length - scale)
  const fraction = scale ? s.slice(-scale).replace(/0+$/, '') : ''
  return `${digits < 0n ? '-' : ''}${whole}${fraction && `.${fraction}`}`
}

/** 表示用に3桁ごとのカンマを入れる。数の文字列でなければそのまま返す */
export const withCommas = (s: string): string => (/^-?\d+(\.\d+)?$/.test(s) ? s.replace(/^(-?)(\d+)/, (_, sign: string, n: string) => sign + n.replace(/\B(?=(\d{3})+$)/g, ',')) : s)
