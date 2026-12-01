import { expect, test, type Page } from '@playwright/test'

/** FILL-GRADIENT-02：画布拖拽虚线渐变（端点 clamp / 选区限制 / 一笔 History）。 */

const VIEWPORT = '[data-canvasforge-region="canvas-viewport"]'
const TOOL_RAIL = '[data-canvasforge-region="tool-rail"]'
const SELECTION_OPTIONS = '[data-canvasforge-region="selection-options"]'
const LAYERS = '[data-canvasforge-region="layers-panel"]'
const ANTS = '[data-canvasforge-region="selection-ants"]'
const FILL_KIND = '[data-canvasforge-fill-kind]'
const FILL_DRAG = '[data-canvasforge-fill-drag]'
const DRAG_LINE = '[data-canvasforge-gradient-drag-line]'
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
    canvas.width = bitmap.width; canvas.height = bitmap.height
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
async function armGradient(page: Page, kind: 'linear' | 'radial'): Promise<void> {
  await page.locator(FILL_KIND).selectOption(kind)
  await setColor(page, '[data-canvasforge-fill-color="start"]', '#ff0000')
  await setColor(page, '[data-canvasforge-fill-color="end"]', '#0000ff')
  await page.locator(FILL_DRAG).click()
  await expect(page.locator(FILL_DRAG)).toHaveAttribute('data-canvasforge-fill-drag-armed', 'true')
}
async function dragGradient(page: Page, from: [number, number], to: [number, number]): Promise<void> {
  const map = await mapping(page)
  const start = toScreen(map, ...from)
  const end = toScreen(map, ...to)
  await page.mouse.move(start.x, start.y)
  await page.mouse.down()
  await page.mouse.move((start.x + end.x) / 2, (start.y + end.y) / 2, { steps: 4 })
  await page.mouse.move(end.x, end.y, { steps: 6 })
  await expect(page.locator(DRAG_LINE)).toBeVisible()
  await page.mouse.up()
  await expect(page.locator(DRAG_LINE)).toHaveCount(0)
}
async function confirmRectangleSelection(page: Page): Promise<void> {
  await page.locator(TOOL_RAIL).getByRole('button', { name: 'Selection', exact: true }).click()
  await expect(page.locator(SELECTION_OPTIONS)).toBeVisible()
  await page.locator(`${SELECTION_OPTIONS} [data-canvasforge-marquee-shape="rectangle"]`).click()
  const from = toScreen(await mapping(page), 200, 150)
  const to = toScreen(await mapping(page), 600, 450)
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  for (let step = 1; step <= 8; step += 1) await page.mouse.move(from.x + ((to.x - from.x) * step) / 8, from.y + ((to.y - from.y) * step) / 8)
  await page.mouse.up()
  await expect(page.locator(ANTS)).toBeVisible({ timeout: 20_000 })
  await page.locator(TOOL_RAIL).getByRole('button', { name: 'Paint bucket' }).click()
}

test('linear drag shows a dashed line and clamps endpoint colours outside the line', async ({ page }) => {
  await openPlayground(page)
  await selectImageLayer(page)
  const before = await layerCount(page)
  await armGradient(page, 'linear')
  await dragGradient(page, [200, 360], [1000, 360])
  await expect.poll(() => layerCount(page), { timeout: 20_000 }).toBe(before + 1)
  await expect(page.locator(FILL_DRAG)).toHaveAttribute('data-canvasforge-fill-drag-armed', 'false')
  await expect.poll(async () => (await screenPixel(page, 50, 360))[0], { timeout: 15_000 }).toBeGreaterThan(180)
  const left = await screenPixel(page, 50, 360)
  const right = await screenPixel(page, 1230, 360)
  expect(left[0]).toBeGreaterThan(180)
  expect(left[2]).toBeLessThan(80)
  expect(right[2]).toBeGreaterThan(150)
  expect(right[0]).toBeLessThan(100)
  await expect(page.locator(MAIN_UNDO)).toBeEnabled()
  await page.locator(MAIN_UNDO).click()
  await expect.poll(() => layerCount(page), { timeout: 10_000 }).toBe(before)
})

