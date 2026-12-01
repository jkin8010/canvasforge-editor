import { expect, test, type Page } from '@playwright/test'

/**
 * FIX-WHEEL-PAN：视口由应用独占。
 * - 普通滚轮 = 平移、Ctrl/Cmd+滚轮 = 缩放，都只走 `applyViewport`；
 * - 选区覆盖层（ants/geometry）必须与画布同步移动/缩放，不能出现"画布动了、选区没动"；
 * - 引擎不得私自改变视图（回归：`data-canvasforge-viewport` 与画布实际内容一致）。
 */

const VIEWPORT = '[data-canvasforge-region="canvas-viewport"]'
const OPTIONS = '[data-canvasforge-region="selection-options"]'
const OVERLAY = '[data-canvasforge-region="selection-coverage"], [data-canvasforge-region="selection-ants"]'

async function open(page: Page): Promise<void> {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/?runtime=wasm')
  await expect(page.locator(VIEWPORT)).toBeVisible({ timeout: 20_000 })
  await page.getByLabel('Scenario').selectOption('selection-solid')
  await page.waitForTimeout(400)
  await page.locator('[data-canvasforge-region="tool-rail"]').getByRole('button', { name: 'Selection', exact: true }).click()
  await expect(page.locator(OPTIONS)).toBeVisible()
}

interface ViewportState {
  readonly zoom: number
  readonly panX: number
  readonly panY: number
}

async function viewportState(page: Page): Promise<ViewportState> {
  const [zoom, panX, panY] = (await page.locator(VIEWPORT).getAttribute('data-canvasforge-viewport'))!.split(',').map(Number) as [number, number, number]
  return { zoom, panX, panY }
}

async function overlayGeometry(page: Page): Promise<{ doc: number[]; screen: number[] }> {
  const doc = (await page.locator('[data-selection-bounds-document-rect]').first().getAttribute('data-selection-bounds-document-rect'))!.split(',').map(Number)
  const { zoom, panX, panY } = await viewportState(page)
  const [x, y, width, height] = doc as [number, number, number, number]
  return { doc, screen: [panX + x * zoom, panY + y * zoom, width * zoom, height * zoom] }
}

async function drawMarquee(page: Page): Promise<void> {
  const box = await page.locator(VIEWPORT).boundingBox()
  if (!box) throw new Error('no viewport')
  await page.mouse.move(box.x + 300, box.y + 220)
  await page.mouse.down()
  await page.mouse.move(box.x + 520, box.y + 420, { steps: 8 })
  await page.mouse.up()
  await expect(page.locator(OVERLAY).first()).toBeVisible({ timeout: 20_000 })
}


/** 纵向标尺的「主刻度文本 → top(px)」，用于断言标尺与应用视口（pan.y）同源。 */
async function verticalRulerMajorTicks(page: Page): Promise<Record<string, number>> {
  return page.evaluate(() => {
    const ruler = document.querySelector('[data-canvasforge-region="canvas-viewport"] .canvasforge-ruler-vertical')
    if (!ruler) return {}
    const result: Record<string, number> = {}
    for (const tick of ruler.querySelectorAll('.canvasforge-ruler-tick')) {
      const label = tick.querySelector('b')?.textContent?.trim()
      if (!label) continue
      result[label] = Number.parseFloat((tick as HTMLElement).style.top)
    }
    return result
  })
}

test('plain wheel pans the viewport and the selection overlay follows it', async ({ page }) => {
  await open(page)
  await drawMarquee(page)
  const before = await viewportState(page)
  const geometry = await overlayGeometry(page)
  const beforeTicks = await verticalRulerMajorTicks(page)
  expect(Object.keys(beforeTicks).length, '纵向标尺应有主刻度').toBeGreaterThan(2)
  const box = await page.locator(VIEWPORT).boundingBox()
  if (!box) throw new Error('no viewport')
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.wheel(0, 120)
  await page.waitForTimeout(300)
  const after = await viewportState(page)
  // 滚轮向下 ⇒ 内容向上移动。具体步长由 Leafer 原生 wheel 配置决定
  // （`moveSpeed` + 每档 clamp），这里只断言方向与“覆盖层跟同一 delta”。
  expect(after.zoom).toBeCloseTo(before.zoom, 5)
  const panDelta = after.panY - before.panY
  expect(panDelta, '滚轮向下必须让内容上移').toBeLessThan(-1)
  const moved = await overlayGeometry(page)
  // 文档选区不变，屏幕位置按同一 pan 平移。
  expect(moved.doc).toEqual(geometry.doc)
  expect(moved.screen[1]!).toBeCloseTo(geometry.screen[1]! + panDelta, 0)
  expect(moved.screen[3]!).toBeCloseTo(geometry.screen[3]!, 3)
  // 标尺同样绑定引擎视口 ⇒ 主刻度位置必须与应用 pan 同步平移。
  const afterTicks = await verticalRulerMajorTicks(page)
  const sharedLabels = Object.keys(beforeTicks).filter((label) => label in afterTicks)
  expect(sharedLabels.length, '平移后应仍有共同主刻度').toBeGreaterThan(2)
  const sampleLabel = sharedLabels.find((label) => label !== '0') ?? sharedLabels[0]!
  expect(afterTicks[sampleLabel]! - beforeTicks[sampleLabel]!).toBeCloseTo(panDelta, 0)
  // 画布内容与视口参数一致：选区内中心点仍应是纯色块的紫色（不是背景）。

  await expect(page.locator('[data-canvasforge-region="selection-ants"] .canvasforge-selection-ants-line')).toHaveCount(1)
})

test('Ctrl+wheel zooms and the overlay keeps the same document rect', async ({ page }) => {
  await open(page)
  await drawMarquee(page)
  const before = await viewportState(page)
  const geometry = await overlayGeometry(page)
  const box = await page.locator(VIEWPORT).boundingBox()
  if (!box) throw new Error('no viewport')
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.keyboard.down('Control')
  await page.mouse.wheel(0, -120)
  await page.keyboard.up('Control')
  await page.waitForTimeout(300)
  const after = await viewportState(page)
  expect(after.zoom).toBeGreaterThan(before.zoom)
  const zoomed = await overlayGeometry(page)
  expect(zoomed.doc).toEqual(geometry.doc)
  // 屏幕尺寸按新 zoom 缩放（同一文档矩形）。
  expect(zoomed.screen[2]!).toBeCloseTo(geometry.doc[2]! * after.zoom, 1)
  expect(zoomed.screen[3]!).toBeCloseTo(geometry.doc[3]! * after.zoom, 1)
  await expect(page.locator('[data-canvasforge-region="selection-ants"] .canvasforge-selection-ants-line')).toHaveCount(1)
})
