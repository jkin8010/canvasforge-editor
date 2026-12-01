import { expect, test, type Page } from '@playwright/test'

test.use({ locale: 'en-US' })

/** 普通笔刷：无蒙版图片上直接画像素，不依赖蒙版。 */

const VIEWPORT = '[data-canvasforge-region="canvas-viewport"]'
const TOOL_RAIL = '[data-canvasforge-region="tool-rail"]'
const LAYERS = '[data-canvasforge-region="layers-panel"]'
const UNDO = 'xpath=//*[@data-canvasforge-region="context-options"][not(ancestor::*[@data-canvasforge-region="mask-editor-modal"])]//*[@data-canvasforge-action="undo"]'

async function mapping(page: Page): Promise<{ x: number; y: number; zoom: number; panX: number; panY: number }> {
  const box = await page.locator(VIEWPORT).boundingBox()
  if (!box) throw new Error('viewport missing')
  const [zoom, panX, panY] = (await page.locator(VIEWPORT).getAttribute('data-canvasforge-viewport'))!.split(',').map(Number) as [number, number, number]
  return { x: box.x, y: box.y, zoom, panX, panY }
}

async function pixel(page: Page, docX: number, docY: number): Promise<number[]> {
  const m = await mapping(page)
  const shot = await page.screenshot({ clip: { x: Math.round(m.x + m.panX + docX * m.zoom) - 1, y: Math.round(m.y + m.panY + docY * m.zoom) - 1, width: 3, height: 3 } })
  return page.evaluate(async (base64) => {
    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))
    const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }))
    const canvas = document.createElement('canvas')
    canvas.width = bitmap.width
    canvas.height = bitmap.height
    const context = canvas.getContext('2d')!
    context.drawImage(bitmap, 0, 0)
    return [...context.getImageData(1, 1, 1, 1).data]
  }, shot.toString('base64'))
}

async function draw(page: Page, from: [number, number], to: [number, number]): Promise<void> {
  const m = await mapping(page)
  await page.mouse.move(m.x + m.panX + from[0] * m.zoom, m.y + m.panY + from[1] * m.zoom)
  await page.mouse.down()
  await page.mouse.move(m.x + m.panX + to[0] * m.zoom, m.y + m.panY + to[1] * m.zoom, { steps: 8 })
  await page.mouse.up()
}

test('normal brush paints an image without a mask and Undo restores it', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/?runtime=wasm')
  await page.addStyleTag({ content: '[data-canvasforge-server-upload-missing-token],[data-canvasforge-region="project-bar"]{display:none!important}' })
  await expect(page.locator(VIEWPORT)).toBeVisible({ timeout: 20_000 })
  await page.getByLabel('Scenario').selectOption('selection-no-mask')
  await page.waitForTimeout(400)
  await page.locator(`${LAYERS} .canvasforge-layer-item[data-layer-type="image"]`).first().click()

  await page.locator(TOOL_RAIL).getByRole('button', { name: 'Brush', exact: true }).click()
  await expect(page.locator('[data-canvasforge-brush-target="normal"]')).toHaveAttribute('aria-checked', 'true')
  const before = await pixel(page, 400, 300)
  await expect(page.locator(UNDO)).toBeDisabled()
  await draw(page, [360, 300], [440, 300])
  await expect(page.locator(UNDO)).toBeEnabled({ timeout: 20_000 })
  const after = await pixel(page, 400, 300)
  expect(after.join(',')).not.toBe(before.join(','))
  await page.locator(UNDO).click()
  await expect(page.locator(UNDO)).toBeDisabled()
  await expect.poll(async () => (await pixel(page, 400, 300)).join(',')).toBe(before.join(','))
})

test('mask brush on an image without a mask does not write history', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/?runtime=wasm')
  await page.addStyleTag({ content: '[data-canvasforge-server-upload-missing-token],[data-canvasforge-region="project-bar"]{display:none!important}' })
  await page.getByLabel('Scenario').selectOption('selection-no-mask')
  await page.waitForTimeout(400)
  await page.locator(`${LAYERS} .canvasforge-layer-item[data-layer-type="image"]`).first().click()
  await page.locator(TOOL_RAIL).getByRole('button', { name: 'Brush', exact: true }).click()
  await page.locator('[data-canvasforge-brush-target="mask"]').click()
  await draw(page, [360, 300], [440, 300])
  await page.waitForTimeout(300)
  await expect(page.locator(UNDO)).toBeDisabled()
})


test('normal brush shows the stroke while the pointer is still down', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/?runtime=wasm')
  await page.addStyleTag({ content: '[data-canvasforge-server-upload-missing-token],[data-canvasforge-region="project-bar"]{display:none!important}' })
  await page.getByLabel('Scenario').selectOption('selection-no-mask')
  await page.waitForTimeout(400)
  await page.locator(`${LAYERS} .canvasforge-layer-item[data-layer-type="image"]`).first().click()
  await page.locator(TOOL_RAIL).getByRole('button', { name: 'Brush', exact: true }).click()
  const before = await pixel(page, 400, 300)
  const m = await mapping(page)
  await page.mouse.move(m.x + m.panX + 340 * m.zoom, m.y + m.panY + 300 * m.zoom)
  await page.mouse.down()
  await page.mouse.move(m.x + m.panX + 460 * m.zoom, m.y + m.panY + 300 * m.zoom, { steps: 8 })
  await page.waitForTimeout(150)
  const during = await pixel(page, 400, 300)
  expect(during.join(','), 'stroke must be visible before pointerup').not.toBe(before.join(','))
  await page.mouse.up()
  await expect(page.locator(UNDO)).toBeEnabled({ timeout: 20_000 })
})
