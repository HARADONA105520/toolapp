import { Marked, type Tokens } from 'marked'
import { UserError } from '../../core/files'

/**
 * 「これは**「重要」**です」のように、記号の外側に空白がない強調も太字にする。
 * 標準の決まり（CommonMark）では空白が必要で、日本語の文章では ** がそのまま残ってしまうため。
 */
const japaneseStrong = {
  name: 'strong',
  level: 'inline' as const,
  start: (src: string) => src.indexOf('**'),
  tokenizer(this: { lexer: { inlineTokens: (s: string) => Tokens.Generic[] } }, src: string): Tokens.Generic | undefined {
    // `…` の中の ** と、\* のように打ち消した記号では区切らない
    const m = /^\*\*(?![\s*])((?:`[^`\n]+`|\\.|[^*`\\\n])+)\*\*(?!\*)/.exec(src)
    if (!m || /\s$/.test(m[1]!) || !/^\p{P}|\p{P}$/u.test(m[1]!)) return undefined
    return { type: 'strong', raw: m[0], text: m[1]!, tokens: this.lexer.inlineTokens(m[1]!) }
  },
}

const marked = new Marked({ gfm: true, extensions: [japaneseStrong] })

const TOO_DEEP = '引用（>）や箇条書きの入れ子が深すぎて、表示できません。入れ子を浅くしてください。'
/** ブラウザは 500 段ほどで入れ子を打ち切り、そこから先の形が崩れる */
const MAX_DEPTH = 400

function isTooDeep(html: string): boolean {
  const open: string[] = []
  for (const m of html.matchAll(/<(\/?)(blockquote|ul|ol|li)\b/gi)) {
    const name = m[2]!.toLowerCase()
    if (m[1]) {
      const at = open.lastIndexOf(name)
      if (at >= 0) open.length = at
    } else if (name !== 'li' || open.at(-1) !== 'li') {
      // </li> は省けるので、<li> が続くときは前の項目が終わったと見なす
      open.push(name)
      if (open.length > MAX_DEPTH) return true
    }
  }
  return false
}

/** Markdown を HTML にする。安全な形ではないので、画面に出す前に必ず render.ts の cleanHtml を通す */
export function toHtml(markdown: string, options: { breaks: boolean }): string {
  let html: string
  try {
    html = marked.parse(markdown, { async: false, breaks: options.breaks })
  } catch (e) {
    // 呼び出しが深くなりすぎたときのエラーは、Firefox だけ InternalError という別の種類になる
    if (e instanceof RangeError || (e as Error)?.name === 'InternalError') throw new UserError(TOO_DEEP)
    throw e
  }
  if (isTooDeep(html)) throw new UserError(TOO_DEEP)
  return html
}

/** 先頭の「---」で囲まれた設定欄（YAML front matter）を分ける。title だけは題名として使う */
export function splitFrontMatter(source: string): { body: string; title: string; found: boolean } {
  const text = source.replace(/^\ufeff/, '').replace(/\r\n?/g, '\n')
  const m = /^---[ \t]*\n((?:[^\n]*\n)*?)(?:---|\.\.\.)[ \t]*(?:\n|$)/.exec(text)
  // 「名前: 値」の行がなければ、ただの区切り線と見なす
  if (!m || !/^[\w-]+[ \t]*:/m.test(m[1]!)) return { body: text, title: '', found: false }
  const title = /^title[ \t]*:[ \t]*(.*)$/m.exec(m[1]!)?.[1]?.trim().replace(/^(["'])(.*)\1$/, '$2') ?? ''
  return { body: text.slice(m[0].length), title, found: true }
}

export type UrlKind =
  /** http(s) の外のサイト */
  | 'external'
  /** 中に埋め込まれた画像 */
  | 'data'
  /** 同じ文書の中の見出し */
  | 'anchor'
  /** メール・電話 */
  | 'contact'
  /** ほかのファイル（この道具からは開けない） */
  | 'file'
  | 'none'

export function classifyUrl(raw: string | null): UrlKind {
  // ブラウザと同じように、前後の空白と、途中のタブ・改行を無視する
  // eslint-disable-next-line no-control-regex
  const url = (raw ?? '').replace(/^[\u0000-\u0020]+|[\u0000-\u0020]+$|[\t\r\n]/g, '')
  if (!url) return 'none'
  if (url.startsWith('#')) return 'anchor'
  if (/^(?:https?:)?\/\//i.test(url)) return 'external'
  if (/^data:image\//i.test(url)) return 'data'
  if (/^(?:mailto|tel):/i.test(url)) return 'contact'
  return 'file'
}

/** 見出しの文字から、リンク先の名前を作る関数。GitHub と同じく、記号を除き、空白を - にし、重なりに番号を付ける */
export function createSlugger(): (heading: string) => string {
  const used = new Set<string>()
  // 同じ見出しが何万個あっても毎回1から探さないよう、次の番号を覚えておく
  const nextNumber = new Map<string, number>()
  return (heading) => {
    const base = heading.trim().toLowerCase().replace(/[^\p{L}\p{M}\p{N}\p{Pc}\- ]/gu, '').replace(/ /g, '-') || '見出し'
    let slug = base
    let n = nextNumber.get(base) ?? 1
    while (used.has(slug)) slug = `${base}-${n++}`
    nextNumber.set(base, n)
    used.add(slug)
    return slug
  }
}

export const escapeHtml = (s: string): string => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)

/** 1ファイルで完結する HTML を作る。body は cleanHtml を通したもの */
export function buildPage(page: { title: string; css: string; body: string }): string {
  return `<!doctype html>
<html lang="ja">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:">
<meta name="color-scheme" content="light dark">
<title>${escapeHtml(page.title)}</title>
<style>
${page.css.trim()}
</style>
</head>
<body>
<article>
${page.body.trim()}
</article>
</body>
</html>
`
}

/** 文字のファイルを読む。UTF-8 か UTF-16（BOM 付き）でなければ Shift_JIS と見なす */
export function decodeText(bytes: Uint8Array): { text: string; encoding: string } {
  const bom16 = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le' : bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : ''
  for (const encoding of bom16 ? [bom16] : ['utf-8', 'shift_jis']) {
    try {
      const decoded = new TextDecoder(encoding, { fatal: true }).decode(bytes)
      if (!decoded.includes('\0')) return { text: decoded, encoding }
    } catch {
      // 次の文字コードを試す
    }
  }
  throw new UserError('文字のファイルとして読めませんでした。UTF-8 か Shift_JIS で保存し直してください。')
}
