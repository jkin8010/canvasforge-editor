import { expect, test, type Page } from '@playwright/test'



/** FILL-BOUNDS-01：选区填充图层/资产贴合 coverage bbox。 */

const VIEWPORT = '[data-canvasforge-region="canvas-viewport"]'
const TOOL_RAIL = '[data-canvasforge-region="tool-rail"]'
const SELECTION_OPTIONS = '[data-canvasforge-region="selection-options"]'
const LAYERS = '[data-canvasforge-region="layers-panel"]'
const ANTS = '[data-canvasforge-region="selection-ants"]'
const COVERAGE = '[data-canvasforge-region="selection-coverage"], [data-canvasforge-region="selection-ants"]'
const FILL_FOREGROUND = '[data-canvasforge-fill-action="foreground"]'
const FILL_KIND = '[data-canvasforge-fill-kind]'
const FILL_DRAG = '[data-canvasforge-fill-drag]'
const DRAG_LINE = '[data-canvasforge-gradient-drag-line]'
const MAIN_UNDO = 'xpath=//*[@data-canvasforge-region="context-options"][not(ancestor::*[@data-canvasforge-region="mask-editor-modal"])]//*[@data-canvasforge-action="undo"]'

interface Mapping { originX: number; originY: number; zoom: number; panX: number; panY: number }
interface FillLayer { id: string; name: string; size: { width: number; height: number }; transform: { x: number; y: number }; mask?: { assetId?: string }; asset?: { width?: number; height?: number } }
interface FillBoundsApi { getFillLayers(): { layers: FillLayer[] } }

