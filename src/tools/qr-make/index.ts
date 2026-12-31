import './style.css'
import { downloadBlob, errorMessage, UserError } from '../../core/files'
import { canvasToBlob, makeCanvas } from '../../core/image'
import type { ToolModule } from '../../core/types'
import { button, checkbox, columns, debounce, el, field, panel, row, segmented, select, stats } from '../../core/ui'
import { type Contact, contactText, encodeQr, type Level, type Look, type Mail, mailText, type Matrix, moduleScale, plainText, toPixels, toSvg, type Wifi, warnings, wifiText } from './logic'

type Kind = 'text' | 'wifi' | 'mail' | 'contact'

export default {
  mount(root) {
    let kind: Kind = 'text'
    let text = ''
    let level: Level = 'M'
    let target = 600
    let run = 0 // 入力が変わったら、古い処理の結果を捨てるための番号
    let made: { matrix: Matrix; canvas: HTMLCanvasElement; svg: string } | undefined
    const wifi: Wifi = { ssid: '', security: 'WPA', password: '', hidden: false }
    const mail: Mail = { to: '', subject: '', body: '' }
    const contact: Contact = { family: '', given: '', familyKana: '', givenKana: '', company: '', title: '', phone: '', email: '', url: '', address: '', note: '' }
    const look: Look = { dark: '#000000', light: '#ffffff', margin: 4 }

    const build: Record<Kind, () => string> = {
      text: () => plainText(text),
      wifi: () => wifiText(wifi),
      mail: () => mailText(mail),
      contact: () => contactText(contact),
    }

    /* 結果 */
    const message = el('p', { class: 'message', role: 'status' })
    const picture = el('div', { class: 'picture' })
    const cautions = el('ul', { class: 'cautions', role: 'status' })
    const numbers = el('div')
    const inside = el('pre')
    const insideBox = el('details', {}, el('summary', {}, '中に入っている文字を見る'), inside)
    // 打ち終えてすぐ押しても古い模様を保存しないように、先に作り直す
    const png = button('PNGで保存', {
      kind: 'primary',
      onClick: async () => {
        await update()
        if (made) downloadBlob(await canvasToBlob(made.canvas, 'image/png'), 'QRコード.png')
      },
    })
    const svg = button('SVGで保存', {
      onClick: async () => {
        await update()
        if (made) downloadBlob(new Blob([made.svg], { type: 'image/svg+xml' }), 'QRコード.svg')
      },
    })

    const actions = row(png, svg)

    const show = (note: string, isError = false) => {
      made = undefined
      picture.replaceChildren()
      cautions.replaceChildren()
      message.textContent = note
      message.classList.toggle('message-error', isError)
      message.hidden = false
      numbers.hidden = insideBox.hidden = actions.hidden = true
    }

    const update = async () => {
      later.cancel()
      const mine = ++run
      try {
        const content = build[kind]()
        if (!content) return show('内容を入れると、ここにQRコードが出ます。')
        const matrix = await encodeQr(content, level)
        if (mine !== run) return
        const scale = moduleScale(matrix.size, look.margin, target)
        const { width, data } = toPixels(matrix, look, scale)
        const { canvas, ctx } = makeCanvas(width, width)
        ctx.putImageData(new ImageData(data, width, width), 0, 0)
        canvas.setAttribute('role', 'img')
        canvas.setAttribute('aria-label', 'できたQRコード')
        made = { matrix, canvas, svg: toSvg(matrix, look) }
        picture.replaceChildren(canvas)
        cautions.replaceChildren(...warnings(look, scale).map((w) => el('li', {}, w)))
        numbers.replaceChildren(
          stats([
            { label: 'PNGの大きさ', value: `${width} × ${width}` },
            { label: '模様のマス', value: `${matrix.size} × ${matrix.size}` },
            { label: '中身の量', value: `${matrix.bytes.toLocaleString('ja-JP')} バイト` },
          ]),
        )
        inside.textContent = content
        message.hidden = true
        numbers.hidden = insideBox.hidden = actions.hidden = false
      } catch (e) {
        if (mine === run) show(e instanceof UserError ? e.message : errorMessage(e, 'QRコードを作れませんでした。内容を変えて試してください。'), true)
      }
    }
    const later = debounce(() => void update(), 200)

    /* 入力 */
    const input = <T extends object>(target: T, key: keyof T & string, label: string, props: Record<string, unknown> = {}, hint?: string) => {
      const node = el('input', { type: 'text', autocomplete: 'off', ...props })
      node.addEventListener('input', () => {
        ;(target as Record<string, unknown>)[key] = node.value
        later()
      })
      return field(label, node, hint)
    }
    const area = (label: string, rows: number, onInput: (v: string) => void, props: Record<string, unknown> = {}) => {
      const node = el('textarea', { rows, ...props })
      node.addEventListener('input', () => {
        onInput(node.value)
        later()
      })
      return field(label, node)
    }
    const code = { autocapitalize: 'off', spellcheck: 'false' }
    const wifiPassword = input(wifi, 'password', 'パスワード', { class: 'mono', ...code })
    const forms: Record<Kind, HTMLElement> = {
      text: el('div', { class: 'form' }, area('文字かURL', 6, (v) => (text = v), { placeholder: 'https://example.com', spellcheck: 'false' })),
      wifi: el(
        'div',
        { class: 'form' },
        input(wifi, 'ssid', 'ネットワーク名（SSID）', { class: 'mono', ...code }, '大文字と小文字、空白も区別されます。'),
        field(
          '暗号化の種類',
          select(
            [
              { value: 'WPA', label: 'WPA〜WPA3（ふつうはこれ）' },
              { value: 'WEP', label: 'WEP（古い機器）' },
              { value: 'nopass', label: 'なし（パスワード不要）' },
            ],
            wifi.security,
            (v) => {
              wifi.security = v
              wifiPassword.hidden = v === 'nopass'
              void update()
            },
          ),
        ),
        wifiPassword,
        checkbox('一覧に名前が出ない設定（ステルス）のネットワーク', false, (v) => {
          wifi.hidden = v
          void update()
        }),
        el('p', { class: 'hint' }, 'このQRコードを読んだ人には、パスワードもそのまま読めます。貼る場所に気を付けてください。'),
      ),
      mail: el(
        'div',
        { class: 'form' },
        input(mail, 'to', '宛先', { inputmode: 'email', placeholder: 'info@example.com', ...code }, '複数ならカンマで区切ります。'),
        input(mail, 'subject', '件名'),
        area('本文', 5, (v) => (mail.body = v)),
      ),
      contact: el(
        'div',
        { class: 'form' },
        el('div', { class: 'pair' }, input(contact, 'family', '姓'), input(contact, 'given', '名')),
        el('div', { class: 'pair' }, input(contact, 'familyKana', '姓のふりがな'), input(contact, 'givenKana', '名のふりがな')),
        el('div', { class: 'pair' }, input(contact, 'company', '会社・団体'), input(contact, 'title', '役職')),
        el('div', { class: 'pair' }, input(contact, 'phone', '電話番号', { inputmode: 'tel' }), input(contact, 'email', 'メールアドレス', { inputmode: 'email', ...code })),
        input(contact, 'url', 'ウェブサイト', { inputmode: 'url', placeholder: 'https://example.com', ...code }),
        input(contact, 'address', '住所'),
        area('メモ', 2, (v) => (contact.note = v)),
        el('p', { class: 'hint' }, '使う項目だけ入れてください。少ないほど模様が粗くなり、読みやすくなります。ふりがなは、読む機種によっては取り込まれません。'),
      ),
    }
    const showForm = () => {
      for (const [k, f] of Object.entries(forms)) f.hidden = k !== kind
    }

    const color = (label: string, key: 'dark' | 'light') => {
      const node = el('input', { type: 'color', value: look[key] })
      node.addEventListener('input', () => {
        look[key] = node.value
        later()
      })
      return field(label, node)
    }
    const marginText = el('output', {}, `${look.margin} マス`)
    const margin = el('input', { type: 'range', min: 0, max: 10, step: 1, value: look.margin })
    margin.addEventListener('input', () => {
      look.margin = Number(margin.value)
      marginText.textContent = `${look.margin} マス`
      later()
    })
    const marginField = field('余白', margin)
    marginField.append(marginText)
    marginField.classList.add('margin')

    root.append(
      columns(
        el(
          'div',
          { class: 'side' },
          panel(
            '入れる内容',
            segmented<Kind>(
              '種類',
              [
                { value: 'text', label: '文字・URL' },
                { value: 'wifi', label: 'Wi-Fi' },
                { value: 'mail', label: 'メール' },
                { value: 'contact', label: '連絡先' },
              ],
              kind,
              (v) => {
                kind = v
                showForm()
                void update()
              },
            ),
            ...Object.values(forms),
          ),
          panel(
            '見た目',
            segmented<Level>(
              '汚れや欠けへの強さ（誤り訂正）',
              [
                { value: 'L', label: '7%' },
                { value: 'M', label: '15%' },
                { value: 'Q', label: '25%' },
                { value: 'H', label: '30%' },
              ],
              level,
              (v) => {
                level = v
                void update()
              },
            ),
            el('p', { class: 'hint' }, '直せる割合の目安です。強くするほど模様が細かくなります。'),
            row(
              color('模様の色', 'dark'),
              color('背景の色', 'light'),
              field(
                'PNGの大きさ',
                select(
                  [
                    { value: '300', label: '約 300 px' },
                    { value: '600', label: '約 600 px' },
                    { value: '1200', label: '約 1200 px（印刷）' },
                    { value: '2400', label: '約 2400 px（大きく印刷）' },
                  ],
                  '600',
                  (v) => {
                    target = Number(v)
                    void update()
                  },
                ),
              ),
            ),
            marginField,
          ),
        ),
        el('div', { class: 'result' }, panel('できたQRコード', message, picture, cautions, actions, numbers, insideBox, el('p', { class: 'hint' }, '使う前に、実際に使う大きさで、手元の機械で読めるか確かめてください。'))),
      ),
    )
    showForm()
    void update()
    return () => {
      run++
      later.cancel()
    }
  },
} satisfies ToolModule