test('radial drag uses start as centre and end as radius; outside is the end colour', async ({ page }) => {
  await openPlayground(page)
  await selectImageLayer(page)
  const before = await layerCount(page)
  await armGradient(page, 'radial')
  await dragGradient(page, [400, 360], [800, 360])
  await expect.poll(() => layerCount(page), { timeout: 20_000 }).toBe(before + 1)
  await expect.poll(async () => (await screenPixel(page, 400, 360))[0], { timeout: 15_000 }).toBeGreaterThan(180)
  const center = await screenPixel(page, 400, 360)
  const outside = await screenPixel(page, 1100, 360)
  expect(center[0]).toBeGreaterThan(180)
  expect(center[2]).toBeLessThan(100)
  expect(outside[2]).toBeGreaterThan(150)
  expect(outside[0]).toBeLessThan(100)
})

test('Esc cancels a drag without writing, and a selection still masks the drag fill', async ({ page }) => {
  await openPlayground(page)
  await selectImageLayer(page)
  const before = await layerCount(page)
  await armGradient(page, 'linear')
  const map = await mapping(page)
  const start = toScreen(map, 200, 360)
  const end = toScreen(map, 800, 360)
  await page.mouse.move(start.x, start.y)
  await page.mouse.down()
  await page.mouse.move(end.x, end.y, { steps: 6 })
  await expect(page.locator(DRAG_LINE)).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator(DRAG_LINE)).toHaveCount(0)
  await page.mouse.up()
  await expect.poll(() => layerCount(page), { timeout: 5_000 }).toBe(before)
  await expect(page.locator(MAIN_UNDO)).toBeDisabled()

  const outsideBefore = await screenPixel(page, 100, 100)
  // 先用纯色收起渐变控件，确保 Selection 模式按钮在顶部参数栏可见。
  await page.locator(FILL_KIND).selectOption('solid')
  await confirmRectangleSelection(page)
  await armGradient(page, 'radial')
  await dragGradient(page, [400, 300], [700, 300])
  await expect.poll(() => layerCount(page), { timeout: 20_000 }).toBe(before + 1)
  await expect(page.locator(ANTS)).toBeVisible()
  await expect.poll(async () => {
    const sample = await screenPixel(page, 400, 300)
    return (sample[0] ?? 0) - (sample[2] ?? 0)
  }, { timeout: 15_000, message: 'selection gradient should render red at its centre' }).toBeGreaterThan(60)
  const inside = await screenPixel(page, 400, 300)
  const outside = await screenPixel(page, 100, 100)
  expect(inside[0]).toBeGreaterThan(inside[2] ?? 0)
  for (let channel = 0; channel < 3; channel += 1) expect(Math.abs((outside[channel] ?? 0) - (outsideBefore[channel] ?? 0))).toBeLessThanOrEqual(4)
})


test('an unconfirmed marquee draft still limits the gradient drag', async ({ page }) => {
  await openPlayground(page)
  await selectImageLayer(page)
  const before = await layerCount(page)
  const masksBefore = await page.locator(`${LAYERS} .canvasforge-layer-mask-thumbnail`).count()
  await page.locator(TOOL_RAIL).getByRole('button', { name: 'Selection', exact: true }).click()
  await expect(page.locator(SELECTION_OPTIONS)).toBeVisible()
  await page.locator(`${SELECTION_OPTIONS} [data-canvasforge-marquee-shape="rectangle"]`).click()
  const map = await mapping(page)
  const from = toScreen(map, 200, 150)
  const to = toScreen(map, 600, 450)
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  for (let step = 1; step <= 8; step += 1) await page.mouse.move(from.x + ((to.x - from.x) * step) / 8, from.y + ((to.y - from.y) * step) / 8)
  await page.mouse.up()
  // 不 Confirm：可见 draft 选区应限制填充。
  await page.locator(TOOL_RAIL).getByRole('button', { name: 'Paint bucket' }).click()
  await armGradient(page, 'linear')
  await dragGradient(page, [300, 300], [500, 300])
  await expect.poll(() => layerCount(page), { timeout: 20_000 }).toBe(before + 1)
  await expect.poll(() => page.locator(`${LAYERS} .canvasforge-layer-mask-thumbnail`).count(), { timeout: 10_000 }).toBe(masksBefore + 1)
})
