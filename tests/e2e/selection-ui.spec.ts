import { expect, test, type Page } from '@playwright/test'

// Legacy quarantine: 选区参数栏/覆盖层几何断言待重写。
test.skip(true, '选区参数栏迁移后的 UI 用例待重写')


/**
 * SEL-DOC-01：文档级选区的覆盖层几何 / Draft History / 迟到结果验收。
 *
 * 判据全部是**几何/状态**而不是像素截图：
 * - 覆盖层自报的文档矩形 = 拖拽的文档矩形（1:1 文档像素；不再经图层框映射），
 *   屏幕矩形必须是 `pan + document * zoom`（与视口同一约定）——由此同时钉住 zoom≠1 与 DPR 一致性；
 * - Draft History：确认只产生**一笔**（确认后 undo enabled、Undo 一次后 undo disabled）；
 * - 取消/迟到结果：取消后不允许出现覆盖层，也不允许出现历史条目。
 *
 * 语言：本文件的定位器使用 **en-US** 文案（Playwright 默认浏览器 locale 即 en-US）。
 */

const VIEWPORT = '[data-canvasforge-region="canvas-viewport"]'
const TOOL_RAIL = '[data-canvasforge-region="tool-rail"]'
const OPTIONS = '[data-canvasforge-region="selection-options"]'
const OVERLAY = '[data-canvasforge-region="selection-coverage"]'
const MAIN_UNDO = 'xpath=//*[@data-canvasforge-region="context-options"][not(ancestor::*[@data-canvasforge-region="mask-editor-modal"])]//*[@data-canvasforge-action="undo"]'
const MAIN_REDO = 'xpath=//*[@data-canvasforge-region="context-options"][not(ancestor::*[@data-canvasforge-region="mask-editor-modal"])]//*[@data-canvasforge-action="redo"]'

/** 本文件统一使用的拖拽矩形（文档像素）。 */
const DRAG = { from: { x: 300, y: 200 }, to: { x: 500, y: 400 } }
const DRAG_RECT = { x: 300, y: 200, width: 200, height: 200 }

async function openPlayground(page: Page): Promise<void> {
  await page.setViewportSize({ width: 1440, height: 900 })
  // 生产预览路径必须走 Rust/WASM processor（`?runtime=wasm` 才会创建它）。
  await page.goto('/?runtime=wasm')
  await expect(page.locator('.canvasforge-playground-shell')).toHaveAttribute('data-canvasforge-playground-runtime', 'wasm')
  await expect(page.locator('.canvasforge-playground-shell')).toHaveAttribute('data-canvasforge-playground-fixture-format', 'svg')
  await expect(page.locator(VIEWPORT)).toBeVisible({ timeout: 20_000 })
}

async function activateSelectionTool(page: Page): Promise<void> {
  await page.locator(TOOL_RAIL).getByRole('button', { name: 'Selection', exact: true }).click()
  await expect(page.locator(OPTIONS)).toBeVisible()
}

function viewportNumbers(value: string): { zoom: number; panX: number; panY: number } {
  const [zoom, panX, panY] = value.split(',').map(Number) as [number, number, number]
  return { zoom, panX, panY }
}

function rectNumbers(value: string): { x: number; y: number; width: number; height: number } {
  const [x, y, width, height] = value.split(',').map(Number) as [number, number, number, number]
  return { x, y, width, height }
}

/** 在画布上拖拽一个文档级选区并等覆盖层出现。 */
async function marqueePreview(page: Page, from = DRAG.from, to = DRAG.to): Promise<void> {
  const viewport = page.locator(VIEWPORT)
  const box = await viewport.boundingBox()
  if (!box) throw new Error('Canvas viewport is not visible')
  const { zoom, panX, panY } = viewportNumbers((await viewport.getAttribute('data-canvasforge-viewport'))!)
  const start = { x: box.x + panX + from.x * zoom, y: box.y + panY + from.y * zoom }
  const end = { x: box.x + panX + to.x * zoom, y: box.y + panY + to.y * zoom }
  await page.mouse.move(start.x, start.y)
  await page.mouse.down()
  for (let step = 1; step <= 6; step += 1) {
    await page.mouse.move(start.x + ((end.x - start.x) * step) / 6, start.y + ((end.y - start.y) * step) / 6)
  }
  await page.mouse.up()
  await expect(page.locator(OVERLAY)).toBeVisible({ timeout: 20_000 })
  await expect.poll(async () => page.locator(OVERLAY).getAttribute('data-selection-document-rect'), {
    timeout: 20_000,
    message: '覆盖层必须自报文档矩形',
  }).not.toBeNull()
}

