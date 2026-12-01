import { crc32, deflateSync } from 'node:zlib'
import { readFile } from 'node:fs/promises'
import { expect, test, type Download, type Page } from '@playwright/test'

test.use({ locale: 'en-US' })

/** STORAGE-03：大图片导入 → local AssetSource；小图 data URL；失败回退。 */

const IMAGE_INPUT = '[data-canvasforge-import-image]'
const SAVE = '[data-canvasforge-project-action="save"]'
const FILE_INPUT = '[data-canvasforge-project-file]'
const STATUS = '[data-canvasforge-project-status]'
const NOTICE = '[data-canvasforge-project-notice]'
const VIEWPORT = '[data-canvasforge-region="canvas-viewport"]'
const LAYERS = '[data-canvasforge-region="layers-panel"]'

interface StorageApi {
  getDocumentAssetSource(layerId?: string): { kind?: string; key?: string } | undefined
  listStoreKeys(): Promise<string[]>
  failNextAssetWrite(): void
}

function chunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length)
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(body) >>> 0)
  return Buffer.concat([length, body, crc])
}

function makeNoisePng(size: number): Buffer {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(size, 0)
  ihdr.writeUInt32BE(size, 4)
  ihdr[8] = 8
  ihdr[9] = 6
  let state = 0x12345678
  const raw = Buffer.alloc((size * 4 + 1) * size)
  for (let y = 0; y < size; y += 1) {
    const row = y * (size * 4 + 1)
    raw[row] = 0
    for (let x = 0; x < size; x += 1) {
      state ^= state << 13; state ^= state >>> 17; state ^= state << 5
      const value = state >>> 0
      const offset = row + 1 + x * 4
      raw[offset] = value & 0xff
      raw[offset + 1] = (value >>> 8) & 0xff
      raw[offset + 2] = (value >>> 16) & 0xff
      raw[offset + 3] = 255
    }
  }
  return Buffer.concat([signature, chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))])
}

async function open(page: Page): Promise<void> {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/?runtime=wasm&project-test=1&storage-test=1&storage-threshold=100000')
  await expect(page.locator('.canvasforge-playground-shell')).toBeVisible({ timeout: 20_000 })
  await expect(page.locator('[data-canvasforge-action="export-png"]')).toBeEnabled({ timeout: 30_000 })
}

async function source(page: Page): Promise<{ kind?: string; key?: string } | undefined> {
  return page.evaluate(() => (window as unknown as { __CANVASFORGE_STORAGE_TEST__: StorageApi }).__CANVASFORGE_STORAGE_TEST__.getDocumentAssetSource())
}

async function keys(page: Page): Promise<string[]> {
  return page.evaluate(() => (window as unknown as { __CANVASFORGE_STORAGE_TEST__: StorageApi }).__CANVASFORGE_STORAGE_TEST__.listStoreKeys())
}

async function importImage(page: Page, bytes: Buffer): Promise<void> {
  await page.locator(IMAGE_INPUT).setInputFiles({ name: 'imported.png', mimeType: 'image/png', buffer: bytes })
  await expect(page.locator(VIEWPORT)).toBeVisible({ timeout: 20_000 })
  await expect(page.locator(`${LAYERS} .canvasforge-layer-item[data-layer-type="image"]`).filter({ hasText: 'imported.png' })).toHaveCount(1, { timeout: 60_000 })
}

async function downloadBytes(download: Download): Promise<Buffer> {
  const path = await download.path()
  if (!path) throw new Error('download path missing')
  return readFile(path)
}

test('large PNG imports as a local asset and survives save/open', async ({ page }) => {
  test.setTimeout(300_000)
  await open(page)
  const png = makeNoisePng(256)
  expect(png.length).toBeGreaterThan(100_000)
  await importImage(page, png)
  const imported = await source(page)
  expect(imported?.kind).toBe('local')
  expect(imported?.key).toBeTruthy()
  expect(await keys(page)).toContain(imported!.key)

  const saved = await Promise.all([
    page.waitForEvent('download', { timeout: 60_000 }),
    page.locator(SAVE).click(),
  ]).then(([download]) => downloadBytes(download))
  const unpacked = await page.evaluate(async (base64) => {
    const api = (window as unknown as { __canvasforgeProjectTest: { unpack(value: string): Promise<Record<string, unknown>> } }).__canvasforgeProjectTest
    return await api.unpack(base64)
  }, saved.toString('base64')) as { ok: boolean; assets: { bytesBase64: string; byteSize: number; checksum: { value: string } }[]; document: { assets: Record<string, { source: { kind: string } }> } }
  expect(unpacked.ok).toBe(true)
  const asset = unpacked.assets.find((entry) => Buffer.from(entry.bytesBase64, 'base64').equals(png))
  expect(asset).toBeTruthy()
  expect(asset!.bytesBase64).toBe(png.toString('base64'))
  expect(Object.values(unpacked.document.assets).some((entry) => entry.source.kind === 'local')).toBe(true)

  await page.locator(FILE_INPUT).setInputFiles({ name: 'image-project.canvasforge', mimeType: 'application/x-canvasforge', buffer: saved })
  await expect(page.locator(STATUS)).toHaveAttribute('data-canvasforge-project-status', 'opened', { timeout: 60_000 })
  expect((await source(page))?.kind).toBe('local')
  await expect(page.locator(`${LAYERS} .canvasforge-layer-item[data-layer-type="image"]`)).toHaveCount(1)
})

test('small PNG stays a data URL and write failure falls back with a notice', async ({ page }) => {
  await open(page)
  const small = makeNoisePng(64)
  expect(small.length).toBeLessThan(100_000)
  await importImage(page, small)
  expect((await source(page))?.kind).toBe('data')
  expect(await keys(page)).toHaveLength(0)

  const large = makeNoisePng(256)
  await page.evaluate(() => (window as unknown as { __CANVASFORGE_STORAGE_TEST__: StorageApi }).__CANVASFORGE_STORAGE_TEST__.failNextAssetWrite())
  await importImage(page, large)
  expect((await source(page))?.kind).toBe('data')
  await expect(page.locator(NOTICE)).toContainText('IndexedDB')
  await expect(page.locator('.canvasforge-playground-shell')).toBeVisible()
})
