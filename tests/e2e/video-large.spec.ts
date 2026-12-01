import { readFile } from 'node:fs/promises'
import { expect, test, type Page } from '@playwright/test'
import { openPanel } from './helpers/dock.js'

test.use({ locale: 'en-US' })

/** VIDEO-05：1080p / 288 帧 / 缩放 / 取消的流式导入。 */

const DIALOG = '[data-canvasforge-video-dialog]'
const META = '[data-canvasforge-video-meta]'
const VIDEO_INPUT = '[data-canvasforge-import-video]'
const LAYERS = '[data-canvasforge-region="layers-panel"]'
const APNG = '[data-canvasforge-region="apng-info"]'
const UNDO = 'xpath=//*[@data-canvasforge-region="context-options"]//*[@data-canvasforge-action="undo"]'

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

async function setRange(page: Page, input: { inSec?: string; outSec?: string; fps?: string; scale?: string }): Promise<void> {
  if (input.inSec !== undefined) await page.locator('[data-canvasforge-video-in]').fill(input.inSec)
  if (input.outSec !== undefined) await page.locator('[data-canvasforge-video-out]').fill(input.outSec)
  if (input.fps !== undefined) await page.locator('[data-canvasforge-video-fps]').selectOption(input.fps)
  if (input.scale !== undefined) await page.locator('[data-canvasforge-video-scale]').selectOption(input.scale)
}

async function importAndInspect(page: Page, expected: { frames: string; size: string; time: string }): Promise<void> {
  await page.locator('[data-canvasforge-video-action="import"]').click()
  await expect(page.locator(DIALOG)).toHaveCount(0, { timeout: 300_000 })
  await openPanel(page, 'canvasforge.builtin.apng')
  await expect(page.locator(APNG)).toHaveAttribute('data-canvasforge-apng-state', 'ready', { timeout: 60_000 })
  await expect(page.locator(`${APNG} [data-canvasforge-apng-summary-text]`)).toContainText(expected.frames)
  await expect(page.locator(`${APNG} [data-canvasforge-apng-summary-text]`)).toContainText(expected.size)
  await expect(page.locator(`${APNG} [data-canvasforge-apng-time]`)).toContainText(expected.time)
}

test('imports 1080p original size (previously CANVAS_TOO_LARGE)', async ({ page }) => {
  test.setTimeout(300_000)
  await open(page)
  await chooseVideo(page, 'clip-1080p.mp4', 'tests/fixtures/video/clip-1080p.mp4')
  await expect(page.locator(META)).toContainText('1920×1080', { timeout: 30_000 })
  await expect(page.locator('[data-canvasforge-video-output-size]')).toHaveText('1920×1080')
  await setRange(page, { inSec: '0', outSec: '0.5', fps: '10' })
  await expect(page.locator('[data-canvasforge-video-estimate]')).toContainText('Estimated 5 frames')
  await importAndInspect(page, { frames: '5 frames', size: '1920×1080', time: '/ 500 ms' })
  await openPanel(page, 'canvasforge.builtin.layers')
  await expect(page.locator(`${LAYERS} .canvasforge-layer-item`)).toHaveCount(2)
  await page.locator(UNDO).click()
  await expect(page.locator(`${LAYERS} .canvasforge-layer-item`)).toHaveCount(1)
})

test('50% scale produces 960×540 and fit1920 does not upscale', async ({ page }) => {
  test.setTimeout(300_000)
  await open(page)
  await chooseVideo(page, 'clip-1080p.mp4', 'tests/fixtures/video/clip-1080p.mp4')
  await expect(page.locator(META)).toContainText('1920×1080', { timeout: 30_000 })
  await setRange(page, { inSec: '0', outSec: '0.5', fps: '10', scale: '50' })
  await expect(page.locator('[data-canvasforge-video-output-size]')).toHaveText('960×540')
  await importAndInspect(page, { frames: '5 frames', size: '960×540', time: '/ 500 ms' })

  await openPanel(page, 'canvasforge.builtin.layers')
  await chooseVideo(page, 'clip-1080p.mp4', 'tests/fixtures/video/clip-1080p.mp4')
  await expect(page.locator(META)).toContainText('1920×1080', { timeout: 30_000 })
  await setRange(page, { scale: 'fit1920' })
  await expect(page.locator('[data-canvasforge-video-output-size]')).toHaveText('1920×1080')
  await page.locator('[data-canvasforge-video-action="cancel"]').click()
  await expect(page.locator(DIALOG)).toHaveCount(0)
})

test('imports 288 frames and cancels a running import without residue', async ({ page }) => {
  test.setTimeout(600_000)
  await open(page)
  await chooseVideo(page, 'clip-288.mp4', 'tests/fixtures/video/clip-288.mp4')
  await expect(page.locator(META)).toContainText('12.00s', { timeout: 30_000 })
  await setRange(page, { inSec: '0', outSec: '12', fps: '24' })
  await expect(page.locator('[data-canvasforge-video-estimate]')).toContainText('Estimated 288 frames')
  await importAndInspect(page, { frames: '288 frames', size: '64×48', time: '/ 12' })

  await openPanel(page, 'canvasforge.builtin.layers')
  await expect(page.locator(`${LAYERS} .canvasforge-layer-item`)).toHaveCount(2)
  const countBefore = await page.locator(`${LAYERS} .canvasforge-layer-item`).count()
  await chooseVideo(page, 'clip-288.mp4', 'tests/fixtures/video/clip-288.mp4')
  await setRange(page, { inSec: '0', outSec: '12', fps: '24' })
  await page.locator('[data-canvasforge-video-action="import"]').click()
  await expect(page.locator('[data-canvasforge-video-progress]')).toBeVisible({ timeout: 60_000 })
  await page.locator('[data-canvasforge-video-action="cancel"]').click()
  await expect(page.locator(DIALOG)).toHaveCount(0, { timeout: 20_000 })
  await expect(page.locator(`${LAYERS} .canvasforge-layer-item`)).toHaveCount(countBefore)
})
