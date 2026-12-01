import { expect, test, type Page } from '@playwright/test'


/** SEL-MAGNETIC-01：磁吸套索交互（edge snap 走既有 lasso draft/History 管线）。 */

const VIEWPORT = '[data-canvasforge-region="canvas-viewport"]'
const TOOL_RAIL = '[data-canvasforge-region="tool-rail"]'
const OPTIONS = '[data-canvasforge-region="selection-options"]'
const OVERLAY = '[data-canvasforge-region="selection-coverage"]'
const DRAFT = '[data-canvasforge-region="lasso-draft"]'
const ANTS = '[data-canvasforge-region="selection-ants"]'
const MAIN_UNDO = 'xpath=//*[@data-canvasforge-region="context-options"][not(ancestor::*[@data-canvasforge-region="mask-editor-modal"])]//*[@data-canvasforge-action="undo"]'
const MAIN_REDO = 'xpath=//*[@data-canvasforge-region="context-options"][not(ancestor::*[@data-canvasforge-region="mask-editor-modal"])]//*[@data-canvasforge-action="redo"]'

interface ViewportMapping { readonly originX: number; readonly originY: number; readonly zoom: number; readonly panX: number; readonly panY: number }

async function openPlayground(page: Page): Promise<void> {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/?runtime=wasm')
  await expect(page.locator('.canvasforge-playground-shell')).toHaveAttribute('data-canvasforge-playground-runtime', 'wasm')
  await expect(page.locator(VIEWPORT)).toBeVisible({ timeout: 20_000 })
}

async function viewportMapping(page: Page): Promise<ViewportMapping> {
  const box = await page.locator(VIEWPORT).boundingBox()
  if (!box) throw new Error('Canvas viewport is not visible')
  const [zoom, panX, panY] = (await page.locator(VIEWPORT).getAttribute('data-canvasforge-viewport'))!.split(',').map(Number) as [number, number, number]
  return { originX: box.x, originY: box.y, zoom, panX, panY }
}

function toScreen(mapping: ViewportMapping, x: number, y: number): { x: number; y: number } {
  return { x: mapping.originX + mapping.panX + x * mapping.zoom, y: mapping.originY + mapping.panY + y * mapping.zoom }
}

async function activateSelection(page: Page, mode: 'freehand' | 'polygonal' | 'magnetic'): Promise<void> {
  await page.locator(TOOL_RAIL).getByRole('button', { name: 'Selection', exact: true }).click()
  await expect(page.locator(OPTIONS)).toBeVisible()
  await page.locator(`${OPTIONS} [data-canvasforge-selection-mode="${mode}"]`).click()
  await expect(page.locator(`${OPTIONS} [data-canvasforge-selection-mode="${mode}"]`)).toHaveAttribute('aria-checked', 'true')
}

async function selectImageLayer(page: Page, index = 0): Promise<void> {
  const layers = page.locator('[data-canvasforge-region="layers-panel"] .canvasforge-layer-item[data-layer-type="image"]')
  await layers.nth(index).click()
  await expect(layers.nth(index)).toHaveAttribute('data-selected', 'true')
}

async function drawMagnetic(page: Page, points: readonly [number, number][], steps = 12): Promise<void> {
  const mapping = await viewportMapping(page)
  const start = toScreen(mapping, points[0]![0], points[0]![1])
  await page.mouse.move(start.x, start.y)
  await page.mouse.down()
  for (const [x, y] of points.slice(1)) {
    const screen = toScreen(mapping, x, y)
    await page.mouse.move(screen.x, screen.y, { steps })
  }
  await page.mouse.up()
}

const RECT: readonly [number, number][] = [[300, 200], [500, 200], [500, 400], [300, 400], [300, 200]]

test.beforeEach(async ({ page }) => {
  await openPlayground(page)
})

// 磁吸确认与 History 断言待重写。
test.skip('magnetic mode is visible, snaps through the lasso pipeline and confirms one History entry', async ({ page }) => {
  await selectImageLayer(page)
  await activateSelection(page, 'magnetic')
  // 预热边缘图（按文档 revision 缓存），再沿高对比内容边缘拖拽。
  await page.waitForTimeout(800)
  await drawMagnetic(page, RECT)
  await expect(page.locator(DRAFT)).toHaveCount(0, { timeout: 5_000 })
  await expect(page.locator(OVERLAY)).toHaveCount(1, { timeout: 20_000 })
  await expect(page.locator(OVERLAY)).toHaveAttribute('data-selection-document-rect', /-?\d/)
  await expect(page.locator(ANTS)).toHaveCount(1, { timeout: 20_000 })
  await expect(page.locator(MAIN_UNDO)).toBeDisabled()

  await page.locator(`${OPTIONS} [data-canvasforge-selection-action="confirm"]`).click()
  await expect(page.locator(MAIN_UNDO)).toBeEnabled({ timeout: 10_000 })
  await page.locator(MAIN_UNDO).click()
  await expect(page.locator(OVERLAY)).toHaveCount(0)
  await expect(page.locator(MAIN_UNDO)).toBeDisabled()
  await expect(page.locator(MAIN_REDO)).toBeEnabled()
})

test('magnetic draft is isolated from freehand/polygonal and cleared by Esc', async ({ page }) => {
  await selectImageLayer(page)
  await activateSelection(page, 'magnetic')
  const mapping = await viewportMapping(page)
  const start = toScreen(mapping, 300, 200)
  await page.mouse.move(start.x, start.y)
  await page.mouse.down()
  await page.mouse.move(toScreen(mapping, 420, 300).x, toScreen(mapping, 420, 300).y, { steps: 8 })
  await expect(page.locator(DRAFT)).toHaveCount(1)

  // Esc 取消：不产生 overlay/History，松手也不提交。
  await page.keyboard.press('Escape')
  await page.mouse.up()
  await expect(page.locator(DRAFT)).toHaveCount(0)
  await expect(page.locator(OVERLAY)).toHaveCount(0)
  await expect(page.locator(MAIN_UNDO)).toBeDisabled()

  // 磁吸 → freehand → polygonal 切换不串草稿/状态。
  await activateSelection(page, 'magnetic')
  await expect(page.locator(DRAFT)).toHaveCount(0)
  await activateSelection(page, 'freehand')
  await expect(page.locator(DRAFT)).toHaveCount(0)
  await activateSelection(page, 'polygonal')
  await expect(page.locator(OVERLAY)).toHaveCount(0)
  await expect(page.locator(MAIN_UNDO)).toBeDisabled()
})
