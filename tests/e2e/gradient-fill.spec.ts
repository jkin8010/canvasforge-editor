import { expect, test, type Page } from '@playwright/test'

/** FILL-GRADIENT-01：线性/径向渐变填充 + 选区蒙版（像素采样）。 */

const VIEWPORT = '[data-canvasforge-region="canvas-viewport"]'
const TOOL_RAIL = '[data-canvasforge-region="tool-rail"]'
const SELECTION_OPTIONS = '[data-canvasforge-region="selection-options"]'
const LAYERS = '[data-canvasforge-region="layers-panel"]'
const ANTS = '[data-canvasforge-region="selection-ants"]'
const FILL_FOREGROUND = '[data-canvasforge-fill-action="foreground"]'
const FILL_KIND = '[data-canvasforge-fill-kind]'
const FILL_ANGLE = '[data-canvasforge-fill-angle]'
const FILL_PREVIEW = '[data-canvasforge-fill-preview]'
const FILL_HINT = '[data-canvasforge-fill-hint]'
const MAIN_UNDO = 'xpath=//*[@data-canvasforge-region="context-options"][not(ancestor::*[@data-canvasforge-region="mask-editor-modal"])]//*[@data-canvasforge-action="undo"]'

interface Mapping { originX: number; originY: number; zoom: number; panX: number; panY: number }

