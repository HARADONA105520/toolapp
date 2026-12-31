/** 画面の部品。どの道具も同じ見た目と操作になるよう、ここの部品を使う。 */
import { errorMessage, formatBytes } from './files'

type Child = Node | string | null | undefined | false
type Props = Record<string, unknown>

/**
 * 要素を作る。文字列の子は必ずテキストとして入る（HTML として解釈しない）。
 * props: class / style(文字列) / dataset / on(イベント) / 属性（true は属性名だけ、false・null は付けない）。
 * value・checked・disabled・htmlFor などはプロパティとして入れる。
 */
export function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  // select の value のように、子が入ってからでないと効かないものを後回しにする
  const late: [string, unknown][] = []
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null) continue
    if (key === 'class') node.className = String(value)
    else if (key === 'on') {
      for (const [type, fn] of Object.entries(value as Record<string, EventListener>)) node.addEventListener(type, fn)
    } else if (key === 'dataset') Object.assign(node.dataset, value)
    else if (['value', 'checked', 'disabled', 'htmlFor', 'textContent', 'hidden', 'selected', 'open'].includes(key)) late.push([key, value])
    else if (value === false) continue
    else node.setAttribute(key, value === true ? '' : String(value))
  }
  for (const child of children) if (child !== null && child !== undefined && child !== false) node.append(child)
  for (const [key, value] of late) (node as unknown as Props)[key] = value
  return node
}

let uid = 0
export const nextId = (prefix = 'f'): string => `${prefix}-${++uid}`

export interface ButtonOptions {
  /** primary は1画面に1つ。その道具の「実行」だけに使う */
  kind?: 'primary' | 'normal' | 'quiet' | 'danger'
  onClick?: (e: MouseEvent) => void | Promise<void>
  disabled?: boolean
  /** 文字だけでは何の操作か分からないとき（↑ や × など）の読み上げ用の名前 */
  label?: string
}

/**
 * ボタン。onClick が Promise を返す間は押せなくなり、二重に実行されない。
 * 処理中に道具が disabled を書き換えても押せるようにはならず、終わったときにその値が効く。
 */
export function button(text: string, opts: ButtonOptions = {}): HTMLButtonElement {
  const b = el('button', { type: 'button', class: `btn btn-${opts.kind ?? 'normal'}`, disabled: opts.disabled ?? false, 'aria-label': opts.label }, text)
  if (opts.onClick) {
    const fn = opts.onClick
    const native = Object.getOwnPropertyDescriptor(HTMLButtonElement.prototype, 'disabled')!
    let busy = false
    let wanted = b.disabled
    const apply = () => native.set!.call(b, busy || wanted)
    Object.defineProperty(b, 'disabled', {
      configurable: true,
      get: () => native.get!.call(b) as boolean,
      set(v: boolean) {
        wanted = v
        apply()
      },
    })
    b.addEventListener('click', async (e) => {
      const result = fn(e)
      if (!(result instanceof Promise)) return
      busy = true
      apply()
      b.setAttribute('aria-busy', 'true')
      try {
        await result
      } catch (err) {
        toast(errorMessage(err), 'error')
      } finally {
        busy = false
        apply()
        b.removeAttribute('aria-busy')
      }
    })
  }
  return b
}

/** ラベル付きの入力欄。control には input / select / textarea を渡す */
export function field(label: string, control: HTMLElement, hint?: string): HTMLElement {
  if (!control.id) control.id = nextId()
  const hintId = hint ? `${control.id}-hint` : undefined
  if (hintId) control.setAttribute('aria-describedby', hintId)
  return el('div', { class: 'field' }, el('label', { htmlFor: control.id }, label), control, hint && el('p', { class: 'hint', id: hintId }, hint))
}

export function select<T extends string>(options: readonly { value: T; label: string }[], value: T, onChange?: (v: T) => void): HTMLSelectElement {
  return el(
    'select',
    { value, on: onChange ? { change: (e: Event) => onChange((e.target as HTMLSelectElement).value as T) } : undefined },
    ...options.map((o) => el('option', { value: o.value }, o.label)),
  )
}

/** チェックボックス。input は .querySelector('input') で取れる */
export function checkbox(label: string, checked: boolean, onChange?: (v: boolean) => void): HTMLLabelElement {
  const input = el('input', { type: 'checkbox', checked, on: onChange ? { change: (e: Event) => onChange((e.target as HTMLInputElement).checked) } : undefined })
  return el('label', { class: 'check' }, input, el('span', {}, label))
}

/** 2〜5個から1つ選ぶ切り替え。矢印キーでも動く（中身はラジオボタン） */
export function segmented<T extends string>(legend: string, options: readonly { value: T; label: string }[], value: T, onChange: (v: T) => void): HTMLFieldSetElement {
  const name = nextId('seg')
  return el(
    'fieldset',
    { class: 'segmented' },
    el('legend', {}, legend),
    el(
      'div',
      { class: 'segmented-items' },
      ...options.map((o) =>
        el(
          'label',
          {},
          el('input', { type: 'radio', name, value: o.value, checked: o.value === value, on: { change: () => onChange(o.value) } }),
          el('span', {}, o.label),
        ),
      ),
    ),
  )
}

