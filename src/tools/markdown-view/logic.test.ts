import { describe, expect, it } from 'vitest'
import { buildPage, classifyUrl, createSlugger, decodeText, splitFrontMatter, toHtml } from './logic'

const html = (s: string, breaks = false) => toHtml(s, { breaks }).trim()

describe('toHtml', () => {
  it('見出し・表・チェックリスト', () => {
    expect(html('# あ')).toBe('<h1>あ</h1>')
    expect(html('| a | b |\n|---|--:|\n| 1 | 2 |')).toContain('<td align="right">2</td>')
    expect(html('- [x] 済')).toContain('type="checkbox"')
  })
  it('日本語にくっついた強調も太字にする', () => {
    expect(html('これは**「重要」**です')).toBe('<p>これは<strong>「重要」</strong>です</p>')
    expect(html('**必ず。**次に')).toBe('<p><strong>必ず。</strong>次に</p>')
    expect(html('a**（`x`）**b')).toBe('<p>a<strong>（<code>x</code>）</strong>b</p>')
  })
  it('入れ子が深すぎるときは断る。</li> を省いた長い一覧は、深いと数えない', () => {
    expect(() => html('>'.repeat(450) + 'a')).toThrow('入れ子が深すぎ')
    expect(() => html('<ul><li>'.repeat(210) + 'a')).toThrow('入れ子が深すぎ')
    expect(html(`<UL>${'<LI>a'.repeat(1000)}</UL>\n\n<ul>${'<li>a<ol><li>b</ol>'.repeat(500)}</ul>`)).toContain('<li>b')
  })
  it('強調ではない ** は変えない', () => {
    expect(html('`**「a」**`')).toBe('<p><code>**「a」**</code></p>')
    expect(html('2 ** 3、4 ** 5')).toBe('<p>2 ** 3、4 ** 5</p>')
    expect(html('\\*\\*「a」\\*\\*')).toBe('<p>**「a」**</p>')
    expect(html('```\n**「a」**\n```')).toContain('**「a」**')
    expect(html('***「a」***')).toContain('「a」')
    expect(html('**「`x**y`」**です')).toBe('<p><strong>「<code>x**y</code>」</strong>です</p>')
    expect(html('a**「b\\**c')).not.toContain('<strong>')
  })
  it('改行の扱い', () => {
    expect(html('a\nb')).toBe('<p>a\nb</p>')
    expect(html('a\nb', true)).toBe('<p>a<br>b</p>')
    expect(html('')).toBe('')
  })
})

describe('splitFrontMatter', () => {
  it('設定欄を外し、題名を取り出す', () => {
    expect(splitFrontMatter('\ufeff---\r\ntitle: "題: 名"\r\ntags: [a]\r\n---\r\n本文')).toEqual({ body: '本文', title: '題: 名', found: true })
    expect(splitFrontMatter('---\na: 1\n---')).toEqual({ body: '', title: '', found: true })
  })
  it('区切り線や、閉じていないものは本文のまま', () => {
    for (const s of ['---\n本文\n---\n続き', '---\ntitle: a\n本文', 'a\n---\nb: 1\n---', '']) expect(splitFrontMatter(s)).toEqual({ body: s, title: '', found: false })
  })
})

it('classifyUrl', () => {
  const kinds = { 'https://example.com': 'external', '//example.com/a': 'external', ' HTTP://example.com': 'external', 'ht\ntps://example.com': 'external', '#a': 'anchor', 'data:image/png;base64,AA': 'data', 'data:text/html,x': 'file', 'mailto:a@example.com': 'contact', './b.md': 'file', '/a': 'file', 'javascript:1': 'file', '': 'none' }
  for (const [url, kind] of Object.entries(kinds)) expect(classifyUrl(url), url).toBe(kind)
  expect(classifyUrl(null)).toBe('none')
})

it('createSlugger は記号を除き、重なりに番号を付ける', () => {
  const slug = createSlugger()
  expect(['Hello, World!', '使い方（詳細）', 'hello world', '!!!', '!!!'].map(slug)).toEqual(['hello-world', '使い方詳細', 'hello-world-1', '見出し', '見出し-1'])
  // 同じ見出しが多くても遅くならない。先に使われた名前も避ける
  const many = createSlugger()
  expect(['a-1', 'a', 'a', 'a'].map(many)).toEqual(['a-1', 'a', 'a-2', 'a-3'])
  const start = performance.now()
  for (let i = 0; i < 20_000; i++) many('見出し')
  expect(performance.now() - start).toBeLessThan(2000)
})

it('buildPage は題名を安全な形で入れ、外のものを参照しない', () => {
  const page = buildPage({ title: '</title><b>"', css: 'p{}', body: '<p>あ</p>' })
  expect(page).toContain('<title>&#60;/title&#62;&#60;b&#62;&#34;</title>')
  expect(page.startsWith('<!doctype html>')).toBe(true)
  expect(page).not.toMatch(/<link|<script|https?:/)
})

it('decodeText', () => {
  expect(decodeText(new Uint8Array([0x82, 0xa0]))).toEqual({ text: 'あ', encoding: 'shift_jis' })
  expect(() => decodeText(new Uint8Array([0, 0]))).toThrow('文字のファイル')
})
