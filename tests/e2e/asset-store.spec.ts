import { readFile } from 'node:fs/promises'
import { expect, test, type Download, type Page } from '@playwright/test'
import { openPanel } from './helpers/dock.js'

test.use({ locale: 'en-US' })

/** STORAGE-01：IndexedDB 大资产 + local AssetSource + 工程保存/打开。 */

const VIDEO_INPUT = '[data-canvasforge-import-video]'
const DIALOG = '[data-canvasforge-video-dialog]'
const APNG = '[data-canvasforge-region="apng-info"]'
const LAYERS = '[data-canvasforge-region="layers-panel"]'
const PROJECT_BAR = '[data-canvasforge-region="project-bar"]'
const SAVE = '[data-canvasforge-project-action="save"]'
const FILE_INPUT = '[data-canvasforge-project-file]'
const PROJECT_STATUS = '[data-canvasforge-project-status]'
const PROJECT_ERROR = '[data-canvasforge-project-error]'
const DIRTY = '[data-canvasforge-project-dirty]'
const EXPORT = '[data-canvasforge-action="export-png"]'

interface StorageApi {
  getDocumentAssetSource(layerId?: string): { kind?: string; key?: string; data?: string } | undefined
  listStoreKeys(): Promise<string[]>
  clearStore(): Promise<boolean>
}

async function open(page: Page): Promise<void> {
  await page.setViewportSize({ width: 1440, height: 900 })
  const threshold = test.info().project.name === 'chromium' ? '' : '&storage-threshold=100000'
  await page.goto(`/?runtime=wasm&project-test=1&storage-test=1${threshold}`)
  await expect(page.locator('.canvasforge-playground-shell')).toBeVisible({ timeout: 20_000 })
  await expect(page.locator(PROJECT_BAR)).toBeVisible()
  await expect(page.locator(EXPORT)).toBeEnabled({ timeout: 30_000 })
}

async function importClip(page: Page, fileName: string, path: string, outSec: string, fps: string): Promise<void> {
  const buffer = await readFile(path)
  await page.locator(VIDEO_INPUT).setInputFiles({ name: fileName, mimeType: 'video/mp4', buffer })
  await expect(page.locator(DIALOG)).toBeVisible({ timeout: 20_000 })
  await expect(page.locator('[data-canvasforge-video-meta]')).toContainText(/\d+×\d+/, { timeout: 30_000 })
  await page.locator('[data-canvasforge-video-in]').fill('0')
  await page.locator('[data-canvasforge-video-out]').fill(outSec)
  await page.locator('[data-canvasforge-video-fps]').selectOption(fps)
  await expect(page.locator('[data-canvasforge-video-estimate-loading]')).toHaveCount(0, { timeout: 60_000 })
  await page.locator('[data-canvasforge-video-action="import"]').click()
  await expect(page.locator(DIALOG)).toHaveCount(0, { timeout: 300_000 })
}

async function source(page: Page): Promise<{ kind?: string; key?: string; data?: string } | undefined> {
  return page.evaluate(() => (window as unknown as { __CANVASFORGE_STORAGE_TEST__: StorageApi }).__CANVASFORGE_STORAGE_TEST__.getDocumentAssetSource())
}

async function keys(page: Page): Promise<string[]> {
  return page.evaluate(() => (window as unknown as { __CANVASFORGE_STORAGE_TEST__: StorageApi }).__CANVASFORGE_STORAGE_TEST__.listStoreKeys())
}

async function downloadBytes(download: Download): Promise<Buffer> {
  const stream = await download.createReadStream()
  const chunks: Buffer[] = []
  for await (const chunk of stream) chunks.push(Buffer.from(chunk))
  return Buffer.concat(chunks)
}

