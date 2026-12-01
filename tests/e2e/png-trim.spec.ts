import { expect, test, type Page } from '@playwright/test'

test.use({ locale: 'en-US' })

/** E5-PNGTRIM-01：图像图层按 Alpha 透明边界 Trim（Rust bounds + 坐标映射 + 一笔 History）。 */

const VIEWPORT = '[data-canvasforge-region="canvas-viewport"]'
const LAYERS = '[data-canvasforge-region="layers-panel"]'
const MENU_ITEM = '[data-canvasforge-layer-action="trim-transparent"]'
const NOTICE = '[data-canvasforge-layer-trim-notice]'
const UNDO = 'xpath=//*[@data-canvasforge-region="context-options"]//*[@data-canvasforge-action="undo"]'
const REDO = 'xpath=//*[@data-canvasforge-region="context-options"]//*[@data-canvasforge-action="redo"]'

interface Mapping { originX: number; originY: number; zoom: number; panX: number; panY: number }

async function openPlayground(page: Page, query = '/?runtime=wasm', waitForProcessor = true): Promise<void> {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(query)
  await expect(page.locator('.canvasforge-playground-shell')).toBeVisible({ timeout: 20_000 })
  await expect(page.locator(VIEWPORT)).toBeVisible()
  if (waitForProcessor) await expect(page.locator('[data-canvasforge-action="export-png"]')).toBeEnabled({ timeout: 30_000 })
}

async function selectScenario(page: Page, scenario: string): Promise<void> {
  await page.getByLabel('Scenario').selectOption(scenario)
  await expect(page.locator('[data-canvasforge-region="layers-panel"] .canvasforge-layer-item')).toHaveCount(1, { timeout: 20_000 })
}

async function selectLayer(page: Page): Promise<void> {
  await page.locator(`${LAYERS} .canvasforge-layer-item`).first().click()
}

async function mapping(page: Page): Promise<Mapping> {
  const box = await page.locator(VIEWPORT).boundingBox()
  if (!box) throw new Error('viewport not visible')
  const [zoom, panX, panY] = (await page.locator(VIEWPORT).getAttribute('data-canvasforge-viewport'))!.split(',').map(Number) as [number, number, number]
  return { originX: box.x, originY: box.y, zoom, panX, panY }
}

async function screenPixel(page: Page, docX: number, docY: number): Promise<number[]> {
  const current = await mapping(page)
  const x = Math.round(current.originX + current.panX + docX * current.zoom)
  const y = Math.round(current.originY + current.panY + docY * current.zoom)
  const shot = await page.screenshot({ clip: { x: x - 1, y: y - 1, width: 3, height: 3 } })
  return page.evaluate(async (base64) => {
    const binary = atob(base64)
    const data = new Uint8Array(binary.length)
    for (let index = 0; index < binary.length; index += 1) data[index] = binary.charCodeAt(index)
    const bitmap = await createImageBitmap(new Blob([data], { type: 'image/png' }))
    const canvas = document.createElement('canvas')
    canvas.width = bitmap.width
    canvas.height = bitmap.height
    const context = canvas.getContext('2d')!
    context.drawImage(bitmap, 0, 0)
    return [...context.getImageData(1, 1, 1, 1).data]
  }, shot.toString('base64'))
}

async function waitForTrimContent(page: Page): Promise<void> {
  // 场景切换/引擎首帧晚于图层属性：等到内容图形真正画出再采样/操作。
  await expect.poll(async () => (await screenPixel(page, 250, 185))[1], { timeout: 15_000 }).toBeGreaterThan(150)
}

async function layerField(page: Page, label: 'X' | 'Y' | 'Width' | 'Height'): Promise<number> {
  return Number(await page.locator('[data-canvasforge-region="properties-panel"]').getByLabel(label, { exact: true }).inputValue())
}

async function openTrimMenu(page: Page): Promise<void> {
  await page.locator(`${LAYERS} .canvasforge-layer-item`).first().click({ button: 'right' })
  await expect(page.locator(MENU_ITEM)).toBeVisible()
}

async function trim(page: Page): Promise<void> {
  await openTrimMenu(page)
  await page.locator(MENU_ITEM).click()
}

