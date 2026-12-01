import { crc32, deflateSync } from 'node:zlib'
import { readFile } from 'node:fs/promises'
import { expect, test, type Download, type Page } from '@playwright/test'
import { openPanel } from './helpers/dock.js'

test.use({ locale: 'en-US' })

/** CANVASFORGE-OPFS-01：OPFS 分块保存、回读校验、失败回退。 */

const IMAGE_INPUT = '[data-canvasforge-import-image]'
const SAVE = '[data-canvasforge-project-action="save"]'
const FILE_INPUT = '[data-canvasforge-project-file]'
const STATUS = '[data-canvasforge-project-status]'
const NOTICE = '[data-canvasforge-project-notice]'
const LAYERS = '[data-canvasforge-region="layers-panel"]'

interface OpfsHook {
  readProject(fileName?: string): Promise<{ fileName: string; byteSize: number; base64: string } | undefined>
  clear(fileName?: string): Promise<void>
}

function chunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4); length.writeUInt32BE(data.length)
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body) >>> 0)
  return Buffer.concat([length, body, crc])
}

function makeNoisePng(size: number): Buffer {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 6
  let state = 0x1f2e3d4c
  const raw = Buffer.alloc((size * 4 + 1) * size)
  for (let y = 0; y < size; y += 1) {
    const row = y * (size * 4 + 1)
    for (let x = 0; x < size; x += 1) {
      state ^= state << 13; state ^= state >>> 17; state ^= state << 5
      const offset = row + 1 + x * 4
      raw[offset] = state & 0xff; raw[offset + 1] = (state >>> 8) & 0xff; raw[offset + 2] = (state >>> 16) & 0xff; raw[offset + 3] = 255
    }
  }
  return Buffer.concat([signature, chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))])
}

async function open(page: Page, query: string): Promise<void> {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(query)
  await expect(page.locator('.canvasforge-playground-shell')).toBeVisible({ timeout: 20_000 })
  await expect(page.locator('[data-canvasforge-action="export-png"]')).toBeEnabled({ timeout: 30_000 })
  await openPanel(page, 'canvasforge.builtin.layers')
}

async function importLocal(page: Page, png: Buffer): Promise<void> {
  await page.locator(IMAGE_INPUT).setInputFiles({ name: 'local-source.png', mimeType: 'image/png', buffer: png })
  await expect(page.locator(`${LAYERS} .canvasforge-layer-item[data-layer-type="image"]`).filter({ hasText: 'local-source.png' })).toHaveCount(1, { timeout: 60_000 })
}

async function saveDownload(page: Page): Promise<Buffer> {
  const download = await Promise.all([
    page.waitForEvent('download', { timeout: 120_000 }),
    page.locator(SAVE).click(),
  ]).then(([value]) => value as Download)
  const path = await download.path()
  if (!path) throw new Error('download path missing')
  return readFile(path)
}

async function nativeOpfsWritable(page: Page): Promise<boolean> {
  return page.evaluate(async () => {
    try {
      const root = await navigator.storage.getDirectory()
      const directory = await root.getDirectoryHandle('canvasforge-projects', { create: true })
      const handle = await directory.getFileHandle('__probe.canvasforge', { create: true })
      const stream = await handle.createWritable()
      await stream.write(new Uint8Array([1]))
      await stream.close()
      return true
    } catch {
      return false
    }
  })
}

async function unpack(page: Page, bytes: Buffer): Promise<{ ok: boolean; assets: { bytesBase64: string }[]; document: { assets: Record<string, { source: { kind: string } }> } }> {
  return page.evaluate(async (base64) => {
    const api = (window as unknown as { __canvasforgeProjectTest: { unpack(value: string): Promise<unknown> } }).__canvasforgeProjectTest
    return await api.unpack(base64) as never
  }, bytes.toString('base64'))
}

