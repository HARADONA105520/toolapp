/** 道具の分類。画面の引き出しの並び順は CATEGORIES の順。 */
export type CategoryId = 'pdf' | 'image' | 'table' | 'text' | 'make'

export interface Category {
  id: CategoryId
  label: string
}

export const CATEGORIES: readonly Category[] = [
  { id: 'pdf', label: 'PDF' },
  { id: 'image', label: '画像' },
  { id: 'table', label: '表・データ' },
  { id: 'text', label: '文章' },
  { id: 'make', label: '作る・調べる' },
]

/**
 * 道具の見出し情報。src/tools/<id>/meta.ts の default export にする。
 * 一覧を出すために起動時に全部読むので、meta.ts から重い部品を import しないこと。
 */
export interface ToolMeta {
  /** フォルダ名と同じ。URL は #/<id> になる */
  id: string
  /** 一覧に出る名前。「〜する」で終わる短い言い切り（例: PDFをつなげる） */
  name: string
  /** 一覧に出る1文の説明 */
  description: string
  category: CategoryId
  /** 検索用の別の言い方（例: 結合, merge, まとめる） */
  keywords: string[]
  /** 分類の中の並び順。小さいほど上 */
  order: number
}

/** 道具の画面。src/tools/<id>/index.ts の default export にする。 */
export interface ToolModule {
  /**
   * root の中に画面を作る。後片付け（ObjectURL・タイマー・カメラ・document への listener など）が
   * 必要なら関数を返す。道具を離れるときに必ず1回呼ばれる。
   */
  mount(root: HTMLElement): void | (() => void)
}
