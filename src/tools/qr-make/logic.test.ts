import jsQR from 'jsqr'
import { describe, expect, it } from 'vitest'
import { UserError } from '../../core/files'
import { type Contact, contactText, contrast, encodeQr, type Level, type Look, mailText, moduleScale, plainText, toPixels, toSvg, warnings, wifiText } from './logic'

const look: Look = { dark: '#000000', light: '#ffffff', margin: 4 }

/** 作った画像を、別の部品（jsqr）で読み戻す */
async function roundTrip(text: string, level: Level = 'M', l: Look = look, scale = 4): Promise<string | undefined> {
  const { width, data } = toPixels(await encodeQr(text, level), l, scale)
  return jsQR(data, width, width, { inversionAttempts: 'dontInvert' })?.data
}

describe('読み戻し', () => {
  it('日本語・絵文字・記号・改行がそのまま入る', async () => {
    for (const t of ['東京都千代田区 1-1', 'https://example.com/検索?q=日本語&x=1#上', '絵文字👩‍👩‍👧と𠮷、改行\nタブ\t"\\;', 'あ', 'ｶﾞｲﾄﾞ', '0', 'HELLO WORLD', '1234567890円12345678']) {
      expect(await roundTrip(t)).toBe(t)
    }
  })
  it('どの訂正の強さでも、余白や色を変えても読める', async () => {
    for (const level of ['L', 'M', 'Q', 'H'] as const) expect(await roundTrip('道具箱のテスト', level)).toBe('道具箱のテスト')
    expect(await roundTrip('色', 'M', { dark: '#0b3d91', light: '#fff4d6', margin: 1 }, 3)).toBe('色')
  })
  it('Wi-Fi・メール・連絡先', async () => {
    const texts = [
      wifiText({ ssid: 'カフェ;1F', security: 'WPA', password: 'a\\b:c,"d";', hidden: false }),
      mailText({ to: 'info@example.com', subject: '予約の件', body: '1行目\n2行目 & 3' }),
      contactText({ ...none, family: '見本', given: '太郎', company: '架空商店, 本店', email: 'taro@example.com' }),
    ]
    for (const t of texts) expect(await roundTrip(t)).toBe(t)
  })
})

describe('容量', () => {
  it('規格の上限ちょうどまで入り、1つ超えたら知らせる', async () => {
    const cases: [string, Level, number][] = [
      ['a', 'L', 2953],
      ['a', 'M', 2331],
      ['a', 'Q', 1663],
      ['a', 'H', 1273],
      ['7', 'L', 7089],
      ['A', 'H', 1852],
    ]
    for (const [c, level, max] of cases) {
      expect((await encodeQr(c.repeat(max), level)).version).toBe(40)
      await expect(encodeQr(c.repeat(max + 1), level)).rejects.toThrow(max.toLocaleString('ja-JP'))
    }
  })
  it('日本語は1字3バイトで数える', async () => {
    expect((await encodeQr('あ'.repeat(777), 'M')).bytes).toBe(2331)
    await expect(encodeQr('あ'.repeat(778), 'M')).rejects.toThrow('2,334 バイト')
    await expect(encodeQr('あ'.repeat(100_000), 'L')).rejects.toThrow(UserError)
  })
  it('空は断る。対になっていない字が混じっても落ちない', async () => {
    await expect(encodeQr('', 'M')).rejects.toThrow(UserError)
    expect((await encodeQr('x\ud83d', 'M')).size).toBe(21)
  })
})

describe('文字とURL', () => {
  it('URLだけは前後の空白を取り、ほかの文字は変えない', () => {
    expect(plainText(' https://example.com/a \n')).toBe('https://example.com/a')
    expect(plainText(' 字下げ\n')).toBe(' 字下げ\n')
    expect(plainText(' \n')).toBe('')
  })
})

describe('Wi-Fi', () => {
  const w = { ssid: 'home', security: 'WPA', password: 'password', hidden: false } as const
  it('意味のある記号だけに \\ を付ける', () => {
    expect(wifiText({ ...w, ssid: 'a;b,c:d"e\\f', password: "p;'ss w%rd" })).toBe(`WIFI:T:WPA;S:a\\;b\\,c\\:d\\"e\\\\f;P:p\\;'ss w%rd;;`)
  })
  it('パスワードなし・見えないネットワーク', () => {
    expect(wifiText({ ...w, security: 'nopass', password: '使わない' })).toBe('WIFI:T:nopass;S:home;;')
    expect(wifiText({ ...w, hidden: true })).toBe('WIFI:T:WPA;S:home;P:password;H:true;;')
  })
  it('前後の空白も名前とパスワードの一部として残す', () => {
    expect(wifiText({ ...w, ssid: ' home ', password: ' passwor' })).toBe('WIFI:T:WPA;S: home ;P: passwor;;')
  })
  it('字数の境目', () => {
    expect(wifiText({ ...w, ssid: '', password: '' })).toBe('')
    expect(() => wifiText({ ...w, ssid: '' })).toThrow('SSID')
    expect(() => wifiText({ ...w, ssid: 'あ'.repeat(11) })).toThrow('長すぎます')
    expect(wifiText({ ...w, ssid: 'a'.repeat(32) })).toContain('a'.repeat(32))
    for (const password of ['', '1234567', 'z'.repeat(64), 'パスワード１２３']) expect(() => wifiText({ ...w, password })).toThrow(UserError)
    for (const password of ['12345678', 'z'.repeat(63), 'aF'.repeat(32)]) expect(wifiText({ ...w, password })).toContain(password)
  })
})

