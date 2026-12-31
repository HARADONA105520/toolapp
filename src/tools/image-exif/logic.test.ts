import { deflateSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { concat, detectFormat, orientationTiff, pngChunk, webpChunk, webpFile } from './container'
import { analyze, describeOrientation, outputName, summarize } from './logic'
import { parseXmpAngle, readExif, readIptc, readXmp, tidyDate } from './metadata'
import { ascii, exifSegment, insertAfterIhdr, iptcSegment, rational, sampleTiff, segment, short, text, tiff, undef, xmpSegment } from './test-samples'

const SOI = new Uint8Array([0xff, 0xd8])
const EOI = new Uint8Array([0xff, 0xd9])
const JFIF = segment(0xe0, text('JFIF\0'), new Uint8Array([1, 1, 0, 0, 1, 0, 1, 0, 0]))
const DQT = segment(0xdb, new Uint8Array(65))
const ICC = segment(0xe2, text('ICC_PROFILE\0'), new Uint8Array([1, 1, 9, 9, 9]))
const ADOBE = segment(0xee, text('Adobe'), new Uint8Array(7))
// 画像の本体には、区切りに見える FF00 と RST（FFD0）を混ぜておく
const SCAN = concat([segment(0xda, new Uint8Array(10)), new Uint8Array([1, 2, 0xff, 0, 0xe1, 0xff, 0xd0, 7, 8])])
const jpeg = (...middle: Uint8Array[]) => concat([SOI, ...middle, DQT, SCAN, EOI])

const IHDR = pngChunk('IHDR', new Uint8Array(13))
const SIG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10])
const IDAT = pngChunk('IDAT', new Uint8Array([1, 2, 3]))
const IEND = pngChunk('IEND', new Uint8Array(0))
const png = (...middle: Uint8Array[]) => concat([SIG, IHDR, ...middle, IDAT, IEND])

const vp8x = (flags: number) => webpChunk('VP8X', new Uint8Array([flags, 0, 0, 0, 1, 0, 0, 1, 0, 0]))
const VP8 = webpChunk('VP8 ', new Uint8Array([5, 6, 7]))

const values = (fields: { label: string; value: string }[]) => Object.fromEntries(fields.map((f) => [f.label, f.value]))
const contains = (b: Uint8Array, s: string) => Buffer.from(b).includes(s)

describe('JPEG', () => {
  it('項目を読み、画像の本体・ICC・Adobe の印を残して、向きだけの EXIF に替える', async () => {
    const trailing = text('extra-movie-data')
    const input = concat([jpeg(JFIF, exifSegment(sampleTiff(6)), xmpSegment('<x/>'), ICC, segment(0xe2, text('MPF\0abc')), ADOBE, iptcSegment([[80, 'Example Author']]), segment(0xfe, text('memo'))), trailing])
    const a = await analyze(input)
    expect(a.format).toBe('jpeg')
    expect(values(a.fields)).toMatchObject({
      場所: '北緯 35.510000、西経 120.250000',
      撮影日時: '2027-01-02 03:04:05（+09:00）',
      メーカー: 'Example Camera',
      機種: 'EX-100',
      シャッター速度: '1/250 秒',
      絞り: 'F2.8',
      'ISO 感度': '200',
      作者: 'Example Author',
      コメント: 'memo',
    })
    expect(a.keptOrientation).toBe(6)
    expect(a.hasIcc).toBe(true)
    expect(a.output).toEqual(jpeg(JFIF, exifSegment(orientationTiff(6)), ICC, ADOBE))
    // 外した分と足した分の合計が合う
    expect(input.length - a.removed.reduce((n, r) => n + r.bytes, 0) + 36).toBe(a.output.length)
  })
  it('向きがふつう（1）なら EXIF を丸ごと消す', async () => {
    const a = await analyze(jpeg(exifSegment(sampleTiff(1))))
    expect(a.output).toEqual(jpeg())
    expect(a.keptOrientation).toBe(1)
  })
  it('向きの値がおかしい（0・9）ときは残さない', async () => {
    for (const o of [0, 9]) expect((await analyze(jpeg(exifSegment(sampleTiff(o))))).output).toEqual(jpeg())
  })
  it('もう一度かけても変わらず、消す情報なしになる', async () => {
    const once = await analyze(jpeg(JFIF, exifSegment(sampleTiff(8))))
    const twice = await analyze(once.output)
    expect(twice.removed).toEqual([])
    expect(twice.fields).toEqual([])
    expect(twice.keptOrientation).toBe(8)
    expect(twice.output).toEqual(once.output)
    expect(summarize(twice)).toBe('消す情報はありません')
  })
  it('走査の間（プログレッシブ）に挟まった記録も消す', async () => {
    const a = await analyze(concat([SOI, DQT, SCAN, segment(0xfe, text('between')), SCAN, EOI]))
    expect(a.output).toEqual(concat([SOI, DQT, SCAN, SCAN, EOI]))
  })
  it('JFIF の中の縮小画像を消して見出しを直す', async () => {
    const withThumb = segment(0xe0, text('JFIF\0'), new Uint8Array([1, 1, 0, 0, 1, 0, 1, 1, 1]), new Uint8Array([9, 9, 9]))
    expect((await analyze(jpeg(withThumb))).output).toEqual(jpeg(JFIF))
  })
  it('画像の途中で切れていても、記録は消せる', async () => {
    const cut = jpeg(exifSegment(sampleTiff(1))).subarray(0, -4)
    expect((await analyze(cut)).output).toEqual(jpeg().subarray(0, -4))
    // 走査の後ろの部品が切れているときは、その部品を捨てる
    const tail = segment(0xfe, text('secret-comment')).subarray(0, 12)
    expect((await analyze(concat([SOI, DQT, SCAN, tail]))).output).toEqual(concat([SOI, DQT, SCAN]))
  })
})

