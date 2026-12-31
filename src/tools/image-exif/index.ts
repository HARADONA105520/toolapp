import './style.css'
import { bytesToBlob, downloadAll, errorMessage, formatBytes } from '../../core/files'
import type { ToolModule } from '../../core/types'
import { button, el, fileDrop, panel, progress, row, stats } from '../../core/ui'
import { type Analysis, analyze, describeOrientation, hasGroup, outputName, summarize } from './logic'

interface Item {
  file: File
  /** 大きな配列を抱え続けないよう、消した後の中身は Blob で持つ */
  result?: Omit<Analysis, 'output'> & { blob: Blob }
  error?: string
}

const MIME = { jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' } as const
/** 1枚に出す項目の上限。細工されたファイルで画面が固まらないようにする */
const MAX_ROWS = 200

function renderItem(item: Item, open: boolean): HTMLElement {
  const { file, result: r, error } = item
  if (!r) return el('li', { class: 'photo' }, el('div', { class: 'photo-head' }, el('span', { class: 'photo-name' }, file.name), el('span', { class: error ? 'photo-state is-bad' : 'photo-state' }, error ?? '読んでいます…')))
  const state = el('span', { class: hasGroup(r, 'place') ? 'photo-state is-bad' : r.removed.length ? 'photo-state' : 'photo-state is-good' }, summarize(r))
  const kept = [
    r.keptOrientation > 1 && `写真の向き（${describeOrientation(r.keptOrientation)}）だけは残しています。消すと、写真が横倒しや逆さまに見えることがあるためです。`,
    r.hasIcc && '色の情報（ICC プロファイル）は残しています。消すと色が変わるためです。',
  ].filter((x) => x !== false)
  return el(
    'li',
    { class: 'photo' },
    el(
      'details',
      { open },
      el('summary', { class: 'photo-head' }, el('span', { class: 'photo-name' }, file.name), state),
      el(
        'div',
        { class: 'photo-body' },
        r.fields.length > 0 &&
          el(
            'div',
            { class: 'table-wrap' },
            el(
              'table',
              {},
              el('thead', {}, el('tr', {}, ...['項目', '内容', '書かれている所'].map((t) => el('th', { scope: 'col' }, t)))),
              el('tbody', {}, ...r.fields.slice(0, MAX_ROWS).map((f) => el('tr', {}, el('th', { scope: 'row' }, f.label), el('td', {}, f.value), el('td', { class: 'source' }, f.source)))),
            ),
          ),
        r.fields.length > MAX_ROWS && el('p', { class: 'hint' }, `ほかに ${r.fields.length - MAX_ROWS} 件あります。すべて取り除きます。`),
        r.removed.length > 0 && el('p', {}, `取り除くもの：${r.removed.map((x) => `${x.label} ${formatBytes(x.bytes)}`).join('、')}`),
        r.removed.length > 0 && el('p', { class: 'sizes' }, `${formatBytes(file.size)} → ${formatBytes(r.blob.size)}`),
        ...kept.map((t) => el('p', { class: 'hint' }, t)),
        r.removed.length === 0 && kept.length === 0 && el('p', { class: 'hint' }, '撮影情報は見つかりませんでした。'),
      ),
    ),
  )
}

export default {
  mount(root) {
    let items: Item[] = []
    let run = 0 // 全部外したあとに、読みかけの結果が戻ってこないようにするための番号
    let queue = Promise.resolve()
    let saving = false

    const bar = progress()
    const summary = el('div', { role: 'status' })
    const list = el('ul', { class: 'photos' })
    const save = button('撮影情報を消して保存', {
      kind: 'primary',
      disabled: true,
      onClick: async () => {
        saving = true
        render()
        try {
          await downloadAll(items.flatMap((i) => (i.result ? [{ name: outputName(i.file.name, i.result.format), blob: i.result.blob }] : [])), '撮影情報を消した写真.zip')
        } finally {
          saving = false
          // button() が処理の後にボタンを必ず押せる状態へ戻すので、その後でいまの状態に合わせ直す
          setTimeout(render)
        }
      },
    })

    const render = () => {
      result.hidden = items.length === 0
      const read = items.flatMap((i) => i.result ?? [])
      const failed = items.filter((i) => i.error).length
      const dirty = read.filter((r) => r.removed.length > 0).length
      save.disabled = saving || dirty === 0 || read.length + failed < items.length
      summary.replaceChildren(
        stats([
          { label: '読めた写真', value: `${read.length} 枚` },
          { label: '場所が入っている', value: `${read.filter((r) => hasGroup(r, 'place')).length} 枚` },
          { label: '消す情報がある', value: `${dirty} 枚` },
          ...(failed ? [{ label: '扱えなかった', value: `${failed} 枚` }] : []),
        ]),
      )
    }

    const add = async (files: File[], mine: number) => {
      if (mine !== run) return
      const added = files.map((file): Item => ({ file }))
      const firstOpen = items.length === 0
      const rows = added.map((i) => renderItem(i, false))
      items.push(...added)
      list.append(...rows)
      render()
      for (const [n, item] of added.entries()) {
        bar.set(n, added.length)
        try {
          const { output, ...rest } = await analyze(new Uint8Array(await item.file.arrayBuffer()))
          item.result = { ...rest, blob: bytesToBlob(output, MIME[rest.format]) }
        } catch (e) {
          item.error = errorMessage(e)
        }
        if (mine !== run) return
        // できた行だけを入れ替える。開いてある行を閉じてしまわないため
        rows[n]!.replaceWith(renderItem(item, firstOpen && n === 0))
        render()
      }
      bar.hide()
    }

    const result = panel(
      '見つかった情報',
      summary,
      bar.root,
      row(
        save,
        button('全部外す', {
          onClick: () => {
            run++
            items = []
            list.replaceChildren()
            bar.hide()
            render()
          },
        }),
      ),
      el('p', { class: 'hint' }, '画像を作り直さず、記録の部分だけを取り除くので、画質は変わりません。もとのファイルはそのまま残ります。'),
      list,
    )

    root.append(
      fileDrop({
        // HEIC なども一度受け取り、なぜ扱えないかを1枚ずつ伝える
        accept: 'image/*,.jpg,.jpeg,.png,.webp,.heic,.heif',
        multiple: true,
        title: '写真をここに置く',
        hint: 'JPEG・PNG・WebP。クリックして選ぶか、ここへドラッグします',
        onFiles(files) {
          const mine = run
          queue = queue.then(() => add(files, mine))
          return queue
        },
      }),
      result,
      panel(
        '知っておいてほしいこと',
        el(
          'ul',
          { class: 'notes' },
          el('li', {}, '表に出すのは主な項目だけです。載せていない記録も取り除きます。'),
          el('li', {}, '写真に写っている看板や、ファイルの名前に入った日付は消えません。'),
          el('li', {}, 'スマートフォンの「動く写真」の動画や、明るさを補う画像（HDR）が後ろに付いているときは、それも取り除きます。ふつうの静止画になります。'),
          el('li', {}, 'HEIC の写真は扱えません。JPEG に変えてから使ってください。'),
        ),
      ),
    )
    render()
    return () => {
      run++
    }
  },
} satisfies ToolModule
