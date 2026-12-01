import { expect, test, type Page } from '@playwright/test'
import { openPanel } from './helpers/dock.js'

/**
 * 会话选区（no-History）：
 * - 松手即选中，不写 History；
 * - ants 保留；
 * - 填充/转蒙版仍能解析选区；
 * - 移动选中像素才写文档 History，并同步平移选区。
 */

const VIEWPORT = '[data-canvasforge-region="canvas-viewport"]'
const TOOL_RAIL = '[data-canvasforge-region="tool-rail"]'
const LAYERS = '[data-canvasforge-region="layers-panel"]'
const ANTS = '[data-canvasforge-region="selection-ants"]'
const UNDO = 'xpath=//*[@data-canvasforge-region="context-options"][not(ancestor::*[@data-canvasforge-region="mask-editor-modal"])]//*[@data-canvasforge-action="undo"]'

interface Mapping { originX: number; originY: number; zoom: number; panX: number; panY: number }

async function openPlayground(page: Page): Promise<void> {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/?runtime=wasm')
  await expect(page.locator(VIEWPORT)).toBeVisible({ timeout: 20_000 })
  await page.locator(`${LAYERS} .canvasforge-layer-item[data-layer-type="image"]`).first().click()
}

async function mapping(page: Page): Promise<Mapping> {
  const box = await page.locator(VIEWPORT).boundingBox()
  if (!box) throw new Error('Canvas viewport is not visible')
  const [zoom, panX, panY] = (await page.locator(VIEWPORT).getAttribute('data-canvasforge-viewport'))!.split(',').map(Number) as [number, number, number]
  return { originX: box.x, originY: box.y, zoom, panX, panY }
}

function toScreen(current: Mapping, x: number, y: number): { x: number; y: number } {
  return { x: current.originX + current.panX + x * current.zoom, y: current.originY + current.panY + y * current.zoom }
}


async function pixelAt(page: Page, x: number, y: number): Promise<string> {
  const current = await mapping(page)
  const shot = await page.screenshot({ clip: {
    x: Math.round(current.originX + current.panX + x * current.zoom),
    y: Math.round(current.originY + current.panY + y * current.zoom),
    width: 2,
    height: 2,
  } })
  return shot.toString('base64')
}

async function dragSelection(page: Page, area = { x0: 300, y0: 160, x1: 520, y1: 300 }): Promise<void> {
  await page.locator(TOOL_RAIL).getByRole('button', { name: 'Selection', exact: true }).click()
  const current = await mapping(page)
  const from = toScreen(current, area.x0, area.y0)
  const to = toScreen(current, area.x1, area.y1)
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(to.x, to.y, { steps: 8 })
  await page.mouse.up()
  await expect(page.locator(ANTS)).toBeVisible({ timeout: 20_000 })
}

test('a document selection is session state, not a History entry', async ({ page }) => {
  await openPlayground(page)
  await dragSelection(page)
  await expect(page.locator(UNDO)).toBeDisabled()
  await expect(page.locator(ANTS)).toBeVisible()
})

test('filling a session selection writes History while keeping the selection', async ({ page }) => {
  await openPlayground(page)
  await dragSelection(page)
  await page.locator(TOOL_RAIL).getByRole('button', { name: 'Paint bucket' }).click()
  await page.locator('[data-canvasforge-fill-source="foreground"]').click()
  await page.locator('[data-canvasforge-fill-action="foreground"]').click()
  await expect(page.locator(UNDO)).toBeEnabled({ timeout: 20_000 })
  await expect(page.locator(`${LAYERS} .canvasforge-layer-item`)).toHaveCount(2, { timeout: 20_000 })
  await expect(page.locator(ANTS)).toBeVisible()
})

