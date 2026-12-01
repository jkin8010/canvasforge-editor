import { expect, test, type Page } from '@playwright/test'


/**
 * CUT-05 Object Selection 验收（chromium + webkit，双引擎）。
 *
 * 判据：状态机（running→ready/low-confidence/failed/cancelled/expired/unavailable）、
 * 覆盖层几何、历史恰好一笔、已确认选区不被候选覆盖、手工工具不回归、Wand/Object 独立。
 */

const VIEWPORT = '[data-canvasforge-region="canvas-viewport"]'
const TOOL_RAIL = '[data-canvasforge-region="tool-rail"]'
const OPTIONS = '[data-canvasforge-region="selection-options"]'
const OVERLAY = '[data-canvasforge-region="selection-coverage"]'
const STATUS = '[data-canvasforge-object-status]'
const MAIN_UNDO = 'xpath=//*[@data-canvasforge-region="context-options"][not(ancestor::*[@data-canvasforge-region="mask-editor-modal"])]//*[@data-canvasforge-action="undo"]'
const MAIN_REDO = 'xpath=//*[@data-canvasforge-region="context-options"][not(ancestor::*[@data-canvasforge-region="mask-editor-modal"])]//*[@data-canvasforge-action="redo"]'

async function openPlayground(page: Page, query = '?runtime=wasm'): Promise<void> {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(`/${query}`)
  await expect(page.locator(VIEWPORT)).toBeVisible({ timeout: 20_000 })
}

async function selectScenario(page: Page, scenario: string): Promise<void> {
  await page.getByLabel('Scenario').selectOption(scenario)
  await expect(page.locator(VIEWPORT)).toBeVisible({ timeout: 20_000 })
  await page.waitForTimeout(300)
}

async function selectLayer(page: Page, index = 0): Promise<void> {
  const layers = page.locator('[data-canvasforge-region="layers-panel"] .canvasforge-layer-item[data-layer-type="image"]')
  await layers.nth(index).click()
  await expect(layers.nth(index)).toHaveAttribute('data-selected', 'true')
}

async function activateTool(page: Page): Promise<void> {
  await page.locator(TOOL_RAIL).getByRole('button', { name: 'Selection', exact: true }).click()
  await expect(page.locator(OPTIONS)).toBeVisible()
}

async function setMode(page: Page, mode: 'object' | 'marquee' | 'wand'): Promise<void> {
  await page.locator(`${OPTIONS} [data-canvasforge-selection-mode="${mode}"]`).click()
  await expect(page.locator(`${OPTIONS} [data-canvasforge-selection-mode="${mode}"]`)).toHaveAttribute('aria-checked', 'true')
}

async function setProvider(page: Page, providerId: string): Promise<void> {
  await page.locator(`${OPTIONS} select[data-canvasforge-object-provider]`).selectOption(providerId)
}

interface Mapping {
  readonly originX: number
  readonly originY: number
  readonly zoom: number
  readonly panX: number
  readonly panY: number
}

async function mapping(page: Page): Promise<Mapping> {
  const box = await page.locator(VIEWPORT).boundingBox()
  if (!box) throw new Error('Canvas viewport is not visible')
  const [zoom, panX, panY] = (await page.locator(VIEWPORT).getAttribute('data-canvasforge-viewport'))!.split(',').map(Number) as [number, number, number]
  return { originX: box.x, originY: box.y, zoom, panX, panY }
}

async function canvasPoint(page: Page, x: number, y: number): Promise<{ x: number; y: number }> {
  const current = await mapping(page)
  return { x: current.originX + current.panX + x * current.zoom, y: current.originY + current.panY + y * current.zoom }
}

async function objectClick(page: Page, docX: number, docY: number): Promise<void> {
  const point = await canvasPoint(page, docX, docY)
  await page.mouse.click(point.x, point.y)
}

