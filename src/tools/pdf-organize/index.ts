import './style.css'
import type { PDFDocument } from 'pdf-lib'
import { bytesToBlob, downloadBlob, errorMessage, formatBytes, splitName, UserError } from '../../core/files'
import { openPdfForView } from '../../core/pdf'
import type { ToolModule } from '../../core/types'
import { button, el, field, fileDrop, panel, toast } from '../../core/ui'
import { openSource } from '../../core/pdf-copy'
import { buildPdf, initialPages, moveBefore, moveTo, type Pages, type Picked, remove, rotate, samePages, shift } from './logic'
import { createThumbs, type Thumbs } from './thumbs'

const THUMB = 150
const TURN: Record<number, string> = { 90: '右 90°', 180: '180°', 270: '左 90°' }

interface Tile {
  root: HTMLElement
  thumb: HTMLElement
  no: HTMLElement
  note: HTMLElement
}

export default {
  mount(root) {
    let src: PDFDocument | undefined
    let thumbs: Thumbs | undefined
    let visit = 0 // 別のファイルを開いたり道具を離れたりしたら、前の読み込みの結果を捨てるための番号
    let saving = false
    let left = false // 道具を離れたら、途中の保存の結果を捨てる
    let pages: Pages = []
    let history: Pages[] = []
    let tiles = new Map<number, Tile>()
    const picked = new Set<number>()
    let current = -1 // キーボードの現在地（source）
    let anchor = -1 // Shift を押しながら選ぶときの始点（source）
    let dragging: Picked | undefined
    let dropAt = -1

    const indexOf = (source: number) => pages.findIndex((p) => p.source === source)
    const grid = el('div', { class: 'pages', role: 'listbox', 'aria-multiselectable': 'true', 'aria-label': 'ページの一覧', 'aria-describedby': 'organize-keys' })
    const empty = el('p', { class: 'message' }, 'すべてのページを削除しました。「元に戻す」で戻せます。')
    const status = el('p', { class: 'picked', role: 'status' })
    const position = el('input', { type: 'number', min: 1, step: 1, placeholder: '番号', 'aria-label': '移す先の番号' })
    const name = el('input', { type: 'text' })

    /** 画面を今の並びに合わせる。要素は作り直さず動かすだけにして、描いた縮小画像を保つ */
    const render = () => {
      const active = document.activeElement
      const inGrid = grid.contains(active)
      if (indexOf(current) < 0) current = pages[0]?.source ?? -1
      let next = grid.firstChild
      for (const [i, page] of pages.entries()) {
        const tile = tiles.get(page.source)!
        if (tile.root === next) next = next.nextSibling
        else grid.insertBefore(tile.root, next)
        const on = picked.has(page.source)
        tile.root.setAttribute('aria-selected', String(on))
        tile.root.tabIndex = page.source === current ? 0 : -1
        tile.root.setAttribute(
          'aria-label',
          `${i + 1} 番目${page.source === i ? '' : `、もとは ${page.source + 1} ページ`}${page.turn ? `、右へ ${page.turn} 度回転` : ''}`,
        )
        tile.no.textContent = String(i + 1)
        tile.note.textContent = [page.source === i ? '' : `もと ${page.source + 1}`, TURN[page.turn]].filter(Boolean).join('・')
        const canvasTurn = page.turn ? `rotate(${page.turn}deg)` : ''
        if (tile.thumb.style.transform !== canvasTurn) tile.thumb.style.transform = canvasTurn
      }
      while (next) {
        const gone = next
        next = next.nextSibling
        gone.remove()
      }
      empty.hidden = pages.length > 0 || !src
      grid.hidden = pages.length === 0
      status.textContent = picked.size ? `${pages.length} ページのうち ${picked.size} ページを選択中` : `${pages.length} ページ。動かすページを選んでください。`
      for (const b of needPick) b.disabled = picked.size === 0
      position.disabled = picked.size === 0
      position.max = String(pages.length)
      undo.disabled = history.length === 0
      all.disabled = pages.length === 0
      all.textContent = picked.size > 0 && picked.size === pages.length ? '選択を外す' : 'すべて選ぶ'
      save.disabled = saving || pages.length === 0
      // 押したボタンが使えなくなったり、動かしたページの焦点が外れたりしたら、いまのページへ戻す
      if (inGrid || (active instanceof HTMLButtonElement && active.disabled && work.contains(active))) focusCurrent()
    }
    const focusCurrent = () => {
      const tile = tiles.get(current)?.root
      if (!tile?.isConnected) return undo.focus()
      tile.focus({ preventScroll: true })
      tile.scrollIntoView({ block: 'nearest' })
    }
    const change = (next: Pages) => {
      if (samePages(pages, next)) return
      history.push(pages)
      pages = next
      render()
    }
    const drop = (targets: Picked) => {
      // 消したあとは、すぐ後ろ（なければ前）のページを現在地にする
      const at = indexOf(pages.find((p) => targets.has(p.source))?.source ?? -1)
      const next = remove(pages, targets)
      current = next[Math.min(at, next.length - 1)]?.source ?? -1
      const count = targets.size
      for (const source of [...targets]) picked.delete(source)
      change(next)
      toast(`${count} ページを削除しました。「元に戻す」で戻せます。`)
    }
    const goBack = () => {
      const before = history.pop()
      if (!before) return
      pages = before
      render()
    }
    const selectAll = () => {
      const every = picked.size === pages.length
      picked.clear()
      if (!every) for (const p of pages) picked.add(p.source)
      render()
    }
    const toggle = (source: number, range: boolean) => {
      const from = indexOf(anchor)
      const to = indexOf(source)
      if (range && from >= 0) for (const p of pages.slice(Math.min(from, to), Math.max(from, to) + 1)) picked.add(p.source)
      else if (picked.has(source)) picked.delete(source)
      else picked.add(source)
      anchor = current = source
      render()
    }
    const sendTo = () => {
      const n = Number(position.value)
      if (!position.value || !Number.isInteger(n) || n < 1 || n > pages.length) return toast(`移す先は 1 から ${pages.length} までの番号で入れてください。`, 'error')
      current = pages.find((p) => picked.has(p.source))!.source
      change(moveTo(pages, picked, n))
      tiles.get(current)?.root.scrollIntoView({ block: 'nearest' })
    }
    position.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.isComposing) sendTo()
    })

    const needPick = [
      button('← 前へ', { label: '選んだページを1つ前へ', onClick: () => change(shift(pages, picked, -1)) }),
      button('後ろへ →', { label: '選んだページを1つ後ろへ', onClick: () => change(shift(pages, picked, 1)) }),
      button('↺ 左に回す', { label: '選んだページを左へ90度回す', onClick: () => change(rotate(pages, picked, -90)) }),
      button('↻ 右に回す', { label: '選んだページを右へ90度回す', onClick: () => change(rotate(pages, picked, 90)) }),
      button('削除', { kind: 'danger', label: '選んだページを削除', onClick: () => drop(new Set(picked)) }),
      button('番目へ移す', { onClick: sendTo }),
    ]
    const send = needPick.at(-1)!
    const undo = button('元に戻す', { onClick: goBack })
    const all = button('すべて選ぶ', { onClick: selectAll })
    const save = button('この順番で保存', {
      kind: 'primary',
      onClick: async () => {
        if (!src) return
        // 保存の間も並びや名前を変えられるので、押したときの内容を控えておく
        const [from, order] = [src, pages]
        const fileName = `${name.value.trim().replace(/\.pdf$/i, '') || '並べ替え'}.pdf`
        saving = true
        await new Promise((resolve) => setTimeout(resolve)) // 「処理中」の見た目を先に出す
        try {
          const bytes = await buildPdf(from, order)
          if (left) return
          downloadBlob(bytesToBlob(bytes, 'application/pdf'), fileName)
          toast(`保存しました（${formatBytes(bytes.length)}）。`)
        } catch (e) {
          throw e instanceof UserError ? e : new UserError(errorMessage(e, 'PDF を作れませんでした。ファイルの一部が壊れているかもしれません。'))
        } finally {
          saving = false
          setTimeout(render) // button() が押せる状態に戻したあとで、いまの並びに合わせ直す
        }
      },
    })

    const makeTile = (source: number): Tile => {
      const thumb = el('span', { class: 'thumb' })
      const no = el('span', { class: 'no' })
      const note = el('span', { class: 'note' })
      const tile = el(
        'div',
        { class: 'page', role: 'option', draggable: 'true' },
        el('span', { class: 'frame' }, thumb),
        el('span', { class: 'caption' }, no, note),
        el('span', { class: 'tick', 'aria-hidden': 'true' }, '✓'),
      )
      tile.addEventListener('click', (e) => toggle(source, e.shiftKey))
      // Tab やクリックで焦点が移ったときも、キーボードの現在地をそろえる
      tile.addEventListener('focus', () => {
        const before = tiles.get(current)
        if (before) before.root.tabIndex = -1
        current = source
        tile.tabIndex = 0
      })
      tile.addEventListener('dragstart', (e) => {
        // 選んだページをつかんだら選んだ全部を、ほかのページをつかんだらその1枚だけを動かす
        dragging = picked.has(source) ? new Set(picked) : new Set([source])
        current = source
        e.dataTransfer!.effectAllowed = 'move'
        e.dataTransfer!.setData('text/plain', String(source + 1))
        for (const s of dragging) tiles.get(s)?.root.classList.add('is-dragging')
      })
      tile.addEventListener('dragend', endDrag)
      return { root: tile, thumb, no, note }
    }
    const clearMark = () => grid.querySelector('.drop-before, .drop-after')?.classList.remove('drop-before', 'drop-after')
    const endDrag = () => {
      dragging = undefined
      dropAt = -1
      clearMark()
      for (const t of tiles.values()) t.root.classList.remove('is-dragging')
    }
    grid.addEventListener('dragover', (e) => {
      if (!dragging) return
      e.preventDefault()
      const tile = (e.target as Element).closest('.page')
      if (!tile) return // すき間では、直前に示した場所のままにする
      const box = tile.getBoundingClientRect()
      const after = e.clientX > box.left + box.width / 2
      dropAt = [...grid.children].indexOf(tile) + (after ? 1 : 0)
      clearMark()
      tile.classList.add(after ? 'drop-after' : 'drop-before')
    })
    grid.addEventListener('drop', (e) => {
      if (!dragging) return
      e.preventDefault()
      e.stopPropagation()
      const targets = dragging
      const at = dropAt
      endDrag()
      if (at >= 0) change(moveBefore(pages, targets, at))
    })

    grid.addEventListener('keydown', (e) => {
      const at = indexOf(current)
      if (at < 0 || e.altKey) return
      const columns = getComputedStyle(grid).gridTemplateColumns.split(' ').length
      const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -columns, ArrowDown: columns }[e.key]
      const targets = picked.has(current) ? picked : new Set([current])
      const mod = e.ctrlKey || e.metaKey
      const go = (index: number) => {
        current = pages[Math.min(Math.max(index, 0), pages.length - 1)]!.source
        render()
      }
      if (step && mod) change(shift(pages, targets, step))
      else if (step) {
        // 上下は、行き先の段がなければ動かない
        if (Math.abs(step) === 1 || (at + step >= 0 && at + step < pages.length)) go(at + step)
      } else if (e.key === 'Home') go(0)
      else if (e.key === 'End') go(pages.length - 1)
      else if (e.key === ' ' || e.key === 'Enter') toggle(current, e.shiftKey)
      else if (e.key === 'Delete' || e.key === 'Backspace') drop(new Set(targets))
      else if (e.key.toLowerCase() === 'r' && !mod) change(rotate(pages, targets, e.shiftKey ? -90 : 90))
      else if (e.key.toLowerCase() === 'a' && mod) {
        if (picked.size < pages.length) selectAll()
      } else if (e.key === 'Escape') {
        picked.clear()
        render()
      } else return
      e.preventDefault()
    })
    // ボタンを押したあとなど、焦点が一覧の外にあっても Ctrl+Z を受ける
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.key.toLowerCase() !== 'z') return
      if (!src || (e.target instanceof HTMLElement && e.target.closest('input, textarea, select'))) return
      e.preventDefault()
      goBack()
    }
    document.addEventListener('keydown', onKey)

    const work = panel(
      'ページの並び',
      field('保存する名前', name, '文字は画像にせず、そのまま残します。しおり、文書のタイトルなどの情報、フォームに書き込む機能は引き継ぎません。'),
      el(
        'p',
        { class: 'hint', id: 'organize-keys' },
        'クリックで選び、ボタンかドラッグで動かします。Shift を押しながらクリックすると、間のページもまとめて選びます。キーボードでは、矢印で移動、スペースで選択、Ctrl+矢印で並べ替え、R で回転、Delete で削除、Ctrl+Z で元に戻します。',
      ),
      el(
        'div',
        { class: 'tools', role: 'group', 'aria-label': 'ページの操作' },
        el('div', { class: 'tool-top' }, status, save),
        el('div', { class: 'tool-buttons' }, ...needPick.slice(0, -1), el('span', { class: 'send' }, position, send), all, undo),
      ),
      grid,
      empty,
    )
    const loading = el('p', { class: 'message', role: 'status', hidden: true }, 'PDF を読み込んでいます…')

    root.append(
      fileDrop({
        accept: 'application/pdf,.pdf',
        title: 'PDFをここに置く',
        async onFiles([file]) {
          const mine = ++visit
          loading.hidden = false
          try {
            const data = await file!.arrayBuffer()
            const opened = await openSource(data)
            const view = await openPdfForView(data)
            if (mine !== visit) return void view.loadingTask.destroy()
            if (view.numPages !== opened.getPageCount()) {
              void view.loadingTask.destroy()
              throw new UserError('ページの数を正しく読み取れませんでした。ファイルの一部が壊れているかもしれません。')
            }
            thumbs?.stop()
            thumbs = createThumbs(view, THUMB)
            src = opened
            pages = initialPages(view.numPages)
            history = []
            picked.clear()
            current = 0
            anchor = -1
            endDrag()
            tiles = new Map(pages.map((p) => [p.source, makeTile(p.source)]))
            grid.replaceChildren()
            position.value = ''
            name.value = `${splitName(file!.name).base}_並べ替え.pdf`
            work.hidden = false
            render()
            for (const [source, tile] of tiles) thumbs.watch(tile.thumb, source + 1)
          } finally {
            if (mine === visit) loading.hidden = true
          }
        },
      }),
      loading,
      work,
    )
    work.hidden = true
    return () => {
      visit++
      left = true
      thumbs?.stop()
      document.removeEventListener('keydown', onKey)
    }
  },
} satisfies ToolModule