function differs(a: number[], b: number[]): boolean {
  return Math.abs((a[0] ?? 0) - (b[0] ?? 0)) > 2
    || Math.abs((a[1] ?? 0) - (b[1] ?? 0)) > 2
    || Math.abs((a[2] ?? 0) - (b[2] ?? 0)) > 2
}

test('trim transparent border updates size/position, preserves pixels, one history + undo/redo', async ({ page }) => {
  await openPlayground(page)
  await selectScenario(page, 'trim-alpha-border')
  await selectLayer(page)
  await expect.poll(async () => layerField(page, 'Width')).toBe(120)
  await waitForTrimContent(page)
  const contentBefore = await screenPixel(page, 250, 185)
  const borderBefore = await screenPixel(page, 210, 230)
  expect(contentBefore[1]).toBeGreaterThan(150)
  expect(borderBefore[0]).toBeGreaterThan(230)
  await expect(page.locator(UNDO)).toBeDisabled()

  await trim(page)
  await expect(page.locator(NOTICE)).toHaveAttribute('data-canvasforge-layer-trim-notice', 'ok', { timeout: 30_000 })
  await expect.poll(async () => layerField(page, 'Width')).toBe(60)
  expect(await layerField(page, 'Height')).toBe(40)
  expect(await layerField(page, 'X')).toBe(220)
  expect(await layerField(page, 'Y')).toBe(165)
  const contentAfter = await screenPixel(page, 250, 185)
  const borderAfter = await screenPixel(page, 210, 230)
  // 视觉不变：内容点与透明边点 trim 前后一致（±2）。
  expect(differs(contentAfter, contentBefore)).toBe(false)
  expect(differs(borderAfter, borderBefore)).toBe(false)
  // 恰好一笔历史：Undo 一次回原尺寸/位置，Redo 再裁。
  await expect(page.locator(UNDO)).toBeEnabled()
  await page.locator(UNDO).click()
  await expect.poll(async () => layerField(page, 'Width')).toBe(120)
  expect(await layerField(page, 'Height')).toBe(100)
  expect(await layerField(page, 'X')).toBe(200)
  expect(await page.locator(UNDO)).toBeDisabled()
  await page.locator(REDO).click()
  await expect.poll(async () => layerField(page, 'Width')).toBe(60)
})

test('trim is idempotent: second trim is in-place and adds no history', async ({ page }) => {
  await openPlayground(page)
  await selectScenario(page, 'trim-alpha-border')
  await selectLayer(page)
  await waitForTrimContent(page)
  await trim(page)
  await expect.poll(async () => layerField(page, 'Width')).toBe(60)
  await expect(page.locator(UNDO)).toBeEnabled()

  await openTrimMenu(page)
  await expect(page.locator(MENU_ITEM)).toBeEnabled()
  await page.locator(MENU_ITEM).click()
  await expect(page.locator(NOTICE)).toHaveAttribute('data-canvasforge-layer-trim-notice', 'info', { timeout: 30_000 })
  expect(await layerField(page, 'Width')).toBe(60)
  expect(await layerField(page, 'Height')).toBe(40)
  // 第二次不写历史：Undo 一次直接回到原始 120×100。
  await page.locator(UNDO).click()
  await expect.poll(async () => layerField(page, 'Width')).toBe(120)
})

test('masked image layers disable trim with a reason', async ({ page }) => {
  await openPlayground(page)
  await expect(page.locator(`${LAYERS} .canvasforge-layer-item`).first()).toBeVisible()
  const names = await page.locator(`${LAYERS} .canvasforge-layer-name`).allTextContents()
  expect(names.length).toBeGreaterThan(0)
  await page.locator(`${LAYERS} .canvasforge-layer-item`).first().click({ button: 'right' })
  const item = page.locator(MENU_ITEM)
  await expect(item).toBeVisible()
  await expect(item).toBeDisabled()
  await expect(item).toHaveAttribute('title', /mask/i)
})

test('without Rust/WASM trim is disabled with a codec hint', async ({ page }) => {
  await openPlayground(page, '/', false)
  await selectScenario(page, 'trim-alpha-border')
  await page.locator(`${LAYERS} .canvasforge-layer-item`).first().click({ button: 'right' })
  const item = page.locator(MENU_ITEM)
  await expect(item).toBeVisible()
  await expect(item).toBeDisabled()
  await expect(item).toHaveAttribute('title', /not supported/i)
})