test('selection to mask resolves the session selection asset', async ({ page }) => {
  await openPlayground(page)
  await openPanel(page, 'canvasforge.builtin.masks')
  const panel = page.locator('[data-canvasforge-region="masks-panel"]')
  await panel.getByRole('tab', { name: 'Attributes' }).click()
  const remove = panel.getByRole('button', { name: 'Remove', exact: true })
  if (await remove.count()) await remove.click()
  await dragSelection(page)
  await openPanel(page, 'canvasforge.builtin.masks')
  await panel.getByRole('tab', { name: 'Attributes' }).click()
  const toMask = page.locator('[data-canvasforge-mask-action="selection-to-mask"]')
  await expect(toMask).toBeEnabled()
  await toMask.click()
  await expect(page.locator('.canvasforge-layer-mask-cell')).toHaveCount(1, { timeout: 20_000 })
  await expect(page.locator(UNDO)).toBeEnabled()
})

test('dragging inside a selection moves the outline without History', async ({ page }) => {
  await openPlayground(page)
  await dragSelection(page)
  const before = await page.locator(ANTS).boundingBox()
  const current = await mapping(page)
  const from = toScreen(current, 400, 230)
  const to = toScreen(current, 500, 230)
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(to.x, to.y, { steps: 8 })
  await page.mouse.up()
  await expect(page.locator(UNDO)).toBeDisabled()
  await expect.poll(async () => (await page.locator(ANTS).boundingBox())?.x ?? 0).toBeGreaterThan((before?.x ?? 0) + 20)
})


test('a second replace marquee replaces the confirmed selection', async ({ page }) => {
  await openPlayground(page)
  await dragSelection(page)
  await expect(page.locator(ANTS)).toHaveAttribute('data-selection-bounds-document-rect', '300,160,220,140')
  await dragSelection(page, { x0: 700, y0: 200, x1: 900, y1: 400 })
  await expect(page.locator(ANTS)).toHaveAttribute('data-selection-bounds-document-rect', '700,200,200,200')
  await expect(page.locator(UNDO)).toBeDisabled()
})


test('the toolbar pointer can drag the selection outline', async ({ page }) => {
  await openPlayground(page)
  await dragSelection(page)
  await page.getByRole('button', { name: 'Pointer', exact: true }).click()
  const before = await page.locator(ANTS).boundingBox()
  const current = await mapping(page)
  const from = toScreen(current, 400, 230)
  const to = toScreen(current, 500, 230)
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(to.x, to.y, { steps: 8 })
  await page.mouse.up()
  await expect(page.locator(UNDO)).toBeDisabled()
  await expect.poll(async () => (await page.locator(ANTS).boundingBox())?.x ?? 0).toBeGreaterThan((before?.x ?? 0) + 20)
})


test('selection pointer moves the selected pixels inside the same image layer', async ({ page }) => {
  await openPlayground(page)
  await dragSelection(page)
  const image = page.locator(`${LAYERS} .canvasforge-layer-item[data-layer-type="image"] img`).first()
  const beforeSrc = await image.getAttribute('src')
  await page.getByRole('button', { name: 'Selection pointer', exact: true }).click()
  await expect(page.locator(VIEWPORT)).toHaveAttribute('data-canvasforge-selection-preview-ready', 'true')
  const current = await mapping(page)
  const from = toScreen(current, 400, 230)
  const to = toScreen(current, 500, 230)
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(to.x, to.y, { steps: 8 })
  await page.mouse.up()
  await expect(page.locator(UNDO)).toBeEnabled({ timeout: 20_000 })
  await expect(page.locator(`${LAYERS} .canvasforge-layer-item[data-layer-type="image"]`)).toHaveCount(1)
  await expect.poll(async () => image.getAttribute('src')).not.toBe(beforeSrc)
})


test('selection pointer does not drag the underlying image layer', async ({ page }) => {
  await openPlayground(page)
  await dragSelection(page)
  const outsideBefore = await pixelAt(page, 900, 500)
  await page.getByRole('button', { name: 'Selection pointer', exact: true }).click()
  const current = await mapping(page)
  const from = toScreen(current, 400, 230)
  const to = toScreen(current, 500, 230)
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(to.x, to.y, { steps: 8 })
  await expect(page.locator('.canvasforge-selection-move-preview')).toHaveCount(2)
  await page.mouse.up()
  await expect(page.locator('.canvasforge-selection-move-preview')).toHaveCount(0)
  await expect(page.locator(UNDO)).toBeEnabled({ timeout: 20_000 })
  await expect.poll(async () => pixelAt(page, 900, 500)).toBe(outsideBefore)
})
