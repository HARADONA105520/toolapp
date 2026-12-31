import { diffArrays } from 'diff'

export type Kind = 'same' | 'added' | 'removed'
export interface Part {
  kind: Kind
  text: string
}
export interface Line {
  kind: Kind
  /** 直す前の行番号（1から）。足された行には無い */
  before?: number
  /** 直した後の行番号（1から）。消えた行には無い */
  after?: number
  parts: Part[]
}
export interface DiffOptions {
  ignoreSpace: boolean
  ignoreWidth: boolean
}

const segmenter = new Intl.Segmenter('ja', { granularity: 'word' })
const words = (s: string): string[] => [...segmenter.segment(s)].map((x) => x.segment)

const splitLines = (s: string): string[] => (s === '' ? [] : s.replace(/\r\n?/g, '\n').split('\n'))

function keyOf(s: string, o: DiffOptions): string {
  let k = s
  if (o.ignoreWidth) k = k.normalize('NFKC')
  if (o.ignoreSpace) k = k.replace(/\s+/gu, '')
  return k
}

/** 似ている度合い（0〜1）。書き直した行どうしを組にするかの判断に使う */
function similarity(parts: Part[]): number {
  let same = 0
  let all = 0
  for (const p of parts) {
    all += p.text.length * (p.kind === 'same' ? 2 : 1)
    if (p.kind === 'same') same += p.text.length * 2
  }
  return all === 0 ? 1 : same / all
}

function diffWords(a: string, b: string, o: DiffOptions): Part[] {
  const parts: Part[] = []
  const push = (kind: Kind, text: string) => {
    const last = parts.at(-1)
    if (last?.kind === kind) last.text += text
    else if (text) parts.push({ kind, text })
  }
  for (const c of diffArrays(words(a), words(b), { comparator: (x, y) => keyOf(x, o) === keyOf(y, o) })) {
    push(c.added ? 'added' : c.removed ? 'removed' : 'same', c.value.join(''))
  }
  return parts
}

/** 行ごとに比べ、書き直された行は語の単位でも比べる */
export function diffText(before: string, after: string, options: DiffOptions): Line[] {
  const a = splitLines(before)
  const b = splitLines(after)
  const lines: Line[] = []
  let i = 0
  let j = 0
  const changes = diffArrays(a, b, { comparator: (x, y) => keyOf(x, options) === keyOf(y, options) })
  for (let c = 0; c < changes.length; c++) {
    const change = changes[c]!
    if (!change.added && !change.removed) {
      for (let k = 0; k < change.value.length; k++) lines.push({ kind: 'same', before: ++i, after: ++j, parts: [{ kind: 'same', text: b[j - 1]! }] })
      continue
    }
    const next = changes[c + 1]
    const removed = change.removed ? change.value : []
    const added = change.added ? change.value : next?.added ? next.value : []
    if (change.removed && next?.added) c++
    const pairs = Math.min(removed.length, added.length)
    const later: Line[] = []
    for (let k = 0; k < Math.max(removed.length, added.length); k++) {
      const parts = k < pairs ? diffWords(removed[k]!, added[k]!, options) : []
      const close = k < pairs && similarity(parts) >= 0.4
      if (k < removed.length) lines.push({ kind: 'removed', before: ++i, parts: close ? parts.filter((p) => p.kind !== 'added') : [{ kind: 'removed', text: removed[k]! }] })
      if (k < added.length) later.push({ kind: 'added', after: ++j, parts: close ? parts.filter((p) => p.kind !== 'removed') : [{ kind: 'added', text: added[k]! }] })
    }
    lines.push(...later)
  }
  return lines
}

export function countChanges(lines: Line[]): { added: number; removed: number } {
  return { added: lines.filter((l) => l.kind === 'added').length, removed: lines.filter((l) => l.kind === 'removed').length }
}
