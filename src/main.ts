import './style.css'
import { errorMessage } from './core/files'
import { loadTool, searchTools, tools } from './core/registry'
import { CATEGORIES, type ToolMeta } from './core/types'
import { el } from './core/ui'

const APP = '道具箱'

const search = el('input', { type: 'search', id: 'tool-search', placeholder: '道具を探す（例: 結合）', autocomplete: 'off', 'aria-label': '道具を探す' })
const nav = el('nav', { 'aria-label': '道具の一覧' })
const menuButton = el('button', { type: 'button', class: 'btn btn-normal menu-button', 'aria-expanded': 'false', 'aria-controls': 'sidebar' }, '道具の一覧')
const sidebar = el(
  'aside',
  { id: 'sidebar', class: 'sidebar' },
  el('a', { href: '#/', class: 'brand' }, el('img', { src: './icon.svg', alt: '', width: 30, height: 30 }), el('span', {}, APP)),
  el('div', { class: 'search' }, search),
  nav,
  el('p', { class: 'promise' }, 'ファイルはこのブラウザの中だけで処理します。外へは送りません。'),
)
const main = el('main', { id: 'main', tabindex: '-1' })
document.body.append(el('div', { class: 'topbar' }, menuButton, el('a', { href: '#/' }, APP)), sidebar, main)

const currentId = (): string => {
  const id = location.hash.replace(/^#\/?/, '').split('?')[0] ?? ''
  try {
    return decodeURIComponent(id)
  } catch {
    return '' // 「%」だけのような、読めない住所は最初の画面にする
  }
}

function toolGroups(list: readonly ToolMeta[], render: (t: ToolMeta) => HTMLElement, headingLevel: 'h2' | 'h3'): HTMLElement[] {
  return CATEGORIES.flatMap((c) => {
    const inside = list.filter((t) => t.category === c.id)
    return inside.length ? [el('section', { class: 'drawer' }, el(headingLevel, {}, c.label), el('ul', {}, ...inside.map((t) => el('li', {}, render(t)))))] : []
  })
}

function renderNav(): void {
  const found = searchTools(search.value)
  const id = currentId()
  nav.replaceChildren(
    ...(found.length
      ? toolGroups(found, (t) => el('a', { href: `#/${t.id}`, 'aria-current': t.id === id ? 'page' : undefined }, t.name), 'h2')
      : [el('p', { class: 'empty' }, `「${search.value}」に合う道具はありません。`)]),
  )
}

function closeMenu(): void {
  document.body.classList.remove('menu-open')
  menuButton.setAttribute('aria-expanded', 'false')
}
menuButton.addEventListener('click', () => {
  const open = document.body.classList.toggle('menu-open')
  menuButton.setAttribute('aria-expanded', String(open))
  if (open) search.focus()
})

function renderHome(): void {
  document.title = APP
  main.replaceChildren(
    el('header', { class: 'tool-head' }, el('h1', {}, '何をしますか'), el('p', {}, `${tools.length} 個の道具があります。名前や用途で探すこともできます。`)),
    el('div', { class: 'home-grid' }, ...toolGroups(tools, (t) => el('a', { href: `#/${t.id}`, class: 'tool-link' }, el('strong', {}, t.name), el('span', {}, t.description)), 'h2')),
  )
}

let cleanup: (() => void) | undefined
let visit = 0

async function show(): Promise<void> {
  const mine = ++visit
  try {
    cleanup?.()
  } catch (e) {
    console.error(e)
  }
  cleanup = undefined
  closeMenu()
  renderNav()
  nav.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest' }) // 一覧の下のほうにある道具でも、いまの場所が見えるように
  const id = currentId()
  const meta = tools.find((t) => t.id === id)
  window.scrollTo(0, 0)
  if (!meta) {
    renderHome()
    return
  }
  document.title = `${meta.name} — ${APP}`
  const root = el('div', { class: 'tool-body', dataset: { tool: meta.id } }, el('p', { class: 'loading' }, '準備しています…'))
  main.replaceChildren(el('header', { class: 'tool-head' }, el('h1', {}, meta.name), el('p', {}, meta.description)), root)
  try {
    const mod = await loadTool(id)
    if (mine !== visit) return // 読み込む間に別の道具へ移った
    root.replaceChildren()
    cleanup = mod?.mount(root) ?? undefined
  } catch (e) {
    if (mine !== visit) return
    root.replaceChildren(el('p', { class: 'message message-error', role: 'alert' }, errorMessage(e, '道具を開けませんでした。ページを読み込み直してください。')))
  }
}

search.addEventListener('input', renderNav)
search.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.isComposing) nav.querySelector('a')?.click()
  if (e.key === 'Escape') {
    search.value = ''
    renderNav()
  }
})
document.addEventListener('keydown', (e) => {
  const typing = e.target instanceof HTMLElement && e.target.closest('input, textarea, select, [contenteditable=true]')
  if (e.key === '/' && !typing && !e.ctrlKey && !e.metaKey && !e.altKey) {
    e.preventDefault()
    search.focus()
    search.select()
  }
})
// 受け取り場所の外に落としたファイルで、ページ自体が切り替わってしまうのを防ぐ
window.addEventListener('dragover', (e) => e.preventDefault())
window.addEventListener('drop', (e) => e.preventDefault())
window.addEventListener('hashchange', () => void show().then(() => main.focus({ preventScroll: true })))
void show()