test('local asset save streams to OPFS, downloads, unpacks and reopens', async ({ page }) => {
  test.setTimeout(300_000)
  const png = makeNoisePng(256)
  await open(page, '/?runtime=wasm&project-test=1&storage-test=1&storage-threshold=100000&opfs-test=1')
  await importLocal(page, png)
  const native = await nativeOpfsWritable(page)
  const saved = await saveDownload(page)
  await expect(page.locator(STATUS)).toHaveAttribute('data-canvasforge-project-status', 'saved')
  await expect(page.locator('[data-canvasforge-project-dirty]')).toHaveAttribute('data-canvasforge-project-dirty', 'false')
  let unpackSource = saved
  if (native) {
    const file = await page.evaluate(() => (window as unknown as { __CANVASFORGE_OPFS_TEST__: OpfsHook }).__CANVASFORGE_OPFS_TEST__.readProject())
    expect(file?.byteSize).toBeGreaterThan(0)
    expect(Buffer.from(file!.base64, 'base64').equals(saved)).toBe(true)
    unpackSource = Buffer.from(file!.base64, 'base64')
  } else {
    // WebKit Playwright 的 OPFS createWritable 当前不可用：验证回退路径而不是伪装成功。
    await expect(page.locator(NOTICE)).toContainText('OPFS')
    const file = await page.evaluate(() => (window as unknown as { __CANVASFORGE_OPFS_TEST__: OpfsHook }).__CANVASFORGE_OPFS_TEST__.readProject())
    expect(file).toBeUndefined()
  }
  const unpacked = await unpack(page, unpackSource)
  expect(unpacked.ok).toBe(true)
  expect(unpacked.assets.some((asset) => Buffer.from(asset.bytesBase64, 'base64').equals(png))).toBe(true)
  expect(Object.values(unpacked.document.assets).some((asset) => asset.source.kind === 'local')).toBe(true)
  await page.locator(FILE_INPUT).setInputFiles({ name: 'opfs.canvasforge', mimeType: 'application/x-canvasforge', buffer: saved })
  await expect(page.locator(STATUS)).toHaveAttribute('data-canvasforge-project-status', 'opened', { timeout: 60_000 })
  await expect(page.locator(`${LAYERS} .canvasforge-layer-item[data-layer-type="image"]`)).toHaveCount(1)
})

test('OPFS write failure aborts the partial file and falls back to Blob save with a notice', async ({ page }) => {
  test.setTimeout(300_000)
  const png = makeNoisePng(256)
  await open(page, '/?runtime=wasm&project-test=1&storage-test=1&storage-threshold=100000&opfs-test=fail')
  await page.evaluate(() => (window as unknown as { __CANVASFORGE_OPFS_TEST__: OpfsHook }).__CANVASFORGE_OPFS_TEST__.clear())
  await importLocal(page, png)
  const saved = await saveDownload(page)
  await expect(page.locator(STATUS)).toHaveAttribute('data-canvasforge-project-status', 'saved')
  await expect(page.locator(NOTICE)).toBeVisible()
  await expect(page.locator(NOTICE)).toContainText('OPFS')
  const file = await page.evaluate(() => (window as unknown as { __CANVASFORGE_OPFS_TEST__: OpfsHook }).__CANVASFORGE_OPFS_TEST__.readProject())
  expect(file).toBeUndefined()
  const unpacked = await unpack(page, saved)
  expect(unpacked.ok).toBe(true)
  expect(unpacked.assets.some((asset) => Buffer.from(asset.bytesBase64, 'base64').equals(png))).toBe(true)
})

test('small projects without local assets keep the standard Blob save path', async ({ page }) => {
  await open(page, '/?runtime=wasm&project-test=1&opfs-test=1')
  const saved = await saveDownload(page)
  await expect(page.locator(STATUS)).toHaveAttribute('data-canvasforge-project-status', 'saved')
  const unpacked = await unpack(page, saved)
  expect(unpacked.ok).toBe(true)
  const file = await page.evaluate(() => (window as unknown as { __CANVASFORGE_OPFS_TEST__: OpfsHook }).__CANVASFORGE_OPFS_TEST__.readProject())
  expect(file).toBeUndefined()
})