describe('向きは、消す前に表示へ効いていたときだけ残す', () => {
  const kept = async (b: Uint8Array) => (await analyze(b)).keptOrientation
  it('EXIF が2つある JPEG では、表示に使われる1つ目に従う', async () => {
    const plain = exifSegment(tiff({ 0x010f: ascii('Example Camera') }))
    expect((await analyze(jpeg(exifSegment(sampleTiff(1)), exifSegment(sampleTiff(6))))).output).toEqual(jpeg())
    expect((await analyze(jpeg(plain, exifSegment(sampleTiff(6))))).output).toEqual(jpeg())
    expect(await kept(jpeg(exifSegment(sampleTiff(6)), exifSegment(sampleTiff(3))))).toBe(6)
  })
  it('規格と違う型で書かれた向きは、表示で無視されるので残さない', async () => {
    for (const v of [{ type: 4, count: 1, bytes: [0, 0, 0, 6] }, { type: 1, count: 1, bytes: [6] }, { type: 3, count: 2, bytes: [0, 6, 0, 6] }]) expect(await kept(jpeg(exifSegment(tiff({ 0x0112: v }))))).toBe(1)
  })
  it('PNG では、余分な見出しの付いた向きは残さず、画像の後ろにある EXIF は同じ場所に残す', async () => {
    expect((await analyze(png(pngChunk('eXIf', concat([text('Exif\0\0'), sampleTiff(6)]))))).output).toEqual(png())
    expect((await analyze(png(pngChunk('eXIf', sampleTiff(1)), pngChunk('eXIf', sampleTiff(6))))).output).toEqual(png())
    const after = (t: Uint8Array) => concat([SIG, IHDR, IDAT, pngChunk('eXIf', t), IEND])
    expect((await analyze(after(sampleTiff(6)))).output).toEqual(after(orientationTiff(6)))
  })
})

describe('終わりの印が無い JPEG', () => {
  it('後ろに続く別の画像の撮影情報を残さない', async () => {
    const second = concat([jpeg(exifSegment(sampleTiff(1))), new Uint8Array(70_000)])
    const a = await analyze(concat([SOI, DQT, SCAN, second]))
    expect(a.output).toEqual(concat([SOI, DQT, SCAN]))
  })
})

