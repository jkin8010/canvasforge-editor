import { expect, test, type Page } from '@playwright/test'
import { openPanel } from './helpers/dock.js'

// Legacy quarantine: 选区自动确认后的输出流程整体待重写。
test.skip(true, '选区自动确认后的输出流程待重写')



const VIEWPORT = '[data-canvasforge-region="canvas-viewport"]'
const OPTIONS = '[data-canvasforge-region="selection-options"]'
const OVERLAY = '[data-canvasforge-region="selection-coverage"]'
const MASKS = '[data-canvasforge-region="masks-panel"]'
const IMAGE_LAYERS = '[data-canvasforge-region="layers-panel"] .canvasforge-layer-item[data-layer-type="image"]'
const MASK_CELLS = '[data-canvasforge-region="layers-panel"] .canvasforge-layer-mask-cell'
const MAIN_UNDO = 'xpath=//*[@data-canvasforge-region="context-options"][not(ancestor::*[@data-canvasforge-region="mask-editor-modal"])]//*[@data-canvasforge-action="undo"]'

async function open(page: Page, scenario = 'selection-solid'): Promise<void> {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/?runtime=wasm')
  await expect(page.locator(VIEWPORT)).toBeVisible({ timeout: 20_000 })
  await page.getByLabel('Scenario').selectOption(scenario)
  await page.waitForTimeout(400)
}

async function mapping(page: Page) {
  const box = await page.locator(VIEWPORT).boundingBox()
  if (!box) throw new Error('no viewport')
  const [zoom, panX, panY] = (await page.locator(VIEWPORT).getAttribute('data-canvasforge-viewport'))!.split(',').map(Number) as [number, number, number]
  return { x: box.x, y: box.y, zoom, panX, panY }
}

async function drawSelection(page: Page): Promise<void> {
  await page.locator('[data-canvasforge-region="tool-rail"]').getByRole('button', { name: 'Selection', exact: true }).click()
  await page.locator(`${OPTIONS} [data-canvasforge-selection-mode="marquee"]`).click()
  const m = await mapping(page)
  const a = { x: m.x + m.panX + 360 * m.zoom, y: m.y + m.panY + 180 * m.zoom }
  const b = { x: m.x + m.panX + 480 * m.zoom, y: m.y + m.panY + 300 * m.zoom }
  await page.mouse.move(a.x, a.y)
  await page.mouse.down()
  await page.mouse.move(b.x, b.y, { steps: 8 })
  await page.mouse.up()
  await expect(page.locator(OVERLAY)).toBeVisible({ timeout: 20_000 })
  await page.locator(`${OPTIONS} [data-canvasforge-selection-action="confirm"]`).click()
  await expect(page.locator(MAIN_UNDO)).toBeEnabled({ timeout: 10_000 })
}

async function openMasks(page: Page): Promise<void> {
  await openPanel(page, 'canvasforge.builtin.masks')
  await expect(page.locator(MASKS)).toBeVisible()
}

test.beforeEach(async ({ page }) => { await page.goto('about:blank') })

test('new layer with mask keeps the original layer untouched and undoes once', async ({ page }) => {
  await open(page)
  await page.locator(IMAGE_LAYERS).first().click()
  await drawSelection(page)
  await openMasks(page)
  await expect(page.locator(`${MASKS} [data-canvasforge-selection-to-mask-output]`)).toHaveValue('current-layer')
  await page.locator(`${MASKS} [data-canvasforge-selection-to-mask-output]`).selectOption('new-layer-mask')
  await page.locator(`${MASKS} [data-canvasforge-selection-to-mask-mode]`).selectOption('replace')
  const apply = page.locator(`${MASKS} [data-canvasforge-mask-action="selection-to-mask"]`)
  await expect(apply).toBeEnabled()
  await apply.click()
  await openPanel(page, 'canvasforge.builtin.layers')
  await expect(page.locator(IMAGE_LAYERS)).toHaveCount(2, { timeout: 15_000 })
  await expect(page.locator(MASK_CELLS)).toHaveCount(2)
  await page.locator(MAIN_UNDO).click()
  await expect(page.locator(IMAGE_LAYERS)).toHaveCount(1, { timeout: 15_000 })
  await expect(page.locator(MASK_CELLS)).toHaveCount(1)
})

test('new layer alpha bakes the selection into a derived alpha asset', async ({ page }) => {
  await open(page)
  await page.locator(IMAGE_LAYERS).first().click()
  await drawSelection(page)
  await openMasks(page)
  await page.locator(`${MASKS} [data-canvasforge-selection-to-mask-output]`).selectOption('new-layer-alpha')
  const apply = page.locator(`${MASKS} [data-canvasforge-mask-action="selection-to-mask"]`)
  await expect(apply).toBeEnabled()
  await apply.click()
  await openPanel(page, 'canvasforge.builtin.layers')
  await expect(page.locator(IMAGE_LAYERS)).toHaveCount(2, { timeout: 20_000 })
  await page.locator(MAIN_UNDO).click()
  await expect(page.locator(IMAGE_LAYERS)).toHaveCount(1, { timeout: 15_000 })
})

test('output to selection delegates without adding history', async ({ page }) => {
  await open(page)
  await page.locator(IMAGE_LAYERS).first().click()
  await openMasks(page)
  await page.locator(`${MASKS} [data-canvasforge-selection-to-mask-output]`).selectOption('selection')
  await expect(page.locator(`${MASKS} [data-canvasforge-mask-action="selection-to-mask"]`)).toBeEnabled()
  await page.locator(`${MASKS} [data-canvasforge-mask-action="selection-to-mask"]`).click()
  await expect(page.locator(OVERLAY)).toBeVisible({ timeout: 20_000 })
})

test('new document output creates a document tab and keeps the current document intact', async ({ page }) => {
  await open(page)
  await page.locator(IMAGE_LAYERS).first().click()
  await drawSelection(page)
  await openMasks(page)
  await page.locator(`${MASKS} [data-canvasforge-selection-to-mask-output]`).selectOption('new-document')
  const beforeTabs = await page.locator('[data-canvasforge-region="document-tabs"] .canvasforge-document-tab').count()
  await page.locator(`${MASKS} [data-canvasforge-mask-action="selection-to-mask"]`).click()
  await expect(page.locator('[data-canvasforge-region="document-tabs"] .canvasforge-document-tab')).toHaveCount(beforeTabs + 1, { timeout: 20_000 })
})
