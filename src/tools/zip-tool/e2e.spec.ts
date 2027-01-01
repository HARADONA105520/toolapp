import { randomBytes } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import JSZip from 'jszip'
import { expect, test } from '../../../tests/fixtures'
import { buildZip } from './testzip'

const zipFile = (buffer: Buffer, name = '資料.zip') => ({ name, mimeType: 'application/zip', buffer })
async function openMode(page: Page): Promise<void> {
  await page.goto('/#/zip-tool')
  await page.getByRole('radio', { name: 'ZIPをほどく' }).check()
}
/** 保存先を選ぶ画面はテストで操作できないので、ブラウザの中の専用の置き場を返すように差し替える */
const usePrivateFolder = (page: Page) =>
  page.addInitScript(() => {
    Object.assign(window, { showDirectoryPicker: () => navigator.storage.getDirectory() })
  })
const readFolder = (page: Page) =>
  page.evaluate(async () => {
    const out: Record<string, string> = {}
    const walk = async (dir: FileSystemDirectoryHandle, at: string) => {
      const list = (dir as unknown as { entries(): AsyncIterable<[string, FileSystemHandle]> }).entries()
      for await (const [name, h] of list) {
        if (h.kind === 'directory') await walk(h as FileSystemDirectoryHandle, `${at}${name}/`)
        else out[`${at}${name}`] = await (await (h as FileSystemFileHandle).getFile()).text()
      }
    }
    await walk(await navigator.storage.getDirectory(), '')
    return out
  })

let temp = ''
test.afterEach(async () => {
  if (temp) await rm(temp, { recursive: true, force: true })
  temp = ''
})

test('ファイルとフォルダをまとめて ZIP にする', async ({ page }) => {
  // テストの出力先は名前が長く、Windows の 260 文字の制限でブラウザがフォルダをたどれないことがある
  temp = await mkdtemp(join(tmpdir(), 'zip-tool-'))
  const dir = join(temp, '写真')
  await mkdir(`${dir}/夏`, { recursive: true })
  await writeFile(`${dir}/一覧.txt`, 'いちらん')
  await writeFile(`${dir}/夏/海.txt`, 'うみ')
  await page.goto('/#/zip-tool')
  await page.locator('input[webkitdirectory]').setInputFiles(dir)
  await expect(page.locator('.file-list')).toContainText('写真/')
  await expect(page.getByLabel('保存する名前')).toHaveValue('写真.zip')
  await page.locator('.drop input').setInputFiles({ name: 'メモ.txt', mimeType: 'text/plain', buffer: Buffer.from('めも') })
  await expect(page.getByText('合計 3 個')).toBeVisible()
  await expect(page.getByLabel('保存する名前')).toHaveValue('まとめ.zip')
  await expect(page.locator('.file-list')).toContainText('2 個')
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'ZIPにして保存' }).click()])
  expect(download.suggestedFilename()).toBe('まとめ.zip')
  const zip = await JSZip.loadAsync(await readFile(await download.path()))
  expect(Object.keys(zip.files).sort()).toEqual(['メモ.txt', '写真/一覧.txt', '写真/夏/海.txt'].sort())
  expect(await zip.file('写真/夏/海.txt')!.async('string')).toBe('うみ')
})

test('まとめている間に中身を変えるか道具を離れると、古い ZIP は保存されない', async ({ page }) => {
  await page.goto('/#/zip-tool')
  const saved: string[] = []
  page.on('download', (d) => saved.push(d.suggestedFilename()))
  const input = page.locator('.drop input')
  await input.setInputFiles({ name: '大きい.bin', mimeType: 'application/octet-stream', buffer: randomBytes(20_000_000) })
  const run = page.getByRole('button', { name: 'ZIPにして保存' })
  await run.click()
  await expect(page.locator('.progress-text')).toContainText('まとめています')
  await input.setInputFiles({ name: 'あとから.txt', mimeType: 'text/plain', buffer: Buffer.from('x') })
  await expect(page.getByText('中身が変わったので')).toBeVisible()
  await expect(page.locator('.progress')).toBeHidden()
  await expect(run).toBeEnabled()
  await run.click()
  await expect(page.locator('.progress-text')).toContainText('まとめています')
  await page.goto('/#/file-hash')
  await expect(page.getByRole('heading', { name: 'ファイルが同じか確かめる' })).toBeVisible()
  await page.waitForTimeout(5000)
  expect(saved).toEqual([])
})

test('次の ZIP を調べている間は、前の中身を出さない', async ({ page }) => {
  await page.addInitScript(() => {
    const read = Blob.prototype.arrayBuffer
    Blob.prototype.arrayBuffer = async function () {
      await new Promise((r) => setTimeout(r, 700))
      return read.call(this)
    }
  })
  await openMode(page)
  const input = page.locator('input[type=file]')
  await input.setInputFiles(zipFile(buildZip(Array.from({ length: 25 }, (_, i) => ({ name: `前${i}.txt`, as: 'cp932' as const })))))
  await expect(page.locator('.path')).toHaveCount(25)
  // 文字の種類を切り替えて読み直す間に絞り込んでも、エラーにならない
  await page.getByRole('radio', { name: 'UTF-8', exact: true }).check()
  await page.getByLabel('名前で絞る').fill('1')
  await expect(page.getByRole('button', { name: '全部取り出す' })).toBeDisabled()
  await expect(page.getByRole('button', { name: '全部取り出す' })).toBeEnabled()
  await expect(page.locator('.path')).toHaveCount(await page.getByLabel('名前で絞る').inputValue() === '' ? 25 : 12)
  await input.setInputFiles(zipFile(buildZip([{ name: '次.txt' }]), '次.zip'))
  await expect(page.getByText('中身を調べています')).toBeVisible()
  await expect(page.locator('.path').first()).toBeHidden()
  await expect(page.locator('.path')).toHaveText(['次.txt'])
})