describe('メール', () => {
  it('件名と本文を安全な形にする', () => {
    expect(mailText({ to: 'info@example.com', subject: 'A&B=?', body: 'い\nろ' })).toBe('mailto:info@example.com?subject=A%26B%3D%3F&body=%E3%81%84%0D%0A%E3%82%8D')
    expect(mailText({ to: 'ａ+b@example.com、c@example.com', subject: '', body: '' })).toBe('mailto:a%2Bb@example.com,c@example.com')
  })
  it('宛先を確かめる', () => {
    expect(mailText({ to: ' ', subject: '', body: '' })).toBe('')
    expect(() => mailText({ to: '', subject: 'x', body: '' })).toThrow('宛先')
    for (const to of ['info', 'a@', '@b', 'a b@example.com', 'a@example.com?bcc=b@example.com@']) expect(() => mailText({ to, subject: '', body: '' })).toThrow(UserError)
  })
})

const none: Contact = { family: '', given: '', familyKana: '', givenKana: '', company: '', title: '', phone: '', email: '', url: '', address: '', note: '' }
describe('連絡先', () => {
  it('入れた項目だけを書き、区切りの記号と改行を守る', () => {
    expect(contactText({ ...none, family: '見本', given: '花子', familyKana: 'みほん', company: '架空;商店', phone: '０３ー００００ー００００', address: '架空市1-2, 3階', note: '一行目\n二行目' }).split('\r\n')).toEqual([
      'BEGIN:VCARD',
      'VERSION:3.0',
      'N:見本;花子;;;',
      'FN:見本 花子',
      'X-PHONETIC-LAST-NAME:みほん',
      'ORG:架空\\;商店',
      'TEL:03-0000-0000',
      'ADR:;;架空市1-2\\, 3階;;;;',
      'NOTE:一行目\\n二行目',
      'END:VCARD',
    ])
  })
  it('会社だけでも作れる。改行で項目を足されない', () => {
    expect(contactText({ ...none, company: '架空商店' })).toContain('FN:架空商店')
    expect(contactText({ ...none, family: 'x\r\nTEL:000' }).split('\r\n')).toHaveLength(5)
  })
  it('壊れた入力を断る', () => {
    expect(contactText(none)).toBe('')
    for (const c of [{ note: 'x' }, { family: 'a', phone: 'でんわ' }, { family: 'a', email: 'x' }, { family: 'a', url: 'javascript:alert(1)' }, { family: 'a', url: 'example.com' }]) {
      expect(() => contactText({ ...none, ...c })).toThrow(UserError)
    }
  })
})

describe('画像', () => {
  it('1マスは整数のピクセルで、小さくても1になる', () => {
    expect(moduleScale(21, 4, 300)).toBe(10)
    expect(moduleScale(177, 10, 100)).toBe(1)
  })
  it('SVG の四角を塗ると、もとの模様と同じになる', async () => {
    const m = await encodeQr('SVGの確かめ', 'Q')
    const svg = toSvg(m, { ...look, margin: 2 })
    const painted = new Uint8Array(m.size * m.size)
    for (const [, x, y, run] of svg.matchAll(/M(\d+) (\d+)h(\d+)v1h-\d+z/g)) for (let i = 0; i < Number(run); i++) painted[(Number(y) - 2) * m.size + Number(x) - 2 + i]!++
    expect(painted).toEqual(m.modules)
    expect(svg).toContain(`viewBox="0 0 ${m.size + 4} ${m.size + 4}"`)
  })
  it('色でない文字は SVG に入れない', async () => {
    const m = await encodeQr('a', 'M')
    expect(() => toSvg(m, { ...look, dark: '"/><script>' })).toThrow(UserError)
  })
  it('読みにくい設定を知らせる', () => {
    expect(contrast('#000000', '#ffffff')).toBeCloseTo(21)
    expect(warnings(look, 10)).toEqual([])
    expect(warnings({ ...look, dark: '#ffff00' }, 10)[0]).toContain('近すぎて')
    // 3.95〜4 の比を「4.0」と見せると「4 以上が目安」と食い違う
    const near = Array.from({ length: 256 }, (_, v) => `#${v.toString(16).padStart(2, '0').repeat(3)}`).flatMap((dark) => ['#ffffff', '#fffff0', '#f0f0f0', '#e0ffff'].map((light) => ({ ...look, dark, light })))
    const close = near.filter((l) => contrast(l.dark, l.light) >= 3.95 && contrast(l.dark, l.light) < 4)
    expect(close.length).toBeGreaterThan(0)
    for (const l of close) expect(warnings(l, 10)[0]).toContain('比 3.9。')
    expect(warnings({ ...look, dark: '#ffffff', light: '#000000' }, 10)).toEqual([expect.stringContaining('明るくなっています')])
    expect(warnings({ ...look, light: '#000000' }, 10)).toHaveLength(1)
    expect(warnings({ ...look, margin: 3 }, 2)).toHaveLength(2)
  })
})