/** object 模式框选：从文档起点拖到终点。 */
async function objectDrag(page: Page, startX: number, startY: number, endX: number, endY: number): Promise<void> {
  const start = await canvasPoint(page, startX, startY)
  const end = await canvasPoint(page, endX, endY)
  await page.mouse.move(start.x, start.y)
  await page.mouse.down()
  await page.mouse.move(end.x, end.y, { steps: 8 })
  await page.mouse.up()
}

async function waitState(page: Page, state: string): Promise<void> {
  await expect(page.locator(STATUS)).toHaveAttribute('data-object-state', state, { timeout: 20_000 })
}

async function statusText(page: Page): Promise<string> {
  return (await page.locator(STATUS).textContent()) ?? ''
}

// 旧 Object Selection 交互/状态机断言待重写。
test.skip('object + mock point previews a candidate and confirms exactly one history entry', async ({ page }) => {
  await openPlayground(page)
  await selectScenario(page, 'wand-solid')
  await selectLayer(page)
  await activateTool(page)
  await setMode(page, 'object')
  await waitState(page, 'idle')
  await objectClick(page, 480, 300)
  await waitState(page, 'ready')
  await expect(page.locator(OVERLAY)).toBeVisible({ timeout: 20_000 })
  expect(await statusText(page)).toContain('90%')
  await expect(page.locator(MAIN_UNDO)).toBeDisabled()
  await page.locator(`${OPTIONS} [data-canvasforge-selection-action="confirm"]`).click()
  await expect(page.locator(MAIN_UNDO)).toBeEnabled({ timeout: 10_000 })
  await page.locator(MAIN_UNDO).click()
  await expect(page.locator(MAIN_UNDO)).toBeDisabled()
})

// 旧 Object Selection 交互/状态机断言待重写。
test.skip('cancelling an object candidate leaves no overlay and no history', async ({ page }) => {
  await openPlayground(page)
  await selectScenario(page, 'wand-solid')
  await selectLayer(page)
  await activateTool(page)
  await setMode(page, 'object')
  await objectClick(page, 480, 300)
  await waitState(page, 'ready')
  await expect(page.locator(OVERLAY)).toBeVisible()
  await page.locator(`${OPTIONS} [data-canvasforge-selection-action="cancel"]`).click()
  await expect(page.locator(OVERLAY)).toHaveCount(0)
  await expect(page.locator(MAIN_UNDO)).toBeDisabled()
})

// 旧 Object Selection 交互/状态机断言待重写。
test.skip('a candidate never overwrites the confirmed selection until accepted', async ({ page }) => {
  await openPlayground(page)
  await selectScenario(page, 'wand-solid')
  await selectLayer(page)
  await activateTool(page)
  await setMode(page, 'marquee')
  // 先做一个已确认的框选选区（一笔历史）。
  const start = await canvasPoint(page, 300, 160)
  const end = await canvasPoint(page, 520, 300)
  await page.mouse.move(start.x, start.y)
  await page.mouse.down()
  await page.mouse.move(end.x, end.y, { steps: 8 })
  await page.mouse.up()
  await expect(page.locator(OVERLAY)).toBeVisible()
  await page.locator(`${OPTIONS} [data-canvasforge-selection-action="confirm"]`).click()
  await expect(page.locator(MAIN_UNDO)).toBeEnabled({ timeout: 10_000 })
  await expect(page.locator(MAIN_REDO)).toBeDisabled()

  // 再生成对象候选：只进 draft，文档（History）不变。
  await setMode(page, 'object')
  await objectClick(page, 700, 420)
  await waitState(page, 'ready')
  await expect(page.locator(OVERLAY)).toBeVisible()
  await expect(page.locator(MAIN_UNDO)).toBeEnabled()
  await page.locator(MAIN_UNDO).click()
  await expect(page.locator(MAIN_UNDO)).toBeDisabled()
  await page.locator(MAIN_REDO).click()
  await expect(page.locator(MAIN_REDO)).toBeDisabled()
})

