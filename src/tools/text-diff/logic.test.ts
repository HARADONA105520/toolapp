import { describe, expect, it } from 'vitest'
import { countChanges, diffText } from './logic'

const plain = { ignoreSpace: false, ignoreWidth: false }

describe('diffText', () => {
  it('同じ文章なら違いなし。改行コードの差は無視する', () => {
    expect(countChanges(diffText('あ\r\nい', 'あ\nい', plain))).toEqual({ added: 0, removed: 0 })
  })
  it('書き直した行は、変わった語だけに印が付く', () => {
    const lines = diffText('会議は月曜日に行います', '会議は火曜日に行います', plain)
    expect(lines.map((l) => l.kind)).toEqual(['removed', 'added'])
    expect(lines[0]!.parts.filter((p) => p.kind === 'removed').map((p) => p.text).join('')).toContain('月')
    expect(lines[1]!.parts.some((p) => p.kind === 'same' && p.text.includes('会議'))).toBe(true)
  })
  it('行番号が前後それぞれで続く', () => {
    const lines = diffText('a\nb\nc', 'a\nc\nd', plain)
    expect(lines.map((l) => [l.kind, l.before, l.after])).toEqual([
      ['same', 1, 1],
      ['removed', 2, undefined],
      ['same', 3, 2],
      ['added', undefined, 3],
    ])
  })
  it('空白・全角半角を無視できる', () => {
    expect(countChanges(diffText('ＡＢＣ １', 'ABC1', { ignoreSpace: true, ignoreWidth: true }))).toEqual({ added: 0, removed: 0 })
  })
  it('片方が空なら全部が追加になる', () => {
    expect(countChanges(diffText('', 'a\nb', plain))).toEqual({ added: 2, removed: 0 })
  })
})
