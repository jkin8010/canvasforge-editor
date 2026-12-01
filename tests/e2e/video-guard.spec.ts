import { readFile } from 'node:fs/promises'
import { expect, test, type Page } from '@playwright/test'

test.use({ locale: 'en-US' })

/** VIDEO-06：导入前 APNG/峰值估算与安全阈值。 */

const DIALOG = '[data-canvasforge-video-dialog]'
const META = '[data-canvasforge-video-meta]'
const VIDEO_INPUT = '[data-canvasforge-import-video]'
const ESTIMATE = '[data-canvasforge-video-estimate-size]'
const LAYERS = '[data-canvasforge-region="layers-panel"]'

async function open(page: Page): Promise<void> {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/?runtime=wasm')
  await expect(page.locator('.canvasforge-playground-shell')).toBeVisible({ timeout: 20_000 })
  await expect(page.locator('[data-canvasforge-action="export-png"]')).toBeEnabled({ timeout: 30_000 })
}

async function chooseVideo(page: Page, fileName: string, path: string): Promise<void> {
  const buffer = await readFile(path)
  await page.locator(VIDEO_INPUT).setInputFiles({ name: fileName, mimeType: 'video/mp4', buffer })
  await expect(page.locator(DIALOG)).toBeVisible({ timeout: 20_000 })
}

async function waitEstimate(page: Page): Promise<void> {
  await expect(page.locator(`${ESTIMATE}[data-canvasforge-video-estimate-bytes]`)).toBeVisible({ timeout: 60_000 })
  await expect(page.locator(`${ESTIMATE} [data-canvasforge-video-estimate-loading]`)).toHaveCount(0, { timeout: 60_000 })
}

test('portrait 240-frame clip is blocked by the pre-import estimate', async ({ page }) => {
  test.setTimeout(180_000)
  await open(page)
  await chooseVideo(page, 'clip-portrait-240.mp4', 'tests/fixtures/video/clip-portrait-240.mp4')
  await expect(page.locator(META)).toContainText('1080×1920', { timeout: 30_000 })
  await expect(page.locator(META)).toContainText('10.00s')
  await waitEstimate(page)
  const bytes = Number(await page.locator(ESTIMATE).getAttribute('data-canvasforge-video-estimate-bytes'))
  const blocked = await page.locator(ESTIMATE).getAttribute('data-canvasforge-video-estimate-blocked')
  await expect(page.locator(ESTIMATE)).toHaveAttribute('data-canvasforge-video-estimate-blocked', 'true')
  expect(bytes).toBeGreaterThan(64 * 1024 * 1024)
  await expect(page.locator(`${ESTIMATE} [data-canvasforge-video-estimate-blocked-message]`)).toBeVisible()
  await expect(page.locator('[data-canvasforge-video-action="import"]')).toBeDisabled()
  await expect(page.locator(`${LAYERS} .canvasforge-layer-item`)).toHaveCount(1)

  await page.locator('[data-canvasforge-video-scale]').selectOption('50')
  await expect(page.locator('[data-canvasforge-video-output-size]')).toHaveText('540×960')
  await waitEstimate(page)
  await expect(page.locator(ESTIMATE)).toHaveAttribute('data-canvasforge-video-estimate-blocked', 'false', { timeout: 60_000 })
  await expect(page.locator('[data-canvasforge-video-action="import"]')).toBeEnabled({ timeout: 60_000 })
  const smallerBytes = Number(await page.locator(ESTIMATE).getAttribute('data-canvasforge-video-estimate-bytes'))
  expect(smallerBytes).toBeLessThan(bytes)
  await page.locator('[data-canvasforge-video-action="cancel"]').click()
  await expect(page.locator(DIALOG)).toHaveCount(0)
  await expect(page.locator(`${LAYERS} .canvasforge-layer-item`)).toHaveCount(1)
})

test('small clip estimates normally and parameter changes refresh without stale values', async ({ page }) => {
  await open(page)
  await chooseVideo(page, 'clip.mp4', 'tests/fixtures/video/clip.mp4')
  await expect(page.locator(META)).toContainText('64×48', { timeout: 30_000 })
  await page.locator('[data-canvasforge-video-in]').fill('0')
  await page.locator('[data-canvasforge-video-out]').fill('0.5')
  await page.locator('[data-canvasforge-video-fps]').selectOption('10')
  await waitEstimate(page)
  await expect(page.locator(ESTIMATE)).toHaveAttribute('data-canvasforge-video-estimate-blocked', 'false')
  await expect(page.locator(ESTIMATE)).toContainText('5 frames')
  await expect(page.locator('[data-canvasforge-video-action="import"]')).toBeEnabled()
  await page.locator('[data-canvasforge-video-fps]').selectOption('6')
  await waitEstimate(page)
  await expect(page.locator(ESTIMATE)).toContainText('3 frames')
  await expect(page.locator('[data-canvasforge-video-action="import"]')).toBeEnabled()
})