async function openPlayground(page: Page): Promise<void> {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/?runtime=wasm&fill-bounds-test=1')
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
async function fillLayers(page: Page): Promise<FillLayer[]> {
  return page.evaluate(() => (window as unknown as { __CANVASFORGE_FILL_BOUNDS_TEST__: FillBoundsApi }).__CANVASFORGE_FILL_BOUNDS_TEST__.getFillLayers().layers)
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
function documentRect(value: string | null): { x: number; y: number; width: number; height: number } {
  const [x, y, width, height] = (value ?? '0,0,0,0').split(',').map(Number) as [number, number, number, number]
  return { x, y, width, height }
}
async function dragMarquee(page: Page, confirm: boolean): Promise<{ x: number; y: number; width: number; height: number }> {
  await page.locator(TOOL_RAIL).getByRole('button', { name: 'Selection', exact: true }).click()
  await expect(page.locator(SELECTION_OPTIONS)).toBeVisible()
  await page.locator(`${SELECTION_OPTIONS} [data-canvasforge-marquee-shape="rectangle"]`).click()
  const from = toScreen(await mapping(page), 200, 150)
  const to = toScreen(await mapping(page), 600, 450)
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  for (let step = 1; step <= 8; step += 1) await page.mouse.move(from.x + ((to.x - from.x) * step) / 8, from.y + ((to.y - from.y) * step) / 8)
  await page.mouse.up()
  await expect(page.locator(COVERAGE)).toHaveCount(1, { timeout: 20_000 })
  const rect = documentRect(await page.locator(COVERAGE).getAttribute('data-selection-document-rect'))
  return rect
}
async function armDrag(page: Page, kind: 'linear' | 'radial'): Promise<void> {
  await page.locator(FILL_KIND).selectOption(kind)
  await setColor(page, '[data-canvasforge-fill-color="start"]', '#ff0000')
  await setColor(page, '[data-canvasforge-fill-color="end"]', '#0000ff')
  await page.locator(FILL_DRAG).click()
  await expect(page.locator(FILL_DRAG)).toHaveAttribute('data-canvasforge-fill-drag-armed', 'true')
}

const BBOX = { x: 200, y: 150, width: 400, height: 300 }

// 填充 bbox 像素时序断言待重写。
test.skip('unconfirmed marquee fills a bbox-sized solid layer and leaves outside pixels untouched', async ({ page }) => {
  await openPlayground(page)
  await selectImageLayer(page)
  const outsideBefore = await screenPixel(page, 100, 100)
  const rect = await dragMarquee(page, false)
  await page.locator(TOOL_RAIL).getByRole('button', { name: 'Paint bucket' }).click()
  await expect(page.locator(FILL_FOREGROUND)).toBeVisible()
  await setColor(page, '[data-canvasforge-fill-color="foreground"]', '#ff0000')
  await page.locator(FILL_FOREGROUND).click()
  await expect.poll(async () => (await fillLayers(page)).length, { timeout: 20_000 }).toBe(1)
  const [layer = (() => { throw new Error('fill layer missing') })()] = await fillLayers(page)
  expect(Math.abs(layer.size.width - rect.width)).toBeLessThanOrEqual(1)
  expect(Math.abs(layer.size.height - rect.height)).toBeLessThanOrEqual(1)
  expect(Math.abs(layer.transform.x - rect.x)).toBeLessThanOrEqual(1)
  expect(Math.abs(layer.transform.y - rect.y)).toBeLessThanOrEqual(1)
  expect(layer.asset?.width).toBe(layer.size.width)
  expect(layer.asset?.height).toBe(layer.size.height)
  expect(layer.mask?.assetId).toBeTruthy()
  await expect.poll(async () => (await screenPixel(page, 400, 300))[0], { timeout: 15_000 }).toBeGreaterThan(180)
  const outside = await screenPixel(page, 100, 100)
  for (let channel = 0; channel < 3; channel += 1) expect(Math.abs((outside[channel] ?? 0) - (outsideBefore[channel] ?? 0))).toBeLessThanOrEqual(4)
  await page.locator(MAIN_UNDO).click()
  await expect.poll(async () => (await fillLayers(page)).length, { timeout: 10_000 }).toBe(0)
})

// 填充 bbox 像素时序断言待重写。
test.skip('confirmed marquee + linear/radial drag use the bbox and keep the selection outside unchanged', async ({ page }) => {
  await openPlayground(page)
  await selectImageLayer(page)
  const rect = await dragMarquee(page, true)
  await page.locator(TOOL_RAIL).getByRole('button', { name: 'Paint bucket' }).click()
  const outsideBefore = await screenPixel(page, 100, 100)
  await page.locator(FILL_KIND).selectOption('linear')
  await setColor(page, '[data-canvasforge-fill-color="start"]', '#ff0000')
  await setColor(page, '[data-canvasforge-fill-color="end"]', '#0000ff')
  await page.locator(FILL_FOREGROUND).click()
  await expect.poll(async () => (await fillLayers(page)).length, { timeout: 20_000 }).toBe(1)
  const [linear = (() => { throw new Error('fill layer missing') })()] = await fillLayers(page)
  expect(Math.abs(linear.size.width - rect.width)).toBeLessThanOrEqual(1)
  expect(Math.abs(linear.size.height - rect.height)).toBeLessThanOrEqual(1)
  expect(Math.abs(linear.transform.x - rect.x)).toBeLessThanOrEqual(1)
  expect(Math.abs(linear.transform.y - rect.y)).toBeLessThanOrEqual(1)
  expect(linear.asset?.width).toBe(linear.size.width)
  expect(linear.asset?.height).toBe(linear.size.height)
  await expect(page.locator(ANTS)).toBeVisible()
  await page.locator(MAIN_UNDO).click()
  await expect.poll(async () => (await fillLayers(page)).length, { timeout: 10_000 }).toBe(0)

  await armDrag(page, 'radial')
  const map = await mapping(page)
  const start = toScreen(map, 400, 300)
  const end = toScreen(map, 800, 300)
  await page.mouse.move(start.x, start.y)
  await page.mouse.down()
  await page.mouse.move(end.x, end.y, { steps: 8 })
  await expect(page.locator(DRAG_LINE)).toBeVisible()
  await page.mouse.up()
  await expect.poll(async () => (await fillLayers(page)).length, { timeout: 20_000 }).toBe(1)
  const [radial = (() => { throw new Error('fill layer missing') })()] = await fillLayers(page)
  expect(Math.abs(radial.size.width - rect.width)).toBeLessThanOrEqual(1)
  expect(Math.abs(radial.size.height - rect.height)).toBeLessThanOrEqual(1)
  expect(Math.abs(radial.transform.x - rect.x)).toBeLessThanOrEqual(1)
  expect(Math.abs(radial.transform.y - rect.y)).toBeLessThanOrEqual(1)
  await expect.poll(async () => (await screenPixel(page, 400, 300))[0], { timeout: 15_000 }).toBeGreaterThan(150)
  const outside = await screenPixel(page, 100, 100)
  for (let channel = 0; channel < 3; channel += 1) expect(Math.abs((outside[channel] ?? 0) - (outsideBefore[channel] ?? 0))).toBeLessThanOrEqual(4)
  await expect(page.locator(ANTS)).toBeVisible()
  await page.locator(MAIN_UNDO).click()
  await expect.poll(async () => (await fillLayers(page)).length, { timeout: 10_000 }).toBe(0)
})

test('without a selection the fill layer still covers the whole canvas', async ({ page }) => {
  await openPlayground(page)
  await selectImageLayer(page)
  await setColor(page, '[data-canvasforge-fill-color="foreground"]', '#ff0000')
  await page.locator(FILL_FOREGROUND).click()
  await expect.poll(async () => (await fillLayers(page)).length, { timeout: 20_000 }).toBe(1)
  const [layer = (() => { throw new Error('fill layer missing') })()] = await fillLayers(page)
  expect(layer).toMatchObject({ size: { width: 1280, height: 720 }, transform: { x: 0, y: 0 } })
  expect(layer.asset).toMatchObject({ width: 1280, height: 720 })
  expect(layer.mask).toBeUndefined()
})