test('Windows の日本語の名前が化けず、1つずつ取り出せる', async ({ page }) => {
  await openMode(page)
  await page.locator('input[type=file]').setInputFiles(zipFile(buildZip([{ name: '見積/表ソ.txt', data: 'なかみ', as: 'cp932', deflate: true }, { name: '../../外.txt', data: 'x', as: 'cp932' }])))
  await expect(page.locator('.path')).toHaveText(['見積/表ソ.txt', '外.txt'])
  await expect(page.getByText('保存できる名前に直しました')).toBeVisible()
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: '見積/表ソ.txt を取り出す' }).click()])
  expect(download.suggestedFilename()).toBe('表ソ.txt')
  expect(await readFile(await download.path(), 'utf8')).toBe('なかみ')
  await page.getByRole('radio', { name: 'UTF-8', exact: true }).check()
  await expect(page.locator('.path').first()).not.toHaveText('見積/表ソ.txt')
})

test('フォルダへ全部取り出す。2回目は別のフォルダになり上書きしない', async ({ browserName, page }) => {
  test.skip(browserName === 'webkit', 'WebKit には、保存先の代わりに使う置き場への書き込みがない')
  await usePrivateFolder(page)
  await openMode(page)
  const zip = buildZip([{ name: 'a/表.txt', data: 'あ', as: 'cp932' }, { name: '../b.txt', data: 'い' }, { name: 'empty.txt' }, { name: 'bad.txt', data: 'x', crc: 1 }])
  await page.locator('input[type=file]').setInputFiles(zipFile(zip))
  const run = page.getByRole('button', { name: 'フォルダへ全部取り出す' })
  await run.click()
  await expect(page.locator('.message')).toContainText('「資料」に3 個を取り出しました')
  await expect(page.locator('.message')).toContainText('bad.txt')
  await expect(run).toBeEnabled()
  await run.click()
  await expect(page.locator('.message')).toContainText('「資料 (2)」に')
  const files = await readFolder(page)
  for (const at of ['資料', '資料 (2)']) expect(files).toMatchObject({ [`${at}/a/表.txt`]: 'あ', [`${at}/b.txt`]: 'い', [`${at}/empty.txt`]: '' })
  // 取り出せなかったファイルが、空のファイルとして残らない
  expect(Object.keys(files).filter((n) => n.includes('bad'))).toEqual([])
})

test('取り出す途中で空きが無くなったら、理由を画面に残す', async ({ browserName, page }) => {
  test.skip(browserName === 'webkit', 'WebKit には、保存先の代わりに使う置き場への書き込みがない')
  await usePrivateFolder(page)
  await page.addInitScript(() => {
    FileSystemWritableFileStream.prototype.write = () => Promise.reject(new DOMException('full', 'QuotaExceededError'))
  })
  await openMode(page)
  await page.locator('input[type=file]').setInputFiles(zipFile(buildZip([{ name: 'a.txt', data: 'x' }, { name: 'b.txt', data: 'y' }])))
  const run = page.getByRole('button', { name: 'フォルダへ全部取り出す' })
  await run.click()
  await expect(page.locator('.message-error')).toContainText('空きが足りません')
  await expect(run).toBeEnabled()
  await expect(page.getByRole('button', { name: 'やめる' })).toBeHidden()
  expect(await readFolder(page)).toEqual({})
})

test('画像も、別のタブで開かずに元の名前で保存される', async ({ page }) => {
  await page.addInitScript(() => Object.assign(window, { showDirectoryPicker: undefined }))
  await openMode(page)
  await page.locator('input[type=file]').setInputFiles(zipFile(buildZip([{ name: '写真.webp', data: '1' }, { name: '絵.avif', data: '2' }, { name: '図.png', data: '3' }])))
  const names: string[] = []
  page.on('download', (d) => names.push(d.suggestedFilename()))
  await page.getByRole('button', { name: '全部取り出す', exact: true }).click()
  await expect.poll(() => names).toEqual(['写真.webp', '絵.avif', '図.png'])
})

test('フォルダへの保存に対応しないブラウザでは、1つずつダウンロードする', async ({ page }) => {
  await page.addInitScript(() => Object.assign(window, { showDirectoryPicker: undefined }))
  await openMode(page)
  await page.locator('input[type=file]').setInputFiles(zipFile(buildZip([{ name: 'a/1.txt', data: '1' }, { name: '2.txt', data: '2' }])))
  const names: string[] = []
  page.on('download', (d) => names.push(d.suggestedFilename()))
  await page.getByRole('button', { name: '全部取り出す', exact: true }).click()
  await expect(page.locator('.message')).toContainText('2 個を取り出しました')
  await expect.poll(() => names).toEqual(['a_1.txt', '2.txt'])
})

test('パスワード付き・大きすぎる・壊れた ZIP は理由を出す', async ({ page }) => {
  await openMode(page)
  const input = page.locator('input[type=file]')
  await input.setInputFiles(zipFile(buildZip([{ name: 'a.txt', data: 'x', encrypted: true }])))
  await expect(page.locator('.message-error')).toContainText('パスワード付き')
  await input.setInputFiles(zipFile(buildZip([{ name: 'a.txt', data: 'x', size: 3 * 1024 ** 3 }])))
  await expect(page.locator('.message-error')).toContainText('合計 3.0 GB')
  await input.setInputFiles(zipFile(Buffer.from('ZIP ではない文章'.repeat(10))))
  await expect(page.locator('.message-error')).toContainText('ZIP ではない')
  await expect(page.getByRole('button', { name: /取り出す/ })).toHaveCount(0)
})