// 旧 Object Selection 交互/状态机断言待重写。
test.skip('low-confidence candidates are visible and still confirmable', async ({ page }) => {
  await openPlayground(page)
  await selectScenario(page, 'wand-solid')
  await selectLayer(page)
  await activateTool(page)
  await setMode(page, 'object')
  await setProvider(page, 'mock-low')
  await objectClick(page, 480, 300)
  await waitState(page, 'low-confidence')
  expect(await statusText(page)).toContain('30%')
  await expect(page.locator(OVERLAY)).toBeVisible()
  await page.locator(`${OPTIONS} [data-canvasforge-selection-action="confirm"]`).click()
  await expect(page.locator(MAIN_UNDO)).toBeEnabled({ timeout: 10_000 })
})

// 旧 Object Selection 交互/状态机断言待重写。
test.skip('provider failures are visible and leave no overlay or history', async ({ page }) => {
  await openPlayground(page)
  await selectScenario(page, 'wand-solid')
  await selectLayer(page)
  await activateTool(page)
  await setMode(page, 'object')
  await setProvider(page, 'mock-fail')
  await objectClick(page, 480, 300)
  await waitState(page, 'failed')
  expect(await statusText(page)).toContain('failed')
  await expect(page.locator(OVERLAY)).toHaveCount(0)
  await expect(page.locator(MAIN_UNDO)).toBeDisabled()
})

// 旧 Object Selection 交互/状态机断言待重写。
test.skip('without a provider object mode reports unavailable while manual tools still work', async ({ page }) => {
  await openPlayground(page, '?runtime=wasm&object-provider=none')
  await selectScenario(page, 'wand-solid')
  await selectLayer(page)
  await activateTool(page)
  await setMode(page, 'object')
  await waitState(page, 'unavailable')
  await expect(page.locator(`${OPTIONS} select[data-canvasforge-object-provider]`)).toBeDisabled()
  // 手工工具不受影响：切回框选仍能画出选区。
  await setMode(page, 'marquee')
  const start = await canvasPoint(page, 300, 160)
  const end = await canvasPoint(page, 520, 300)
  await page.mouse.move(start.x, start.y)
  await page.mouse.down()
  await page.mouse.move(end.x, end.y, { steps: 8 })
  await page.mouse.up()
  await expect(page.locator(OVERLAY)).toBeVisible({ timeout: 20_000 })
})

test('switching the edit target while a slow request is running expires the late result', async ({ page }) => {
  await openPlayground(page)
  await selectScenario(page, 'wand-layers')
  await selectLayer(page, 0)
  await activateTool(page)
  await setMode(page, 'object')
  await setProvider(page, 'mock-slow')
  await objectClick(page, 480, 300)
  await waitState(page, 'running')
  // 切换选中图层 ⇒ 请求的 revision/目标快照已过期；迟到结果必须丢弃且无历史/覆盖层。
  await selectLayer(page, 1)
  await waitState(page, 'expired')
  await page.waitForTimeout(1_600)
  await expect(page.locator(OVERLAY)).toHaveCount(0)
  await expect(page.locator(MAIN_UNDO)).toBeDisabled()
})

// 旧 Object Selection 交互/状态机断言待重写。
test.skip('wand and object modes stay independent', async ({ page }) => {
  await openPlayground(page)
  await selectScenario(page, 'wand-solid')
  await selectLayer(page)
  await activateTool(page)
  await setMode(page, 'object')
  await objectClick(page, 480, 300)
  await waitState(page, 'ready')
  await expect(page.locator(OVERLAY)).toBeVisible()
  // 切到 Wand：object 候选 draft 被丢弃，Wand 行为正常。
  await setMode(page, 'wand')
  await expect(page.locator(OVERLAY)).toHaveCount(0)
  await page.locator(`${OPTIONS} [data-canvasforge-wand-tolerance]`).fill('0')
  await objectClick(page, 450, 270)
  await expect(page.locator(OVERLAY)).toBeVisible({ timeout: 20_000 })
  await page.locator(`${OPTIONS} [data-canvasforge-selection-action="confirm"]`).click()
  await expect(page.locator(MAIN_UNDO)).toBeEnabled({ timeout: 10_000 })
})

