import jsQR from 'jsqr'
import { create } from 'qrcode'
import { describe, expect, it } from 'vitest'
import { cameraError, describeContent, parseLink, planAttempts, readChunks, scanPixels } from './logic'

type Segments = Parameters<typeof create>[0]

/** QRコードを画素にする。invert で白黒を逆にする */
function draw(segments: Segments, { scale = 4, margin = 4, invert = false } = {}) {
  const { data, size } = create(segments, { errorCorrectionLevel: 'M' }).modules
  const width = (size + margin * 2) * scale
  const px = new Uint8ClampedArray(width * width * 4)
  for (let y = 0; y < width; y++) {
    for (let x = 0; x < width; x++) {
      const mx = Math.floor(x / scale) - margin
      const my = Math.floor(y / scale) - margin
      const on = mx >= 0 && my >= 0 && mx < size && my < size && data[my * size + mx]
      px.fill(!!on === invert ? 255 : 0, (y * width + x) * 4, (y * width + x) * 4 + 3)
      px[(y * width + x) * 4 + 3] = 255
    }
  }
  return { px, width }
}
const read = (segments: Segments, o?: Parameters<typeof draw>[1]) => {
  const { px, width } = draw(segments, o)
  return scanPixels(jsQR, px, width, width)
}

describe('読み取り', () => {
  it('日本語・白黒が逆のもの・余白の狭いもの', () => {
    expect(read('日本語と👍 ABC 123')).toEqual({ text: '日本語と👍 ABC 123', binary: false })
    expect(read('反転', { invert: true })?.text).toBe('反転')
    expect(read('余白', { margin: 1 })?.text).toBe('余白')
  })
  it('Shift_JIS の古いQRコードを読む', () => {
    const sjis = Uint8Array.from([0x93, 0xfa, 0x96, 0x7b, 0x8c, 0xea, 0xb6, 0xde]) // 「日本語ｶﾞ」
    expect(read([{ data: sjis, mode: 'byte' }])).toEqual({ text: '日本語ｶﾞ', binary: false })
  })
  it('文字でないデータは16進で見せる', () => {
    expect(read([{ data: Uint8Array.from([0xff, 0x00, 0x80, 0xfe]), mode: 'byte' }])).toEqual({ text: 'ff 00 80 fe', binary: true })
  })
  it('中身が空なら、文字の並びなどを見間違えたものとして扱う', () => {
    expect(read([{ data: new Uint8Array(), mode: 'byte' }])).toBeNull()
  })
  it('QRコードのない画像は null', () => {
    expect(scanPixels(jsQR, new Uint8ClampedArray(200 * 200 * 4).fill(255), 200, 200)).toBeNull()
  })
  it('文字コードの宣言に従い、区間をまたぐ字もつなぐ', () => {
    const bytes = (...b: number[]) => ({ type: 'byte', bytes: b, text: '' }) as never
    const eci = (assignmentNumber: number) => ({ type: 'eci', assignmentNumber }) as never
    // 0xC4 0xB1 は UTF-8 なら「ı」、Shift_JIS なら「ﾄｱ」
    expect(readChunks([bytes(0xc4, 0xb1)]).text).toBe('ı')
    expect(readChunks([eci(20), bytes(0xc4, 0xb1)]).text).toBe('ﾄｱ')
    expect(readChunks([bytes(0xe3, 0x81), bytes(0x82), { type: 'numeric', text: '12' } as never]).text).toBe('あ12')
    expect(readChunks([])).toEqual({ text: '', binary: false })
  })
})

