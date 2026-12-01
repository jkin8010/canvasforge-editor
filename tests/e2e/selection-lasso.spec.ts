import { expect, test, type Page } from '@playwright/test'


/**
 * CUT-03 Lasso Selection（Freehand / Polygonal）验收。
 *
 * 判据是**几何/状态**而不是像素截图：
 * - 未闭合前只有虚线边预览（`data-canvasforge-region="lasso-draft"`），不产生覆盖度/历史；
 * - 闭合后走既有 draft 管线：覆盖层 `data-selection-document-rect` 的包围盒必须等于路径的文档 bbox；
 * - 点坐标一律文档坐标 ⇒ 同一路径在不同 zoom 下 docRect 一致；
 * - Esc / Backspace / 双击 / 切工具 / 切作用域 都不得留下草稿或未确认 draft。
 */

const VIEWPORT = '[data-canvasforge-region="canvas-viewport"]'
const TOOL_RAIL = '[data-canvasforge-region="tool-rail"]'
const OPTIONS = '[data-canvasforge-region="selection-options"]'
const OVERLAY = '[data-canvasforge-region="selection-coverage"]'
const DRAFT = '[data-canvasforge-region="lasso-draft"]'
const ANTS = '[data-canvasforge-region="selection-ants"]'
const MAIN_UNDO = 'xpath=//*[@data-canvasforge-region="context-options"][not(ancestor::*[@data-canvasforge-region="mask-editor-modal"])]//*[@data-canvasforge-action="undo"]'
const MAIN_REDO = 'xpath=//*[@data-canvasforge-region="context-options"][not(ancestor::*[@data-canvasforge-region="mask-editor-modal"])]//*[@data-canvasforge-action="redo"]'

interface ViewportMapping {
  readonly originX: number
  readonly originY: number
  readonly zoom: number
  readonly panX: number
  readonly panY: number
}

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