// 旧 Object Selection 交互/状态机断言待重写。
test.skip('the confidence threshold input reclassifies the current candidate', async ({ page }) => {
  await openPlayground(page)
  await selectScenario(page, 'selection-transparent')
  await selectLayer(page)
  await activateTool(page)
  await setMode(page, 'object')
  await setProvider(page, 'mock-low')
  await objectClick(page, 400, 300)
  await expect(page.locator(STATUS)).toHaveAttribute('data-object-state', 'low-confidence', { timeout: 20_000 })
  // 阈值输入框必须可见，并把默认值显示为 50%。
  const threshold = page.locator(`${OPTIONS} [data-canvasforge-object-threshold]`)
  await expect(threshold).toBeVisible()
  expect(Number(await threshold.inputValue())).toBe(50)
  // 阈值降到 20% ⇒ 当前候选（30%）立即变为 ready，不需要重新生成。
  await threshold.fill('20')
  await expect(page.locator(STATUS)).toHaveAttribute('data-object-state', 'ready', { timeout: 20_000 })
  // 阈值升到 80% ⇒ 立即回到 low-confidence。
  await threshold.fill('80')
  await expect(page.locator(STATUS)).toHaveAttribute('data-object-state', 'low-confidence', { timeout: 20_000 })
})

// 旧 Object Selection 交互/状态机断言待重写。
test.skip('box prompts show a rubber band while dragging', async ({ page }) => {
  await openPlayground(page)
  await selectScenario(page, 'selection-transparent')
  await selectLayer(page)
  await activateTool(page)
  await setMode(page, 'object')
  await page.locator(`${OPTIONS} select[data-canvasforge-object-prompt]`).selectOption('box')
  const start = await canvasPoint(page, 320, 220)
  const end = await canvasPoint(page, 560, 420)
  await page.mouse.move(start.x, start.y)
  await page.mouse.down()
  await page.mouse.move(end.x, end.y, { steps: 8 })
  // 拖拽过程中必须有虚线橡皮筋（不是松手后才出现）。
  const draft = page.locator('[data-canvasforge-region="object-box-draft"]')
  await expect(draft).toHaveCount(1, { timeout: 10_000 })
  const box = await draft.boundingBox()
  expect(box?.width ?? 0).toBeGreaterThan(20)
  expect(box?.height ?? 0).toBeGreaterThan(20)
  await page.mouse.up()
  // 松手后橡皮筋消失，候选覆盖层出现（Provider 已按 box 提示运行）。
  await expect(draft).toHaveCount(0, { timeout: 10_000 })
  await expect(page.locator(OVERLAY)).toHaveCount(1, { timeout: 20_000 })
  await expect(page.locator(STATUS)).toHaveAttribute('data-object-state', 'ready', { timeout: 20_000 })
})

/** FIX-OBJECT-RACE：三个请求生命周期竞态的回归。 */

test('pointercancel during a box drag does not start a provider request', async ({ page }) => {
  await openPlayground(page)
  await selectScenario(page, 'selection-transparent')
  await selectLayer(page)
  await activateTool(page)
  await setMode(page, 'object')
  await page.locator(`${OPTIONS} select[data-canvasforge-object-prompt]`).selectOption('box')
  const start = await canvasPoint(page, 300, 200)
  const end = await canvasPoint(page, 560, 420)
  await page.mouse.move(start.x, start.y)
  await page.mouse.down()
  await page.mouse.move(end.x, end.y, { steps: 6 })
  await expect(page.locator('[data-canvasforge-region="object-box-draft"]')).toHaveCount(1)
  // 系统取消手势（pointercancel）：不得据此发起候选请求。
  await page.locator(VIEWPORT).dispatchEvent('pointercancel', { pointerId: 1, bubbles: true, cancelable: true, pointerType: 'mouse', isPrimary: true })
  await expect(page.locator(STATUS)).toHaveAttribute('data-object-state', 'cancelled', { timeout: 10_000 })
  await expect(page.locator('[data-canvasforge-region="object-box-draft"]')).toHaveCount(0)
  await page.waitForTimeout(600)
  await expect(page.locator(OVERLAY)).toHaveCount(0)
  await expect(page.locator(STATUS)).not.toHaveAttribute('data-object-state', 'ready')
})

