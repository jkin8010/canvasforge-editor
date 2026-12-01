import { readFile } from 'node:fs/promises'
import { expect, test, type Page } from '@playwright/test'

test.use({ locale: 'en-US' })

/** VIDEO-02：选中 MP4 片段直接导出 APNG（不写文档）。 */

const DIALOG = '[data-canvasforge-video-dialog]'
const META = '[data-canvasforge-video-meta]'
const VIDEO_INPUT = '[data-canvasforge-import-video]'
const EXPORT = '[data-canvasforge-video-export]'
const LAYERS = '[data-canvasforge-region="layers-panel"]'
const DIRTY = '[data-canvasforge-project-dirty]'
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

async function setRange(page: Page, input: { inSec?: string; outSec?: string; fps?: string; scale?: string; loop?: string }): Promise<void> {
  if (input.inSec !== undefined) await page.locator('[data-canvasforge-video-in]').fill(input.inSec)
  if (input.outSec !== undefined) await page.locator('[data-canvasforge-video-out]').fill(input.outSec)
  if (input.fps !== undefined) await page.locator('[data-canvasforge-video-fps]').selectOption(input.fps)
  if (input.scale !== undefined) await page.locator('[data-canvasforge-video-scale]').selectOption(input.scale)
  if (input.loop !== undefined) await page.locator('[data-canvasforge-video-export-loop]').selectOption(input.loop)
  await expect(page.locator('[data-canvasforge-video-estimate-size][data-canvasforge-video-estimate-bytes]')).toBeVisible({ timeout: 60_000 })
  await expect(page.locator('[data-canvasforge-video-estimate-loading]')).toHaveCount(0, { timeout: 60_000 })
}

async function downloadClip(page: Page, loop: string): Promise<{ bytes: Buffer; name: string }> {
  await page.locator('[data-canvasforge-video-export-loop]').selectOption(loop)
  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 120_000 }),
    page.locator('[data-canvasforge-video-export-action="download"]').click(),
  ])
  const path = await download.path()
  if (!path) throw new Error('download path missing')
  return { bytes: await readFile(path), name: download.suggestedFilename() }
}

function parseChunks(bytes: Buffer): { type: string; data: Buffer }[] {
  const chunks: { type: string; data: Buffer }[] = []
  let offset = 8
  while (offset + 12 <= bytes.length) {
    const length = bytes.readUInt32BE(offset)
    const type = bytes.subarray(offset + 4, offset + 8).toString('ascii')
    chunks.push({ type, data: bytes.subarray(offset + 8, offset + 8 + length) })
    offset += 12 + length
    if (type === 'IEND') break
  }
  return chunks
}

function assertApng(bytes: Buffer, plays: number, width: number, height: number): void {
  expect(bytes.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a')
  const chunks = parseChunks(bytes)
  const actl = chunks.find((chunk) => chunk.type === 'acTL')!
  expect(actl.data.readUInt32BE(0)).toBe(5)
  expect(actl.data.readUInt32BE(4)).toBe(plays)
  expect(chunks.filter((chunk) => chunk.type === 'fcTL')).toHaveLength(5)
  expect(chunks.filter((chunk) => chunk.type === 'fdAT')).toHaveLength(4)
  const delays = chunks.filter((chunk) => chunk.type === 'fcTL').map((chunk) => chunk.data.readUInt16BE(20))
  expect(delays.reduce((sum, value) => sum + value, 0)).toBe(500)
  const ihdr = chunks.find((chunk) => chunk.type === 'IHDR')!
  expect(ihdr.data.readUInt32BE(0)).toBe(width)
  expect(ihdr.data.readUInt32BE(4)).toBe(height)
}

test('exports Infinite and 2-loop APNGs without document writes', async ({ page }) => {
  await open(page)
  await chooseVideo(page, 'clip.mp4', 'tests/fixtures/video/clip.mp4')
  await expect(page.locator(META)).toContainText('64×48', { timeout: 30_000 })
  await setRange(page, { inSec: '0', outSec: '0.5', fps: '10', loop: 'infinite' })
  const infinite = await downloadClip(page, 'infinite')
  expect(infinite.name).toBe('clip-0.00-0.50.png')
  assertApng(infinite.bytes, 0, 64, 48)
  const twice = await downloadClip(page, '2')
  expect(twice.name).toBe('clip-0.00-0.50.png')
  assertApng(twice.bytes, 2, 64, 48)
  await expect(page.locator('[data-canvasforge-video-export-status]')).toContainText('.png')
  await expect(page.locator(DIRTY)).toHaveAttribute('data-canvasforge-project-dirty', 'false')
  await expect(page.locator(UNDO)).toBeDisabled()
  await expect(page.locator(`${LAYERS} .canvasforge-layer-item`)).toHaveCount(1)
  await page.locator('[data-canvasforge-video-action="cancel"]').click()
  await expect(page.locator(DIALOG)).toHaveCount(0)
  await expect(page.locator(`${LAYERS} .canvasforge-layer-item`)).toHaveCount(1)
})

test('50% export downloads 960×540 APNG', async ({ page }) => {
  test.setTimeout(300_000)
  await open(page)
  await chooseVideo(page, 'clip-1080p.mp4', 'tests/fixtures/video/clip-1080p.mp4')
  await expect(page.locator(META)).toContainText('1920×1080', { timeout: 30_000 })
  await setRange(page, { inSec: '0', outSec: '0.5', fps: '10', scale: '50', loop: 'infinite' })
  await expect(page.locator('[data-canvasforge-video-output-size]')).toHaveText('960×540')
  const download = await downloadClip(page, 'infinite')
  assertApng(download.bytes, 0, 960, 540)
})

test('blocked clip disables export and cancelling an export produces no file', async ({ page }) => {
  test.setTimeout(300_000)
  await open(page)
  await chooseVideo(page, 'clip-portrait-240.mp4', 'tests/fixtures/video/clip-portrait-240.mp4')
  await expect(page.locator(META)).toContainText('1080×1920', { timeout: 30_000 })
  await expect(page.locator('[data-canvasforge-video-estimate-size]')).toHaveAttribute('data-canvasforge-video-estimate-blocked', 'true', { timeout: 90_000 })
  await expect(page.locator(`${EXPORT} [data-canvasforge-video-export-action="download"]`)).toBeDisabled()
  await page.locator('[data-canvasforge-video-action="cancel"]').click()
  await expect(page.locator(DIALOG)).toHaveCount(0)

  await chooseVideo(page, 'clip-288.mp4', 'tests/fixtures/video/clip-288.mp4')
  await expect(page.locator(META)).toContainText('12.00s', { timeout: 30_000 })
  await setRange(page, { inSec: '0', outSec: '12', fps: '24', loop: 'infinite' })
  await page.locator('[data-canvasforge-video-export-action="download"]').click()
  await expect(page.locator('[data-canvasforge-video-progress]')).toBeVisible({ timeout: 60_000 })
  await page.locator('[data-canvasforge-video-action="cancel"]').click()
  await expect(page.locator(DIALOG)).toHaveCount(0)
  const download = await page.waitForEvent('download', { timeout: 1500 }).catch(() => null)
  expect(download).toBeNull()
  await expect(page.locator(`${LAYERS} .canvasforge-layer-item`)).toHaveCount(1)
})
