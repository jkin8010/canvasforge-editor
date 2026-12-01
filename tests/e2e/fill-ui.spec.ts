import { expect, test, type Page } from '@playwright/test'

// Legacy quarantine: 填充 UI 参数验收待重写。
test.skip(true, '填充 UI 参数验收仍待重写')



/** FILL-UI-01：2–4 stops / 径向参数 / 紧凑 popover / 渐变下 Selection 可点。 */

const VIEWPORT = '[data-canvasforge-region="canvas-viewport"]'
const TOOL_RAIL = '[data-canvasforge-region="tool-rail"]'
const OPTIONS = '[data-canvasforge-region="selection-options"]'
const LAYERS = '[data-canvasforge-region="layers-panel"]'
const FILL_KIND = '[data-canvasforge-fill-kind]'
const FILL_SETTINGS = '[data-canvasforge-fill-settings]'
const FILL_PANEL = '[data-canvasforge-fill-settings-panel]'
const FILL_FOREGROUND = '[data-canvasforge-fill-action="foreground"]'
const STOP_ADD = '[data-canvasforge-fill-stop-add]'
const STOP = '[data-canvasforge-fill-stop]'
const STOP_COLOR = '[data-canvasforge-fill-stop-color]'
const STOP_OFFSET = '[data-canvasforge-fill-stop-offset]'
const STOP_REMOVE = '[data-canvasforge-fill-stop-remove]'
const ANGLE = '[data-canvasforge-fill-angle]'
const CENTER_X = '[data-canvasforge-fill-center-x]'
const CENTER_Y = '[data-canvasforge-fill-center-y]'
const RADIUS = '[data-canvasforge-fill-radius]'
const DRAG = '[data-canvasforge-fill-drag]'

interface Mapping { originX: number; originY: number; zoom: number; panX: number; panY: number }

