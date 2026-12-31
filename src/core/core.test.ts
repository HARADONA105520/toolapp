import { describe, expect, it } from 'vitest'
import { formatBytes, safeFileName, splitName, uniqueNames, zipFiles } from './files'
import { parsePageRanges } from './pdf'
import { matchesAccept } from './ui'

describe('files', () => {
  it('formatBytes', () => {
    expect([0, 1023, 1024, 1536, 1048575, 5 * 1024 ** 2].map(formatBytes)).toEqual(['0 B', '1023 B', '1.0 KB', '1.5 KB', '1.0 MB', '5.0 MB'])
  })
  it('splitName は先頭の点を拡張子と見なさない', () => {
    expect(splitName('.gitignore')).toEqual({ base: '.gitignore', ext: '' })
    expect(splitName('a.b.PDF')).toEqual({ base: 'a.b', ext: 'pdf' })
  })
  it('safeFileName', () => {
    expect(safeFileName('a/b:c?.txt')).toBe('a_b_c_.txt')
    expect(safeFileName('con.txt')).toBe('_con.txt')
    expect(safeFileName(' . ')).toBe('ファイル')
  })
  it('zipFiles は、圧縮済みの画像をそのまま入れる', async () => {
    const zip = new Uint8Array(await (await zipFiles([{ name: 'a.jpg', blob: new Blob(['x'.repeat(5000)], { type: 'image/jpeg' }) }])).arrayBuffer())
    expect(zip.length).toBeGreaterThan(5000)
    const text = await zipFiles([{ name: 'a.txt', blob: new Blob(['x'.repeat(5000)], { type: 'text/plain' }) }])
    expect(text.size).toBeLessThan(1000)
  })
  it('uniqueNames は大文字小文字の違いも重なりと見なす', () => {
    expect(uniqueNames(['a.png', 'A.png', 'a.png', 'b'])).toEqual(['a.png', 'A (2).png', 'a (3).png', 'b'])
  })
})

describe('parsePageRanges', () => {
  it('範囲・全角・開いた範囲・逆順', () => {
    expect(parsePageRanges('1-3, 5', 9)).toEqual([0, 1, 2, 4])
    expect(parsePageRanges('１〜２、８－', 9)).toEqual([0, 1, 7, 8])
    expect(parsePageRanges('3-1', 9)).toEqual([2, 1, 0])
    expect(parsePageRanges('-2', 9)).toEqual([0, 1])
    expect(parsePageRanges('1 - 3 , 5', 9)).toEqual([0, 1, 2, 4])
  })
  it('範囲の外や読めない指定は断る', () => {
    for (const bad of ['', '0', '10', 'a', '1-2-3', ',', '-', '1 3', '1-3　5']) expect(() => parsePageRanges(bad, 9)).toThrow()
  })
})

it('matchesAccept', () => {
  expect(matchesAccept({ name: 'A.PDF', type: '' }, 'application/pdf,.pdf')).toBe(true)
  expect(matchesAccept({ name: 'a.png', type: 'image/png' }, 'image/*')).toBe(true)
  expect(matchesAccept({ name: 'a.txt', type: 'text/plain' }, 'image/*,.pdf')).toBe(false)
})
