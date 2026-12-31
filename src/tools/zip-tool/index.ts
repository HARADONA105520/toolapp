import './style.css'
import { downloadBlob, errorMessage, formatBytes, splitName, UserError } from '../../core/files'
import type { ToolModule } from '../../core/types'
import { button, el, field, fileDrop, fileList, panel, progress, row, segmented, toast } from '../../core/ui'
import { checkInputs, type Entry, extract, extractBlob, type Input, makeZip, MAX_INPUT, MAX_UNPACKED, MAX_ZIP, type NameEncoding, type Opened, openZip, Stopped, suggestName } from './logic'
import { createFolder, droppedEntries, readDropped, showDirectoryPicker, writerFor } from './folder'

/** 一覧に並べる数の上限。多すぎると画面が重くなる */
const SHOWN = 300

/** ZIP に入れる1行分。フォルダは中のファイルをまとめて1行にする */
interface Item {
  label: string
  folder: boolean
  files: Input[]
}

/** 「フォルダ/中/a.txt」のような名前の並びを、いちばん外のフォルダごとにまとめる */
function toItems(inputs: Input[]): Item[] {
  const folders = new Map<string, Item>()
  const items: Item[] = []
  for (const f of inputs) {
    const slash = f.path.indexOf('/')
    if (slash < 0) {
      items.push({ label: f.path, folder: false, files: [f] })
      continue
    }
    const top = f.path.slice(0, slash)
    let item = folders.get(top)
    if (!item) {
      item = { label: top, folder: true, files: [] }
      folders.set(top, item)
      items.push(item)
    }
    item.files.push(f)
  }
  return items
}
const sizeOf = (files: Input[]): number => files.reduce((n, f) => n + f.file.size, 0)

function makeScreen(live: { run: number }): HTMLElement[] {
  const items: Item[] = []
  const all = (): Input[] => items.flatMap((i) => i.files)
  const bar = progress()
  const total = el('p', { class: 'hint', role: 'status' })
  const problem = el('p', { class: 'message message-error', role: 'alert', hidden: true })
  const name = el('input', { type: 'text' })
  let version = 0 // 中身が変わったら、まとめている途中の処理をやめるための番号
  let busy = false
  let named = false // 自分で名前を付けたら、候補で上書きしない
  name.addEventListener('input', () => (named = name.value.trim() !== ''))

  const run = button('ZIPにして保存', {
    kind: 'primary',
    onClick: async () => {
      const mine = live.run
      const at = version
      busy = true
      bar.set(0, 100, 'まとめています…')
      try {
        const files = all()
        const blob = await makeZip(files, (p) => bar.set(p, 100, `まとめています… ${Math.floor(p)}%`), () => mine !== live.run || at !== version)
        const typed = name.value.trim() || suggestName(files)
        downloadBlob(blob, /\.zip$/i.test(typed) ? typed : `${typed}.zip`)
        toast(`${files.length.toLocaleString('ja-JP')} 個をまとめました（${formatBytes(blob.size)}）。`)
      } catch (e) {
        if (!(e instanceof Stopped)) throw e
        if (mine === live.run) toast('中身が変わったので、まとめるのをやめました。もう一度「ZIPにして保存」を押してください。', 'error')
      } finally {
        busy = false
        bar.hide()
        setTimeout(update) // 共通のボタンが押せる状態に戻したあとで、押せるかどうかを決め直す
      }
    },
  })
  const change = () => {
    version++
    update()
  }
  const update = () => {
    const files = all()
    contents.hidden = files.length === 0
    total.textContent = `合計 ${files.length.toLocaleString('ja-JP')} 個、${formatBytes(sizeOf(files))}`
    if (!named) name.value = files.length ? suggestName(files) : ''
    problem.hidden = true
    try {
      checkInputs(files)
    } catch (e) {
      problem.hidden = false
      problem.textContent = errorMessage(e)
    }
    run.disabled = busy || files.length === 0 || !problem.hidden
  }
  const list = fileList({ items, name: (i) => (i.folder ? `${i.label}/` : i.label), detail: (i) => `${i.folder ? `${i.files.length.toLocaleString('ja-JP')} 個・` : ''}${formatBytes(sizeOf(i.files))}`, onChange: change })
  const contents = panel('ZIP に入れるもの', list.root, total, problem, row(field('保存する名前', name), run), bar.root)

  const add = (inputs: Input[]) => {
    if (inputs.length === 0) return toast('中にファイルがありませんでした。', 'error')
    items.push(...toItems(inputs))
    list.render()
    change()
  }
  const drop = fileDrop({
    accept: '',
    multiple: true,
    title: 'ファイルやフォルダをここに置く',
    hint: 'クリックするとファイルを選べます。フォルダは、ドラッグするか下のボタンで選びます',
    onFiles: (files) => add(files.map((file) => ({ path: file.name, file }))),
  })
  // 共通の受け取り場所はフォルダを開けないので、フォルダが混ざっているときだけ先に受け取る
  const wrap = el('div', {}, drop)
  wrap.addEventListener(
    'drop',
    (e) => {
      const entries = droppedEntries(e)
      if (!entries.some((x) => x.isDirectory)) return
      e.preventDefault()
      e.stopPropagation()
      drop.dispatchEvent(new DragEvent('dragleave')) // 「ここに置ける」の見た目を戻す
      readDropped(entries).then(add, (err) => toast(errorMessage(err, 'フォルダを読めませんでした。'), 'error'))
    },
    true,
  )
  const folderInput = el('input', { type: 'file', webkitdirectory: true, class: 'visually-hidden', tabindex: '-1', 'aria-label': 'フォルダ', 'aria-hidden': 'true' })
  folderInput.addEventListener('change', () => {
    const files = [...(folderInput.files ?? [])]
    folderInput.value = ''
    if (files.length) add(files.map((file) => ({ path: file.webkitRelativePath || file.name, file })))
  })
  update()
  return [
    wrap,
    row(button('フォルダを選ぶ', { onClick: () => folderInput.click() }), folderInput, el('p', { class: 'hint' }, `合計 ${formatBytes(MAX_INPUT)} まで。空のフォルダは入りません。パスワードは付けられません。`)),
    contents,
  ]
}

