import { describe, expect, it } from 'vitest'
import { convert, type ConvertOptions, DEFAULTS, kanaToFull, kanaToHalf, measure } from './logic'

const run = (s: string, o: Partial<ConvertOptions>) => convert(s, { ...DEFAULTS, ...o })

describe('全角と半角', () => {
  it('濁点・半濁点の付く半角カナは1字になり、戻しても同じ', () => {
    expect(kanaToFull('ｶﾞｷﾞｸﾞ ﾊﾟﾋﾟ ｳﾞｧ ﾜﾞ ｦﾞ')).toBe('ガギグ パピ ヴァ ヷ ヺ')
    const all = 'ガギグゲゴザジズゼゾダヂヅデドバビブベボパピプペポヴヷヺアイウエオッャュョァィゥェォンヲー。「」、・゛゜'
    expect(kanaToHalf(all)).toMatch(/^[｡-ﾟ]+$/)
    expect(kanaToFull(kanaToHalf(all))).toBe(all)
  })
  it('濁点の付かない字や、単独の濁点もそのまま扱う', () => {
    expect(kanaToFull('ｱﾞ ﾞ ﾅﾟ ｶﾟ')).toBe('ア゛ ゛ ナ゜ カ゜')
    expect(kanaToFull('ﾀﾞﾁﾂﾃﾄﾅﾆﾞ')).toBe('ダチツテトナニ゛')
  })
  it('濁点が別の字になった文（NFD）もまとめる', () => {
    expect(kanaToHalf('カ\u3099ハ\u309a')).toBe('ｶﾞﾊﾟ')
    expect(run('カ\u3099', { kana: 'hiragana' })).toBe('が')
  })
  it('半角の字がないカナとひらがなは変えない', () => {
    expect(kanaToHalf('ヰヱヮヵヶ あ')).toBe('ヰヱヮヵヶ あ')
  })
  it('英数・カナ・記号・空白を別々に変える', () => {
    const s = 'ＡＢｃ１２　（ｶﾅ）！'
    expect(run(s, { alnum: 'half' })).toBe('ABc12　（ｶﾅ）！')
    expect(run(s, { kanaWidth: 'full' })).toBe('ＡＢｃ１２　（カナ）！')
    expect(run(s, { symbol: 'half' })).toBe('ＡＢｃ１２　(ｶﾅ)!')
    expect(run(s, { space: 'half' })).toBe('ＡＢｃ１２ （ｶﾅ）！')
  })
  it('記号は端の字まで行き来でき、英数を巻き込まない', () => {
    let ascii = ''
    for (let c = 0x21; c < 0x7f; c++) ascii += String.fromCharCode(c)
    const full = run(ascii, { symbol: 'full', alnum: 'full' })
    expect(full).not.toMatch(/[!-~]/)
    expect(run(full, { symbol: 'half', alnum: 'half' })).toBe(ascii)
    expect(run(ascii, { symbol: 'full' }).replace(/[^0-9A-Za-z]/g, '')).toHaveLength(62)
    expect(run('10〜20￥−', { symbol: 'half' })).toBe('10~20¥-')
  })
})

describe('かなと大文字小文字', () => {
  it('ひらがなとカタカナを行き来する。長音と ヶ は変えない', () => {
    expect(run('コーヒー ヴァ ｶﾞｽ 一ヶ月 ヽヾ', { kana: 'hiragana' })).toBe('こーひー ゔぁ がす 一ヶ月 ゝゞ')
    expect(run('こーひー ゔぁ ゝゞ', { kana: 'katakana' })).toBe('コーヒー ヴァ ヽヾ')
  })
  it('かなの次に幅が効く', () => {
    expect(run('がっこう', { kana: 'katakana', kanaWidth: 'half' })).toBe('ｶﾞｯｺｳ')
  })
  it('語の頭だけを大文字にする', () => {
    expect(run("it's a 3rd TEST éclair", { letterCase: 'title' })).toBe("It's A 3rd Test Éclair")
    expect(run("'HELLO' world's 3RD 日本TEST ABC1DEF", { letterCase: 'title' })).toBe("'Hello' World's 3rd 日本Test Abc1def")
    expect(run('ａｂｃ Def', { letterCase: 'upper' })).toBe('ＡＢＣ DEF')
  })
})

