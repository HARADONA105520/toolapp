import { crc32 as nodeCrc } from 'node:zlib'
import JSZip from 'jszip'
import { describe, expect, it } from 'vitest'
import { checkInputs, checkScan, crc32, extract, extractBlob, fromZipDate, guessEncoding, makeZip, MAX_COUNT, openZip, safePath, Stopped, suggestName, toZipDate, uniquePaths } from './logic'
import { scanZip } from './scan'
import { buildZip, cp932 } from './testzip'

const text = async (b: Blob) => b.text()
const paths = async (zip: Uint8Array) => (await openZip(zip)).entries.map((e) => e.path)

describe('名前の文字コード', () => {
  // 「表」「ソ」「能」は2バイト目が「\」と同じ値。先に区切ると壊れる
  const names = ['見積書.txt', '表/ソース能.txt', 'ﾃｽﾄ①㈱髙﨑.txt', 'plain.txt', 'ﾃｽ.txt']
  it('Windows の CP932 の名前が化けない', async () => {
    const zip = buildZip(names.map((name) => ({ name, data: name, as: 'cp932' })))
    const o = await openZip(zip)
    expect(o.encoding).toBe('cp932')
    expect(o.ambiguous).toBe(true)
    expect(o.entries.map((e) => e.path)).toEqual(['見積書.txt', '表/ソース能.txt', 'ﾃｽﾄ①㈱髙﨑.txt', 'plain.txt', 'ﾃｽ.txt'])
    expect(await text(await extractBlob(o.entries[1]!))).toBe('表/ソース能.txt')
  })
  it('UTF-8 の印がある名前はそのまま。混ざっていてもよい', async () => {
    expect(await paths(buildZip([{ name: '日本語.txt' }, { name: '資料.txt', as: 'cp932' }]))).toEqual(['日本語.txt', '資料.txt'])
    expect((await openZip(buildZip([{ name: '日本語.txt' }]))).ambiguous).toBe(false)
  })
  it('Mac の ZIP（印の無い UTF-8、濁点が分かれた名前）も読む', async () => {
    const o = await openZip(buildZip([{ name: 'ガイド/案内が.txt', as: 'mac' }]))
    expect(o.encoding).toBe('utf-8')
    expect(o.entries[0]!.path).toBe('ガイド/案内が.txt')
  })
  it('Mac の ZIP に「×」「α」「é」のような2バイトの文字が混ざっても UTF-8 と分かる', async () => {
    const names = ['10×20 図面.pdf', 'α版/資料.txt', 'Café.txt']
    const o = await openZip(buildZip(names.map((name) => ({ name, as: 'mac' }))))
    expect(o.encoding).toBe('utf-8')
    expect(o.entries.map((e) => e.path)).toEqual(names)
  })
  it('文字コードを選び直せる', async () => {
    const zip = buildZip([{ name: '資料.txt', as: 'mac' }])
    expect((await openZip(zip, 'utf-8')).entries[0]!.path).toBe('資料.txt')
    expect((await openZip(zip, 'cp932')).entries[0]!.path).not.toBe('資料.txt')
  })
  it('半角カナ2文字のように両方で読める並びは CP932 とする', () => {
    expect(guessEncoding([cp932('ﾃｽ')])).toBe('cp932')
    expect(guessEncoding([])).toBe('cp932')
    expect(guessEncoding([Buffer.from('a.txt')])).toBe('cp932')
  })
})

describe('安全な名前', () => {
  it.each([
    ['../../etc/passwd', 'etc/passwd'],
    ['a/../../b.txt', 'a/b.txt'],
    ['..\\..\\evil.exe', 'evil.exe'],
    ['C:\\Windows\\a.txt', 'Windows/a.txt'],
    ['/root/a.txt', 'root/a.txt'],
    ['//server/share/a.txt', 'server/share/a.txt'],
    ['a/./b//c.txt', 'a/b/c.txt'],
    ['.. /a.txt', 'a.txt'],
    ['a:b?.txt', 'a_b_.txt'],
    ['con/nul.txt', '_con/_nul.txt'],
    ['a\u0000.txt', 'a_.txt'],
    ['..', 'ファイル'],
    ['', 'ファイル'],
    ['.gitignore', '.gitignore'],
  ])('%s → %s', (from, to) => {
    expect(safePath(from)).toBe(to)
  })
  it('人名や地名に使う字を、似た別の字に変えない', async () => {
    // Windows の ZIP（CP932）にも入る字。ふつうの NFC では「神」「福」「館」に変わってしまう
    const name = '\uFA19\uFA1B\uFA2C/\uFA10.txt'
    expect(safePath(name)).toBe(name)
    expect(safePath('..\u3000./evil.txt')).toBe('evil.txt')
    expect(safePath('\u304B\u3099\uFA19')).toBe('\u304C\uFA19') // 分かれた濁点だけをまとめる
    const o = await openZip(buildZip([{ name }]))
    expect(o.entries.map((e) => [e.path, e.renamed])).toEqual([[name, false]])
  })
  it('重なりは番号で避け、フォルダと同じ名前のファイルも避ける', () => {
    expect(uniquePaths(['a/x.txt', 'A/X.txt', 'a', 'b.c/d', 'b.c/D'])).toEqual(['a/x.txt', 'A/X (2).txt', 'a (2)', 'b.c/d', 'b.c/D (2)'])
  })
  it('外へ出る名前の ZIP を開いても、中に収まる名前になる', async () => {
    const o = await openZip(buildZip([{ name: '../../evil.txt', data: 'x' }, { name: '..\\表.txt', data: 'y', as: 'cp932' }, { name: 'ok.txt' }]))
    expect(o.entries.map((e) => [e.path, e.renamed])).toEqual([['evil.txt', true], ['表.txt', true], ['ok.txt', false]])
  })
})