test('imports 1080p as a local IndexedDB asset and saves/opens it losslessly', async ({ page }) => {
  test.setTimeout(300_000)
  await open(page)
  await importClip(page, 'clip-1080p-3s.mp4', 'tests/fixtures/video/clip-1080p-3s.mp4', '3', '10')
  const localSource = await source(page)
  expect(localSource?.kind).toBe('local')
  expect(localSource?.key).toBeTruthy()
  expect(localSource?.data).toBeUndefined()
  const storedKeys = await keys(page)
  expect(storedKeys).toContain(localSource!.key)
  await expect(page.locator(DIRTY)).toHaveAttribute('data-canvasforge-project-dirty', 'true')

  await openPanel(page, 'canvasforge.builtin.apng')
  await expect(page.locator(APNG)).toHaveAttribute('data-canvasforge-apng-state', 'ready', { timeout: 30_000 })
  await expect(page.locator(`${APNG} [data-canvasforge-apng-summary-text]`)).toContainText('30 frames')
  await expect(page.locator(`${APNG} [data-canvasforge-apng-summary-text]`)).toContainText('1920×1080')

  const png = await Promise.all([
    page.waitForEvent('download'),
    page.locator(EXPORT).click(),
  ]).then(([download]) => downloadBytes(download))
  expect(png.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a')

  const saved = await Promise.all([
    page.waitForEvent('download', { timeout: 30_000 }),
    page.locator(SAVE).click(),
  ]).then(([download]) => downloadBytes(download))
  expect(saved.subarray(0, 4).toString('binary')).toBe('PK\u0003\u0004')
  const unpacked = await page.evaluate(async (base64) => {
    const api = (window as unknown as { __canvasforgeProjectTest: { unpack(value: string): Promise<Record<string, unknown>> } }).__canvasforgeProjectTest
    return await api.unpack(base64)
  }, saved.toString('base64'))
  const unpackedAssets = unpacked.assets as { bytesBase64?: string }[]
  expect(unpackedAssets.length).toBeGreaterThan(0)
  expect(unpackedAssets.some((asset) => (asset.bytesBase64?.length ?? 0) > 2_000_000)).toBe(true)
  expect(JSON.stringify(unpacked.document)).toContain('"kind":"local"')
  expect(JSON.stringify(unpacked.document).length).toBeLessThan(1_000_000)

  await page.locator(FILE_INPUT).setInputFiles({ name: 'saved.canvasforge', mimeType: 'application/x-canvasforge', buffer: saved })
  await expect(page.locator(PROJECT_STATUS)).toHaveAttribute('data-canvasforge-project-status', 'opened', { timeout: 60_000 })
  await openPanel(page, 'canvasforge.builtin.layers')
  await page.locator(`${LAYERS} .canvasforge-layer-item[data-layer-type="image"]`).last().click()
  await openPanel(page, 'canvasforge.builtin.apng')
  await expect(page.locator(APNG)).toHaveAttribute('data-canvasforge-apng-state', 'ready', { timeout: 30_000 })
  await expect(page.locator(`${APNG} [data-canvasforge-apng-summary-text]`)).toContainText('1920×1080')
  const reopenedSource = await source(page)
  expect(reopenedSource?.kind).toBe('local')
  expect(await keys(page)).toContain(reopenedSource!.key)
  await expect(page.locator(DIRTY)).toHaveAttribute('data-canvasforge-project-dirty', 'false')
})

test('small clips stay as data URLs, and clearing the store degrades explicitly', async ({ page }) => {
  test.setTimeout(180_000)
  await open(page)
  await importClip(page, 'clip.mp4', 'tests/fixtures/video/clip.mp4', '0.5', '10')
  const smallSource = await source(page)
  expect(smallSource?.kind).toBe('data')
  expect(await keys(page)).toHaveLength(0)
  await openPanel(page, 'canvasforge.builtin.apng')
  await expect(page.locator(APNG)).toHaveAttribute('data-canvasforge-apng-state', 'ready')
  await expect(page.locator(`${APNG} [data-canvasforge-apng-summary-text]`)).toContainText('5 frames')

  // 再导入大片段，清空 store 后不应崩溃；导出/面板给出明确缺失反馈。
  await openPanel(page, 'canvasforge.builtin.layers')
  await importClip(page, 'clip-1080p-3s.mp4', 'tests/fixtures/video/clip-1080p-3s.mp4', '3', '10')
  await openPanel(page, 'canvasforge.builtin.apng')
  await expect(page.locator(APNG)).toHaveAttribute('data-canvasforge-apng-state', 'ready', { timeout: 30_000 })
  const cleared = await page.evaluate(() => (window as unknown as { __CANVASFORGE_STORAGE_TEST__: StorageApi }).__CANVASFORGE_STORAGE_TEST__.clearStore())
  expect(cleared).toBe(true)
  expect(await keys(page)).toHaveLength(0)
  await page.locator(SAVE).click()
  await expect(page.locator(PROJECT_ERROR)).toHaveAttribute('data-canvasforge-project-error', 'MISSING_ASSET', { timeout: 30_000 })
  await expect(page.locator('.canvasforge-playground-shell')).toBeVisible()
})
