import { readFile } from 'node:fs/promises'
import { expect, test, type Page } from '@playwright/test'
import { openPanel } from './helpers/dock.js'

test.use({ locale: 'en-US' })

/** STORAGE-02：25%/Fit1280 + 本地资产缓存管理。 */

const VIDEO_INPUT = '[data-canvasforge-import-video]'
const DIALOG = '[data-canvasforge-video-dialog]'
const APNG = '[data-canvasforge-region="apng-info"]'
const LAYERS = '[data-canvasforge-region="layers-panel"]'
const CACHE = '[data-canvasforge-asset-cache]'
const CACHE_CLEAR = '[data-canvasforge-asset-cache-clear]'
const SAVE = '[data-canvasforge-project-action="save"]'
const PROJECT_ERROR = '[data-canvasforge-project-error]'
const EXPORT = '[data-canvasforge-action="export-png"]'

interface StorageApi {
  getDocumentAssetSource(layerId?: string): { kind?: string; key?: string } | undefined
  listStoreKeys(): Promise<string[]>
}

async function open(page: Page): Promise<void> {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/?runtime=wasm&project-test=1&storage-test=1&storage-threshold=100000')
  await expect(page.locator('.canvasforge-playground-shell')).toBeVisible({ timeout: 20_000 })
  await expect(page.locator(EXPORT)).toBeEnabled({ timeout: 30_000 })
}

async function chooseVideo(page: Page, fileName: string, path: string, outSec: string, fps: string, scale?: string): Promise<void> {
  const buffer = await readFile(path)
  await page.locator(VIDEO_INPUT).setInputFiles({ name: fileName, mimeType: 'video/mp4', buffer })
  await expect(page.locator(DIALOG)).toBeVisible({ timeout: 20_000 })
  await expect(page.locator('[data-canvasforge-video-meta]')).toContainText(/\d+×\d+/, { timeout: 30_000 })
  await page.locator('[data-canvasforge-video-in]').fill('0')
  await page.locator('[data-canvasforge-video-out]').fill(outSec)
  await page.locator('[data-canvasforge-video-fps]').selectOption(fps)
  if (scale) await page.locator('[data-canvasforge-video-scale]').selectOption(scale)
  await expect(page.locator('[data-canvasforge-video-estimate-size][data-canvasforge-video-estimate-bytes]')).toBeVisible({ timeout: 60_000 })
  await expect(page.locator('[data-canvasforge-video-estimate-loading]')).toHaveCount(0, { timeout: 60_000 })
}

async function importClip(page: Page): Promise<void> {
  await page.locator('[data-canvasforge-video-action="import"]').click()
  await expect(page.locator(DIALOG)).toHaveCount(0, { timeout: 600_000 })
}

test('portrait 240-frame clip becomes importable at 25% (270×480)', async ({ page }) => {
  test.setTimeout(900_000)
  await open(page)
  await chooseVideo(page, 'clip-portrait-240.mp4', 'tests/fixtures/video/clip-portrait-240.mp4', '10', '24')
  await expect(page.locator('[data-canvasforge-video-estimate-size]')).toHaveAttribute('data-canvasforge-video-estimate-blocked', 'true', { timeout: 90_000 })
  await expect(page.locator('[data-canvasforge-video-action="import"]')).toBeDisabled()
  await page.locator('[data-canvasforge-video-scale]').selectOption('25')
  await expect(page.locator('[data-canvasforge-video-output-size]')).toHaveText('270×480')
  await expect(page.locator('[data-canvasforge-video-estimate-size]')).toHaveAttribute('data-canvasforge-video-estimate-blocked', 'false', { timeout: 90_000 })
  await expect(page.locator('[data-canvasforge-video-action="import"]')).toBeEnabled()
  const started = Date.now()
  await importClip(page)
  const elapsed = Date.now() - started
  console.log('PORTRAIT_240_IMPORT_MS', elapsed)
  await openPanel(page, 'canvasforge.builtin.apng')
  await expect(page.locator(APNG)).toHaveAttribute('data-canvasforge-apng-state', 'ready', { timeout: 60_000 })
  await expect(page.locator(`${APNG} [data-canvasforge-apng-summary-text]`)).toContainText('240 frames')
  await expect(page.locator(`${APNG} [data-canvasforge-apng-summary-text]`)).toContainText('270×480')
  const state = await page.evaluate(() => {
    const api = (window as unknown as { __CANVASFORGE_STORAGE_TEST__: StorageApi }).__CANVASFORGE_STORAGE_TEST__
    return { source: api.getDocumentAssetSource(), keys: [] as string[] }
  })
  expect(state.source?.kind).toBe('local')
  expect(state.source?.key).toBeTruthy()
  expect(await page.evaluate(() => (window as unknown as { __CANVASFORGE_STORAGE_TEST__: StorageApi }).__CANVASFORGE_STORAGE_TEST__.listStoreKeys())).toContain(state.source!.key)
})