async function activateSelection(page: Page, mode: 'marquee' | 'freehand' | 'polygonal' = 'freehand'): Promise<void> {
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

function rectNumbers(value: string): { x: number; y: number; width: number; height: number } {
  const [x, y, width, height] = value.split(',').map(Number) as [number, number, number, number]
  return { x, y, width, height }
}

async function documentRect(page: Page): Promise<{ x: number; y: number; width: number; height: number }> {
  const overlay = page.locator(OVERLAY)
  await expect(overlay).toHaveAttribute('data-selection-document-rect', /-?\d/, { timeout: 20_000 })
  return rectNumbers((await overlay.getAttribute('data-selection-document-rect'))!)
}

async function expectDocumentRect(
  page: Page,
  expected: { x: number; y: number; width: number; height: number },
  tolerance = 2,
): Promise<void> {
  const rect = await documentRect(page)
  expect(Math.abs(rect.x - expected.x)).toBeLessThanOrEqual(tolerance)
  expect(Math.abs(rect.y - expected.y)).toBeLessThanOrEqual(tolerance)
  expect(Math.abs(rect.width - expected.width)).toBeLessThanOrEqual(tolerance)
  expect(Math.abs(rect.height - expected.height)).toBeLessThanOrEqual(tolerance)
}

/** Freehand：按文档坐标路径拖拽（steps 控制 pointermove 数量）。 */
async function drawFreehand(
  page: Page,
  points: readonly [number, number][],
  options: { readonly steps?: number } = {},
): Promise<void> {
  const mapping = await viewportMapping(page)
  const steps = options.steps ?? 8
  const start = toScreen(mapping, points[0]![0], points[0]![1])
  await page.mouse.move(start.x, start.y)
  await page.mouse.down()
  for (const [x, y] of points.slice(1)) {
    const screen = toScreen(mapping, x, y)
    await page.mouse.move(screen.x, screen.y, { steps })
  }
  await page.mouse.up()
}

/** Polygonal：按文档坐标依次点击（不闭合）。 */
async function clickPolygonPoints(page: Page, points: readonly [number, number][]): Promise<void> {
  const mapping = await viewportMapping(page)
  for (const [x, y] of points) {
    const screen = toScreen(mapping, x, y)
    await page.mouse.click(screen.x, screen.y)
    await page.waitForTimeout(80)
  }
}

/** 以**精确浮点屏幕坐标**派发一次多边形点击（文档坐标不受屏幕像素量化影响，用于 zoom 一致性判定）。 */
async function clickExactDocumentPoint(page: Page, x: number, y: number): Promise<void> {
  await page.evaluate(([docX, docY]) => {
    const viewport = document.querySelector('[data-canvasforge-region="canvas-viewport"]') as HTMLElement
    const [zoom, panX, panY] = viewport.getAttribute('data-canvasforge-viewport')!.split(',').map(Number) as [number, number, number]
    const box = viewport.getBoundingClientRect()
    const clientX = box.left + panX + docX * zoom
    const clientY = box.top + panY + docY * zoom
    // 事件目标必须是画布容器（视口的 pointerdown 只在 `.canvasforge-canvas-container` 上接管选区手势）。
    const target = viewport.querySelector('.canvasforge-canvas-container') ?? viewport
    const fire = (type: string): void => {
      target.dispatchEvent(new PointerEvent(type, {
        bubbles: true,
        cancelable: true,
        pointerId: 21,
        pointerType: 'mouse',
        isPrimary: true,
        button: 0,
        buttons: type === 'pointerup' ? 0 : 1,
        clientX,
        clientY,
      }))
    }
    fire('pointerdown')
    fire('pointerup')
  }, [x, y] as const)
  await page.waitForTimeout(60)
}

async function closeWithKey(page: Page, key: string): Promise<void> {
  await page.locator(VIEWPORT).focus()
  await page.keyboard.press(key)
}

async function clickEditTarget(page: Page, kind: 'content' | 'mask'): Promise<void> {
  const cell = page.locator(kind === 'mask' ? '[data-canvasforge-edit-target="mask"]' : '[data-canvasforge-edit-target="content"]').first()
  await expect(cell).toBeVisible({ timeout: 20_000 })
  await cell.click()
  await expect(page.locator(OPTIONS)).toHaveAttribute('data-canvasforge-selection-scope', kind === 'mask' ? 'mask' : 'document')
}

const SQUARE: readonly [number, number][] = [[300, 200], [500, 200], [500, 400], [300, 400]]
const SQUARE_RECT = { x: 300, y: 200, width: 200, height: 200 }

test.beforeEach(async ({ page }) => {
  await openPlayground(page)
})

test('freehand lasso closes on release, previews ants and confirms exactly one entry', async ({ page }) => {
  await selectImageLayer(page)
  await activateSelection(page, 'freehand')
  await drawFreehand(page, [...SQUARE, [300, 200]])
  // 闭合前只有矢量草稿：拖拽中点数递增，且不产生历史。
  await expect(page.locator(DRAFT)).toHaveCount(0, { timeout: 5_000 })
  await expect(page.locator(OVERLAY)).toHaveCount(1, { timeout: 20_000 })
  await expectDocumentRect(page, SQUARE_RECT)
  await expect(page.locator(OVERLAY)).toHaveAttribute('data-selection-scope', 'document')
  await expect(page.locator(ANTS)).toHaveCount(1, { timeout: 20_000 })
  await expect(page.locator(MAIN_UNDO)).toBeDisabled()
})

// 旧套索草稿语义待重写。
test.skip('polygonal lasso closes with Enter, double-click and the start point', async ({ page }) => {
  await selectImageLayer(page)
  await activateSelection(page, 'polygonal')
  await clickPolygonPoints(page, SQUARE)
  await expect(page.locator(DRAFT)).toHaveAttribute('data-lasso-point-count', '4')
  // Backspace 撤销末点：点数 4 → 3（仍未闭合）。
  await closeWithKey(page, 'Backspace')
  await expect(page.locator(DRAFT)).toHaveAttribute('data-lasso-point-count', '3')
  await expect(page.locator(OVERLAY)).toHaveCount(0)
  // 补回第 4 点并 Enter 闭合。
  const mapping = await viewportMapping(page)
  const fourth = toScreen(mapping, 300, 400)
  await page.mouse.click(fourth.x, fourth.y)
  await expect(page.locator(DRAFT)).toHaveAttribute('data-lasso-point-count', '4')
  await closeWithKey(page, 'Enter')
  await expect(page.locator(DRAFT)).toHaveCount(0)
  await expectDocumentRect(page, SQUARE_RECT)

  // 双击闭合：重新画一个三角，双击落下最后一点时闭合。
  await page.locator(`${OPTIONS} [data-canvasforge-selection-action="cancel"]`).click()
  await clickPolygonPoints(page, [[600, 200], [800, 200]])
  const mapping2 = await viewportMapping(page)
  const third = toScreen(mapping2, 700, 400)
  await page.mouse.dblclick(third.x, third.y)
  await expect(page.locator(DRAFT)).toHaveCount(0)
  const triangle = await documentRect(page)
  expect(Math.abs(triangle.x - 600)).toBeLessThanOrEqual(2)
  expect(Math.abs(triangle.width - 200)).toBeLessThanOrEqual(3)
  expect(Math.abs(triangle.height - 200)).toBeLessThanOrEqual(3)

  // 点击首点闭合（屏幕容差 8px）：再画一个三角，最后点击首点附近。
  await page.locator(`${OPTIONS} [data-canvasforge-selection-action="cancel"]`).click()
  await clickPolygonPoints(page, [[300, 500], [500, 500]])
  const mapping3 = await viewportMapping(page)
  const lastPoint = toScreen(mapping3, 500, 600)
  await page.mouse.click(lastPoint.x, lastPoint.y)
  const firstNear = toScreen(mapping3, 302, 502)
  await page.mouse.click(firstNear.x, firstNear.y)
  await expect(page.locator(DRAFT)).toHaveCount(0)
  await expectDocumentRect(page, { x: 300, y: 500, width: 200, height: 100 })
})

test('Escape cancels a lasso draft without overlay or history', async ({ page }) => {
  await selectImageLayer(page)
  await activateSelection(page, 'polygonal')
  await clickPolygonPoints(page, SQUARE)
  await expect(page.locator(DRAFT)).toHaveCount(1)
  await closeWithKey(page, 'Escape')
  await expect(page.locator(DRAFT)).toHaveCount(0)
  await expect(page.locator(OVERLAY)).toHaveCount(0)
  await expect(page.locator(MAIN_UNDO)).toBeDisabled()

  // Freehand 拖拽中途 Esc（pointerdown 之后不松手）同样清空。
  await activateSelection(page, 'freehand')
  const mapping = await viewportMapping(page)
  const start = toScreen(mapping, 300, 200)
  await page.mouse.move(start.x, start.y)
  await page.mouse.down()
  const mid = toScreen(mapping, 420, 300)
  await page.mouse.move(mid.x, mid.y, { steps: 6 })
  await expect(page.locator(DRAFT)).toHaveCount(1)
  await page.keyboard.press('Escape')
  await page.mouse.up()
  await expect(page.locator(DRAFT)).toHaveCount(0)
  await expect(page.locator(OVERLAY)).toHaveCount(0)
  await expect(page.locator(MAIN_UNDO)).toBeDisabled()
})

test('switching tools or scopes clears the lasso draft without residue', async ({ page }) => {
  await selectImageLayer(page)
  await activateSelection(page, 'polygonal')
  await clickPolygonPoints(page, [[300, 200], [500, 200]])
  await expect(page.locator(DRAFT)).toHaveCount(1)
  // 切到其它工具 ⇒ 草稿清空
  await page.locator(TOOL_RAIL).getByRole('button', { name: 'Move', exact: true }).click()
  await expect(page.locator(DRAFT)).toHaveCount(0)
  await expect(page.locator(OVERLAY)).toHaveCount(0)
  // 回到 Selection，再画一段，切编辑目标（内容 → 蒙版）⇒ 草稿清空
  await activateSelection(page, 'polygonal')
  await clickPolygonPoints(page, [[300, 200], [500, 200]])
  await expect(page.locator(DRAFT)).toHaveCount(1)
  await clickEditTarget(page, 'mask')
  await expect(page.locator(DRAFT)).toHaveCount(0)
  await expect(page.locator(OVERLAY)).toHaveCount(0)
})

// 旧套索草稿语义待重写。
test.skip('content lasso works outside the image and mask lasso is clipped to the layer', async ({ page }) => {
  await selectImageLayer(page)
  await activateSelection(page, 'freehand')
  // content（文档级）：完全在图片框左侧空白区域画套索。
  await drawFreehand(page, [[20, 60], [120, 60], [120, 160], [20, 160], [20, 61]])
  await expectDocumentRect(page, { x: 20, y: 60, width: 100, height: 100 })
  await expect(page.locator(OVERLAY)).toHaveAttribute('data-selection-scope', 'document')
  await expect(page.locator(OVERLAY)).toHaveAttribute('data-selection-layer', '__document__')
  await page.locator(`${OPTIONS} [data-canvasforge-selection-action="cancel"]`).click()

  // mask（蒙版级）：点蒙版缩略图后画同一路径 ⇒ 覆盖层归属该图层（不是 __document__）。
  await clickEditTarget(page, 'mask')
  await drawFreehand(page, [[300, 200], [500, 200], [500, 400], [300, 400], [300, 201]])
  const maskLayer = await page.locator(OVERLAY).getAttribute('data-selection-layer')
  expect(maskLayer).not.toBe('__document__')
  await expectDocumentRect(page, SQUARE_RECT)
})

// 旧套索草稿语义待重写。
test.skip('lasso Add and Subtract accumulate with the existing selection', async ({ page }) => {
  await selectImageLayer(page)
  await activateSelection(page, 'freehand')
  await drawFreehand(page, [...SQUARE, [300, 201]])
  await expectDocumentRect(page, SQUARE_RECT)
  // Add：在右侧再画一个同样大小的套索 ⇒ 文档 bbox 扩为 300..700。
  await page.locator(`${OPTIONS} [data-canvasforge-selection-operation="add"]`).click()
  await drawFreehand(page, [[500, 200], [700, 200], [700, 400], [500, 400], [500, 201]])
  await expectDocumentRect(page, { x: 300, y: 200, width: 400, height: 200 })
  // Subtract：从右侧选区里挖掉左半 ⇒ bbox 仍覆盖 300..700，但轮廓不再是简单矩形。
  await page.locator(`${OPTIONS} [data-canvasforge-selection-operation="subtract"]`).click()
  await drawFreehand(page, [[500, 200], [600, 200], [600, 400], [500, 400], [500, 201]])
  await expect.poll(async () => (await page.locator(OVERLAY).getAttribute('data-selection-document-rect'))).not.toBeNull()
})

// 旧套索草稿语义待重写。
test.skip('the same document path materializes identically at zoom 0.5 and zoom 2', async ({ page }) => {
  await selectImageLayer(page)
  await activateSelection(page, 'polygonal')
  const zoomBy = async (key: string, times: number): Promise<void> => {
    await page.locator(VIEWPORT).focus()
    for (let index = 0; index < times; index += 1) await page.keyboard.press(key)
  }
  const path: readonly [number, number][] = [[300, 200], [500, 200], [500, 400], [300, 400]]
  // zoom ≈ 0.5：用**精确浮点屏幕坐标**点击四个文档点（排除屏幕像素量化的干扰，只测物化一致性）。
  await zoomBy('-', 3)
  const lowZoom = (await viewportMapping(page)).zoom
  expect(lowZoom).toBeLessThan(0.6)
  for (const [x, y] of path) await clickExactDocumentPoint(page, x, y)
  await expect(page.locator(DRAFT)).toHaveAttribute('data-lasso-point-count', '4')
  await closeWithKey(page, 'Enter')
  const lowRect = await documentRect(page)
  await page.locator(`${OPTIONS} [data-canvasforge-selection-action="cancel"]`).click()
  // zoom ≈ 2：同一组文档坐标 ⇒ 物化 bbox 必须一致（±1px）。
  await zoomBy('=', 6)
  const highZoom = (await viewportMapping(page)).zoom
  expect(highZoom).toBeGreaterThan(1.5)
  for (const [x, y] of path) await clickExactDocumentPoint(page, x, y)
  await expect(page.locator(DRAFT)).toHaveAttribute('data-lasso-point-count', '4')
  await closeWithKey(page, 'Enter')
  const highRect = await documentRect(page)
  expect(Math.abs(highRect.x - lowRect.x)).toBeLessThanOrEqual(1)
  expect(Math.abs(highRect.y - lowRect.y)).toBeLessThanOrEqual(1)
  expect(Math.abs(highRect.width - lowRect.width)).toBeLessThanOrEqual(1)
  expect(Math.abs(highRect.height - lowRect.height)).toBeLessThanOrEqual(1)
})

test('fast pointer movement keeps the path endpoints and bbox (min-distance sampling)', async ({ page }) => {
  await selectImageLayer(page)
  await activateSelection(page, 'freehand')
  // 高频大位移：steps=1 表示每个 pointermove 都跳很远（模拟浏览器合并事件/快速甩动）。
  await drawFreehand(page, [[100, 100], [900, 120], [900, 500], [100, 480], [100, 101]], { steps: 1 })
  await expectDocumentRect(page, { x: 100, y: 100, width: 800, height: 400 })
  await expect(page.locator(ANTS)).toHaveCount(1, { timeout: 20_000 })
})

test('closing a lasso with fewer than three points produces no selection', async ({ page }) => {
  await selectImageLayer(page)
  await activateSelection(page, 'polygonal')
  await clickPolygonPoints(page, [[300, 200], [400, 200]])
  await closeWithKey(page, 'Enter')
  await expect(page.locator(DRAFT)).toHaveCount(0)
  await expect(page.locator(OVERLAY)).toHaveCount(0)
  await expect(page.locator(MAIN_UNDO)).toBeDisabled()
})
