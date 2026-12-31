import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { Md5, Sha256 } from './digest'
import { compareFiles, hashFile, parseExpected } from './logic'

const bytes = (s: string) => new TextEncoder().encode(s)
function md5(s: string): string {
  const d = new Md5()
  d.update(bytes(s))
  return d.hex()
}
function noise(length: number): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(length)
  let x = 12345
  for (let i = 0; i < length; i++) out[i] = (x = (x * 1103515245 + 12345) >>> 0) >>> 16
  return out
}
const node = (name: string, data: Uint8Array) => createHash(name).update(data).digest('hex')

describe('MD5', () => {
  it.each([
    ['', 'd41d8cd98f00b204e9800998ecf8427e'],
    ['a', '0cc175b9c0f1b6a831c399e269772661'],
    ['abc', '900150983cd24fb0d6963f7d28e17f72'],
    ['message digest', 'f96b697d7cb7938d525a2f31aaf161d0'],
    ['abcdefghijklmnopqrstuvwxyz', 'c3fcd3d76192e4007dfb496cca67e13b'],
    ['ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789', 'd174ab98d277d9f5a5611c2c9f419d9f'],
    ['12345678901234567890123456789012345678901234567890123456789012345678901234567890', '57edf4a22be3c955ac49da2e2107b67a'],
  ])('RFC 1321 の例: %s', (text, want) => {
    expect(md5(text)).toBe(want)
  })
})

describe('分けて計算しても同じ', () => {
  it('長さ 0〜200 と、いろいろな区切り方', () => {
    const data = noise(200)
    for (let n = 0; n <= 200; n++) {
      for (const step of [1, 7, 64, 200]) {
        const [m, s] = [new Md5(), new Sha256()]
        for (let i = 0; i < n; i += step) {
          const part = data.subarray(i, Math.min(i + step, n))
          m.update(part)
          s.update(part)
        }
        expect([m.hex(), s.hex()]).toEqual([node('md5', data.subarray(0, n)), node('sha256', data.subarray(0, n))])
      }
    }
  })
  // 遅い（10秒以上）ので、digest.ts を変えたときだけ SLOW=1 を付けて動かす
  it.runIf(process.env.SLOW)('512 MB を超える長さ（ビット数が32ビットに収まらない）', () => {
    const part = new Uint8Array(8 * 1024 ** 2)
    const [m, s, nm, ns] = [new Md5(), new Sha256(), createHash('md5'), createHash('sha256')]
    for (let i = 0; i < 65; i++) for (const d of [m, s, nm, ns]) d.update(part)
    expect(m.hex()).toBe(nm.digest('hex'))
    expect(s.hex()).toBe(ns.digest('hex'))
  }, 60_000)
})

describe('hashFile', () => {
  const data = noise(5 * 1024 ** 2 + 3)
  it('上限までは4種類すべて', async () => {
    expect(await hashFile(new Blob([data]))).toEqual({ 'SHA-256': node('sha256', data), 'SHA-512': node('sha512', data), 'SHA-1': node('sha1', data), MD5: node('md5', data) })
  })
  it('上限を超えると分けて計算し、2種類だけ', async () => {
    expect(await hashFile(new Blob([data]), undefined, 1024)).toEqual({ 'SHA-256': node('sha256', data), MD5: node('md5', data) })
  })
  it('空のファイル', async () => {
    expect((await hashFile(new Blob([])))!['SHA-256']).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855')
  })
  it('途中でやめられる', async () => {
    expect(await hashFile(new Blob([data]), () => false)).toBeNull()
    expect(await hashFile(new Blob([data]), () => false, 1024)).toBeNull()
  })
})

describe('parseExpected', () => {
  const sha256 = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'
  const md5hex = '900150983cd24fb0d6963f7d28e17f72'
  it.each([
    sha256,
    sha256.toUpperCase(),
    `  ${sha256}\r\n`,
    `sha256:${sha256}`,
    `SHA-256: ${sha256}`,
    `sha256=${sha256}`,
    `sha256${sha256}`,
    `SHA256 (sample.zip) = ${sha256}`,
    `${sha256}  sample.zip`,
    `${sha256} *sample-1.0.zip`,
    sha256.match(/../g)!.join(' '),
    sha256.match(/../g)!.join(':'),
    `${sha256.slice(0, 32)}\n${sha256.slice(32)}`,
    `ＳＨＡ２５６：${sha256}`,
  ])('読める: %s', (text) => {
    expect(parseExpected(text)).toEqual({ algorithm: 'SHA-256', hex: sha256 })
  })
  it('後ろのファイル名が a〜f と数字だけでも、値だけを読む', () => {
    expect(parseExpected(`${sha256}  cafe`)).toEqual({ algorithm: 'SHA-256', hex: sha256 })
    expect(parseExpected(`SHA256: ${sha256} *2027`)).toEqual({ algorithm: 'SHA-256', hex: sha256 })
  })
  it('けた数で種類を決める', () => {
    expect(parseExpected(md5hex)?.algorithm).toBe('MD5')
    expect(parseExpected(`md5: ${md5hex}`)?.algorithm).toBe('MD5')
    expect(parseExpected('a'.repeat(40))?.algorithm).toBe('SHA-1')
    expect(parseExpected(`sha1:${'a'.repeat(40)}`)?.algorithm).toBe('SHA-1')
    expect(parseExpected('a'.repeat(128))?.algorithm).toBe('SHA-512')
    expect(parseExpected(' \n')).toBeNull()
  })
  it('対応していない方式の値を、けた数だけで SHA-256 と取り違えない', () => {
    for (const text of [`SHA3-256: ${sha256}`, `BLAKE2s (a.iso) = ${sha256}`, `blake3 ${sha256}`]) expect(() => parseExpected(text)).toThrow('確かめられません')
  })
  it('切れた値・複数の値・関係ない文字は理由を言う', () => {
    expect(() => parseExpected(sha256.slice(1))).toThrow('63 けた')
    expect(() => parseExpected(`sha256:${'a'.repeat(40)}`)).toThrow('SHA-256 の値は 64 けた')
    expect(() => parseExpected(`${sha256}  a.zip\n${'0'.repeat(64)}  b.zip`)).toThrow('2つ以上')
    expect(() => parseExpected('こんにちは')).toThrow('見つかりません')
    expect(() => parseExpected(`${sha256.slice(0, 32)}\n${sha256.slice(32, 50)}`)).toThrow('50 けた') // MD5 と取り違えない
    expect(() => parseExpected('sha256:')).toThrow()
    expect(() => parseExpected(`${sha256}zz`)).toThrow()
  })
})

describe('compareFiles', () => {
  it('同じ・大きさ違い・中身違い', async () => {
    const a = noise(100)
    const b = noise(100)
    expect(await compareFiles(new Blob([a]), new Blob([b]), undefined, 16)).toEqual({ same: true })
    b[37]! ^= 1
    expect(await compareFiles(new Blob([a]), new Blob([b]), undefined, 16)).toEqual({ same: false, reason: 'content', at: 37 })
    expect(await compareFiles(new Blob([a]), new Blob([a.subarray(1)]))).toEqual({ same: false, reason: 'size' })
    expect(await compareFiles(new Blob([]), new Blob([]))).toEqual({ same: true })
    expect(await compareFiles(new Blob([a]), new Blob([a]), () => false)).toBeNull()
  })
})
