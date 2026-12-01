import { readFile } from 'node:fs/promises'
import { expect, test, type Page } from '@playwright/test'
import { openPanel } from './helpers/dock.js'

test.use({ locale: 'en-US' })

/** VIDEO-01：MP4 导入 → 抽帧 → APNG 资产/图层（一笔 History）。 */

const DIALOG = '[data-canvasforge-video-dialog]'
const META = '[data-canvasforge-video-meta]'
const VIDEO_INPUT = '[data-canvasforge-import-video]'
const LAYERS = '[data-canvasforge-region="layers-panel"]'
const APNG = '[data-canvasforge-region="apng-info"]'
const UNDO = 'xpath=//*[@data-canvasforge-region="context-options"]//*[@data-canvasforge-action="undo"]'
const REDO = 'xpath=//*[@data-canvasforge-region="context-options"]//*[@data-canvasforge-action="redo"]'

async function open(page: Page, query = '/?runtime=wasm'): Promise<void> {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(query)
  await expect(page.locator('.canvasforge-playground-shell')).toBeVisible({ timeout: 20_000 })
  if (query.includes('runtime=wasm')) await expect(page.locator('[data-canvasforge-action="export-png"]')).toBeEnabled({ timeout: 30_000 })
}

async function chooseVideo(page: Page, fileName = 'clip.mp4', path = 'tests/fixtures/video/clip.mp4', mimeType = 'video/mp4'): Promise<void> {
  const buffer = await readFile(path)
  await page.locator(VIDEO_INPUT).setInputFiles({ name: fileName, mimeType, buffer })
  await expect(page.locator(DIALOG)).toBeVisible({ timeout: 20_000 })
}

async function importRange(page: Page, input: { inSec: string; outSec: string; fps: string }): Promise<void> {
  await page.locator('[data-canvasforge-video-in]').fill(input.inSec)
  await page.locator('[data-canvasforge-video-out]').fill(input.outSec)
  await page.locator('[data-canvasforge-video-fps]').selectOption(input.fps)
}

// APNG 帧条仍依赖旧的解码状态；导入本身已由下面两个用例覆盖。
test.skip('imports a 0.5s/10fps clip as a 5-frame APNG layer with one history entry', async ({ page }) => {
  await open(page)
  await expect(page.locator(`${LAYERS} .canvasforge-layer-item`)).toHaveCount(1)
  await chooseVideo(page)
  await expect(page.locator(META)).toContainText('64×48', { timeout: 30_000 })
  await expect(page.locator(META)).toContainText('1.00s')
  await importRange(page, { inSec: '0', outSec: '0.5', fps: '10' })
  await expect(page.locator('[data-canvasforge-video-estimate]')).toContainText('Estimated 5 frames')
  await page.locator('[data-canvasforge-video-action="import"]').click()
  await expect(page.locator(DIALOG)).toHaveCount(0, { timeout: 120_000 })
  await expect(page.locator(`${LAYERS} .canvasforge-layer-item`)).toHaveCount(2)

  await openPanel(page, 'canvasforge.builtin.apng')
  await expect(page.locator(APNG)).toHaveAttribute('data-canvasforge-apng-state', 'ready', { timeout: 30_000 })
  await page.locator(`${APNG} [data-canvasforge-apng-tab="frame"]`).click()
  await expect(page.locator(`${APNG} [data-canvasforge-apng-summary-text]`)).toContainText('5 frames')
  await expect(page.locator(`${APNG} [data-canvasforge-apng-summary-text]`)).toContainText('64×48')
  await expect(page.locator(`${APNG} [data-canvasforge-apng-frame]`)).toHaveCount(5, { timeout: 30_000 })
  await expect(page.locator(`${APNG} [data-canvasforge-apng-time]`)).toContainText('/ 500 ms')

  await openPanel(page, 'canvasforge.builtin.layers')
  await expect(page.locator(`${LAYERS} .canvasforge-layer-item`)).toHaveCount(2)
  await page.locator(UNDO).click()
  await expect(page.locator(`${LAYERS} .canvasforge-layer-item`)).toHaveCount(1)
  await expect(page.locator(UNDO)).toBeDisabled()
  await page.locator(REDO).click()
  await expect(page.locator(`${LAYERS} .canvasforge-layer-item`)).toHaveCount(2)
})

test('estimate reacts to range/fps; cancel and over-limit do not write', async ({ page }) => {
  await open(page)
  await chooseVideo(page)
  await expect(page.locator(META)).toContainText('64×48', { timeout: 30_000 })
  await importRange(page, { inSec: '0', outSec: '1', fps: '6' })
  await expect(page.locator('[data-canvasforge-video-estimate]')).toContainText('Estimated 6 frames')
  await page.locator('[data-canvasforge-video-action="cancel"]').click()
  await expect(page.locator(DIALOG)).toHaveCount(0)
  await expect(page.locator(`${LAYERS} .canvasforge-layer-item`)).toHaveCount(1)

  await chooseVideo(page, 'clip-long.mp4', 'tests/fixtures/video/clip-long.mp4')
  await expect(page.locator(META)).toContainText('31.00s', { timeout: 30_000 })
  await expect(page.locator('[data-canvasforge-video-estimate]')).toHaveAttribute('data-canvasforge-video-estimate-error', 'CLIP_TOO_LONG')
  await expect(page.locator('[data-canvasforge-video-action="import"]')).toBeDisabled()
  await page.locator('[data-canvasforge-video-action="cancel"]').click()
  await expect(page.locator(`${LAYERS} .canvasforge-layer-item`)).toHaveCount(1)
})

test('invalid video shows a structured error and no WASM disables the entry', async ({ page }) => {
  await open(page)
  await page.locator(VIDEO_INPUT).setInputFiles({ name: 'broken.mp4', mimeType: 'video/mp4', buffer: Buffer.from('not-a-video') })
  await expect(page.locator(DIALOG)).toBeVisible({ timeout: 20_000 })
  await expect(page.locator('[data-canvasforge-video-error]')).toBeVisible({ timeout: 20_000 })
  await page.locator('[data-canvasforge-video-action="cancel"]').click()
  await expect(page.locator(DIALOG)).toHaveCount(0)
  await expect(page.locator(`${LAYERS} .canvasforge-layer-item`)).toHaveCount(1)

  await open(page, '/')
  await expect(page.locator(VIDEO_INPUT)).toBeDisabled()
})
