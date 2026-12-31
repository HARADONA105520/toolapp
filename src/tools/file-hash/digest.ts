/**
 * MD5（RFC 1321）と SHA-256（FIPS 180-4）を、少しずつ渡しながら計算する。
 * MD5 は WebCrypto に無い。SHA-256 は、全部をメモリに載せられない大きいファイルのために持つ。
 */
export interface Digest {
  update(data: Uint8Array): void
  /** 16進の小文字で返す。呼んだあとは使えない */
  hex(): string
}

abstract class Block64 implements Digest {
  private readonly rest = new Uint8Array(64)
  private readonly restView = new DataView(this.rest.buffer)
  private filled = 0
  private length = 0

  protected abstract block(view: DataView, offset: number): void
  protected abstract words(): Uint32Array
  protected abstract readonly littleEndian: boolean

  update(data: Uint8Array): void {
    this.length += data.length
    let i = 0
    if (this.filled) {
      i = Math.min(64 - this.filled, data.length)
      this.rest.set(data.subarray(0, i), this.filled)
      this.filled += i
      if (this.filled < 64) return
      this.block(this.restView, 0)
      this.filled = 0
    }
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
    for (; i + 64 <= data.length; i += 64) this.block(view, i)
    this.rest.set(data.subarray(i))
    this.filled = data.length - i
  }

  hex(): string {
    const total = this.length
    const tail = new Uint8Array((this.filled < 56 ? 64 : 128) - this.filled)
    tail[0] = 0x80
    // 長さはビット数の64ビット整数。2^32 を超えるファイルのために上下に分ける
    const view = new DataView(tail.buffer)
    const low = (total * 8) >>> 0
    const high = Math.floor(total / 2 ** 29)
    view.setUint32(tail.length - 8, this.littleEndian ? low : high, this.littleEndian)
    view.setUint32(tail.length - 4, this.littleEndian ? high : low, this.littleEndian)
    this.update(tail)
    const words = this.words()
    const out = new DataView(new ArrayBuffer(words.length * 4))
    words.forEach((w, i) => out.setUint32(i * 4, w, this.littleEndian))
    return toHex(new Uint8Array(out.buffer))
  }
}

export const toHex = (bytes: Uint8Array): string => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')

// ---- MD5 ----

// 32ビット整数の配列にしておくと、足し算が小数の計算にならず速い
const MD5_K = Int32Array.from({ length: 64 }, (_, i) => Math.floor(Math.abs(Math.sin(i + 1)) * 2 ** 32))
const MD5_S = Int32Array.from({ length: 64 }, (_, i) => [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21][((i >> 4) << 2) | (i & 3)]!)
/** 何番目の語を混ぜるか */
const MD5_G = Int32Array.from({ length: 64 }, (_, i) => [i, 5 * i + 1, 3 * i + 5, 7 * i][i >> 4]! & 15)

export class Md5 extends Block64 {
  protected readonly littleEndian = true
  private readonly h = new Uint32Array([0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476])
  private readonly m = new Int32Array(16)

  protected words(): Uint32Array {
    return this.h
  }
  protected block(view: DataView, offset: number): void {
    const { h, m } = this
    for (let i = 0; i < 16; i++) m[i] = view.getInt32(offset + i * 4, true)
    let a = h[0]! | 0
    let b = h[1]! | 0
    let c = h[2]! | 0
    let d = h[3]! | 0
    for (let i = 0; i < 64; i++) {
      const f = i < 16 ? (b & c) | (~b & d) : i < 32 ? (d & b) | (~d & c) : i < 48 ? b ^ c ^ d : c ^ (b | ~d)
      const x = (a + f + MD5_K[i]! + m[MD5_G[i]!]!) | 0
      const s = MD5_S[i]!
      a = d
      d = c
      c = b
      b = (b + ((x << s) | (x >>> (32 - s)))) | 0
    }
    h[0] = h[0]! + a
    h[1] = h[1]! + b
    h[2] = h[2]! + c
    h[3] = h[3]! + d
  }
}

// ---- SHA-256 ----

/** 素数の平方根・立方根の小数部分の上位32ビット。仕様書の表と同じ値になる */
const primes: number[] = []
for (let n = 2; primes.length < 64; n++) if (primes.every((p) => n % p)) primes.push(n)
const fraction = (x: number): number => Math.floor((x - Math.floor(x)) * 2 ** 32)
const SHA_H = primes.slice(0, 8).map((p) => fraction(Math.sqrt(p)))
const SHA_K = Int32Array.from(primes, (p) => fraction(Math.cbrt(p)))

export class Sha256 extends Block64 {
  protected readonly littleEndian = false
  private readonly h = Uint32Array.from(SHA_H)
  private readonly w = new Int32Array(64)

  protected words(): Uint32Array {
    return this.h
  }
  protected block(view: DataView, offset: number): void {
    const { h: s, w } = this
    for (let i = 0; i < 16; i++) w[i] = view.getInt32(offset + i * 4)
    for (let i = 16; i < 64; i++) {
      const x = w[i - 15]!
      const y = w[i - 2]!
      const s0 = ((x >>> 7) | (x << 25)) ^ ((x >>> 18) | (x << 14)) ^ (x >>> 3)
      const s1 = ((y >>> 17) | (y << 15)) ^ ((y >>> 19) | (y << 13)) ^ (y >>> 10)
      w[i] = (w[i - 16]! + s0 + w[i - 7]! + s1) | 0
    }
    let a = s[0]! | 0
    let b = s[1]! | 0
    let c = s[2]! | 0
    let d = s[3]! | 0
    let e = s[4]! | 0
    let f = s[5]! | 0
    let g = s[6]! | 0
    let h = s[7]! | 0
    for (let i = 0; i < 64; i++) {
      const s1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7))
      const t1 = (h + s1 + ((e & f) ^ (~e & g)) + SHA_K[i]! + w[i]!) | 0
      const s0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10))
      const t2 = (s0 + ((a & b) ^ (a & c) ^ (b & c))) | 0
      h = g
      g = f
      f = e
      e = (d + t1) | 0
      d = c
      c = b
      b = a
      a = (t1 + t2) | 0
    }
    s[0] = s[0]! + a
    s[1] = s[1]! + b
    s[2] = s[2]! + c
    s[3] = s[3]! + d
    s[4] = s[4]! + e
    s[5] = s[5]! + f
    s[6] = s[6]! + g
    s[7] = s[7]! + h
  }
}
