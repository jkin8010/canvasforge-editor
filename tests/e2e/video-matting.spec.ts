import { readFile } from 'node:fs/promises'
import { expect, test, type Page } from '@playwright/test'
import { openPanel } from './helpers/dock.js'

test.use({ locale: 'en-US' })

/** VIDEO-04：逐帧 Matting Mock → APNG alpha 预览/应用/取消/帧数上限。 */

const VIDEO_INPUT = '[data-canvasforge-import-video]'
const DIALOG = '[data-canvasforge-video-dialog]'
const META = '[data-canvasforge-video-meta]'
const MATTE = '[data-canvasforge-video-matte]'
const MATTE_RUN = '[data-canvasforge-video-matte-run]'
const MATTE_CANCEL = '[data-canvasforge-video-matte-cancel]'
const MATTE_PROGRESS = '[data-canvasforge-video-matte-progress]'
const MATTE_PREVIEW = '[data-canvasforge-video-matte-preview]'
const MATTE_APPLY = '[data-canvasforge-video-matte-apply]'
const MATTE_LIMIT = '[data-canvasforge-video-matte-limit]'
const MATTE_UNAVAILABLE = '[data-canvasforge-video-matte-unavailable]'
const LAYERS = '[data-canvasforge-region="layers-panel"]'
const APNG = '[data-canvasforge-region="apng-info"]'
const UNDO = 'xpath=//*[@data-canvasforge-region="context-options"]//*[@data-canvasforge-action="undo"]'

async function open(page: Page, query = '/?runtime=wasm&video-matting=mock'): Promise<void> {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(query)
  await expect(page.locator('.canvasforge-playground-shell')).toBeVisible({ timeout: 20_000 })
  await expect(page.locator('[data-canvasforge-action="export-png"]')).toBeEnabled({ timeout: 30_000 })
}

async function chooseVideo(page: Page, path = 'tests/fixtures/video/clip.mp4'): Promise<void> {
  const buffer = await readFile(path)
  await page.locator(VIDEO_INPUT).setInputFiles({ name: 'clip.mp4', mimeType: 'video/mp4', buffer })
  await expect(page.locator(DIALOG)).toBeVisible({ timeout: 20_000 })
}

async function range(page: Page, outSec: string, fps = '10'): Promise<void> {
  await page.locator('[data-canvasforge-video-in]').fill('0')
  await page.locator('[data-canvasforge-video-out]').fill(outSec)
  await page.locator('[data-canvasforge-video-fps]').selectOption(fps)
}

async function runMatte(page: Page): Promise<void> {
  await page.locator(MATTE).click()
  await expect(page.locator(MATTE_PROGRESS)).toBeVisible({ timeout: 30_000 })
  await expect(page.locator(MATTE_PREVIEW)).toBeVisible({ timeout: 120_000 })
}

test('mock frame matting previews APNG alpha and only Apply writes one History entry', async ({ page }) => {
  test.setTimeout(300_000)
  await open(page)
  await chooseVideo(page)
  await expect(page.locator(META)).toContainText('64×48', { timeout: 30_000 })
  await range(page, '0.5', '10')
  await expect(page.locator(MATTE)).toBeEnabled({ timeout: 20_000 })
  await runMatte(page)
  await expect(page.locator(MATTE_PROGRESS)).toContainText('5')
  // 预览 APNG 第一帧必须有半透明像素（mock 椭圆主体）。
  const alphaStats = await page.evaluate(async () => {
    const image = document.querySelector('[data-canvasforge-video-matte-preview]') as HTMLImageElement
    const response = await fetch(image.src)
    const bitmap = await createImageBitmap(await response.blob())
    const canvas = document.createElement('canvas')
    canvas.width = bitmap.width
    canvas.height = bitmap.height
    const context = canvas.getContext('2d')!
    context.drawImage(bitmap, 0, 0)
    const data = context.getImageData(0, 0, canvas.width, canvas.height).data
    let partial = 0
    let zero = 0
    for (let index = 3; index < data.length; index += 4) {
      if (data[index]! < 255) partial += 1
      if (data[index] === 0) zero += 1
    }
    return { width: bitmap.width, height: bitmap.height, partial, zero }
  })
  expect(alphaStats).toMatchObject({ width: 64, height: 48 })
  expect(alphaStats.partial).toBeGreaterThan(0)
  expect(alphaStats.zero).toBeGreaterThan(0)

  await page.locator(MATTE_APPLY).click()
  await expect(page.locator(DIALOG)).toHaveCount(0, { timeout: 30_000 })
  await expect(page.locator(`${LAYERS} .canvasforge-layer-item`)).toHaveCount(2)
  await expect(page.locator(UNDO)).toBeEnabled()
  await openPanel(page, 'canvasforge.builtin.apng')
  await expect(page.locator(APNG)).toHaveAttribute('data-canvasforge-apng-state', 'ready', { timeout: 30_000 })
  await expect(page.locator(`${APNG} [data-canvasforge-apng-summary-text]`)).toContainText('5 frames')
  await expect(page.locator(`${APNG} [data-canvasforge-apng-summary-text]`)).toContainText('64×48')
  await openPanel(page, 'canvasforge.builtin.layers')
  await page.locator(UNDO).click()
  await expect(page.locator(`${LAYERS} .canvasforge-layer-item`)).toHaveCount(1)
})

test('cancelling matting writes nothing; frame limit and off mode disable the action', async ({ page }) => {
  await open(page)
  await chooseVideo(page)
  await expect(page.locator(META)).toContainText('64×48', { timeout: 30_000 })
  await range(page, '1', '10')
  await page.locator(MATTE).click()
  await expect(page.locator(MATTE_CANCEL)).toBeVisible({ timeout: 30_000 })
  await page.locator(MATTE_CANCEL).click()
  await expect(page.locator(MATTE_PREVIEW)).toHaveCount(0)
  await expect(page.locator(`${LAYERS} .canvasforge-layer-item`)).toHaveCount(1)
  await expect(page.locator(UNDO)).toBeDisabled()

  await page.locator('[data-canvasforge-video-action="cancel"]').click()
  await open(page)
  await chooseVideo(page, 'tests/fixtures/video/clip-long.mp4')
  await expect(page.locator(META)).toContainText('31.00s', { timeout: 30_000 })
  await range(page, '10', '10')
  await expect(page.locator(MATTE_LIMIT)).toBeVisible()
  await expect(page.locator(MATTE)).toBeDisabled()

  await page.locator('[data-canvasforge-video-action="cancel"]').click()
  await open(page, '/?runtime=wasm&video-matting=off')
  await chooseVideo(page)
  await expect(page.locator(MATTE_UNAVAILABLE)).toBeVisible()
  await expect(page.locator(MATTE)).toBeDisabled()
})