export interface DropOptions {
  /** input の accept と同じ書き方。例: 'application/pdf,.pdf' */
  accept: string
  multiple?: boolean
  /** 例: 「PDFをここに置く」 */
  title: string
  hint?: string
  onFiles: (files: File[]) => void | Promise<void>
}

export function matchesAccept(file: { name: string; type: string }, accept: string): boolean {
  const rules = accept.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean)
  if (rules.length === 0) return true
  const name = file.name.toLowerCase()
  const type = file.type.toLowerCase()
  return rules.some((r) => (r.startsWith('.') ? name.endsWith(r) : r.endsWith('/*') ? type.startsWith(r.slice(0, -1)) : type === r))
}

/** ファイルを受け取る場所。クリック・ドロップ・Ctrl+V の貼り付けに対応する */
export function fileDrop(opts: DropOptions): HTMLElement {
  const input = el('input', { type: 'file', accept: opts.accept, multiple: opts.multiple ?? false, class: 'visually-hidden' })
  const give = async (list: Iterable<File>) => {
    const all = [...list]
    if (all.length === 0) return
    const ok = all.filter((f) => matchesAccept(f, opts.accept))
    if (ok.length < all.length) toast(`この道具で扱えないファイルを ${all.length - ok.length} 件はずしました。`, 'error')
    if (ok.length === 0) return
    if (!opts.multiple && ok.length > 1) toast('1つずつ扱う道具なので、最初のファイルだけを開きます。')
    try {
      await opts.onFiles(opts.multiple ? ok : ok.slice(0, 1))
    } catch (e) {
      toast(errorMessage(e), 'error')
    }
  }
  input.addEventListener('change', () => {
    const files = [...(input.files ?? [])]
    input.value = '' // 同じファイルをもう一度選べるようにする
    void give(files)
  })
  const zone = el(
    'label',
    { class: 'drop' },
    input,
    el('span', { class: 'drop-title' }, opts.title),
    el('span', { class: 'drop-hint' }, opts.hint ?? 'クリックして選ぶか、ファイルをここへドラッグします'),
  )
  let depth = 0
  zone.addEventListener('dragenter', (e) => {
    e.preventDefault()
    depth++
    zone.classList.add('is-over')
  })
  zone.addEventListener('dragover', (e) => e.preventDefault())
  zone.addEventListener('dragleave', () => {
    depth = Math.max(0, depth - 1)
    if (depth === 0) zone.classList.remove('is-over')
  })
  zone.addEventListener('drop', (e) => {
    e.preventDefault()
    e.stopPropagation()
    depth = 0
    zone.classList.remove('is-over')
    void give(e.dataTransfer?.files ?? [])
  })
  // 貼り付けは画面のどこでも受ける。文字の入力欄にいるときと、画面から外れたあとは何もしない
  const onPaste = (e: ClipboardEvent) => {
    if (!zone.isConnected) return document.removeEventListener('paste', onPaste)
    if (e.defaultPrevented) return // 受け取る場所が2つある画面で、同じファイルが両方に入らないようにする
    const t = e.target
    if (t instanceof HTMLElement && t.closest('input:not([type=file]):not([type=checkbox]):not([type=radio]), textarea, [contenteditable=true]')) return
    const files = [...(e.clipboardData?.files ?? [])]
    if (files.length) {
      e.preventDefault()
      void give(files)
    }
  }
  document.addEventListener('paste', onPaste)
  return zone
}

export interface FileListOptions<T> {
  items: T[]
  name: (item: T) => string
  /** 名前の横に出す補足（ページ数・サイズなど） */
  detail?: (item: T) => string
  /** 並べ替えできるようにするか */
  sortable?: boolean
  /** 並べ替え・削除のあとに呼ばれる。items は書き換え済み */
  onChange: () => void
}