describe('試し方', () => {
  it('どの試し方も画像の中に収まり、大きすぎない', () => {
    for (const [w, h] of [[21, 21], [1, 1], [640, 480], [1000, 1000], [4032, 3024], [300, 9000], [12000, 9000]] as const) {
      const plan = planAttempts(w, h)
      expect(plan.length).toBeGreaterThan(0)
      for (const a of plan) {
        expect(a.x).toBeGreaterThanOrEqual(0)
        expect(a.y).toBeGreaterThanOrEqual(0)
        expect(a.x + a.width).toBeLessThanOrEqual(w + 1)
        expect(a.y + a.height).toBeLessThanOrEqual(h + 1)
        expect(Math.max(a.width, a.height) * a.scale).toBeLessThanOrEqual(2001)
      }
    }
  })
  it('小さい画像は整数倍に広げ、大きい画像は一部分ずつも見る', () => {
    expect(planAttempts(29, 29).map((a) => a.scale)).toEqual([1, 4, 8, 1])
    expect(planAttempts(4000, 3000).some((a) => a.width === 1000 && a.scale > 1)).toBe(true)
    expect(planAttempts(0, 0)).toEqual([])
  })
})

describe('リンク', () => {
  it('行き先の名前を取り出す。つなぐと元の URL になる', () => {
    for (const [text, host] of [
      ['https://example.com/a?b=https://example.org/#c', 'example.com'],
      ['HTTPS://WWW.EXAMPLE.COM', 'www.example.com'],
      [' https://example.com:8443/x\n', 'example.com:8443'],
      ['https://example.com@example.org/login', 'example.org'],
      ['https://user:p%40ss@example.org', 'example.org'],
      ['http://192.0.2.1/', '192.0.2.1'],
      ['https://[2001:db8::1]:8080/a', '[2001:db8::1]:8080'],
      ['https:\\\\example.com', undefined],
    ] as const) {
      const link = parseLink(text)
      expect(link?.host).toBe(host)
      if (link) expect(link.before + link.host + link.after).toBe(link.href)
    }
  })
  it('紛らわしい行き先に注意を付ける', () => {
    const notes = (t: string) => parseLink(t)!.notes.join()
    expect(notes('https://example.com/')).toBe('')
    expect(notes('https://example.com@example.org/')).toContain('「@」より前')
    expect(notes('https://ехample.com/')).toContain('英数字以外')
    expect(notes('http://192.0.2.1/')).toMatch(/番号.*暗号化されていない/)
    expect(notes('https://bit.ly/x')).toContain('短縮')
  })
  it('http と https 以外は、書き方を変えてもリンクにしない', () => {
    for (const t of ['javascript:alert(1)', ' JavaScript:alert(1)', 'java\nscript:alert(1)', '\u0001javascript:alert(1)', 'data:text/html,<script>', 'vbscript:x', 'file:///C:/', 'intent://x#Intent;end', 'blob:https://example.com/1']) {
      const c = describeContent({ text: t, binary: false })
      expect(c.link, t).toBeUndefined()
      expect(c.label, t).toBe('開けないリンク')
    }
    for (const t of ['ftp://example.com', 'example.com', 'https://', 'https://exa mple.com', 'https://a.example.com https://b.example.com', 'tel:000', 'https://%']) expect(parseLink(t), t).toBeUndefined()
  })
})

describe('中身の種類', () => {
  const label = (text: string) => describeContent({ text, binary: false }).label
  it('種類を言葉で示す', () => {
    expect(['WIFI:S:a;;', 'mailto:a@example.com', 'BEGIN:VCARD\n', 'MECARD:N:a;;', 'tel:000', 'otpauth://totp/x', 'ただの文字', ''].map(label)).toEqual(['Wi-Fiの設定', 'メール', '連絡先', '連絡先', '電話番号', '2段階認証の鍵', '文字', '空'])
    expect(describeContent({ text: 'ff', binary: true }).label).toContain('文字ではない')
  })
  it('見えない文字を知らせ、絵文字の結合では知らせない', () => {
    expect(describeContent({ text: 'abc\u202egnp.exe', binary: false }).notes[0]).toContain('見えない')
    expect(describeContent({ text: '👩‍👩‍👧\r\n\tあ', binary: false }).notes).toEqual([])
  })
})

it('カメラが使えない理由', () => {
  expect(cameraError('NotAllowedError')).toContain('許可')
  expect(cameraError('NotFoundError')).toContain('見つかりません')
  expect(cameraError(undefined)).toContain('画像から')
})