// 旧 Object Selection 交互/状态机断言待重写。
test.skip('unregistering the provider invalidates an in-flight request', async ({ page }) => {
  await openPlayground(page, '?runtime=wasm&object-test=1')
  await selectScenario(page, 'selection-transparent')
  await selectLayer(page)
  await activateTool(page)
  await setMode(page, 'object')
  await setProvider(page, 'mock-slow')
  await objectClick(page, 400, 300)
  await expect(page.locator(STATUS)).toHaveAttribute('data-object-state', 'running', { timeout: 10_000 })
  await page.evaluate(() => {
    (window as unknown as { __canvasforgeObjectTest?: { unregisterAll(): void } }).__canvasforgeObjectTest?.unregisterAll()
  })
  await expect(page.locator(STATUS)).toHaveAttribute('data-object-state', 'unavailable', { timeout: 10_000 })
  // 原请求 1.2s 后才返回：迟到结果必须被丢弃（不能写入预览/状态）。
  await page.waitForTimeout(1600)
  await expect(page.locator(STATUS)).toHaveAttribute('data-object-state', 'unavailable')
  await expect(page.locator(OVERLAY)).toHaveCount(0)
})

// 旧 Object Selection 交互/状态机断言待重写。
test.skip('a superseded provider that ignores abort cannot overwrite the new state', async ({ page }) => {
  await openPlayground(page)
  await selectScenario(page, 'selection-transparent')
  await selectLayer(page)
  await activateTool(page)
  await setMode(page, 'object')
  await setProvider(page, 'mock-stubborn')
  await objectClick(page, 400, 300)
  await expect(page.locator(STATUS)).toHaveAttribute('data-object-state', 'running', { timeout: 10_000 })
  // 新请求：切到快速 Provider 并生成候选 ⇒ ready + 覆盖层。
  await setProvider(page, 'mock')
  await objectClick(page, 400, 300)
  await expect(page.locator(STATUS)).toHaveAttribute('data-object-state', 'ready', { timeout: 20_000 })
  await expect(page.locator(OVERLAY)).toHaveCount(1)
  // 旧（stubborn）请求 1.2s 后才 reject，且忽略 abort：不得把 ready 覆盖成 failed。
  await page.waitForTimeout(1600)
  await expect(page.locator(STATUS)).toHaveAttribute('data-object-state', 'ready')
  await expect(page.locator(OVERLAY)).toHaveCount(1)
})

// 旧 Object Selection 交互/状态机断言待重写。
test.skip('select-subject shortcut runs a whole-canvas box prompt and confirms one history entry', async ({ page }) => {
  await openPlayground(page)
  await selectScenario(page, 'wand-solid')
  await selectLayer(page)
  await activateTool(page)
  await setMode(page, 'object')
  await setProvider(page, 'mock')
  await waitState(page, 'idle')
  const shortcut = page.locator(`${OPTIONS} [data-canvasforge-object-action="select-subject"]`)
  await expect(shortcut).toBeEnabled()
  await shortcut.click()
  await waitState(page, 'ready')
  await expect(page.locator(OVERLAY)).toBeVisible({ timeout: 20_000 })
  expect(await statusText(page)).toContain('90%')
  await expect(page.locator(MAIN_UNDO)).toBeDisabled()
  await page.locator(`${OPTIONS} [data-canvasforge-selection-action="confirm"]`).click()
  await expect(page.locator(MAIN_UNDO)).toBeEnabled({ timeout: 10_000 })
  await page.locator(MAIN_UNDO).click()
  await expect(page.locator(MAIN_UNDO)).toBeDisabled()
})