describe('開く', () => {
  it('フォルダ・空のファイル・圧縮・日時・前に余分なデータ・注釈の無い ZIP64', async () => {
    const list = [{ name: 'dir/' }, { name: 'dir/a.txt', data: 'あいう'.repeat(1000), deflate: true }, { name: 'empty.txt' }]
    for (const o of [await openZip(buildZip(list)), await openZip(buildZip(list, { prefix: 100 })), await openZip(buildZip(list, { zip64: true })), await openZip(buildZip(list, { zip64: true, prefix: 33 }))]) {
      expect(o.entries.map((e) => [e.path, e.size])).toEqual([['dir/a.txt', 9000], ['empty.txt', 0]])
      expect(o.hidden).toBe(0)
      expect(o.unpacked).toBe(9000)
      expect(o.entries[0]!.date).toEqual(new Date(2027, 0, 2, 9, 30))
      expect(await text(await extractBlob(o.entries[0]!))).toBe('あいう'.repeat(1000))
      expect((await extractBlob(o.entries[1]!)).size).toBe(0)
    }
  })
  it('空の ZIP', async () => {
    expect((await openZip(buildZip([]))).entries).toEqual([])
  })
  it('同じ名前が重なっていたら数を知らせる', async () => {
    const o = await openZip(buildZip([{ name: 'a.txt', data: '1' }, { name: 'a.txt', data: '2' }]))
    expect([o.entries.length, o.hidden]).toEqual([1, 1])
  })
  it('パスワード付き・対応していない圧縮・分割は、開く前に理由を言う', async () => {
    await expect(openZip(buildZip([{ name: 'a.txt', data: 'x', encrypted: true }]))).rejects.toThrow('パスワード付き')
    await expect(openZip(buildZip([{ name: 'a.txt', data: 'x', method: 9 }]))).rejects.toThrow('圧縮の方法')
    const split = buildZip([{ name: 'a.txt' }])
    split.writeUInt16LE(1, split.length - 22 + 4)
    await expect(openZip(split)).rejects.toThrow('分割')
  })
  it('展開後が大きすぎる ZIP は、ほどく前に止める', async () => {
    const GB = 1024 ** 3
    await expect(openZip(buildZip([{ name: 'a', data: 'x', size: 1.5 * GB }, { name: 'b', data: 'x', size: 1.5 * GB }]))).rejects.toThrow('合計 3.0 GB')
    await expect(openZip(buildZip([{ name: 'a', data: 'x', size: 100 * GB, zip64: true }]))).rejects.toThrow('合計 100 GB')
    const at = (size: number) => checkScan(scanZip(buildZip([{ name: 'a', data: 'x', size }])))
    expect(at(2 * GB)).toBe(2 * GB)
    expect(() => at(2 * GB + 1)).toThrow('止めました')
  })
  it('壊れた ZIP・ZIP ではないもの', async () => {
    const zip = buildZip([{ name: 'a.txt', data: 'hello' }, { name: 'b.txt', data: 'hello' }])
    await expect(openZip(new Uint8Array())).rejects.toThrow('空です')
    await expect(openZip(new Uint8Array([1, 2, 3]))).rejects.toThrow()
    await expect(openZip(new TextEncoder().encode('これは ZIP ではない文章です。'.repeat(5)))).rejects.toThrow('ZIP ではない')
    await expect(openZip(zip.subarray(0, zip.length - 10))).rejects.toThrow('壊れているか')
    // どこで切っても、どの1バイトを変えても、利用者向けの文以外では失敗しない
    for (let n = 1; n < zip.length; n++) await expect(openZip(zip.subarray(0, n)), `${n}`).rejects.toMatchObject({ name: 'UserError' })
    for (let i = 0; i < zip.length; i++) {
      const bad = Buffer.from(zip)
      bad[i]! ^= 0xff
      await openZip(bad).then(
        () => {},
        (e) => expect(e).toMatchObject({ name: 'UserError' }),
      )
    }
  })
})

