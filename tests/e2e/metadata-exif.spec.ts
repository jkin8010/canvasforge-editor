import { expect, test, type Page } from '@playwright/test'
import { openPanel } from './helpers/dock.js'

test.use({ locale: 'en-US' })

/** E5-METADATA-02：PNG eXIf / JPEG 导入 + Exif-TIFF 元信息面板。 */

const PANEL = '[data-canvasforge-region="png-metadata"]'
const LAYERS = '[data-canvasforge-region="layers-panel"]'
const PROPERTIES = '[data-canvasforge-region="properties-panel"]'
const TRIM_ITEM = '[data-canvasforge-layer-action="trim-transparent"]'
const TRIM_NOTICE = '[data-canvasforge-layer-trim-notice]'
const UNDO = 'xpath=//*[@data-canvasforge-region="context-options"]//*[@data-canvasforge-action="undo"]'

const JPEG_WITH_EXIF = Buffer.from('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', 'base64')

async function openPlayground(page: Page, query = '/?runtime=wasm'): Promise<void> {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(query)
  await expect(page.locator('.canvasforge-playground-shell')).toBeVisible({ timeout: 20_000 })
  await expect(page.locator('[data-canvasforge-region="canvas-viewport"]')).toBeVisible()
  if (query.includes('runtime=wasm')) await expect(page.locator('[data-canvasforge-action="export-png"]')).toBeEnabled({ timeout: 30_000 })
}

async function selectScenario(page: Page, scenario: string): Promise<void> {
  await page.getByLabel('Scenario').selectOption(scenario)
  await expect(page.locator(`${LAYERS} .canvasforge-layer-item`).first()).toBeVisible({ timeout: 20_000 })
}

async function selectLayer(page: Page): Promise<void> {
  await page.locator(`${LAYERS} .canvasforge-layer-item`).first().click()
  await openPanel(page, 'canvasforge.builtin.image-metadata')
}

async function panelReady(page: Page, format: 'png' | 'jpeg'): Promise<void> {
  await expect(page.locator(PANEL)).toHaveAttribute('data-png-metadata-state', 'ready', { timeout: 20_000 })
  await expect(page.locator(PANEL)).toHaveAttribute('data-canvasforge-image-metadata', format)
}

async function exifValue(page: Page, tagHex: string): Promise<string> {
  return page.locator(`${PANEL} [data-exif-tag="${tagHex}"] code`).innerText()
}

test('PNG eXIf Make/Model/DateTime fields are decoded and shown', async ({ page }) => {
  await openPlayground(page)
  await selectScenario(page, 'exif-metadata')
  await selectLayer(page)
  await panelReady(page, 'png')
  await expect(page.locator(`${PANEL} [data-exif-ifd="ifd0"]`)).toBeVisible()
  expect(await exifValue(page, '0x010F')).toBe('CanvasForge')
  expect(await exifValue(page, '0x0110')).toBe('CanvasForgeCam X1')
  expect(await exifValue(page, '0x0132')).toContain('2026:10:23')
  await expect(page.locator(`${PANEL} [data-exif-ifd="exif"]`)).toBeVisible()
  expect(await exifValue(page, '0x829A')).toContain('1/125')
})

test('JPEG upload imports and shows JPEG segments plus Exif fields', async ({ page }) => {
  await openPlayground(page)
  const input = page.locator('input[type="file"][accept*="jpeg"]')
  await input.setInputFiles({ name: 'photo.jpg', mimeType: 'image/jpeg', buffer: JPEG_WITH_EXIF })
  await expect(page.locator(`${LAYERS} .canvasforge-layer-item`).first()).toBeVisible({ timeout: 20_000 })
  await selectLayer(page)
  await expect(page.locator(PANEL)).toHaveAttribute('data-image-metadata-width', '64')
  await expect(page.locator(PANEL)).toHaveAttribute('data-image-metadata-height', '48')
  await panelReady(page, 'jpeg')
  await expect(page.locator(`${PANEL} [data-image-metadata-segments]`)).toContainText('APP1')
  expect(await exifValue(page, '0x010F')).toBe('CanvasForge')
  expect(await exifValue(page, '0x0110')).toBe('CanvasForgeCam X1')
  expect(await exifValue(page, '0x0112')).toBe('Normal')
})

test('trim preserves PNG eXIf Exif fields and undo restores the layer', async ({ page }) => {
  await openPlayground(page)
  await selectScenario(page, 'exif-metadata')
  await selectLayer(page)
  await panelReady(page, 'png')
  await page.locator(`${LAYERS} .canvasforge-layer-item`).first().click({ button: 'right' })
  await expect(page.locator(TRIM_ITEM)).toBeEnabled()
  await page.locator(TRIM_ITEM).click()
  await expect(page.locator(TRIM_NOTICE)).toHaveAttribute('data-canvasforge-layer-trim-notice', 'ok', { timeout: 30_000 })
  await expect.poll(async () => Number((await page.locator(`${PANEL} [data-image-metadata-layer-size]`).getAttribute('data-image-metadata-layer-size') ?? '0x0').split('x')[0])).toBe(60)
  await panelReady(page, 'png')
  expect(await exifValue(page, '0x010F')).toBe('CanvasForge')
  expect(await exifValue(page, '0x0110')).toBe('CanvasForgeCam X1')
  await page.locator(UNDO).click()
  await expect.poll(async () => Number((await page.locator(`${PANEL} [data-image-metadata-layer-size]`).getAttribute('data-image-metadata-layer-size') ?? '0x0').split('x')[0])).toBe(120)
  await panelReady(page, 'png')
  expect(await exifValue(page, '0x010F')).toBe('CanvasForge')
})

test('invalid Exif shows a diagnostic without blocking PNG chunks', async ({ page }) => {
  await openPlayground(page)
  await selectScenario(page, 'exif-metadata-bad')
  await selectLayer(page)
  await panelReady(page, 'png')
  await expect(page.locator(PANEL)).toHaveAttribute('data-canvasforge-image-metadata-error', 'EXIF_TRUNCATED')
  await expect(page.locator(`${PANEL} [data-png-metadata-chunks]`)).toBeVisible()
})

test('switching scenarios clears stale Exif rows', async ({ page }) => {
  await openPlayground(page)
  await selectScenario(page, 'exif-metadata')
  await selectLayer(page)
  await panelReady(page, 'png')
  await expect(page.locator(`${PANEL} [data-exif-ifd="ifd0"]`)).toBeVisible()
  await selectScenario(page, 'png-metadata')
  await selectLayer(page)
  await panelReady(page, 'png')
  await expect(page.locator(`${PANEL} [data-exif-ifd]`)).toHaveCount(0)
  await selectScenario(page, 'exif-metadata')
  await selectLayer(page)
  await panelReady(page, 'png')
  expect(await exifValue(page, '0x010F')).toBe('CanvasForge')
})

test('without Rust/WASM the image metadata panel is unavailable', async ({ page }) => {
  await openPlayground(page, '/')
  await selectScenario(page, 'exif-metadata')
  await selectLayer(page)
  await expect(page.locator(PANEL)).toHaveAttribute('data-png-metadata-state', 'unavailable')
})
