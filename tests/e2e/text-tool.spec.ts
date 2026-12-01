import { expect, test, type Page } from '@playwright/test'

test.use({ locale: 'en-US' })

const VIEWPORT = '[data-canvasforge-region="canvas-viewport"]'
const LAYERS = '[data-canvasforge-region="layers-panel"]'

async function mapping(page: Page): Promise<{ x: number; y: number; zoom: number; panX: number; panY: number }> {
  const box = await page.locator(VIEWPORT).boundingBox()
  const [zoom, panX, panY] = (await page.locator(VIEWPORT).getAttribute('data-canvasforge-viewport'))!.split(',').map(Number) as [number, number, number]
  return { x: box!.x, y: box!.y, zoom, panX, panY }
}

function screen(m: { x: number; y: number; zoom: number; panX: number; panY: number }, x: number, y: number): { x: number; y: number } {
  return { x: m.x + m.panX + x * m.zoom, y: m.y + m.panY + y * m.zoom }
}

async function openText(page: Page): Promise<void> {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/?runtime=wasm')
  await expect(page.locator(VIEWPORT)).toBeVisible({ timeout: 20_000 })
  await page.getByRole('button', { name: 'Text', exact: true }).click()
}

test('adding text keeps the text tool active', async ({ page }) => {
  await openText(page)
  const m = await mapping(page)
  const at = screen(m, 300, 200)
  await page.mouse.click(at.x, at.y)
  await expect(page.locator(`${LAYERS} .canvasforge-layer-item[data-layer-type="text"]`)).toHaveCount(1, { timeout: 20_000 })
  await expect(page.locator(VIEWPORT)).toHaveAttribute('data-canvasforge-active-tool', 'canvasforge.builtin.text')
  const second = await mapping(page)
  const at2 = screen(second, 600, 300)
  await page.mouse.click(at2.x, at2.y)
  await expect(page.locator(`${LAYERS} .canvasforge-layer-item[data-layer-type="text"]`)).toHaveCount(2, { timeout: 20_000 })
  await expect(page.locator(VIEWPORT)).toHaveAttribute('data-canvasforge-active-tool', 'canvasforge.builtin.text')
})

test('clicking an existing text selects and drags it while the text tool stays active', async ({ page }) => {
  await openText(page)
  const m = await mapping(page)
  const at = screen(m, 300, 200)
  await page.mouse.click(at.x, at.y)
  await expect(page.locator(`${LAYERS} .canvasforge-layer-item[data-layer-type="text"]`)).toHaveCount(1, { timeout: 20_000 })
  const before = await page.screenshot({ clip: { x: at.x, y: at.y, width: 100, height: 40 } })
  const from = screen(m, 320, 210)
  const to = screen(m, 430, 300)
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(to.x, to.y, { steps: 8 })
  await page.mouse.up()
  await expect(page.locator(`${LAYERS} .canvasforge-layer-item[data-layer-type="text"]`)).toHaveCount(1)
  await expect(page.locator(VIEWPORT)).toHaveAttribute('data-canvasforge-active-tool', 'canvasforge.builtin.text')
  const after = await page.screenshot({ clip: { x: at.x, y: at.y, width: 100, height: 40 } })
  expect(after.equals(before), 'the text should move away from the original spot').toBe(false)
})

test('clicking the text box selects it and double-click edits it', async ({ page }) => {
  await openText(page)
  const m = await mapping(page)
  const at = screen(m, 300, 200)
  await page.mouse.click(at.x, at.y)
  await expect(page.locator(`${LAYERS} .canvasforge-layer-item[data-layer-type="text"]`)).toHaveCount(1, { timeout: 20_000 })

  // 文本字形只占左侧一小段；点击 bbox 右侧空白仍应选中该文本，而不是新建。
  const insideBlank = screen(m, 430, 216)
  await page.mouse.click(insideBlank.x, insideBlank.y)
  await expect(page.locator(`${LAYERS} .canvasforge-layer-item[data-layer-type="text"]`)).toHaveCount(1)
  await expect(page.locator(VIEWPORT)).toHaveAttribute('data-canvasforge-active-tool', 'canvasforge.builtin.text')

  await page.mouse.dblclick(insideBlank.x, insideBlank.y)
  await expect(page.locator('.leafer-text-editor[contenteditable="true"]')).toBeVisible()
  await expect(page.locator(`${LAYERS} .canvasforge-layer-item[data-layer-type="text"]`)).toHaveCount(1)
})

test('dragging from the text box area moves the existing text', async ({ page }) => {
  await openText(page)
  const m = await mapping(page)
  const at = screen(m, 300, 200)
  await page.mouse.click(at.x, at.y)
  await expect(page.locator(`${LAYERS} .canvasforge-layer-item[data-layer-type="text"]`)).toHaveCount(1, { timeout: 20_000 })
  const before = await page.screenshot({ clip: { x: at.x, y: at.y, width: 120, height: 50 } })
  const from = screen(m, 430, 216)
  const to = screen(m, 520, 300)
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(to.x, to.y, { steps: 8 })
  await page.mouse.up()
  await expect(page.locator(`${LAYERS} .canvasforge-layer-item[data-layer-type="text"]`)).toHaveCount(1)
  const after = await page.screenshot({ clip: { x: at.x, y: at.y, width: 120, height: 50 } })
  expect(after.equals(before)).toBe(false)
})

test('dragging on blank canvas with the text tool marquee-selects text layers', async ({ page }) => {
  await openText(page)
  const m = await mapping(page)
  for (const [x, y] of [[300, 200], [600, 400]] as Array<[number, number]>) {
    const at = screen(m, x, y)
    await page.mouse.click(at.x, at.y)
    await page.waitForTimeout(200)
  }
  await expect(page.locator(`${LAYERS} .canvasforge-layer-item[data-layer-type="text"]`)).toHaveCount(2)
  const from = screen(m, 220, 140)
  const to = screen(m, 760, 480)
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(to.x, to.y, { steps: 8 })
  await page.mouse.up()
  await expect(page.locator(`${LAYERS} .canvasforge-layer-item[data-layer-type="text"]`)).toHaveCount(2)
  await expect(page.locator(`${LAYERS} .canvasforge-layer-item[data-layer-type="text"][data-selected="true"]`)).toHaveCount(2)
  await expect(page.locator(VIEWPORT)).toHaveAttribute('data-canvasforge-active-tool', 'canvasforge.builtin.text')
})