describe('PNG', () => {
  it('文字・時刻・EXIF・後ろのデータを消し、色の情報と透明は残す', async () => {
    const icc = pngChunk('iCCP', new Uint8Array([1]))
    const trns = pngChunk('tRNS', new Uint8Array([0]))
    const input = concat([
      png(
        pngChunk('eXIf', sampleTiff(1)),
        icc,
        pngChunk('tEXt', text('Author\0Example Author')),
        pngChunk('zTXt', concat([text('Comment\0\0'), deflateSync(Buffer.from('packed note'))])),
        pngChunk('iTXt', concat([text('XML:com.adobe.xmp\0\0\0\0\0'), text('<a exif:GPSLatitude="35,30.6N" exif:GPSLongitude="139,30E"/>')])),
        pngChunk('tIME', new Uint8Array([0x07, 0xeb, 1, 2, 3, 4, 5])),
        trns,
      ),
      text('leftover'),
    ])
    const a = await analyze(input)
    expect(a.output).toEqual(png(icc, trns))
    const all = a.fields.map((f) => f.value)
    expect(all).toEqual(expect.arrayContaining(['Example Author', 'packed note', '2027-01-02 03:04:05', '北緯 35.510000、東経 139.500000']))
  })
  it('横倒しになる PNG では、向きだけの eXIf を残す', async () => {
    const a = await analyze(png(pngChunk('eXIf', sampleTiff(6))))
    expect(a.output).toEqual(png(pngChunk('eXIf', orientationTiff(6))))
    expect(a.keptOrientation).toBe(6)
  })
  it('CRC は規格どおり（IEND は AE426082）', () => {
    expect([...IEND.subarray(8)]).toEqual([0xae, 0x42, 0x60, 0x82])
  })
  it('16進の文字で入った EXIF も読む', async () => {
    const raw = concat([text('Exif\0\0'), sampleTiff(1)])
    const hex = Buffer.from(raw).toString('hex').replace(/(.{72})/g, '$1\n')
    const a = await analyze(png(pngChunk('zTXt', concat([text('Raw profile type exif\0\0'), deflateSync(Buffer.from(`\nexif\n    ${raw.length}\n${hex}\n`))]))))
    expect(values(a.fields)['機種']).toBe('EX-100')
  })
  it('展開すると巨大になる文字や、壊れた圧縮で固まらない', async () => {
    const bomb = deflateSync(Buffer.alloc(80_000_000, 65))
    const a = await analyze(insertAfterIhdr(png(), pngChunk('zTXt', concat([text('Comment\0\0'), bomb])), pngChunk('zTXt', text('Comment\0\0broken'))))
    expect(a.output).toEqual(png())
    expect(Math.max(...a.fields.map((f) => f.value.length))).toBeLessThan(400)
  })
})

describe('WebP', () => {
  it('EXIF と XMP を消し、旗とファイルの長さを直す', async () => {
    const icc = webpChunk('ICCP', new Uint8Array([1, 2]))
    const a = await analyze(webpFile([vp8x(0x2c), icc, VP8, webpChunk('EXIF', sampleTiff(1)), webpChunk('XMP ', text('<a tiff:Model="EX-200"/>'))]))
    expect(a.output).toEqual(webpFile([vp8x(0x20), icc, VP8]))
    expect(new DataView(a.output.buffer).getUint32(4, true)).toBe(a.output.length - 8)
    expect(a.fields.map((f) => f.value)).toContain('EX-200')
  })
  it('向きがあれば最小の EXIF を残し、旗も残す', async () => {
    const a = await analyze(webpFile([vp8x(0x0c), VP8, webpChunk('EXIF', concat([text('Exif\0\0'), sampleTiff(3)]))]))
    expect(a.output).toEqual(webpFile([vp8x(0x08), VP8, webpChunk('EXIF', orientationTiff(3))]))
    expect((await analyze(a.output)).removed).toEqual([])
  })
  it('VP8X が無ければ向きは残せず、残したとも言わない', async () => {
    const a = await analyze(webpFile([VP8, webpChunk('EXIF', sampleTiff(6))]))
    expect(a.output).toEqual(webpFile([VP8]))
    expect(a.keptOrientation).toBe(1)
  })
})

