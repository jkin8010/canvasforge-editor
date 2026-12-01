import { expect, test, type Page } from '@playwright/test'

/** CUT-07-FILL-01：前景/背景填充（选区蒙版纯色图层 / 一笔历史）。 */

const VIEWPORT = '[data-canvasforge-region="canvas-viewport"]'
const TOOL_RAIL = '[data-canvasforge-region="tool-rail"]'
const SELECTION_OPTIONS = '[data-canvasforge-region="selection-options"]'
const LAYERS = '[data-canvasforge-region="layers-panel"]'
const ANTS = '[data-canvasforge-region="selection-ants"]'
const FILL_FOREGROUND = '[data-canvasforge-fill-action="foreground"]'
const FILL_BACKGROUND = '[data-canvasforge-fill-action="background"]'
const FOREGROUND_COLOR = '[data-canvasforge-fill-color="foreground"]'
const BACKGROUND_COLOR = '[data-canvasforge-fill-color="background"]'
const MAIN_UNDO = 'xpath=//*[@data-canvasforge-region="context-options"][not(ancestor::*[@data-canvasforge-region="mask-editor-modal"])]//*[@data-canvasforge-action="undo"]'
const MAIN_REDO = 'xpath=//*[@data-canvasforge-region="context-options"][not(ancestor::*[@data-canvasforge-region="mask-editor-modal"])]//*[@data-canvasforge-action="redo"]'

interface Mapping { originX: number; originY: number; zoom: number; panX: number; panY: number }