function openScreen(live: { run: number }): HTMLElement[] {
  let file: File | null = null
  let opened: Opened | null = null
  const bar = progress()
  const message = el('div', { role: 'status', class: 'messages' })
  const heading = el('p', { class: 'zip-name' })
  const encodingRow = el('div')
  const filter = el('input', { type: 'search', autocomplete: 'off' })
  const filterField = field('名前で絞る', filter)
  const list = el('ul', { class: 'entries' })
  const more = el('p', { class: 'hint' })
  const canPick = showDirectoryPicker() !== undefined

  const saveOne = async (entry: Entry) => {
    const mine = live.run
    try {
      const blob = await extractBlob(entry, () => mine !== live.run)
      downloadBlob(blob, entry.path.slice(entry.path.lastIndexOf('/') + 1))
    } catch (e) {
      if (!(e instanceof Stopped)) throw e
    }
  }

  const saveAll = async () => {
    if (!opened) return
    const { entries, unpacked } = opened
    const mine = live.run
    const stopped = () => mine !== live.run
    const base = splitName(file!.name).base
    let target: FileSystemDirectoryHandle | null = null
    if (canPick) {
      try {
        const parent = await showDirectoryPicker()!({ mode: 'readwrite', id: 'zip-tool' })
        target = await createFolder(parent, base)
      } catch (e) {
        if ((e as Error)?.name === 'AbortError') return // 選ぶのをやめた
        throw new UserError('そのフォルダには書き込めませんでした。別のフォルダを選んでください。')
      }
    }
    if (stopped()) return
    message.replaceChildren() // 前の回の結果を消す
    cancel.hidden = false
    const failed: string[] = []
    let done = 0
    try {
      for (const [i, entry] of entries.entries()) {
        const show = () => bar.set(done, Math.max(unpacked, 1), `${(i + 1).toLocaleString('ja-JP')} / ${entries.length.toLocaleString('ja-JP')} 個`)
        show()
        const before = done
        try {
          if (target) {
            const { out, discard } = await writerFor(target, entry.path)
            try {
              await extract(
                entry,
                async (chunk) => {
                  await out.write(chunk as Uint8Array<ArrayBuffer>)
                  done += chunk.length
                  show()
                },
                stopped,
              )
              await out.close()
            } catch (e) {
              await discard()
              throw e
            }
          } else {
            const blob = await extractBlob(entry, stopped)
            downloadBlob(blob, entry.path)
            await new Promise((r) => setTimeout(r, 150)) // 続けて保存すると取りこぼすブラウザがある
          }
        } catch (e) {
          if (e instanceof Stopped) throw e
          if ((e as Error)?.name === 'QuotaExceededError') throw new UserError('保存する場所の空きが足りません。途中まで取り出したファイルが残っています。')
          if (!(e instanceof UserError)) console.warn(e)
          failed.push(entry.path)
        }
        done = before + entry.size
        if (stopped()) throw new Stopped()
      }
      const where = target ? `選んだフォルダの中の「${target.name}」に` : ''
      const ok = entries.length - failed.length
      say(
        failed.length ? 'error' : 'good',
        `${where}${ok.toLocaleString('ja-JP')} 個を取り出しました。`,
        failed.length ? `次の ${failed.length.toLocaleString('ja-JP')} 個は取り出せませんでした：${failed.slice(0, 5).join('、')}${failed.length > 5 ? ' ほか' : ''}` : '',
      )
    } catch (e) {
      if (e instanceof Stopped) return
      // 長くかかったあとの失敗なので、すぐ消える知らせではなく画面に残す
      if (!stopped()) say('error', errorMessage(e, '取り出せませんでした。'))
    } finally {
      if (!stopped()) {
        bar.hide()
        cancel.hidden = true
      }
    }
  }
  const say = (kind: 'good' | 'error' | '', ...lines: string[]) => message.replaceChildren(el('div', { class: `message${kind ? ` message-${kind}` : ''}` }, ...lines.filter(Boolean).map((t) => el('p', {}, t))))

  const refresh = () => (runAll.disabled = !opened || opened.entries.length === 0)
  const runAll = button(canPick ? 'フォルダへ全部取り出す' : '全部取り出す', {
    kind: 'primary',
    // 共通のボタンは終わると必ず押せる状態に戻るので、そのあとで決め直す
    onClick: () => saveAll().finally(() => setTimeout(refresh)),
  })
  const cancel = button('やめる', {
    onClick: () => {
      live.run++
      bar.hide()
      cancel.hidden = true
      say('', '途中でやめました。それまでに取り出したファイルは残っています。')
    },
  })
  cancel.hidden = true

  const renderList = () => {
    if (!opened) return // 読み直している間。終わったら出し直す
    const words = filter.value.normalize('NFKC').toLowerCase().split(/\s+/).filter(Boolean)
    const found = opened.entries.filter((e) => {
      const hay = e.path.normalize('NFKC').toLowerCase()
      return words.every((w) => hay.includes(w))
    })
    list.replaceChildren(
      ...found.slice(0, SHOWN).map((e) =>
        el(
          'li',
          {},
          el(
            'div',
            { class: 'entry' },
            el('span', { class: 'path' }, e.path),
            el(
              'span',
              { class: 'hint about' },
              el('span', {}, formatBytes(e.size)),
              el('span', {}, e.date.toLocaleString('ja-JP', { dateStyle: 'medium', timeStyle: 'short' })),
              e.renamed && el('span', {}, '保存できる名前に直しました'),
            ),
          ),
          button('取り出す', { label: `${e.path} を取り出す`, onClick: () => saveOne(e) }),
        ),
      ),
    )
    list.hidden = found.length === 0
    more.hidden = found.length > 0 && found.length <= SHOWN
    more.textContent = found.length === 0 ? '合う名前のファイルはありません。' : `${found.length.toLocaleString('ja-JP')} 個のうち、はじめの ${SHOWN} 個だけを出しています。残りは名前で絞ると出ます。`
  }
  filter.addEventListener('input', renderList)

  const load = async (encoding?: NameEncoding) => {
    const mine = ++live.run
    const target = file!
    const refocus = encodingRow.contains(document.activeElement)
    opened = null
    refresh()
    if (!encoding) result.hidden = true // 別の ZIP なので、前の中身を残さない
    message.replaceChildren()
    cancel.hidden = true
    bar.set(0, 1, '中身を調べています…')
    try {
      if (target.size > MAX_ZIP) throw new UserError(`ZIP が ${formatBytes(target.size)} あります。開けるのは ${formatBytes(MAX_ZIP)} までです。`)
      const got = await openZip(new Uint8Array(await target.arrayBuffer()), encoding)
      if (mine !== live.run) return
      opened = got
    } catch (e) {
      if (mine !== live.run) return
      result.hidden = true
      say('error', target.name, errorMessage(e, 'ZIP を読めませんでした。選び直してください。'))
      return
    } finally {
      if (mine === live.run) bar.hide()
    }
    result.hidden = false
    filter.value = ''
    filterField.hidden = opened.entries.length <= 20
    heading.textContent = `${target.name}：${opened.entries.length.toLocaleString('ja-JP')} 個、ほどくと ${formatBytes(opened.unpacked)}`
    refresh()
    encodingRow.replaceChildren(
      ...(opened.ambiguous
        ? [
            segmented<NameEncoding>(
              '名前の文字（読めないときに切り替えます）',
              [
                { value: 'cp932', label: 'Windows（Shift_JIS）' },
                { value: 'utf-8', label: 'UTF-8' },
              ],
              opened.encoding,
              (v) => load(v),
            ),
          ]
        : []),
    )
    if (refocus) encodingRow.querySelector<HTMLInputElement>('input:checked')?.focus()
    if (opened.entries.length === 0) say('', 'この ZIP にファイルは入っていません。')
    else if (opened.hidden > 0) say('error', `同じ名前のファイルが重なっているため、${opened.hidden} 個は取り出せません。同じ名前のうち最後のものだけが出ています。`)
    renderList()
  }

  const result = panel(
    '中身',
    heading,
    encodingRow,
    row(runAll, cancel),
    el('p', { class: 'hint' }, canPick ? '選んだ場所に ZIP と同じ名前のフォルダを作って、その中へ保存します。すでにあるファイルは上書きしません。' : 'このブラウザはフォルダへの保存に対応していないので、1つずつダウンロードします。フォルダの区切りは「_」に変わります。'),
    filterField,
    list,
    more,
  )
  result.hidden = true
  return [
    fileDrop({
      accept: '.zip,application/zip,application/x-zip-compressed',
      title: 'ZIPをここに置く',
      onFiles([picked]) {
        file = picked!
        return load()
      },
    }),
    el('p', { class: 'hint' }, `開ける ZIP は ${formatBytes(MAX_ZIP)} まで、ほどいた合計は ${formatBytes(MAX_UNPACKED)} まで。パスワード付きの ZIP には対応していません。`),
    bar.root,
    message,
    result,
  ]
}

export default {
  mount(root) {
    const live = { run: 0 } // 画面やファイルが変わったら、古い処理をやめるための番号
    const body = el('div', { class: 'mode' })
    const show = (mode: 'make' | 'open') => {
      live.run++
      body.replaceChildren(...(mode === 'make' ? makeScreen(live) : openScreen(live)))
    }
    root.append(
      segmented(
        'すること',
        [
          { value: 'make', label: 'ZIPを作る' },
          { value: 'open', label: 'ZIPをほどく' },
        ],
        'make',
        show,
      ),
      body,
    )
    show('make')
    return () => void live.run++
  },
} satisfies ToolModule
