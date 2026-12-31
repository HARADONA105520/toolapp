import { CATEGORIES, type ToolMeta, type ToolModule } from './types'

const metas = import.meta.glob<ToolMeta>('../tools/*/meta.ts', { eager: true, import: 'default' })
const modules = import.meta.glob<ToolModule>('../tools/*/index.ts', { import: 'default' })

const categoryRank = new Map(CATEGORIES.map((c, i) => [c.id, i]))

export const tools: readonly ToolMeta[] = Object.values(metas).sort(
  (a, b) => categoryRank.get(a.category)! - categoryRank.get(b.category)! || a.order - b.order || a.id.localeCompare(b.id),
)

export const loadTool = (id: string): Promise<ToolModule> | undefined => modules[`../tools/${id}/index.ts`]?.()

/** ひらがな・カタカナ、全角・半角、大文字・小文字を区別しない形にする */
export const normalize = (s: string): string =>
  s.normalize('NFKC').toLowerCase().replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60))

/** 空白で区切った語をすべて含む道具だけを返す */
export function searchTools(query: string, list: readonly ToolMeta[] = tools): ToolMeta[] {
  const words = normalize(query).split(/\s+/).filter(Boolean)
  return list.filter((t) => {
    const hay = normalize([t.name, t.description, t.id, ...t.keywords].join(' '))
    return words.every((w) => hay.includes(w))
  })
}