describe('断るファイル', () => {
  const reject = (b: Uint8Array, message: string) => expect(analyze(b)).rejects.toThrow(message)
  it('対応しない形式は名前を挙げて断る', async () => {
    await reject(text('GIF89a.....'), 'GIF')
    await reject(concat([new Uint8Array([0, 0, 0, 24]), text('ftypheic....')]), 'HEIC')
    await reject(concat([new Uint8Array([0, 0, 0, 24]), text('ftypavif....')]), 'AVIF')
    await reject(text('hello'), 'どれでもない')
    await reject(new Uint8Array(0), '空')
  })
  it('途中で切れたファイル・長さの嘘を断る', async () => {
    await reject(jpeg(exifSegment(sampleTiff())).subarray(0, 50), '壊れて')
    await reject(concat([SOI, new Uint8Array([0xff, 0xe1, 0, 0]), DQT]), '壊れて')
    await reject(concat([SOI, DQT, EOI]), '壊れて')
    await reject(png().subarray(0, -6), '壊れて')
    await reject(concat([SIG, new Uint8Array([0xff, 0xff, 0xff, 0xff]), text('IHDR'), new Uint8Array(20)]), '壊れて')
    await reject(webpFile([VP8]).subarray(0, -2), '壊れて')
    await reject(webpFile([]), '壊れて')
  })
})

describe('壊れた EXIF', () => {
  it('自分を指す IFD・範囲外の位置・巨大な個数でも止まらない', () => {
    const loop = tiff({ 0x8769: { type: 4, count: 1, bytes: [0, 0, 0, 8] }, 0x8825: { type: 4, count: 1, bytes: [0, 0, 0, 8] } })
    expect(readExif(loop).fields).toEqual([])
    const far = tiff({ 0x0110: { type: 2, count: 0xffffffff, bytes: [0xff, 0xff, 0xff, 0xf0] }, 0x0112: short(6) })
    expect(readExif(far)).toEqual({ fields: [], orientation: 6 })
    expect(readExif(new Uint8Array([0x4d, 0x4d, 0, 42, 0xff, 0xff, 0xff, 0xff])).fields).toEqual([])
  })
  it('どこで切れても、どの1バイトが化けても例外を出さない', async () => {
    const good = sampleTiff()
    for (let i = 0; i < good.length; i++) {
      readExif(good.subarray(0, i))
      for (const x of [0, 0x7f, 0xff]) {
        const bad = good.slice()
        bad[i] = x
        readExif(bad)
      }
    }
    // 入れ物も同じ。断るか、読めるかのどちらかになる
    for (const file of [jpeg(exifSegment(good), iptcSegment([[80, 'a']])), png(pngChunk('eXIf', good), pngChunk('iTXt', text('a\0\0\0\0\0b'))), webpFile([vp8x(8), VP8, webpChunk('EXIF', good)])]) {
      for (let i = 0; i < file.length; i++) {
        const bad = file.slice()
        bad[i] = 0xff
        for (const f of [bad, file.subarray(0, i)]) await analyze(f).catch((e: Error) => expect(e.name).toBe('UserError'))
      }
    }
  })
  it('空欄の GPS（分母が 0）や範囲外の値を、場所として出さない', () => {
    const at = (lat: [number, number]) => values(readExif(tiff({}, { gps: { 2: rational(lat), 4: rational([1, 1]) } })).fields)['場所']
    expect(at([0, 0])).toContain('読めません')
    expect(at([91, 1])).toContain('読めません')
    expect(at([90, 1])).toBe('北緯 90.000000、東経 1.000000')
  })
  it('GPS の版だけが入った写真は、場所なしとする', () => {
    expect(readExif(tiff({}, { gps: { 0: { type: 1, count: 4, bytes: [2, 3, 0, 0] } } })).fields).toEqual([])
  })
})

