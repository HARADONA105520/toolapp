/** HTML を安全な形にし、外の画像とリンクを書き換える。DOM が要るので logic.ts と分けている */
import DOMPurify from 'dompurify'
import { classifyUrl, createSlugger } from './logic'

export interface Cleaned {
  html: string
  /** 最初の h1 の文字。なければ空 */
  heading: string
  /** 文字のリンクに置き換えた画像の数 */
  images: number
  /** リンクを外した、ほかのファイルへのリンクの数 */
  files: number
}

const TAGS = 'a abbr b blockquote br caption cite code col colgroup dd del details dfn div dl dt em figcaption figure h1 h2 h3 h4 h5 h6 hr i img input ins kbd li mark ol p pre q rp rt ruby s samp small span strong sub summary sup table tbody td tfoot th thead tr u ul var'.split(' ')
const ATTRS = ['href', 'src', 'alt', 'title', 'align', 'start', 'type', 'checked', 'disabled', 'colspan', 'rowspan', 'open', 'width', 'height']

export function cleanHtml(dirty: string): Cleaned {
  const safe = DOMPurify.sanitize(dirty, { ALLOWED_TAGS: TAGS, ALLOWED_ATTR: ATTRS, ALLOW_DATA_ATTR: false, ALLOW_ARIA_ATTR: false })
  // DOMParser の文書の中では画像の読み込みが始まらない。ここで外の画像をなくしてから画面に渡す
  const doc = new DOMParser().parseFromString(safe, 'text/html')
  let images = 0
  let files = 0

  for (const img of doc.querySelectorAll('img')) {
    const src = img.getAttribute('src')
    const kind = classifyUrl(src)
    if (kind === 'data') continue
    images++
    const label = `［画像：${img.getAttribute('alt')?.trim() || (kind === 'none' ? '説明なし' : src)}］`
    if (kind === 'external' && !img.closest('a')) {
      const a = doc.createElement('a')
      a.setAttribute('href', src!)
      a.textContent = label
      img.replaceWith(a)
    } else img.replaceWith(label)
  }

  // 本文の中の入力欄は、チェックリストの印だけを残す
  for (const input of doc.querySelectorAll('input')) {
    if (input.getAttribute('type') !== 'checkbox') input.remove()
    else {
      input.setAttribute('disabled', '')
      input.setAttribute('aria-label', input.hasAttribute('checked') ? '済み' : 'まだ')
      input.closest('li')?.classList.add('task')
    }
  }

  const slug = createSlugger()
  const ids = new Set<string>()
  for (const h of doc.querySelectorAll('h1, h2, h3, h4, h5, h6')) {
    h.id = slug(h.textContent ?? '')
    ids.add(h.id)
  }
  for (const a of doc.querySelectorAll('a')) {
    const href = a.getAttribute('href')
    const kind = classifyUrl(href)
    if (kind === 'external' || kind === 'contact') {
      // 「//」始まりは、保存した HTML をパソコンから開くと共有フォルダの場所と解釈されうる
      if (/^\s*\/\//.test(href!)) a.setAttribute('href', `https:${href!.trim()}`)
      a.setAttribute('target', '_blank')
      a.setAttribute('rel', 'noopener noreferrer')
    } else if (kind === 'anchor') {
      let id = href!.trim().slice(1)
      try {
        id = decodeURIComponent(id)
      } catch {
        // % の書き方が壊れているときは、そのままの文字で探す
      }
      const found = [id, id.toLowerCase()].find((x) => ids.has(x))
      if (found) a.setAttribute('href', `#${encodeURIComponent(found)}`)
      else a.removeAttribute('href')
    } else {
      if (kind === 'file') files++
      a.removeAttribute('href')
    }
  }

  // 広い表は、表だけを横に動かせるようにする
  for (const table of doc.querySelectorAll('table')) {
    const wrap = doc.createElement('div')
    wrap.className = 'table'
    table.replaceWith(wrap)
    wrap.append(table)
  }
  return { html: doc.body.innerHTML, heading: doc.querySelector('h1')?.textContent?.trim() ?? '', images, files }
}