describe('取り出す', () => {
  const open = async (...e: Parameters<typeof buildZip>[0]) => (await openZip(buildZip(e))).entries[0]!
  it('検査用の値が合わない・目次の大きさがうそなら断る', async () => {
    await expect(extractBlob(await open({ name: 'a', data: 'hello', crc: 1 }))).rejects.toThrow('壊れていて')
    await expect(extractBlob(await open({ name: 'a', data: new Uint8Array(5_000_000), deflate: true, size: 100 }))).rejects.toThrow('壊れていて')
    await expect(extractBlob(await open({ name: 'a', data: 'hello', deflate: true, size: 100 }))).rejects.toThrow('壊れていて')
  })
  it('書き込みを待ちながら順番どおりに渡し、失敗したら止まる', async () => {
    const data = Uint8Array.from({ length: 300_000 }, (_, i) => (i * 7919) >> 5)
    const entry = await open({ name: 'a', data, deflate: true })
    const got: Uint8Array[] = []
    let busy = 0
    await extract(entry, async (c) => {
      expect(++busy).toBe(1)
      await new Promise((r) => setTimeout(r))
      got.push(c.slice())
      busy--
    })
    expect(Buffer.concat(got).equals(Buffer.from(data))).toBe(true)
    await expect(extract(entry, () => Promise.reject(new Error('空きがない')))).rejects.toThrow('空きがない')
    await expect(extract(entry, () => {}, () => true)).rejects.toBeInstanceOf(Stopped)
  })
  it('crc32', () => {
    const data = new TextEncoder().encode('123456789')
    expect(crc32(data)).toBe(0xcbf43926)
    expect(crc32(data.subarray(4), crc32(data.subarray(0, 4)))).toBe(nodeCrc(data))
  })
})

describe('作る', () => {
  const file = (s: string, lastModified?: number) => Object.assign(new Blob([s]), { lastModified })
  it('作った ZIP を開くと、名前・中身・日時が元に戻る', async () => {
    const at = new Date(2026, 11, 31, 23, 59, 58).getTime()
    const percents: number[] = []
    const blob = await makeZip(
      [
        { path: '写真/一覧表.txt', file: file('中身'.repeat(5000), at) },
        { path: '写真/空.txt', file: file('', at) },
        { path: 'a.jpg', file: file('x'.repeat(1000), at) },
        { path: 'A.jpg', file: file('y', at) },
      ],
      (p) => percents.push(p),
    )
    const o = await openZip(new Uint8Array(await blob.arrayBuffer()))
    expect(o.entries.map((e) => e.path)).toEqual(['写真/一覧表.txt', '写真/空.txt', 'a.jpg', 'A (2).jpg'])
    expect(await text(await extractBlob(o.entries[0]!))).toBe('中身'.repeat(5000))
    expect(o.entries[0]!.date.getTime()).toBe(at)
    expect(o.entries[0]!.packedSize).toBeLessThan(1000)
    expect(o.entries[2]!.packedSize).toBe(1000) // 画像は縮め直さない
    expect(percents.at(-1)).toBe(100)
    // 名前に UTF-8 の印が付くので、ほかのソフトでも化けない
    expect(scanZip(new Uint8Array(await blob.arrayBuffer()))[0]!.utf8).toBe(true)
    expect(Object.keys((await JSZip.loadAsync(await blob.arrayBuffer())).files)).toContain('写真/一覧表.txt')
  })
  it('途中でやめられる', async () => {
    await expect(makeZip([{ path: 'a.txt', file: file('x'.repeat(200_000)) }], () => {}, () => true)).rejects.toBeInstanceOf(Stopped)
    let n = 0
    const files = [{ path: 'a.txt', file: file('x'.repeat(200_000)) }, { path: 'b.txt', file: file('y') }]
    await expect(makeZip(files, () => void n++, () => n > 0)).rejects.toBeInstanceOf(Stopped)
  })
  it('日時の範囲', () => {
    expect(toZipDate(new Date(0)).getUTCFullYear()).toBe(1980)
    expect(toZipDate(new Date(NaN)).getUTCFullYear()).toBe(1980)
    expect(toZipDate(new Date(3000, 0, 1)).getUTCFullYear()).toBe(2107)
    const d = new Date(2027, 6, 1, 12, 34, 56)
    expect(fromZipDate(toZipDate(d))).toEqual(d)
  })
  it('空・大きすぎ・多すぎは断る', async () => {
    await expect(makeZip([])).rejects.toThrow('選んでください')
    const big = { path: 'a', file: { size: 1024 ** 3 + 1 } as Blob }
    expect(() => checkInputs([big])).toThrow('1.0 GB まで')
    expect(() => checkInputs(Array.from({ length: MAX_COUNT + 1 }, () => ({ path: 'a', file: { size: 0 } as Blob })))).toThrow('65,536 個')
  })
  it('名前の候補', () => {
    const f = file('')
    expect(suggestName([{ path: '写真/a.txt', file: f }, { path: '写真/b/c.txt', file: f }])).toBe('写真.zip')
    expect(suggestName([{ path: '報告.docx', file: f }])).toBe('報告.zip')
    expect(suggestName([{ path: 'a', file: f }, { path: 'b', file: f }])).toBe('まとめ.zip')
    expect(suggestName([{ path: 'v1.2/a', file: f }])).toBe('v1.2.zip')
  })
})