/** ファイルの一覧。↑↓とドラッグで並べ替え、×で外す。items を直接書き換える */
export function fileList<T>(opts: FileListOptions<T>): { root: HTMLElement; render: () => void } {
  const root = el('ol', { class: 'file-list' })
  let dragging = -1
  const move = (from: number, to: number) => {
    if (from === to || to < 0 || to >= opts.items.length) return
    const [item] = opts.items.splice(from, 1)
    opts.items.splice(to, 0, item!)
    render()
    opts.onChange()
  }
  const focusRow = (index: number, action: string) => {
    const target = root.children[index]?.querySelector<HTMLButtonElement>(`[data-action="${action}"]:not(:disabled)`) ?? root.children[index]?.querySelector<HTMLButtonElement>('button:not(:disabled)')
    target?.focus()
  }
  const render = () => {
    root.hidden = opts.items.length === 0
    root.replaceChildren(
      ...opts.items.map((item, i) => {
        const name = opts.name(item)
        const act = (text: string, action: string, label: string, disabled: boolean, fn: () => void) => {
          const b = button(text, { kind: 'quiet', label, disabled, onClick: fn })
          b.dataset.action = action
          return b
        }
        const li = el(
          'li',
          { draggable: opts.sortable ? 'true' : undefined },
          el('span', { class: 'file-name', title: name }, name),
          opts.detail && el('span', { class: 'file-detail' }, opts.detail(item)),
          el(
            'span',
            { class: 'file-actions' },
            opts.sortable && act('↑', 'up', `${name} を上へ`, i === 0, () => (move(i, i - 1), focusRow(i - 1, 'up'))),
            opts.sortable && act('↓', 'down', `${name} を下へ`, i === opts.items.length - 1, () => (move(i, i + 1), focusRow(i + 1, 'down'))),
            act('×', 'remove', `${name} を外す`, false, () => {
              opts.items.splice(i, 1)
              render()
              opts.onChange()
              focusRow(Math.min(i, opts.items.length - 1), 'remove')
            }),
          ),
        )
        if (opts.sortable) {
          li.addEventListener('dragstart', (e) => {
            dragging = i
            li.classList.add('is-dragging')
            e.dataTransfer?.setData('text/plain', name)
          })
          li.addEventListener('dragend', () => {
            dragging = -1
            li.classList.remove('is-dragging')
          })
          li.addEventListener('dragover', (e) => {
            if (dragging >= 0) e.preventDefault()
          })
          li.addEventListener('drop', (e) => {
            if (dragging < 0) return
            e.preventDefault()
            e.stopPropagation()
            const from = dragging
            dragging = -1 // 並べ替えると行が作り直され、dragend が届かないことがある
            move(from, i)
          })
        }
        return li
      }),
    )
  }
  render()
  return { root, render }
}

/** File 用の補足表示 */
export const fileSize = (f: { size: number }): string => formatBytes(f.size)

/** 画面の下に数秒出る知らせ。エラーは長めに出す */
export function toast(message: string, kind: 'info' | 'error' = 'info'): void {
  let host = document.querySelector<HTMLElement>('.toasts')
  if (!host) {
    host = el('div', { class: 'toasts', role: 'status', 'aria-live': 'polite' })
    document.body.append(host)
  }
  const t = el('div', { class: `toast toast-${kind}` }, message)
  host.append(t)
  setTimeout(() => t.remove(), kind === 'error' ? 8000 : 3500)
}

/** クリップボードへ写す */
export async function copyText(text: string, done = 'コピーしました。'): Promise<void> {
  try {
    await navigator.clipboard.writeText(text)
    toast(done)
  } catch {
    toast('コピーできませんでした。文字を選んで Ctrl+C を押してください。', 'error')
  }
}

/** 進み具合の表示。total が 0 なら隠れる */
export function progress(): { root: HTMLElement; set: (done: number, total: number, text?: string) => void; hide: () => void } {
  const bar = el('progress', { max: '1', value: 0, 'aria-label': '進み具合' })
  const text = el('span', { class: 'progress-text' })
  const root = el('div', { class: 'progress', hidden: true }, bar, text)
  return {
    root,
    set(done, total, label) {
      root.hidden = total <= 0
      bar.max = Math.max(total, 1)
      bar.value = done
      text.textContent = label ?? `${done} / ${total}`
    },
    hide() {
      root.hidden = true
    },
  }
}

/** 区切りのある面。title を渡すと見出しが付く */
export function panel(title: string | null, ...children: Child[]): HTMLElement {
  return el('section', { class: 'panel' }, title && el('h2', {}, title), ...children)
}

/** 横に並べる（狭い画面では折り返す） */
export const row = (...children: Child[]): HTMLElement => el('div', { class: 'row' }, ...children)

/** 左右2列（狭い画面では縦に並ぶ） */
export const columns = (...children: Child[]): HTMLElement => el('div', { class: 'columns' }, ...children)

/** 数字の一覧（文字数や合計など） */
export function stats(items: { label: string; value: string }[]): HTMLElement {
  return el('dl', { class: 'stats' }, ...items.map((s) => el('div', {}, el('dt', {}, s.label), el('dd', {}, s.value))))
}

/** 入力が続く間は待ち、止まってから ms 後に1回だけ実行する */
export function debounce<A extends unknown[]>(fn: (...args: A) => void, ms = 200): ((...args: A) => void) & { cancel: () => void } {
  let t: ReturnType<typeof setTimeout> | undefined
  const run = (...args: A) => {
    clearTimeout(t)
    t = setTimeout(() => fn(...args), ms)
  }
  run.cancel = () => clearTimeout(t)
  return run
}
