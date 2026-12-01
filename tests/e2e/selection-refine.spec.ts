import { expect, test, type Page } from '@playwright/test'
import { openPanel } from './helpers/dock.js'

test.use({ locale: 'en-US' })

// Legacy quarantine: 选区 Refine 参数栏/确认流程待重写。
test.skip(true, '选区 Refine 参数栏迁移待重写')


/** SELECTION-REFINE-01：Selection 阶段临时 Refine Edge（非破坏，不写图层 Mask）。 */

const VIEWPORT = '[data-canvasforge-region="canvas-viewport"]'
const TOOL_RAIL = '[data-canvasforge-region="tool-rail"]'
const OPTIONS = '[data-canvasforge-region="selection-options"]'
const OVERLAY = '[data-canvasforge-region="selection-refine-overlay"]'
const MAIN_UNDO = 'xpath=//*[@data-canvasforge-region="context-options"][not(ancestor::*[@data-canvasforge-region="mask-editor-modal"])]//*[@data-canvasforge-action="undo"]'
const MAIN_MASKS = 'xpath=//*[@data-canvasforge-region="masks-panel"][not(ancestor::*[@data-canvasforge-region="mask-editor-modal"])]'
const DRAG = { from: { x: 300, y: 200 }, to: { x: 500, y: 400 } }

async function open(page: Page): Promise<void> {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/?runtime=wasm')
  await expect(page.locator(VIEWPORT)).toBeVisible({ timeout: 20_000 })
  await page.locator(TOOL_RAIL).getByRole('button', { name: 'Selection', exact: true }).click()
  await expect(page.locator(OPTIONS)).toBeVisible()
  await openPanel(page, 'canvasforge.builtin.masks')
}

async function mapping(page: Page): Promise<{ rect: { x: number; y: number }; zoom: number; panX: number; panY: number }> {
  const viewport = page.locator(VIEWPORT)
  const box = await viewport.boundingBox()
  const transform = await viewport.getAttribute('data-canvasforge-viewport')
  if (!box || !transform) throw new Error('selection viewport mapping unavailable')
  const [zoom, panX, panY] = transform.split(',').map(Number) as [number, number, number]
  return { rect: { x: box.x, y: box.y }, zoom, panX, panY }
}

async function point(page: Page, x: number, y: number): Promise<{ x: number; y: number }> {
  const m = await mapping(page)
  return { x: m.rect.x + m.panX + x * m.zoom, y: m.rect.y + m.panY + y * m.zoom }
}

async function marquee(page: Page): Promise<void> {
  const a = await point(page, DRAG.from.x, DRAG.from.y)
  const b = await point(page, DRAG.to.x, DRAG.to.y)
  await page.mouse.move(a.x, a.y)
  await page.mouse.down()
  await page.mouse.move(b.x, b.y, { steps: 8 })
  await page.mouse.up()
  await page.waitForTimeout(400)
}

async function confirmSelection(page: Page): Promise<void> {
  await marquee(page)
  await expect(page.locator(`${OPTIONS} [data-canvasforge-selection-action="confirm"]`)).toBeEnabled({ timeout: 15_000 })
  await page.locator(`${OPTIONS} [data-canvasforge-selection-action="confirm"]`).click()
  await expect(page.locator(MAIN_UNDO)).toBeEnabled({ timeout: 10_000 })
}

async function draw(page: Page, from: { x: number; y: number }, to: { x: number; y: number }): Promise<void> {
  const a = await point(page, from.x, from.y)
  const b = await point(page, to.x, to.y)
  await page.mouse.move(a.x, a.y)
  await page.mouse.down()
  await page.mouse.move(b.x, b.y, { steps: 8 })
  await page.mouse.up()
  await page.waitForTimeout(250)
}

