import { expect, test, type Page } from '@playwright/test'

test.use({ locale: 'en-US' })

const VIEWPORT = '[data-canvasforge-region="canvas-viewport"]'
const TOOL_RAIL = '[data-canvasforge-region="tool-rail"]'
const LAYERS = '[data-canvasforge-region="layers-panel"]'

async function openPen(page: Page): Promise<void> {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/?runtime=wasm')
  await expect(page.locator(VIEWPORT)).toBeVisible({ timeout: 20_000 })
  await page.getByRole('button', { name: 'Pen', exact: true }).click()
}

async function point(page: Page, x: number, y: number): Promise<{ x: number; y: number }> {
  const viewport = page.locator(VIEWPORT)
  const box = await viewport.boundingBox()
  const [zoom, panX, panY] = (await viewport.getAttribute('data-canvasforge-viewport'))!.split(',').map(Number) as [number, number, number]
  return { x: box!.x + panX + x * zoom, y: box!.y + panY + y * zoom }
}

test('pen preview shows the drag handles while drawing', async ({ page }) => {
  await openPen(page)
  await page.mouse.click((await point(page, 320, 260)).x, (await point(page, 320, 260)).y)
  const from = await point(page, 500, 260)
  const to = await point(page, 560, 320)
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(to.x, to.y, { steps: 6 })
  await page.mouse.up()
  await expect(page.locator('[data-canvasforge-pen-handle]')).toHaveCount(2)
})

test('activating a path node reveals its handles', async ({ page }) => {
  await openPen(page)
  const points: Array<[number, number]> = [[320, 260], [520, 260], [420, 380]]
  for (const [x, y] of points) {
    const target = await point(page, x, y)
    await page.mouse.click(target.x, target.y)
  }
  const first = await point(page, 320, 260)
  await page.mouse.click(first.x, first.y)
  const shape = page.locator(`${LAYERS} .canvasforge-layer-item[data-layer-type="shape"]`).first()
  await expect(shape).toBeVisible({ timeout: 20_000 })
  await shape.click()
  await expect(page.locator('[data-canvasforge-path-node]')).toHaveCount(3)
  await page.locator('[data-canvasforge-path-node="0"]').click()
  await expect(page.locator('[data-canvasforge-path-control-synthetic="true"]')).toHaveCount(2)
  const control = page.locator('[data-canvasforge-path-control="0-out"]')
  await expect(control).toBeVisible()
  const box = await control.boundingBox()
  await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2)
  await page.mouse.down()
  await page.mouse.move(box!.x + 60, box!.y + 40, { steps: 6 })
  await page.mouse.up()
  await expect(page.locator('[data-canvasforge-path-control="0-out"]')).not.toHaveAttribute('data-canvasforge-path-control-synthetic', 'true')
})

test('pen node modes add, edit and delete nodes from the options bar', async ({ page }) => {
  await openPen(page)
  const points: Array<[number, number]> = [[320, 260], [520, 260], [420, 380]]
  for (const [x, y] of points) {
    const target = await point(page, x, y)
    await page.mouse.click(target.x, target.y)
  }
  const first = await point(page, 320, 260)
  await page.mouse.click(first.x, first.y)
  const shape = page.locator(`${LAYERS} .canvasforge-layer-item[data-layer-type="shape"]`).first()
  await expect(shape).toBeVisible({ timeout: 20_000 })
  await shape.click()
  await expect(page.locator('[data-canvasforge-path-node]')).toHaveCount(3)

  await page.locator('[data-canvasforge-pen-node-mode="add"]').click()
  await page.locator('[data-canvasforge-path-insert="0"]').click()
  await expect(page.locator('[data-canvasforge-path-node]')).toHaveCount(4)

  await page.locator('[data-canvasforge-pen-node-mode="edit"]').click()
  const node = page.locator('[data-canvasforge-path-node="0"]')
  const before = await node.boundingBox()
  await page.mouse.move(before!.x + 4, before!.y + 4)
  await page.mouse.down()
  await page.mouse.move(before!.x + 44, before!.y + 24, { steps: 6 })
  await page.mouse.up()
  await expect.poll(async () => (await node.boundingBox())?.x ?? 0).toBeGreaterThan((before?.x ?? 0) + 10)

  await page.locator('[data-canvasforge-pen-node-mode="delete"]').click()
  await page.locator('[data-canvasforge-path-node="0"]').click()
  await expect(page.locator('[data-canvasforge-path-node]')).toHaveCount(3)
})

test('edit mode selects a control point from the live pen preview instead of adding one', async ({ page }) => {
  await openPen(page)
  await page.waitForTimeout(400)
  for (const [x, y] of [[320, 260], [520, 260], [420, 380]] as Array<[number, number]>) {
    const target = await point(page, x, y)
    await page.mouse.click(target.x, target.y)
    await page.waitForTimeout(120)
  }
  await expect(page.locator('[data-canvasforge-pen-node]')).toHaveCount(3)
  await page.locator('[data-canvasforge-pen-node-mode="edit"]').click()
  const first = await point(page, 320, 260)
  await page.mouse.click(first.x, first.y)
  await expect(page.locator('[data-canvasforge-pen-node]')).toHaveCount(3)
  await expect(page.locator('[data-canvasforge-pen-handle-synthetic="true"]')).toHaveCount(2)
  const handle = page.locator('[data-canvasforge-pen-handle="0-out"] circle')
  const box = await handle.boundingBox()
  await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2)
  await page.mouse.down()
  await page.mouse.move(box!.x + 70, box!.y + 50, { steps: 6 })
  await page.mouse.up()
  await expect(page.locator('[data-canvasforge-pen-handle="0-out"]')).not.toHaveAttribute('data-canvasforge-pen-handle-synthetic', 'true')
})