/** 文档矩形 = 拖拽矩形（1:1 文档像素，不经过图层框映射）。 */
async function expectDocumentRect(page: Page, expected = DRAG_RECT): Promise<{ x: number; y: number; width: number; height: number }> {
  const overlay = page.locator(OVERLAY)
  await expect(overlay).toHaveAttribute('data-selection-scope', 'document')
  await expect(overlay).toHaveAttribute('data-selection-layer', '__document__')
  const documentRect = rectNumbers((await overlay.getAttribute('data-selection-document-rect'))!)
  expect(Math.abs(documentRect.x - expected.x)).toBeLessThanOrEqual(1)
  expect(Math.abs(documentRect.y - expected.y)).toBeLessThanOrEqual(1)
  expect(Math.abs(documentRect.width - expected.width)).toBeLessThanOrEqual(2)
  expect(Math.abs(documentRect.height - expected.height)).toBeLessThanOrEqual(2)
  return documentRect
}

/** 屏幕矩形必须是 pan + document * zoom，且画布 CSS 尺寸与之一致。 */
async function expectScreenRectMatchesViewport(page: Page, documentRect: { x: number; y: number; width: number; height: number }): Promise<void> {
  const overlay = page.locator(OVERLAY)
  const screenRect = rectNumbers((await overlay.getAttribute('data-selection-screen-rect'))!)
  const { zoom, panX, panY } = viewportNumbers((await page.locator(VIEWPORT).getAttribute('data-canvasforge-viewport'))!)
  expect(screenRect.x).toBeCloseTo(panX + documentRect.x * zoom, 3)
  expect(screenRect.y).toBeCloseTo(panY + documentRect.y * zoom, 3)
  expect(screenRect.width).toBeCloseTo(documentRect.width * zoom, 3)
  expect(screenRect.height).toBeCloseTo(documentRect.height * zoom, 3)
  // `data-selection-screen-rect` 是**视口局部**坐标；boundingBox() 是页面坐标，需要加上视口原点。
  const viewportBox = await page.locator(VIEWPORT).boundingBox()
  expect(viewportBox).not.toBeNull()
  const box = await overlay.boundingBox()
  expect(box).not.toBeNull()
  expect(Math.abs(box!.x - (viewportBox!.x + screenRect.x))).toBeLessThanOrEqual(1)
  expect(Math.abs(box!.y - (viewportBox!.y + screenRect.y))).toBeLessThanOrEqual(1)
  expect(Math.abs(box!.width - screenRect.width)).toBeLessThanOrEqual(1)
  expect(Math.abs(box!.height - screenRect.height)).toBeLessThanOrEqual(1)
}

test.beforeEach(async ({ page }) => {
  await openPlayground(page)
})

test('document selection preview draws an aligned overlay and confirmation adds exactly one history entry', async ({ page }) => {
  await expect(page.locator(MAIN_UNDO)).toBeDisabled()
  await activateSelectionTool(page)
  await marqueePreview(page)

  const documentRect = await expectDocumentRect(page)
  await expectScreenRectMatchesViewport(page, documentRect)

  // 预览只是 draft：还没有历史条目。
  await expect(page.locator(MAIN_UNDO)).toBeDisabled()

  await page.locator(`${OPTIONS} [data-canvasforge-selection-action="confirm"]`).click()
  await expect(page.locator(MAIN_UNDO), '确认选区必须产生一笔可撤销编辑').toBeEnabled({ timeout: 10_000 })
  await expect(page.locator(OVERLAY)).toBeHidden()
  await page.locator(MAIN_UNDO).click()
  await expect(page.locator(MAIN_UNDO), '撤销选区只应撤销那一笔（主栈不得多出条目）').toBeDisabled()
  await expect(page.locator(MAIN_REDO)).toBeEnabled()
  await page.locator(MAIN_REDO).click()
  await expect(page.locator(MAIN_REDO)).toBeDisabled()
})