describe('改行', () => {
  const long = 'この文章は紙の幅に合わせて途中で折り返されて'
  it('文の途中だけをつなぎ、文末と空行は残す', () => {
    expect(run('今日は\nよい天気\nです。\n明日は雨。\n\n次の段落', { breaks: 'join' })).toBe('今日はよい天気です。\n明日は雨。\n\n次の段落')
  })
  it('右端で文が終わっただけなら同じ段落とみなす', () => {
    const edge = `${long.slice(0, -1)}。`
    expect(run(`${long}\n${edge}\n${long}\nいる。`, { breaks: 'join' })).toBe(`${long}${edge}${long}いる。`)
  })
  it('見出し・箇条書き・字下げの前ではつながない', () => {
    expect(run(`はじめに\n${long}\nいる`, { breaks: 'join' })).toBe(`はじめに\n${long}いる`)
    expect(run('持ち物\n・水筒\n・帽子と\nタオル\n1. 集合', { breaks: 'join' })).toBe('持ち物\n・水筒\n・帽子とタオル\n1. 集合')
    expect(run('　一つ目の\n段落\n　二つ目', { breaks: 'join' })).toBe('　一つ目の段落\n　二つ目')
  })
  it('全部の行に同じ字下げがあれば、段落の印とは見ない', () => {
    expect(run('  引用の\n  続き', { breaks: 'join' })).toBe('  引用の続き')
  })
  it('小数で始まる行を箇条書きと間違えない', () => {
    expect(run('円周率はおよそ\n3.14です', { breaks: 'join' })).toBe('円周率はおよそ3.14です')
  })
  it('英語は空白でつなぎ、行末で切れた語は戻す', () => {
    expect(run('this is infor-\nmation about\nPDF', { breaks: 'join' })).toBe('this is information about PDF')
    expect(run('a state-of-\nthe-art tool', { breaks: 'join' })).toBe('a state-of-the-art tool')
    expect(run('A-\nB と\nC', { breaks: 'remove' })).toBe('A-B とC')
  })
  it('すべて消すと1行になる', () => {
    expect(run('あ\r\n\r\nい\rう\n', { breaks: 'remove' })).toBe('あいう')
  })
})

describe('大きい文', () => {
  it('行が多くても、つなぐ時間が急に延びたり止まったりしない', () => {
    const line = 'この文章は紙の幅に合わせて途中で折り返されていて'
    const start = performance.now()
    for (const breaks of ['join', 'remove'] as const) expect(run(`${line}\n`.repeat(40_000), { breaks }).trimEnd()).toBe(line.repeat(40_000))
    expect(performance.now() - start).toBeLessThan(3000)
    expect(run('。\n'.repeat(200_000), { breaks: 'join' })).toHaveLength(400_000)
  }, 120_000)
})

describe('行', () => {
  it('空行の整理', () => {
    expect(run('\n\na\n \n\nb\n', { blank: 'one' })).toBe('\na\n \nb\n')
    expect(run('\n\na\n \n\nb\n', { blank: 'none' })).toBe('a\nb\n')
    expect(run('\n\n', { blank: 'none' })).toBe('')
  })
  it('重複は最初の1つを残し、空行は数えない', () => {
    expect(run('b\n\na\nb\n\na', { dedupe: true })).toBe('b\n\na\n')
    expect(run('a \na', { dedupe: true, trim: true })).toBe('a')
  })
  it('並べ替えは数の大きさを見て、空行を最後に送る', () => {
    expect(run('10番\n\n2番\n1番\n', { sort: 'asc' })).toBe('1番\n2番\n10番\n\n')
    expect(run('い\nウ\nあ', { sort: 'desc' })).toBe('ウ\nい\nあ')
    expect(run('1\n2\n3\n', { sort: 'reverse' })).toBe('3\n2\n1\n')
  })
  it('数だけの行は、小数・マイナス・桁区切りも大きさの順に並べる', () => {
    expect(run('1.5\n1.25\n-5\n−3\n1,000\n\n２００', { sort: 'asc' })).toBe('-5\n−3\n1.25\n1.5\n２００\n1,000\n')
    expect(run('1.5\n1.25\n-5', { sort: 'desc' })).toBe('1.5\n1.25\n-5')
    expect(run('12345678901234567891\n12345678901234567890', { sort: 'asc' })).toBe('12345678901234567890\n12345678901234567891')
  })
  it('行番号は最後に付くので、並べ替えた順になる', () => {
    expect(run('b\na\nb', { dedupe: true, sort: 'asc', number: 'dot' })).toBe('1. a\n2. b')
    expect(run('x\n', { number: 'tab' })).toBe('1\tx\n')
  })
})

describe('境目', () => {
  it('空と、何もしない設定', () => {
    expect(run('', { number: 'dot', breaks: 'remove', sort: 'asc' })).toBe('')
    expect(run('絵文字👩‍👩‍👧と𠮷\r\n', {})).toBe('絵文字👩‍👩‍👧と𠮷\n')
  })
  it('対になっていない字が混じっても落ちない', () => {
    expect(run('\ud83dｱ', { kanaWidth: 'full', letterCase: 'title', breaks: 'join' })).toBe('\ud83dア')
  })
  it('文字数と行数', () => {
    expect(measure('')).toEqual({ chars: 0, lines: 0 })
    expect(measure('👩‍👩‍👧𠮷\r\nあ\n')).toEqual({ chars: 3, lines: 2 })
  })
})