async function refinePreview(page: Page): Promise<void> {
  await page.locator(`${OPTIONS} [data-canvasforge-selection-action="refine-edge"]`).click()
  await expect(page.locator(OVERLAY)).toBeVisible()
  await draw(page, { x: 320, y: 300 }, { x: 360, y: 300 })
  await page.locator('[data-canvasforge-magic-brush-kind="background"]').click()
  await draw(page, { x: 260, y: 300 }, { x: 220, y: 300 })
  await expect(page.locator('[data-canvasforge-magic-brush-status]')).toContainText('Edge preview ready', { timeout: 20_000 })
}

async function maskAsset(page: Page): Promise<string | null> {
  return page.locator(MAIN_MASKS).getAttribute('data-mask-asset-id')
}

test('Refine edge is disabled without a confirmed selection and enabled after confirming one', async ({ page }) => {
  await open(page)
  await expect(page.locator(OPTIONS)).toHaveAttribute('data-canvasforge-selection-refine-available', 'false')
  const refineButton = page.locator(`${OPTIONS} [data-canvasforge-selection-action="refine-edge"]`)
  await expect(refineButton).toBeDisabled()
  await expect(refineButton).toHaveAttribute('title', 'Refine the confirmed selection with a local edge brush; the layer mask is never written.')

  await confirmSelection(page)
  await expect(page.locator(OPTIONS)).toHaveAttribute('data-canvasforge-selection-refine-available', 'true')
  await expect(page.locator(`${OPTIONS} [data-canvasforge-selection-action="refine-edge"]`)).toBeEnabled()
})

test('preview is temporary, Cancel leaves the confirmed selection and layer mask untouched', async ({ page }) => {
  await open(page)
  await confirmSelection(page)
  const hashBefore = await page.locator(OPTIONS).getAttribute('data-canvasforge-selection-coverage-hash')
  const maskBefore = await maskAsset(page)

  await refinePreview(page)
  await page.locator('[data-canvasforge-edge-refine-preview]').selectOption('black-white')
  await expect(page.locator('[data-canvasforge-magic-brush-canvas]')).toHaveAttribute('data-canvasforge-magic-brush-preview', 'true')
  await page.locator('[data-canvasforge-magic-brush-cancel]').click()
  await expect(page.locator(OVERLAY)).toHaveCount(0)
  expect(await page.locator(OPTIONS).getAttribute('data-canvasforge-selection-coverage-hash')).toBe(hashBefore)
  expect(await maskAsset(page)).toBe(maskBefore)

  // Exactly the original selection confirmation remains in the main history.
  await page.locator(MAIN_UNDO).click()
  await expect(page.locator(MAIN_UNDO)).toBeDisabled({ timeout: 10_000 })
})

test('Confirm replaces the selection coverage with one history entry and never writes the layer mask', async ({ page }) => {
  await open(page)
  await confirmSelection(page)
  const hashBefore = await page.locator(OPTIONS).getAttribute('data-canvasforge-selection-coverage-hash')
  const maskBefore = await maskAsset(page)

  await refinePreview(page)
  await page.locator('[data-canvasforge-edge-refine-preview]').selectOption('transparent')
  await page.locator('[data-canvasforge-magic-brush-confirm]').click()
  await expect(page.locator(OVERLAY)).toHaveCount(0, { timeout: 20_000 })
  const hashAfter = await page.locator(OPTIONS).getAttribute('data-canvasforge-selection-coverage-hash')
  expect(hashAfter).not.toBe(hashBefore)
  expect(await maskAsset(page)).toBe(maskBefore)

  await expect(page.locator(MAIN_UNDO)).toBeEnabled()
  await page.locator(MAIN_UNDO).click()
  await expect(page.locator(MAIN_UNDO)).toBeEnabled({ timeout: 10_000 })
  expect(await maskAsset(page)).toBe(maskBefore)
  await page.locator(MAIN_UNDO).click()
  await expect(page.locator(MAIN_UNDO)).toBeDisabled({ timeout: 10_000 })
  expect(await maskAsset(page)).toBe(maskBefore)
})