test('overlay stays aligned at a non-identity zoom', async ({ page }) => {
  await activateSelectionTool(page)
  await marqueePreview(page)
  const before = await expectDocumentRect(page)
  await expectScreenRectMatchesViewport(page, before)

  const beforeZoom = viewportNumbers((await page.locator(VIEWPORT).getAttribute('data-canvasforge-viewport'))!).zoom
  await page.locator(VIEWPORT).getByRole('button', { name: '+', exact: true }).click()
  await expect.poll(
    async () => viewportNumbers((await page.locator(VIEWPORT).getAttribute('data-canvasforge-viewport'))!).zoom,
    { timeout: 5_000, message: '点击 + 后视口 zoom 必须变大' },
  ).toBeGreaterThan(beforeZoom)
  const after = await expectDocumentRect(page)
  // 文档矩形不随 zoom 改变（1:1 文档像素）；屏幕矩形按 pan + document*zoom 重算。
  expect(after.x).toBeCloseTo(before.x, 6)
  expect(after.width).toBeCloseTo(before.width, 6)
  await expectScreenRectMatchesViewport(page, after)
})

test.describe('device pixel ratio 2', () => {
  test.use({ deviceScaleFactor: 2 })

  test('keeps the document geometry identical and only scales the backing store', async ({ page }) => {
    await activateSelectionTool(page)
    await marqueePreview(page)
    const documentRect = await expectDocumentRect(page)
    await expectScreenRectMatchesViewport(page, documentRect)

    const overlay = page.locator(OVERLAY)
    const canvas = await overlay.evaluate((element) => {
      const target = element as HTMLCanvasElement
      return { width: target.width, height: target.height, cssWidth: Number.parseFloat(target.style.width), cssHeight: Number.parseFloat(target.style.height) }
    })
    expect(canvas.width).toBe(Math.max(1, Math.round(canvas.cssWidth * 2)))
    expect(canvas.height).toBe(Math.max(1, Math.round(canvas.cssHeight * 2)))
  })
})

test('cancelling a previewed selection discards it (no overlay, no history)', async ({ page }) => {
  await activateSelectionTool(page)
  await marqueePreview(page)
  await page.locator(`${OPTIONS} [data-canvasforge-selection-action="cancel"]`).click()
  await expect(page.locator(OVERLAY)).toBeHidden()
  await page.waitForTimeout(1_500)
  await expect(page.locator(OVERLAY), '取消后不得再出现覆盖层').toBeHidden()
  await expect(page.locator(MAIN_UNDO), '取消不得产生历史条目').toBeDisabled()
})

test('a stale parameter change cannot be confirmed while recomputing and adds no history (SEL-HOOK-01)', async ({ page }) => {
  await activateSelectionTool(page)
  await marqueePreview(page)

  const confirm = page.locator(`${OPTIONS} [data-canvasforge-selection-action="confirm"]`)
  await expect(confirm, '已有新鲜预览时 Confirm 可点').toBeEnabled({ timeout: 10_000 })

  // 改参数：下一帧（React 已渲染 pending/stale、WASM 结果尚未回来）Confirm 必须禁用。
  const disabledDuringPending = await page.evaluate(async () => {
    const input = document.querySelector<HTMLInputElement>('[data-canvasforge-region="selection-options"] input[type="number"]')
    if (!input) throw new Error('expand input missing')
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
    setter.call(input, '64')
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await new Promise((resolve) => requestAnimationFrame(() => resolve(null)))
    const button = document.querySelector<HTMLButtonElement>('[data-canvasforge-region="selection-options"] [data-canvasforge-selection-action="confirm"]')
    return button ? button.disabled || button.getAttribute('aria-disabled') === 'true' : false
  })
  expect(disabledDuringPending, 'stale/pending 期间 Confirm 必须禁用').toBe(true)
  // 新结果回来后恢复可确认；在此之前不得产生历史条目。
  await expect(confirm).toBeEnabled({ timeout: 20_000 })
  await expect(page.locator(MAIN_UNDO)).toBeDisabled()
})