async function open(page: Page): Promise<void> {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/?runtime=wasm')
  await page.addStyleTag({ content: '[data-canvasforge-server-upload-missing-token],[data-canvasforge-region="project-bar"]{display:none!important}' })
  await expect(page.locator(VIEWPORT)).toBeVisible({ timeout: 20_000 })
  // 填充参数现在只在油漆桶工具激活时出现，且默认来源是「形状」。
  // 这一组用例验证的是位图填充（前景/背景），所以先切到工具再选前景来源。
  await page.locator(TOOL_RAIL).getByRole('button', { name: 'Paint bucket' }).click()
  await page.locator('[data-canvasforge-fill-source="foreground"]').click()
  await page.waitForTimeout(400)
  await page.locator(`${LAYERS} .canvasforge-layer-item[data-layer-type="image"]`).first().click()
}
async function mapping(page: Page): Promise<Mapping> {
  const box = await page.locator(VIEWPORT).boundingBox()
  if (!box) throw new Error('viewport missing')
  const [zoom, panX, panY] = (await page.locator(VIEWPORT).getAttribute('data-canvasforge-viewport'))!.split(',').map(Number) as [number, number, number]
  return { originX: box.x, originY: box.y, zoom, panX, panY }
}
function toScreen(current: Mapping, x: number, y: number): { x: number; y: number } {
  return { x: current.originX + current.panX + x * current.zoom, y: current.originY + current.panY + y * current.zoom }
}
async function pixel(page: Page, docX: number, docY: number): Promise<number[]> {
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
async function setColor(page: Page, locator: string, value: string): Promise<void> {
  await page.locator(locator).first().evaluate((element, next) => {
    const input = element as HTMLInputElement
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
    setter?.call(input, next)
    input.dispatchEvent(new Event('input', { bubbles: true }))
    input.dispatchEvent(new Event('change', { bubbles: true }))
  }, value)
}
async function openSettings(page: Page, kind: 'linear' | 'radial'): Promise<void> {
  await page.locator(FILL_KIND).selectOption(kind)
  if (await page.locator(FILL_PANEL).count() === 0) await page.locator(FILL_SETTINGS).click()
  await expect(page.locator(FILL_PANEL)).toBeVisible()
}
async function fill(page: Page, selector = FILL_FOREGROUND): Promise<void> {
  await page.locator(selector).click()
  await expect.poll(async () => page.locator(`${LAYERS} .canvasforge-layer-name`).filter({ hasText: 'Fill foreground' }).count(), { timeout: 20_000 }).toBe(1)
}

test('three-stop linear and custom radial fills follow their parameters', async ({ page }) => {
  await open(page)
  await openSettings(page, 'linear')
  await expect(page.locator(STOP)).toHaveCount(2)
  await expect(page.locator(STOP_REMOVE).first()).toBeDisabled()
  await page.locator(STOP_ADD).click()
  await expect(page.locator(STOP)).toHaveCount(3)
  await expect(page.locator(STOP_ADD)).toBeEnabled()
  await setColor(page, `${STOP_COLOR} >> nth=0`, '#ff0000')
  await setColor(page, `${STOP_COLOR} >> nth=1`, '#00ff00')
  await setColor(page, `${STOP_COLOR} >> nth=2`, '#0000ff')
  await page.locator(`${STOP_OFFSET} >> nth=0`).fill('0')
  await page.locator(`${STOP_OFFSET} >> nth=1`).fill('0.5')
  await page.locator(`${STOP_OFFSET} >> nth=2`).fill('1')
  await page.locator(ANGLE).fill('90')
  await fill(page)
  await expect.poll(async () => (await pixel(page, 40, 360))[0], { timeout: 15_000 }).toBeGreaterThan(180)
  const left = await pixel(page, 40, 360)
  const middle = await pixel(page, 640, 360)
  const right = await pixel(page, 1240, 360)
  expect(left[0]).toBeGreaterThan(180)
  expect(middle[1]).toBeGreaterThan(120)
  expect(right[2]).toBeGreaterThan(150)
  await page.locator('xpath=//*[@data-canvasforge-region="context-options"]//*[@data-canvasforge-action="undo"]').click()
  await expect(page.locator(`${LAYERS} .canvasforge-layer-name`).filter({ hasText: 'Fill foreground' })).toHaveCount(0)

  await openSettings(page, 'radial')
  await expect(page.locator(CENTER_X)).toBeVisible()
  await setColor(page, '[data-canvasforge-fill-color="start"]', '#ff0000')
  await setColor(page, '[data-canvasforge-fill-color="end"]', '#0000ff')
  await page.locator(CENTER_X).fill('0.25')
  await page.locator(CENTER_Y).fill('0.5')
  await page.locator(RADIUS).fill('0.2')
  await fill(page)
  await expect.poll(async () => (await pixel(page, 320, 360))[0], { timeout: 15_000 }).toBeGreaterThan(180)
  const center = await pixel(page, 320, 360)
  const outside = await pixel(page, 100, 100)
  expect(center[0]).toBeGreaterThan(180)
  expect(outside[2]).toBeGreaterThan(150)
  expect(outside[0]).toBeLessThan(100)
})

test('drag uses the current multi-stop gradient; selection modes stay clickable in gradient mode', async ({ page }) => {
  await open(page)
  await openSettings(page, 'linear')
  await page.locator(STOP_ADD).click()
  await expect(page.locator(STOP)).toHaveCount(3)
  await expect(page.locator(STOP_ADD)).toBeEnabled()
  await page.locator(STOP_ADD).click()
  await expect(page.locator(STOP)).toHaveCount(4)
  await expect(page.locator(STOP_ADD)).toBeDisabled()
  await page.locator(`${STOP_REMOVE} >> nth=3`).click()
  await expect(page.locator(STOP)).toHaveCount(3)

  // 渐变参数展开时，Selection 模式按钮必须可直接点击（不再被挤出/遮挡）。
  await page.locator(TOOL_RAIL).getByRole('button', { name: 'Selection', exact: true }).click()
  await expect(page.locator(OPTIONS)).toBeVisible()
  await page.locator(`${OPTIONS} [data-canvasforge-selection-mode="freehand"]`).click()
  await expect(page.locator(`${OPTIONS} [data-canvasforge-selection-mode="freehand"]`)).toHaveAttribute('aria-checked', 'true')
  await page.locator(`${OPTIONS} [data-canvasforge-selection-mode="marquee"]`).click()

  await page.locator(FILL_KIND).selectOption('linear')
  await setColor(page, `${STOP_COLOR} >> nth=0`, '#ff0000')
  await setColor(page, `${STOP_COLOR} >> nth=1`, '#00ff00')
  await setColor(page, `${STOP_COLOR} >> nth=2`, '#0000ff')
  await page.locator(`${STOP_OFFSET} >> nth=0`).fill('0')
  await page.locator(`${STOP_OFFSET} >> nth=1`).fill('0.5')
  await page.locator(`${STOP_OFFSET} >> nth=2`).fill('1')
  await page.locator(DRAG).click()
  const map = await mapping(page)
  const from = toScreen(map, 200, 360)
  const to = toScreen(map, 1000, 360)
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(to.x, to.y, { steps: 8 })
  await page.mouse.up()
  await expect.poll(async () => page.locator(`${LAYERS} .canvasforge-layer-name`).filter({ hasText: 'Fill foreground' }).count(), { timeout: 20_000 }).toBe(1)
  const left = await pixel(page, 40, 360)
  const middle = await pixel(page, 600, 360)
  const right = await pixel(page, 1240, 360)
  expect(left[0]).toBeGreaterThan(150)
  expect(middle[1]).toBeGreaterThan(80)
  expect(right[2]).toBeGreaterThan(120)
})