describe('文字と値', () => {
  it('Shift_JIS と UTF-8 の作者名を読む', () => {
    const sjis = undef([0x8e, 0xca, 0x90, 0x5e]) // 写真
    expect(values(readExif(tiff({ 0x013b: { ...sjis, type: 2 }, 0x010e: ascii('説明文') })).fields)).toEqual({ 作者: '写真', 説明: '説明文' })
  })
  it('欧文の1バイト文字（© や é）を、かなや漢字に化けさせない', () => {
    const raw = (...bytes: number[]) => ({ ...undef([...bytes, 0]), type: 2 })
    const ascii8 = (s: string) => [...s].map((c) => c.charCodeAt(0))
    const read = (s: string) => values(readExif(tiff({ 0x8298: raw(...ascii8(s)) })).fields)['著作権の表示']
    for (const s of ['© 2027 Example', '(c)©2027', 'Café', 'Bjørn', '© Müller']) expect(read(s)).toBe(s)
    // 半角カナの名前と、途中で1文字欠けた日本語は、これまでどおり Shift_JIS として読む
    expect(values(readExif(tiff({ 0x013b: raw(0xc0, 0xc5, 0xb6) })).fields)['作者']).toBe('ﾀﾅｶ')
    expect(values(readExif(tiff({ 0x013b: raw(0x8e, 0xca, 0x90, 0x5e, 0x8e) })).fields)['作者']).toContain('写真')
  })
  it('秒や分が空欄（0/0）でも、度が読めれば場所を出す', () => {
    const gps = { 1: ascii('N'), 2: rational([35, 1], [306, 10], [0, 0]), 3: ascii('E'), 4: rational([139, 1], [30, 1], [0, 0]) }
    expect(values(readExif(tiff({}, { gps })).fields)['場所']).toBe('北緯 35.510000、東経 139.500000')
  })
  it('表に出さない項目しか無いとき、読めないとは言わない', async () => {
    const a = await analyze(jpeg(exifSegment(tiff({ 0x0128: short(2) }))))
    expect(a.fields).toEqual([])
    expect(summarize(a)).toBe('場所や日時は見つかりませんが、付加データが入っています')
  })
  it('XMP は属性でも要素でも読み、似た名前と取り違えない', () => {
    const xml = '<r exif:GPSLatitudeRef="N"><exif:GPSLatitudeRef>N</exif:GPSLatitudeRef><exif:GPSLatitude>35,30.6S</exif:GPSLatitude><exif:GPSLongitude>139,30,0E</exif:GPSLongitude><dc:creator><rdf:Seq><rdf:li>A &amp; B</rdf:li> <rdf:li>C</rdf:li></rdf:Seq></dc:creator></r>'
    expect(values(readXmp(text(xml)))).toEqual({ 場所: '南緯 35.510000、東経 139.500000', 作者: 'A & B、C' })
  })
  it('XMP の角度', () => {
    expect(parseXmpAngle('35,30W')).toBeCloseTo(-35.5)
    expect(parseXmpAngle('35.25')).toBe(35.25)
    expect(parseXmpAngle('abc')).toBeNaN()
  })
  it('IPTC の繰り返す項目をまとめ、長さの嘘で止まる', () => {
    const seg = iptcSegment([[25, '海'], [25, '山'], [55, '20270102']])
    expect(values(readIptc(seg.subarray(4)))).toEqual({ キーワード: '海、山', 作成した日: '2027-01-02' })
    expect(readIptc(seg.subarray(4, 40))).toEqual([])
  })
  it('日付を読みやすくし、空の日付は出さない', () => {
    expect(tidyDate('2027:01:02 03:04:05')).toBe('2027-01-02 03:04:05')
    expect(tidyDate('0000:00:00 00:00:00')).toBe('')
    expect(tidyDate('    :  :  ')).toBe('')
  })
  it('消した後のファイルに、もとの文字が残らない', async () => {
    const a = await analyze(jpeg(exifSegment(sampleTiff(6)), xmpSegment('<a tiff:Model="EX-100"/>')))
    expect(contains(a.output, 'EX-100') || contains(a.output, '2027')).toBe(false)
  })
  it('名前の付け方と見出し', () => {
    expect(outputName('旅行.2027.JPG', 'jpeg')).toBe('旅行.2027_情報なし.JPG')
    expect(outputName('写真.png', 'jpeg')).toBe('写真_情報なし.jpg')
    expect(outputName('旅行.2027', 'png')).toBe('旅行.2027_情報なし.png')
    expect(describeOrientation(6)).toBe('右に90度回転')
    expect(detectFormat(new Uint8Array([0xff]))).toBeNull()
  })
})