async function openPlayground(page: Page, query = '/?runtime=wasm'): Promise<void> {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(query)
  await expect(page.locator(VIEWPORT)).toBeVisible({ timeout: 20_000 })
  // 填充参数现在只在油漆桶工具激活时出现，且默认来源是「形状」。
  // 这一组用例验证的是位图填充（前景/背景），所以先切到工具再选前景来源。
  await page.locator(TOOL_RAIL).getByRole('button', { name: 'Paint bucket' }).click()
  await page.locator('[data-canvasforge-fill-source="foreground"]').click()
  // 等首帧渲染（填充图层创建后需要一次 render 才可采样）。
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

/** 真实合成像素（截图采样；包含引擎图层与覆盖层）。 */
async function screenPixel(page: Page, docX: number, docY: number): Promise<number[]> {
  const point = toScreen(await mapping(page), docX, docY)
  const shot = await page.screenshot({ clip: { x: Math.round(point.x) - 1, y: Math.round(point.y) - 1, width: 3, height: 3 } })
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

async function selectImageLayer(page: Page): Promise<void> {
  const row = page.locator(`${LAYERS} .canvasforge-layer-item[data-layer-type="image"]`).first()
  await expect(row).toBeVisible({ timeout: 20_000 })
  await row.click()
}

async function confirmRectangleSelection(
  page: Page,
  area: { x0: number; y0: number; x1: number; y1: number } = { x0: 200, y0: 150, x1: 600, y1: 450 },
): Promise<void> {
  await page.locator(TOOL_RAIL).getByRole('button', { name: 'Selection', exact: true }).click()
  await expect(page.locator(SELECTION_OPTIONS)).toBeVisible()
  await page.locator(`${SELECTION_OPTIONS} [data-canvasforge-marquee-shape="rectangle"]`).click()
  const from = toScreen(await mapping(page), area.x0, area.y0)
  const to = toScreen(await mapping(page), area.x1, area.y1)
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2)
  for (let step = 1; step <= 6; step += 1) {
    await page.mouse.move(from.x + ((to.x - from.x) * step) / 6, from.y + ((to.y - from.y) * step) / 6)
  }
  await page.mouse.up()
  await expect(page.locator(ANTS)).toBeVisible({ timeout: 20_000 })
}

async function setColor(page: Page, selector: string, value: string): Promise<void> {
  await page.locator(selector).evaluate((element, next) => {
    const input = element as HTMLInputElement
    // React 追踪 input.value 的原生 setter；直接赋值不会触发 onChange。
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
    setter?.call(input, next)
    input.dispatchEvent(new Event('input', { bubbles: true }))
    input.dispatchEvent(new Event('change', { bubbles: true }))
  }, value)
}

async function layerNames(page: Page): Promise<string[]> {
  return page.locator(`${LAYERS} .canvasforge-layer-name`).allTextContents()
}

test('selection fill is masked, one history entry, undo/redo and ants preserved', async ({ page }) => {
  await openPlayground(page)
  await selectImageLayer(page)
  const outsideBefore = await screenPixel(page, 100, 100)
  const insideBefore = await screenPixel(page, 400, 300)
  await confirmRectangleSelection(page)
  await expect(page.locator(MAIN_UNDO)).toBeDisabled()
  const layersBefore = await layerNames(page)
  await page.locator(TOOL_RAIL).getByRole('button', { name: 'Paint bucket' }).click()
  await setColor(page, FOREGROUND_COLOR, '#ff0000')
  await page.locator(FILL_FOREGROUND).click()
  await expect.poll(async () => (await layerNames(page)).length, { timeout: 20_000 }).toBe(layersBefore.length + 1)
  expect((await layerNames(page)).at(-1)).toContain('Fill foreground')
  await expect.poll(async () => (await screenPixel(page, 400, 300))[1], { timeout: 15_000, message: '填充图层必须完成异步加载并渲染' }).toBeLessThan(60)
  const inside = await screenPixel(page, 400, 300)
  expect(inside[0]).toBeGreaterThan(200)
  expect(inside[1]).toBeLessThan(60)
  expect(inside[2]).toBeLessThan(60)
  const outside = await screenPixel(page, 100, 100)
  for (let channel = 0; channel < 3; channel += 1) {
    expect(Math.abs((outside[channel] ?? 0) - (outsideBefore[channel] ?? 0))).toBeLessThanOrEqual(4)
  }
  // 选区不被填充改变（ants 仍在，且可继续操作）。
  await expect(page.locator(ANTS)).toBeVisible()
  // 恰好一笔：Undo 一次移除填充图层与像素，选区 ants 仍在；Redo 恢复。
  await page.locator(MAIN_UNDO).click()
  await page.waitForTimeout(250)
  expect((await layerNames(page)).length).toBe(layersBefore.length)
  await expect(page.locator(ANTS)).toBeVisible()
  await page.waitForTimeout(250)
  const undoneInside = await screenPixel(page, 400, 300)
  for (let channel = 0; channel < 3; channel += 1) {
    expect(Math.abs((undoneInside[channel] ?? 0) - (insideBefore[channel] ?? 0))).toBeLessThanOrEqual(4)
  }
  await page.locator(MAIN_REDO).click()
  await page.waitForTimeout(250)
  expect((await layerNames(page)).length).toBe(layersBefore.length + 1)
  await page.waitForTimeout(250)
  const redoneInside = await screenPixel(page, 400, 300)
  expect(redoneInside[0]).toBeGreaterThan(200)
})

test('whole-canvas foreground fill and background fill stacking', async ({ page }) => {
  await openPlayground(page)
  const cornerBefore = await screenPixel(page, 8, 8)
  const subjectBefore = await screenPixel(page, 640, 360)
  await setColor(page, FOREGROUND_COLOR, '#ff0000')
  await page.locator(FILL_FOREGROUND).click()
  await expect.poll(async () => (await layerNames(page)).some((name) => name.includes('Fill foreground')), { timeout: 20_000 }).toBe(true)
  await expect.poll(async () => (await screenPixel(page, 8, 8))[1], { timeout: 15_000 }).toBeLessThan(60)
  const corner = await screenPixel(page, 8, 8)
  expect(corner[0]).toBeGreaterThan(200)
  expect(corner[1]).toBeLessThan(60)
  expect(corner[2]).toBeLessThan(60)
  expect(cornerBefore[1]).toBeGreaterThan(200)

  await expect(page.locator(MAIN_UNDO)).toBeEnabled()
  await page.locator(MAIN_UNDO).click()
  await page.waitForTimeout(400)
  await expect.poll(async () => (await layerNames(page)).some((name) => name.includes('Fill foreground')), { timeout: 10_000, message: 'Undo 一次必须移除前景填充图层' }).toBe(false)
  await setColor(page, BACKGROUND_COLOR, '#00ff00')
  await page.locator(FILL_BACKGROUND).click()
  await expect.poll(async () => (await layerNames(page)).some((name) => name.includes('Fill background')), { timeout: 20_000 }).toBe(true)
  await page.waitForTimeout(300)
  const rows = page.locator(`${LAYERS} .canvasforge-layer-item`)
  // 图层面板按 rootLayerIds 顺序（第一行 = 最底层）；背景填充 unshift 到最前 ⇒ 第一行。
  expect(await rows.first().innerText()).toContain('Fill background')
  const cornerGreen = await screenPixel(page, 8, 8)
  expect(cornerGreen[1]).toBeGreaterThan(150)
  expect(cornerGreen[0]).toBeLessThan(80)
  // 背景填充在主体之下：主体像素保持填充前颜色。
  const subject = await screenPixel(page, 640, 360)
  for (let channel = 0; channel < 3; channel += 1) {
    expect(Math.abs((subject[channel] ?? 0) - (subjectBefore[channel] ?? 0))).toBeLessThanOrEqual(6)
  }
})

test('fill works without the Rust/WASM processor (pure document patches)', async ({ page }) => {
  await openPlayground(page, '/')
  await expect(page.locator(FILL_FOREGROUND)).toBeEnabled()
  await setColor(page, FOREGROUND_COLOR, '#ff0000')
  await page.locator(FILL_FOREGROUND).click()
  await expect.poll(async () => (await layerNames(page)).some((name) => name.includes('Fill foreground')), { timeout: 20_000 }).toBe(true)
})

test('a cancelled selection does not mask a later fill', async ({ page }) => {
  await openPlayground(page)
  await selectImageLayer(page)
  await confirmRectangleSelection(page)
  // 取消**已确认**选区：聚焦画布后 Ctrl+D（与 CUT-06 的 deselect 同口径），而不是取消 draft。
  await page.locator(VIEWPORT).click({ position: { x: 8, y: 8 } })
  await page.keyboard.press('Control+d')
  await expect(page.locator(ANTS)).toHaveCount(0, { timeout: 10_000 })
  await page.locator(TOOL_RAIL).getByRole('button', { name: 'Paint bucket' }).click()
  await setColor(page, FOREGROUND_COLOR, '#ff0000')
  await page.locator(FILL_FOREGROUND).click()
  await expect.poll(async () => (await layerNames(page)).some((name) => name.includes('Fill foreground')), { timeout: 20_000 }).toBe(true)
  // 无活动选区 ⇒ 整幅填充：取远离原选区的角落也应变红。
  await expect.poll(async () => (await screenPixel(page, 8, 8))[1], { timeout: 15_000 }).toBeLessThan(60)
  const corner = await screenPixel(page, 8, 8)
  expect(corner[0]).toBeGreaterThan(200)
  // 之前选区内部同样变红（填充不是只落在旧选区）。
  const formerSelection = await screenPixel(page, 400, 300)
  expect(formerSelection[1]).toBeLessThan(60)
})

test('an existing fill keeps its selection snapshot when a new selection is confirmed', async ({ page }) => {
  await openPlayground(page)
  await selectImageLayer(page)
  await confirmRectangleSelection(page)
  await page.locator(TOOL_RAIL).getByRole('button', { name: 'Paint bucket' }).click()
  await setColor(page, FOREGROUND_COLOR, '#ff0000')
  await page.locator(FILL_FOREGROUND).click()
  await expect.poll(async () => (await screenPixel(page, 400, 300))[1], { timeout: 20_000 }).toBeLessThan(60)
  const redBefore = await screenPixel(page, 400, 300)
  expect(redBefore[0]).toBeGreaterThan(200)
  // 确认另一个选区 B：填充层必须继续使用 A 的快照蒙版，不能在 B 里冒出红色。
  await confirmRectangleSelection(page, { x0: 700, y0: 150, x1: 1100, y1: 450 })
  await page.waitForTimeout(600)
  const insideA = await screenPixel(page, 400, 300)
  expect(insideA[0]).toBeGreaterThan(200)
  expect(insideA[1]).toBeLessThan(60)
  // B 区域原本没有填充（该像素仍为主体/背景，不是红色）。
  const insideB = await screenPixel(page, 900, 300)
  expect(insideB[1]).toBeGreaterThan(60)
})

test('composite selections produced by layer boolean operations can be filled', async ({ page }) => {
  await openPlayground(page)
  await selectImageLayer(page)
  const imageRow = page.locator(`${LAYERS} .canvasforge-layer-item[data-layer-type="image"]`).first()
  // 图层右键：先创建 raster 选区，再执行 "Add to selection" ⇒ pixelSelection 变成 composite 定义。
  await imageRow.click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Create test selection only' }).click()
  await page.waitForTimeout(400)
  await imageRow.click({ button: 'right' })
  const addToSelection = page.getByRole('menuitem', { name: 'Add to selection' })
  await expect(addToSelection).toBeEnabled({ timeout: 10_000 })
  await addToSelection.click()
  await page.waitForTimeout(400)
  await setColor(page, FOREGROUND_COLOR, '#ff0000')
  await page.locator(FILL_FOREGROUND).click()
  // 组合选区必须被物化成功：不出现 no-selection-asset，且填充图层被创建。
  await expect(page.locator('[data-canvasforge-fill-error]')).toHaveCount(0)
  await expect.poll(async () => (await layerNames(page)).some((name) => name.includes('Fill foreground')), { timeout: 20_000 }).toBe(true)
  // 画布上至少有一个红色像素（填充层生效；组合选区覆盖到的区域）。
  const countRedSamples = async (): Promise<number> => page.evaluate(() => {
    const viewport = document.querySelector('[data-canvasforge-region="canvas-viewport"]')
    if (!viewport) return 0
    const [zoom, panX, panY] = (viewport.getAttribute('data-canvasforge-viewport') ?? '1,0,0').split(',').map(Number) as [number, number, number]
    const viewportRect = viewport.getBoundingClientRect()
    const canvases = [...viewport.querySelectorAll('canvas')]
    let count = 0
    for (const canvas of canvases) {
      const context = canvas.getContext('2d', { willReadFrequently: true })
      if (!context) continue
      const rect = canvas.getBoundingClientRect()
      const dpr = rect.width > 0 ? canvas.width / rect.width : 1
      for (let docY = 40; docY < 720; docY += 80) {
        for (let docX = 40; docX < 1280; docX += 80) {
          const x = Math.round((panX! + docX * zoom! - (rect.left - viewportRect.left)) * dpr)
          const y = Math.round((panY! + docY * zoom! - (rect.top - viewportRect.top)) * dpr)
          if (x < 0 || y < 0 || x >= canvas.width || y >= canvas.height) continue
          const pixel = context.getImageData(x, y, 1, 1).data
          if (pixel[3]! > 0 && pixel[0]! > 200 && pixel[1]! < 80) count += 1
        }
      }
    }
    return count
  })
  // 填充层图片资产异步加载（WebKit 更慢）：轮询真实渲染结果。
  await expect.poll(countRedSamples, { timeout: 15_000, message: '画布上必须出现组合选区的红色填充像素' }).toBeGreaterThan(0)
})