test('1080p 25% is 480×270 and Fit1280 is 1280×720', async ({ page }) => {
  test.setTimeout(300_000)
  await open(page)
  await chooseVideo(page, 'clip-1080p.mp4', 'tests/fixtures/video/clip-1080p.mp4', '0.5', '10')
  await page.locator('[data-canvasforge-video-scale]').selectOption('25')
  await expect(page.locator('[data-canvasforge-video-output-size]')).toHaveText('480×270')
  await expect(page.locator('[data-canvasforge-video-estimate-loading]')).toHaveCount(0, { timeout: 60_000 })
  await importClip(page)
  await openPanel(page, 'canvasforge.builtin.apng')
  await expect(page.locator(APNG)).toHaveAttribute('data-canvasforge-apng-state', 'ready', { timeout: 30_000 })
  await expect(page.locator(`${APNG} [data-canvasforge-apng-summary-text]`)).toContainText('480×270')

  await openPanel(page, 'canvasforge.builtin.layers')
  await chooseVideo(page, 'clip-1080p.mp4', 'tests/fixtures/video/clip-1080p.mp4', '0.5', '10')
  await page.locator('[data-canvasforge-video-scale]').selectOption('fit1280')
  await expect(page.locator('[data-canvasforge-video-output-size]')).toHaveText('1280×720')
  await page.locator('[data-canvasforge-video-action="cancel"]').click()
  await expect(page.locator(DIALOG)).toHaveCount(0)
})

test('shows asset cache usage and clears it only after confirmation', async ({ page }) => {
  test.setTimeout(300_000)
  await open(page)
  await chooseVideo(page, 'clip-1080p.mp4', 'tests/fixtures/video/clip-1080p.mp4', '0.5', '10')
  await importClip(page)
  await expect(page.locator(CACHE)).toHaveAttribute('data-canvasforge-asset-cache-count', '1', { timeout: 20_000 })
  await expect(page.locator(CACHE)).toContainText('1 assets')
  await expect(page.locator(CACHE_CLEAR)).toBeEnabled()

  page.once('dialog', (dialog) => { void dialog.dismiss() })
  await page.locator(CACHE_CLEAR).click()
  await expect(page.locator(CACHE)).toHaveAttribute('data-canvasforge-asset-cache-count', '1')

  page.once('dialog', (dialog) => { void dialog.accept() })
  await page.locator(CACHE_CLEAR).click()
  await expect(page.locator(CACHE)).toHaveAttribute('data-canvasforge-asset-cache-count', '0', { timeout: 20_000 })
  await expect(page.locator(CACHE)).toContainText('0 assets')
  await expect(page.locator('.canvasforge-playground-shell')).toBeVisible()

  await page.locator(SAVE).click()
  await expect(page.locator(PROJECT_ERROR)).toHaveAttribute('data-canvasforge-project-error', 'MISSING_ASSET', { timeout: 30_000 })
  await expect(page.locator('.canvasforge-playground-shell')).toBeVisible()
  await expect(page.locator(`${LAYERS} .canvasforge-layer-item`).count()).resolves.toBeGreaterThan(0)
})