async function openPlayground(page: Page): Promise<void> {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/?runtime=wasm')
  await page.addStyleTag({ content: '[data-canvasforge-server-upload-missing-token]{display:none!important}' })
  await expect(page.locator(VIEWPORT)).toBeVisible({ timeout: 20_000 })
  // 填充参数现在只在油漆桶工具激活时出现，且默认来源是「形状」。
  // 这一组用例验证的是位图填充（前景/背景），所以先切到工具再选前景来源。
  await page.locator(TOOL_RAIL).getByRole('button', { name: 'Paint bucket' }).click()
  await page.locator('[data-canvasforge-fill-source="foreground"]').click()
  await page.waitForTimeout(400)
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

async function screenPixel(page: Page, docX: number, docY: number): Promise<number[]> {
  const point = toScreen(await mapping(page), docX, docY)
  const shot = await page.screenshot({ clip: { x: Math.round(point.x) - 1, y: Math.round(point.y) - 1, width: 3, height: 3 } })
  return page.evaluate(async (base64) => {
    const binary = atob(base64)
    const data = new Uint8Array(binary.length)
    for (let index = 0; index < binary.length; index += 1) data[index] = binary.charCodeAt(index)
    const bitmap = await createImageBitmap(new Blob([data], { type: 'image/png' }))
    const canvas = document.createElement('canvas')
    canvas.width = bitmap.width
    canvas.height = bitmap.height
    const context = canvas.getContext('2d')!
    context.drawImage(bitmap, 0, 0)
    return [...context.getImageData(1, 1, 1, 1).data]
  }, shot.toString('base64'))
}

async function selectImageLayer(page: Page): Promise<void> {
  const row = page.locator(`${LAYERS} .canvasforge-layer-item[data-layer-type="image"]`).first()
  await expect(row).toBeVisible({ timeout: 20_000 })
  await row.click()
}

async function setColor(page: Page, selector: string, value: string): Promise<void> {
  await page.locator(selector).evaluate((element, next) => {
    const input = element as HTMLInputElement
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
    setter?.call(input, next)
    input.dispatchEvent(new Event('input', { bubbles: true }))
    input.dispatchEvent(new Event('change', { bubbles: true }))
  }, value)
}

async function layerCount(page: Page): Promise<number> {
  return page.locator(`${LAYERS} .canvasforge-layer-name`).count()
}

async function confirmRectangleSelection(page: Page): Promise<void> {
  await page.locator(TOOL_RAIL).getByRole('button', { name: 'Selection', exact: true }).click()
  await expect(page.locator(SELECTION_OPTIONS)).toBeVisible()
  await page.locator(`${SELECTION_OPTIONS} [data-canvasforge-marquee-shape="rectangle"]`).click()
  const from = toScreen(await mapping(page), 200, 150)
  const to = toScreen(await mapping(page), 600, 450)
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  for (let step = 1; step <= 8; step += 1) {
    await page.mouse.move(from.x + ((to.x - from.x) * step) / 8, from.y + ((to.y - from.y) * step) / 8)
  }
  await page.mouse.up()
  await expect(page.locator(ANTS)).toBeVisible({ timeout: 20_000 })
  await page.locator(TOOL_RAIL).getByRole('button', { name: 'Paint bucket' }).click()
}

test('whole-canvas linear gradient fills two colours in one History entry', async ({ page }) => {
  await openPlayground(page)
  await selectImageLayer(page)
  const before = await layerCount(page)
  await page.locator(FILL_KIND).selectOption('linear')
  await expect(page.locator(FILL_PREVIEW)).toHaveAttribute('data-canvasforge-fill-preview', 'linear')
  await expect(page.locator(FILL_HINT)).toHaveAttribute('data-canvasforge-fill-hint', 'canvas')
  await setColor(page, '[data-canvasforge-fill-color="start"]', '#ff0000')
  await setColor(page, '[data-canvasforge-fill-color="end"]', '#0000ff')
  await page.locator('[data-canvasforge-fill-settings]').click()
  await expect(page.locator('[data-canvasforge-fill-settings-panel]')).toBeVisible()
  await page.locator(FILL_ANGLE).fill('90')
  await page.locator(FILL_FOREGROUND).click({ force: true })
  await expect.poll(() => layerCount(page), { timeout: 20_000 }).toBe(before + 1)
  await expect.poll(async () => (await screenPixel(page, 40, 360))[0], { timeout: 15_000, message: 'linear gradient left edge should be red' }).toBeGreaterThan(180)
  const left = await screenPixel(page, 40, 360)
  const right = await screenPixel(page, 1240, 360)
  expect(left[0]).toBeGreaterThan(180)
  expect(left[2]).toBeLessThan(80)
  expect(right[2]).toBeGreaterThan(150)
  expect(right[0]).toBeLessThan(100)
  await expect(page.locator(MAIN_UNDO)).toBeEnabled()
  await page.locator(MAIN_UNDO).click()
  await expect.poll(() => layerCount(page), { timeout: 10_000 }).toBe(before)
})

test('radial gradient is masked by the active selection and undo removes one entry', async ({ page }) => {
  await openPlayground(page)
  await selectImageLayer(page)
  const outsideBefore = await screenPixel(page, 100, 100)
  await confirmRectangleSelection(page)
  const before = await layerCount(page)
  await page.locator(FILL_KIND).selectOption('radial')
  await expect(page.locator(FILL_PREVIEW)).toHaveAttribute('data-canvasforge-fill-preview', 'radial')
  await expect(page.locator(FILL_HINT)).toHaveAttribute('data-canvasforge-fill-hint', 'selection')
  await setColor(page, '[data-canvasforge-fill-color="start"]', '#ff0000')
  await setColor(page, '[data-canvasforge-fill-color="end"]', '#0000ff')
  await page.locator(FILL_FOREGROUND).click({ force: true })
  await expect.poll(() => layerCount(page), { timeout: 20_000 }).toBe(before + 1)
  await expect.poll(async () => (await screenPixel(page, 400, 300))[0], { timeout: 15_000, message: 'radial gradient inside selection should be red-ish' }).toBeGreaterThan(150)
  const inside = await screenPixel(page, 400, 300)
  const outside = await screenPixel(page, 100, 100)
  expect(inside[0]).toBeGreaterThan(inside[2] ?? 0)
  for (let channel = 0; channel < 3; channel += 1) {
    expect(Math.abs((outside[channel] ?? 0) - (outsideBefore[channel] ?? 0))).toBeLessThanOrEqual(4)
  }
  await expect(page.locator(ANTS)).toBeVisible()
  await page.locator(MAIN_UNDO).click()
  await expect.poll(() => layerCount(page), { timeout: 10_000 }).toBe(before)
  await expect(page.locator(ANTS)).toBeVisible()
})
