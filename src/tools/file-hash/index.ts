import './style.css'
import { errorMessage, formatBytes, UserError } from '../../core/files'
import type { ToolModule } from '../../core/types'
import { button, columns, copyText, el, field, fileDrop, panel, progress, segmented, toast } from '../../core/ui'
import { type Algorithm, ALGORITHMS, compareFiles, type Expected, hashFile, type Hashes, parseExpected, WHOLE_LIMIT } from './logic'

type Verdict = { kind: 'good' | 'error' | ''; text: string; detail?: string }

function verdictBox(v: Verdict): HTMLElement {
  return el('div', { class: `message verdict${v.kind ? ` message-${v.kind}` : ''}` }, el('p', { class: 'verdict-text' }, v.text), v.detail && el('p', {}, v.detail))
}
const amount = (done: number, total: number): string => `${formatBytes(done)} / ${formatBytes(total)}`

export default {
  mount(root) {
    let run = 0 // ファイルや画面が変わったら、古い計算をやめるための番号
    const body = el('div', { class: 'mode' })
    let onPaste: ((e: ClipboardEvent) => void) | null = null
    const stopPaste = () => {
      if (onPaste) window.removeEventListener('paste', onPaste, true)
      onPaste = null
    }

    const withValue = () => {
      let file: File | null = null
      let hashes: Hashes | null = null
      const name = el('p', { class: 'picked' })
      const bar = progress()
      const status = el('div', { role: 'status' })
      const table = el('div', { class: 'values' })
      const note = el('p', { class: 'hint' })
      const expected = el('textarea', { class: 'mono', rows: 2, spellcheck: 'false', autocomplete: 'off' })

      const judge = (e: Expected, h: Hashes): Verdict => {
        const mine = h[e.algorithm]
        if (!mine) return { kind: '', text: 'このファイルでは比べられません。', detail: `${formatBytes(WHOLE_LIMIT)}を超えるファイルは SHA-256 と MD5 だけに対応しています。配布元に SHA-256 の値がないか探してください。` }
        if (mine === e.hex) return { kind: 'good', text: `一致しました（${e.algorithm}）。`, detail: 'ファイルは、この値を計算したときのものと同じです。' }
        return { kind: 'error', text: `一致しません（${e.algorithm}）。`, detail: 'ダウンロードの途中で壊れたか、別の版のファイルかもしれません。開かずに、取り直してもう一度確かめてください。' }
      }
      const render = () => {
        let want: Expected | null = null
        let bad: string | null = null
        try {
          want = parseExpected(expected.value)
        } catch (e) {
          bad = errorMessage(e)
        }
        const verdict: Verdict | null = bad
          ? { kind: 'error', text: '貼られた値を読めません。', detail: bad }
          : want && hashes
            ? judge(want, hashes)
            : want && !file
              ? { kind: '', text: `${want.algorithm} の値として読めました。次に、確かめるファイルを選んでください。` }
              : null
        status.replaceChildren(...(verdict ? [verdictBox(verdict)] : []))
        result.hidden = !file
        const algorithm: Algorithm | undefined = want?.algorithm
        table.replaceChildren(
          ...(hashes
            ? ALGORITHMS.filter((a) => hashes![a]).map((a) =>
                el(
                  'div',
                  { class: a === algorithm ? 'is-used' : undefined },
                  el('span', { class: 'algorithm' }, a, a === algorithm && el('span', { class: 'tag' }, '比べた値')),
                  el('code', { dataset: { algorithm: a } }, hashes![a]!),
                  button('コピー', { label: `${a} の値をコピー`, onClick: () => copyText(hashes![a]!) }),
                ),
              )
            : []),
        )
        note.hidden = !hashes
        note.textContent = `${file && file.size > WHOLE_LIMIT ? `${formatBytes(WHOLE_LIMIT)}を超えるので、SHA-512 と SHA-1 は計算していません。` : ''}MD5 と SHA-1 は、わざと同じ値になる別のファイルを作れます。改ざんを疑うときは SHA-256 か SHA-512 で確かめてください。`
      }
      const result = panel('ファイルから計算した値', name, bar.root, table, note)
      expected.addEventListener('input', render)

      body.replaceChildren(
        fileDrop({
          accept: '',
          title: '確かめるファイルをここに置く',
          async onFiles([picked]) {
            const mine = ++run
            file = picked!
            hashes = null
            name.textContent = `${file.name}（${formatBytes(file.size)}）`
            bar.set(0, 1, '計算しています…')
            render()
            try {
              const got = await hashFile(file, (done, total) => {
                if (mine !== run) return false
                bar.set(done, Math.max(total, 1), done ? amount(done, total) : '計算しています…')
              })
              if (mine !== run || !got) return
              hashes = got
            } catch (e) {
              if (mine !== run) return
              file = null
              throw e
            } finally {
              if (mine === run) {
                bar.hide()
                render()
              }
            }
          },
        }),
        panel(null, field('配布元に書いてある値', expected, 'SHA-256・SHA-512・SHA-1・MD5 の値を貼ってください。種類は長さで見分けます。空白や大文字、「sha256:」の前置きは付いたままで構いません。'), status),
        result,
        el('p', { class: 'hint' }, `${formatBytes(WHOLE_LIMIT)}までは4種類を計算します。それより大きいファイルは少しずつ読み、SHA-256 と MD5 だけを計算します（1 GB で数十秒かかります）。`),
      )
      render()
    }

    const withFile = () => {
      const picked: [File | null, File | null] = [null, null]
      const names = [el('p', { class: 'picked hint' }, 'まだ選んでいません'), el('p', { class: 'picked hint' }, 'まだ選んでいません')]
      const bar = progress()
      const status = el('div', { role: 'status' })
      const result = panel('結果', bar.root, status)
      result.hidden = true

      const compare = async () => {
        const mine = ++run
        const [a, b] = picked
        status.replaceChildren()
        if (!a || !b) return
        result.hidden = false
        bar.set(0, 1, '比べています…')
        try {
          const r = await compareFiles(a, b, (done, total) => {
            if (mine !== run) return false
            bar.set(done, total, amount(done, total))
          })
          if (mine !== run || !r) return
          status.replaceChildren(
            verdictBox(
              r.same
                ? { kind: 'good', text: '中身はまったく同じです。', detail: `${formatBytes(a.size)}を先頭から最後まで比べました。名前や日時の違いは見ていません。` }
                : r.reason === 'size'
                  ? { kind: 'error', text: '中身が違います。', detail: `大きさが違います（1つ目は ${a.size.toLocaleString('ja-JP')} バイト、2つ目は ${b.size.toLocaleString('ja-JP')} バイト）。` }
                  : { kind: 'error', text: '中身が違います。', detail: `大きさは同じですが、先頭から ${(r.at + 1).toLocaleString('ja-JP')} バイト目で初めて違いが出ます。` },
            ),
          )
        } catch (e) {
          if (mine !== run) return
          status.replaceChildren(verdictBox({ kind: 'error', text: '比べられませんでした。', detail: errorMessage(e) }))
        } finally {
          if (mine === run) bar.hide()
        }
      }
      const put = (i: 0 | 1, files: File[]): Promise<void> => {
        // 2つまとめて置かれたら、両方の欄に入れる
        if (files.length > 2) throw new UserError('比べられるのは2つまでです。')
        if (files.length === 2) [picked[0], picked[1]] = [files[0]!, files[1]!]
        else picked[i] = files[0]!
        picked.forEach((f, n) => {
          names[n]!.textContent = f ? `${f.name}（${formatBytes(f.size)}）` : 'まだ選んでいません'
          names[n]!.classList.toggle('hint', !f)
        })
        return compare()
      }
      // 受け取る場所が2つあるので、貼り付けたファイルが両方に入らないよう、先に受け取って空いている方へ入れる
      onPaste = (e) => {
        const files = [...(e.clipboardData?.files ?? [])]
        if (!files.length) return
        e.preventDefault()
        e.stopPropagation()
        try {
          void put(picked[0] ? 1 : 0, files)
        } catch (err) {
          toast(errorMessage(err), 'error')
        }
      }
      window.addEventListener('paste', onPaste, true)
      const slot = (i: 0 | 1, title: string) =>
        el(
          'div',
          { class: 'slot' },
          fileDrop({ accept: '', title, multiple: true, onFiles: (files) => put(i, files) }),
          names[i],
        )
      body.replaceChildren(columns(slot(0, '1つ目のファイル'), slot(1, '2つ目のファイル')), result, el('p', { class: 'hint' }, '中身を直に比べるので、大きさの上限はありません。'))
    }

    root.append(
      segmented(
        '確かめ方',
        [
          { value: 'value', label: '配布元の値と比べる' },
          { value: 'file', label: '2つのファイルを比べる' },
        ],
        'value',
        (v) => {
          run++
          stopPaste()
          if (v === 'value') withValue()
          else withFile()
        },
      ),
      body,
    )
    withValue()
    return () => {
      run++
      stopPaste()
    }
  },
} satisfies ToolModule
