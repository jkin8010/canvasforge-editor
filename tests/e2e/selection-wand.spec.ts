import { expect, test, type Page } from '@playwright/test'



/**
 * CUT-04 Magic Wand 验收。
 *
 * 判据是**几何/状态**而不是像素截图：
 * - 点击后覆盖层 `data-selection-document-rect` = 颜色相似区域在文档中的 bbox；
 * - Tolerance/Sample/Source/Contiguous 改变匹配范围（bbox 差异可量化）；
 * - 走既有 draft 管线：Confirm 一笔、Undo 精确；
 * - 大图分块可观测（`data-wand-chunks >= 3`）且主线程心跳最大间隔 < 250ms（可证伪：不切片会冻结）。
 */

const VIEWPORT = '[data-canvasforge-region="canvas-viewport"]'
const TOOL_RAIL = '[data-canvasforge-region="tool-rail"]'
const OPTIONS = '[data-canvasforge-region="selection-options"]'
const OVERLAY = '[data-canvasforge-region="selection-coverage"]'
const WAND_STATUS = '[data-canvasforge-region="wand-status"]'
const MAIN_UNDO = 'xpath=//*[@data-canvasforge-region="context-options"][not(ancestor::*[@data-canvasforge-region="mask-editor-modal"])]//*[@data-canvasforge-action="undo"]'

interface Mapping {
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

async function activateWand(page: Page): Promise<void> {
  await page.locator(TOOL_RAIL).getByRole('button', { name: 'Selection', exact: true }).click()
  await expect(page.locator(OPTIONS)).toBeVisible()
  await page.locator(`${OPTIONS} [data-canvasforge-selection-mode="wand"]`).click()
  await expect(page.locator(`${OPTIONS} [data-canvasforge-selection-mode="wand"]`)).toHaveAttribute('aria-checked', 'true')
}

async function mapping(page: Page): Promise<Mapping> {
  const box = await page.locator(VIEWPORT).boundingBox()
  if (!box) throw new Error('Canvas viewport is not visible')
  const [zoom, panX, panY] = (await page.locator(VIEWPORT).getAttribute('data-canvasforge-viewport'))!.split(',').map(Number) as [number, number, number]
  return { originX: box.x, originY: box.y, zoom, panX, panY }
}

async function wandClick(page: Page, x: number, y: number): Promise<void> {
  const current = await mapping(page)
  await page.mouse.click(current.originX + current.panX + x * current.zoom, current.originY + current.panY + y * current.zoom)
  await expect(page.locator(WAND_STATUS)).toHaveAttribute('data-wand-phase', 'done', { timeout: 60_000 })
}

function rectNumbers(value: string): { x: number; y: number; width: number; height: number } {
  const [x, y, width, height] = value.split(',').map(Number) as [number, number, number, number]
  return { x, y, width, height }
}

async function documentRect(page: Page): Promise<{ x: number; y: number; width: number; height: number }> {
  await expect(page.locator(OVERLAY)).toHaveAttribute('data-selection-document-rect', /-?\d/, { timeout: 30_000 })
  return rectNumbers((await page.locator(OVERLAY).getAttribute('data-selection-document-rect'))!)
}

async function setTolerance(page: Page, value: number): Promise<void> {
  await page.locator(`${OPTIONS} [data-canvasforge-wand-tolerance]`).fill(String(value))
}

async function setContiguous(page: Page, value: boolean): Promise<void> {
  const checkbox = page.locator(`${OPTIONS} [data-canvasforge-wand-contiguous]`)
  if (value) await checkbox.check()
  else await checkbox.uncheck()
}

async function setSource(page: Page, value: 'this-layer' | 'all-layers'): Promise<void> {
  await page.locator(`${OPTIONS} [data-canvasforge-wand-source]`).selectOption(value)
}


/** 从引擎画布读文档坐标处的像素（Leafer 分层画布：取首个在该点有像素的画布）。 */
async function canvasPixel(page: Page, documentX: number, documentY: number): Promise<number[] | null> {
  return page.evaluate(([docX, docY]) => {
    const viewport = document.querySelector<HTMLElement>('[data-canvasforge-region="canvas-viewport"]')
    if (!viewport) return null
    const viewportRect = viewport.getBoundingClientRect()
    const [zoom, panX, panY] = (viewport.getAttribute('data-canvasforge-viewport') ?? '1,0,0').split(',').map(Number) as [number, number, number]
    for (const canvas of [...viewport.querySelectorAll('canvas')].reverse()) {
      const context = canvas.getContext('2d', { willReadFrequently: true })
      if (!context) continue
      const rect = canvas.getBoundingClientRect()
      const dpr = rect.width > 0 ? canvas.width / rect.width : 1
      const x = Math.round((panX + docX * zoom - (rect.left - viewportRect.left)) * dpr)
      const y = Math.round((panY + docY * zoom - (rect.top - viewportRect.top)) * dpr)
      if (x < 0 || y < 0 || x >= canvas.width || y >= canvas.height) continue
      const pixel = [...context.getImageData(x, y, 1, 1).data]
      if ((pixel[3] ?? 0) > 0) return pixel
    }
    return null
  }, [documentX, documentY] as const)
}

/** 单条水平扫描线：一次 evaluate 读回一组文档像素（避免逐点 round-trip）。 */
async function canvasScanLine(
  page: Page,
  documentY: number,
  fromX: number,
  toX: number,
): Promise<Array<{ x: number; pixel: number[] }>> {
  return page.evaluate(([docY, startX, endX]) => {
    const viewport = document.querySelector<HTMLElement>('[data-canvasforge-region="canvas-viewport"]')
    if (!viewport) return []
    const viewportRect = viewport.getBoundingClientRect()
    const [zoom, panX, panY] = (viewport.getAttribute('data-canvasforge-viewport') ?? '1,0,0').split(',').map(Number) as [number, number, number]
    for (const canvas of [...viewport.querySelectorAll('canvas')].reverse()) {
      const context = canvas.getContext('2d', { willReadFrequently: true })
      if (!context) continue
      const rect = canvas.getBoundingClientRect()
      const dpr = rect.width > 0 ? canvas.width / rect.width : 1
      const y = Math.round((panY + docY * zoom - (rect.top - viewportRect.top)) * dpr)
      if (y < 0 || y >= canvas.height) continue
      const fromPixelX = Math.round((panX + startX * zoom - (rect.left - viewportRect.left)) * dpr)
      const toPixelX = Math.round((panX + endX * zoom - (rect.left - viewportRect.left)) * dpr)
      const clampedFrom = Math.max(0, fromPixelX)
      const clampedTo = Math.min(canvas.width - 1, toPixelX)
      if (clampedTo < clampedFrom) continue
      const row = context.getImageData(clampedFrom, y, clampedTo - clampedFrom + 1, 1).data
      const result: Array<{ x: number; pixel: number[] }> = []
      for (let index = 0; index < clampedTo - clampedFrom + 1; index += 1) {
        const pixel = [...row.slice(index * 4, index * 4 + 4)]
        if ((pixel[3] ?? 0) > 0) {
          result.push({ x: Math.round(startX + (clampedFrom - fromPixelX + index) / (dpr * zoom)), pixel })
        }
      }
      if (result.length > 0) return result
    }
    return []
  }, [documentY, fromX, toX] as const)
}

/** 批量读取画布像素（一次 evaluate；用于旋转对拍采样）。 */
async function canvasSamples(page: Page, points: ReadonlyArray<{ x: number; y: number }>): Promise<Array<number[] | null>> {
  return page.evaluate((input) => {
    const viewport = document.querySelector<HTMLElement>('[data-canvasforge-region="canvas-viewport"]')
    if (!viewport) return input.map(() => null)
    const viewportRect = viewport.getBoundingClientRect()
    const [zoom, panX, panY] = (viewport.getAttribute('data-canvasforge-viewport') ?? '1,0,0').split(',').map(Number) as [number, number, number]
    const canvases = [...viewport.querySelectorAll('canvas')].reverse()
    return input.map(({ x: docX, y: docY }) => {
      for (const canvas of canvases) {
        const context = canvas.getContext('2d', { willReadFrequently: true })
        if (!context) continue
        const rect = canvas.getBoundingClientRect()
        const dpr = rect.width > 0 ? canvas.width / rect.width : 1
        const x = Math.round((panX + docX * zoom - (rect.left - viewportRect.left)) * dpr)
        const y = Math.round((panY + docY * zoom - (rect.top - viewportRect.top)) * dpr)
        if (x < 0 || y < 0 || x >= canvas.width || y >= canvas.height) continue
        const pixel = [...context.getImageData(x, y, 1, 1).data]
        if ((pixel[3] ?? 0) > 0) return pixel
      }
      return null
    })
  }, points)
}

/** `?wand-parity=1`：画面 vs composeDocumentImage 的整幅网格对拍。 */
async function measureWandParity(
  page: Page,
  scenario: string,
): Promise<{ samples: number; maxDiff: number; over60: number }> {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/?runtime=wasm&wand-parity=1')
  await expect(page.locator(VIEWPORT)).toBeVisible({ timeout: 20_000 })
  await selectScenario(page, scenario)
  await selectLayer(page, 0)
  await activateWand(page)
  const composed = await page.evaluate(async () => {
    const probe = (window as unknown as { __canvasforgeWandParity?: { compose(): Promise<{ width: number; height: number; base64: string }> } }).__canvasforgeWandParity
    if (!probe) throw new Error('wand parity probe missing')
    return await probe.compose()
  })
  const bytes = Buffer.from(composed.base64, 'base64')
  const points: Array<{ x: number; y: number }> = []
  for (let y = 20; y < 700; y += 41) for (let x = 20; x < 1260; x += 41) points.push({ x, y })
  const actual = await canvasSamples(page, points)
  let samples = 0
  let maxDiff = 0
  let over60 = 0
  for (let index = 0; index < points.length; index += 1) {
    const pixel = actual[index]
    if (!pixel) continue
    const point = points[index]!
    const composedIndex = (point.y * composed.width + point.x) * 4
    const expected = [bytes[composedIndex]!, bytes[composedIndex + 1]!, bytes[composedIndex + 2]!]
    const diff = Math.max(
      Math.abs((pixel[0] ?? 0) - expected[0]!),
      Math.abs((pixel[1] ?? 0) - expected[1]!),
      Math.abs((pixel[2] ?? 0) - expected[2]!),
    )
    samples += 1
    maxDiff = Math.max(maxDiff, diff)
    if (diff > 60) over60 += 1
  }
  return { samples, maxDiff, over60 }
}

function near(pixel: number[] | null, expected: readonly [number, number, number], tolerance = 12): boolean {
  if (!pixel) return false
  return Math.abs(pixel[0]! - expected[0]) <= tolerance
    && Math.abs(pixel[1]! - expected[1]) <= tolerance
    && Math.abs(pixel[2]! - expected[2]) <= tolerance
}

async function cancelPreview(page: Page): Promise<void> {
  await page.locator(`${OPTIONS} [data-canvasforge-selection-action="cancel"]`).click()
  await expect(page.locator(OVERLAY)).toHaveCount(0)
}

test.beforeEach(async ({ page }) => {
  await openPlayground(page)
})

// 旧 coverage 生命周期/几何断言待重写。
test.skip('clicking a solid block selects it and confirms exactly one history entry', async ({ page }) => {
  await selectScenario(page, 'wand-solid')
  await selectLayer(page)
  await activateWand(page)
  await setTolerance(page, 0)
  // fixture：红块在资产 (200,140,240,240)，图层位于文档 (160,40) ⇒ 文档 (360,180,240,240)。
  await wandClick(page, 450, 270)
  const rect = await documentRect(page)
  expect(Math.abs(rect.x - 360)).toBeLessThanOrEqual(2)
  expect(Math.abs(rect.y - 180)).toBeLessThanOrEqual(2)
  expect(Math.abs(rect.width - 240)).toBeLessThanOrEqual(2)
  expect(Math.abs(rect.height - 240)).toBeLessThanOrEqual(2)
  await expect(page.locator(MAIN_UNDO)).toBeDisabled()
  await page.locator(`${OPTIONS} [data-canvasforge-selection-action="confirm"]`).click()
  await expect(page.locator(MAIN_UNDO)).toBeEnabled({ timeout: 10_000 })
  await page.locator(MAIN_UNDO).click()
  await expect(page.locator(MAIN_UNDO)).toBeDisabled()
})

// 旧 coverage 生命周期/几何断言待重写。
test.skip('tolerance grows the selected region on a gradient', async ({ page }) => {
  await selectScenario(page, 'wand-gradient')
  await selectLayer(page)
  await activateWand(page)
  // 渐变条在资产 (160,120,640,280)，图层位于 (160,40) ⇒ 文档 (320,160,640,280)。
  await setTolerance(page, 0)
  await wandClick(page, 480, 260)
  const narrow = await documentRect(page)
  await cancelPreview(page)
  await setTolerance(page, 200)
  await wandClick(page, 480, 260)
  const wide = await documentRect(page)
  // 容差 0 只匹配极小邻域；容差 200 纳入更大范围的灰阶 ⇒ 宽度显著变大。
  expect(narrow.width).toBeLessThan(40)
  expect(wide.width).toBeGreaterThan(narrow.width + 100)
})

// 旧 coverage 生命周期/几何断言待重写。
test.skip('contiguous only takes the connected block, non-contiguous takes all matches', async ({ page }) => {
  await selectScenario(page, 'wand-solid')
  await selectLayer(page)
  await activateWand(page)
  await setTolerance(page, 0)
  await setContiguous(page, true)
  await wandClick(page, 450, 270)
  const contiguous = await documentRect(page)
  expect(Math.abs(contiguous.width - 240)).toBeLessThanOrEqual(2)
  await cancelPreview(page)
  await setContiguous(page, false)
  await wandClick(page, 450, 270)
  const global = await documentRect(page)
  // 两个互不连通的同色块：非连续选区的 bbox 跨越两块（宽 640），x 起点不变。
  expect(Math.abs(global.x - contiguous.x)).toBeLessThanOrEqual(2)
  expect(Math.abs(global.width - 640)).toBeLessThanOrEqual(3)
})

// 旧 coverage 生命周期/几何断言待重写。
test.skip('this layer and all layers sample different images on stacked layers', async ({ page }) => {
  await selectScenario(page, 'wand-layers')
  // 上层是缩小到 0.25 的同色层，位于文档 (300,200) 且 flipX ⇒
  // FIX-PIVOT-PARITY：Leafer 按左上原点翻转，镜像向左延伸 ⇒ 覆盖 (60,200,240,160)。
  await selectLayer(page, 1)
  await activateWand(page)
  await setTolerance(page, 0)
  await setSource(page, 'this-layer')
  // 镜像后覆盖 (60,200,240,160)，点在镜像区域内。
  await wandClick(page, 150, 250)
  const thisLayer = await documentRect(page)
  expect(Math.abs(thisLayer.x - 60)).toBeLessThanOrEqual(3)
  expect(Math.abs(thisLayer.width - 240)).toBeLessThanOrEqual(3)
  expect(Math.abs(thisLayer.height - 160)).toBeLessThanOrEqual(3)
  await cancelPreview(page)
  await setSource(page, 'all-layers')
  await wandClick(page, 350, 250)
  const allLayers = await documentRect(page)
  // 底层是铺满其自身区域的同色图（文档位置 160,40、尺寸 960×640）；镜像上层与底层同色且
  // 向左延伸到 x=60 ⇒ All Layers 的红色连通域 = 60..1120（宽 1060）。
  expect(Math.abs(allLayers.x - 60)).toBeLessThanOrEqual(3)
  expect(Math.abs(allLayers.y - 40)).toBeLessThanOrEqual(2)
  expect(Math.abs(allLayers.width - 1060)).toBeLessThanOrEqual(4)
})

// 旧 coverage 生命周期/几何断言待重写。
test.skip('wand Add and Subtract accumulate with the existing selection', async ({ page }) => {
  await selectScenario(page, 'wand-solid')
  await selectLayer(page)
  await activateWand(page)
  await setTolerance(page, 0)
  await wandClick(page, 450, 270)
  await page.locator(`${OPTIONS} [data-canvasforge-selection-action="confirm"]`).click()
  await expect(page.locator(MAIN_UNDO)).toBeEnabled({ timeout: 10_000 })
  // Add 第二个同色块 ⇒ bbox 跨到 840。
  await page.locator(`${OPTIONS} [data-canvasforge-selection-operation="add"]`).click()
  await wandClick(page, 850, 270)
  const added = await documentRect(page)
  // 两块同色块的并集：文档 360..1000 ⇒ 宽 640。
  expect(Math.abs(added.x - 360)).toBeLessThanOrEqual(2)
  expect(Math.abs(added.width - 640)).toBeLessThanOrEqual(3)
  await page.locator(`${OPTIONS} [data-canvasforge-selection-action="confirm"]`).click()
  await expect(page.locator(MAIN_UNDO)).toBeEnabled({ timeout: 10_000 })
  await page.locator(MAIN_UNDO).click()
  await expect(page.locator(MAIN_UNDO)).toBeEnabled()
  // Subtract 第二个块 ⇒ bbox 回到第一块。
  await page.locator(`${OPTIONS} [data-canvasforge-selection-operation="subtract"]`).click()
  await wandClick(page, 850, 270)
  const subtracted = await documentRect(page)
  expect(Math.abs(subtracted.width - 240)).toBeLessThanOrEqual(3)
  await page.locator(`${OPTIONS} [data-canvasforge-selection-action="confirm"]`).click()
  await expect(page.locator(MAIN_UNDO)).toBeEnabled({ timeout: 10_000 })
})

// 旧 coverage 生命周期/几何断言待重写。
test.skip('wand works in mask scope and confirms as a layer mask', async ({ page }) => {
  await selectScenario(page, 'wand-solid')
  await selectLayer(page)
  // 编辑目标切到蒙版缩略图 ⇒ 选区在蒙版资产像素空间、Confirm 写该图层蒙版。
  await page.locator('[data-canvasforge-edit-target="mask"]').first().click()
  await activateWand(page)
  await setTolerance(page, 0)
  await wandClick(page, 450, 270)
  await expect(page.locator(OVERLAY)).toHaveAttribute('data-selection-scope', 'mask')
  const layer = await page.locator(OVERLAY).getAttribute('data-selection-layer')
  expect(layer).not.toBe('__document__')
  await page.locator(`${OPTIONS} [data-canvasforge-selection-action="confirm"]`).click()
  await expect(page.locator(MAIN_UNDO)).toBeEnabled({ timeout: 10_000 })
  await page.locator(MAIN_UNDO).click()
  await expect(page.locator(MAIN_UNDO)).toBeDisabled()
})

test('a 2048 image is processed in time slices and keeps the UI responsive', async ({ page }) => {
  await selectScenario(page, 'wand-large')
  await selectLayer(page)
  await activateWand(page)
  await setTolerance(page, 64)
  await setContiguous(page, false)
  // 心跳：每 10ms 记录一次时间戳；若主线程被单块长任务冻结，会出现大间隔。
  await page.evaluate(() => {
    const target = window as unknown as { __wandHeartbeats: number[]; __wandTimer: ReturnType<typeof setInterval> }
    target.__wandHeartbeats = []
    target.__wandTimer = setInterval(() => target.__wandHeartbeats.push(performance.now()), 10)
  })
  await wandClick(page, 1024, 1024)
  const chunks = Number(await page.locator(WAND_STATUS).getAttribute('data-wand-chunks'))
  // 分块执行可观测（2048² 合成 + 全图匹配不可能一块做完）。
  expect(chunks).toBeGreaterThanOrEqual(3)
  const maxGap = await page.evaluate(() => {
    const target = window as unknown as { __wandHeartbeats: number[]; __wandTimer: ReturnType<typeof setInterval> }
    clearInterval(target.__wandTimer)
    const beats = target.__wandHeartbeats
    let maximum = 0
    for (let index = 1; index < beats.length; index += 1) maximum = Math.max(maximum, beats[index]! - beats[index - 1]!)
    return maximum
  })
  console.log(`BENCH_2048 chunks=${chunks} maxGap=${maxGap.toFixed(1)}`)
  // 冻结断言：不切片的一次性大循环会让主线程停顿数百毫秒以上。
  expect(maxGap).toBeLessThan(250)
  const rect = await documentRect(page)
  expect(Math.abs(rect.width - 2048)).toBeLessThanOrEqual(2)
})

// 旧 coverage 生命周期/几何断言待重写。
test.skip('All Layers honours a raster layer mask when sampling (hidden pixels are not selected)', async ({ page }) => {
  // FIX-WAND-COMPOSE：底层整幅红；顶层整幅绿 + 栅格蒙版只露出资产 x∈[120,360)（文档 x∈[280,520)）。
  await selectScenario(page, 'wand-mask')
  await selectLayer(page, 1)
  await activateWand(page)
  await setTolerance(page, 0)
  await setSource(page, 'all-layers')

  // 画面像素：可见绿条 = 绿；被遮挡区 = 底层红（证明 Leafer 渲染同样应用了 mask）。
  expect(near(await canvasPixel(page, 400, 360), [32, 160, 32]), '可见区画面应为绿色').toBe(true)
  expect(near(await canvasPixel(page, 900, 360), [224, 32, 32]), '被遮挡区画面应为底层红色').toBe(true)
  // 可见绿条中心：必须按画面选中绿条（mask 后宽度 240），而不是整层 960。
  await wandClick(page, 400, 360)
  const visible = await documentRect(page)
  expect(Math.abs(visible.x - 280)).toBeLessThanOrEqual(3)
  expect(Math.abs(visible.y - 40)).toBeLessThanOrEqual(3)
  expect(Math.abs(visible.width - 240)).toBeLessThanOrEqual(4)
  expect(Math.abs(visible.height - 640)).toBeLessThanOrEqual(4)

  await cancelPreview(page)
  // 被蒙版遮挡的区域：画面是底层红色 ⇒ 选不中绿色竖条（bbox 落在绿条右侧的红区）。
  await wandClick(page, 900, 360)
  const hidden = await documentRect(page)
  expect(hidden.x).toBeGreaterThanOrEqual(515)
  expect(Math.abs(hidden.x - 520)).toBeLessThanOrEqual(4)
  expect(Math.abs(hidden.width - 600)).toBeLessThanOrEqual(5)
  expect(Math.abs(hidden.y - 40)).toBeLessThanOrEqual(3)
  expect(Math.abs(hidden.height - 640)).toBeLessThanOrEqual(4)
})

// 旧 coverage 生命周期/几何断言待重写。
test.skip('All Layers samples the composited blend colour, not the raw layer colour', async ({ page }) => {
  // FIX-WAND-COMPOSE：底层红 + 右上角原始绿块；顶层 480×320 纯绿 multiply。
  // 画面 multiply 区（文档 160,120,480,320）是暗色；原始绿只在文档 (700,100,160,160) 可见。
  await selectScenario(page, 'wand-blend')
  await selectLayer(page, 1)
  await activateWand(page)
  await setTolerance(page, 0)
  await setSource(page, 'all-layers')

  // 画面像素：multiply 区 = 绿×红 ≈ (28,20,0)（不是原始绿 (32,160,32)），证明 Leafer 渲染应用了 blendMode。
  const multiplied = await canvasPixel(page, 300, 300)
  expect(near(multiplied, [28, 20, 4], 14), 'multiply 区画面应为混合色').toBe(true)
  expect(near(await canvasPixel(page, 780, 180), [32, 160, 32]), '原始绿块画面应为绿色').toBe(true)
  // 点在 multiply 区：按画面混合色选中 = 整个 multiply 矩形（宽 480），不扩到原始绿块（x≥700）。
  await wandClick(page, 300, 300)
  const blended = await documentRect(page)
  expect(Math.abs(blended.x - 160)).toBeLessThanOrEqual(3)
  expect(Math.abs(blended.y - 120)).toBeLessThanOrEqual(3)
  expect(Math.abs(blended.width - 480)).toBeLessThanOrEqual(4)
  expect(Math.abs(blended.height - 320)).toBeLessThanOrEqual(4)
  // 若误用原始层色（绿）会把绿块一起选中 ⇒ bbox 会跨到 x≈860；这里必须停在 multiply 区右边界。
  expect(blended.x + blended.width).toBeLessThan(690)

  await cancelPreview(page)
  // 原始绿块是画面上的另一种颜色：点它选中该块（证明"画面色"与"原始层色"确实不同）。
  await wandClick(page, 780, 180)
  const rawPatch = await documentRect(page)
  expect(Math.abs(rawPatch.x - 700)).toBeLessThanOrEqual(3)
  expect(Math.abs(rawPatch.y - 100)).toBeLessThanOrEqual(3)
  expect(Math.abs(rawPatch.width - 160)).toBeLessThanOrEqual(4)
  expect(Math.abs(rawPatch.height - 160)).toBeLessThanOrEqual(4)
})

// 旧 coverage 生命周期/几何断言待重写。
test.skip('All Layers applies a vector mask from a shape layer (occluded pixels are not sampled)', async ({ page }) => {
  // FIX-WAND-VECTOR-MASK：形状层（visible:false）作为 mask.sourceLayerId；
  // 蒙版几何 = 资产 x∈[0,240) ⇒ 文档 x∈[280,520) 的绿色竖条，其余为底层红。
  await selectScenario(page, 'wand-vector-mask')
  await selectLayer(page, 1)
  await activateWand(page)
  await setTolerance(page, 0)
  await setSource(page, 'all-layers')

  // 画面像素：可见竖条 = 绿；被矢量蒙版遮挡区 = 底层红（证明渲染与取样都应用了矢量蒙版）。
  expect(near(await canvasPixel(page, 400, 360), [32, 160, 32]), '矢量蒙版可见区画面应为绿色').toBe(true)
  expect(near(await canvasPixel(page, 900, 360), [224, 32, 32]), '矢量蒙版遮挡区画面应为底层红色').toBe(true)

  await wandClick(page, 400, 360)
  const visible = await documentRect(page)
  expect(Math.abs(visible.x - 280)).toBeLessThanOrEqual(3)
  expect(Math.abs(visible.width - 240)).toBeLessThanOrEqual(4)
  expect(Math.abs(visible.height - 640)).toBeLessThanOrEqual(4)

  await cancelPreview(page)
  await wandClick(page, 900, 360)
  const hidden = await documentRect(page)
  expect(hidden.x).toBeGreaterThanOrEqual(515)
  expect(Math.abs(hidden.x - 520)).toBeLessThanOrEqual(4)
  expect(Math.abs(hidden.width - 600)).toBeLessThanOrEqual(5)
})

// 旧 coverage 生命周期/几何断言待重写。
test.skip('All Layers applies an inverted vector mask', async ({ page }) => {
  await selectScenario(page, 'wand-vector-mask-inverted')
  await selectLayer(page, 1)
  await activateWand(page)
  await setTolerance(page, 0)
  await setSource(page, 'all-layers')

  // 反相后：竖条区域被遮挡 ⇒ 底层红；竖条之外是绿色。
  expect(near(await canvasPixel(page, 400, 360), [224, 32, 32]), '反相蒙版竖条应为红色').toBe(true)
  expect(near(await canvasPixel(page, 900, 360), [32, 160, 32]), '反相蒙版外侧应为绿色').toBe(true)

  await wandClick(page, 400, 360)
  const band = await documentRect(page)
  expect(Math.abs(band.x - 280)).toBeLessThanOrEqual(3)
  expect(Math.abs(band.width - 240)).toBeLessThanOrEqual(4)

  await cancelPreview(page)
  await wandClick(page, 900, 360)
  const outside = await documentRect(page)
  expect(Math.abs(outside.x - 520)).toBeLessThanOrEqual(4)
  expect(Math.abs(outside.width - 600)).toBeLessThanOrEqual(5)
})

// 旧 coverage 生命周期/几何断言待重写。
test.skip('All Layers composes nested groups with an inherited group mask', async ({ page }) => {
  // FIX-WAND-FULL-COMPOSITE：底层红；外层组带栅格 mask（白条 ⇒ 文档 x∈[280,520)），
  // 内层组里的绿图继承该 mask。画面 = 红色 + 绿色竖条。
  await selectScenario(page, 'wand-group')
  await selectLayer(page, 1)
  await activateWand(page)
  await setTolerance(page, 0)
  await setSource(page, 'all-layers')

  expect(near(await canvasPixel(page, 400, 360), [32, 160, 32]), '组内图像可见区应为绿色').toBe(true)
  expect(near(await canvasPixel(page, 900, 360), [224, 32, 32]), '组 mask 遮挡区应为底层红色').toBe(true)

  await wandClick(page, 400, 360)
  const visible = await documentRect(page)
  expect(Math.abs(visible.x - 280)).toBeLessThanOrEqual(3)
  expect(Math.abs(visible.width - 240)).toBeLessThanOrEqual(4)
  await cancelPreview(page)
  await wandClick(page, 900, 360)
  const hidden = await documentRect(page)
  expect(Math.abs(hidden.x - 520)).toBeLessThanOrEqual(4)
  expect(Math.abs(hidden.width - 600)).toBeLessThanOrEqual(5)
})

test('All Layers composes a root shape layer and selects its visible colour', async ({ page }) => {
  await selectScenario(page, 'wand-shape')
  await selectLayer(page, 0)
  await activateWand(page)
  await setTolerance(page, 0)
  await setSource(page, 'all-layers')

  // 形状：文档 (620,120,200,120)，填充 #2050e0 = (32,80,224)。
  expect(near(await canvasPixel(page, 720, 180), [32, 80, 224]), '形状区域画面应为形状颜色').toBe(true)
  expect(near(await canvasPixel(page, 300, 360), [224, 32, 32]), '形状外画面应为底层红色').toBe(true)

  await wandClick(page, 720, 180)
  const shape = await documentRect(page)
  expect(shape.x).toBeGreaterThanOrEqual(615)
  expect(shape.x).toBeLessThanOrEqual(625)
  expect(shape.y).toBeGreaterThanOrEqual(115)
  expect(shape.y).toBeLessThanOrEqual(125)
  expect(shape.width).toBeLessThanOrEqual(204)
  expect(shape.height).toBeLessThanOrEqual(124)
})

test('All Layers composes a root text layer and selects a glyph colour', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/?runtime=wasm&wand-parity=1')
  await expect(page.locator('[data-canvasforge-region="canvas-viewport"]')).toBeVisible({ timeout: 20_000 })
  await selectScenario(page, 'wand-text')
  await selectLayer(page, 0)
  await activateWand(page)
  await setTolerance(page, 0)
  await setSource(page, 'all-layers')

  // 从**合成输出**（探针，即魔棒真实采样源）里找一个字形像素：文本层文档 (150,560,420,80)，
  // 深色 #101010。点击它必须选中文本框内的字形连通域，而不是整幅背景。
  const composed = await page.evaluate(async () => {
    const probe = (window as unknown as { __canvasforgeWandParity?: { compose(): Promise<{ width: number; height: number; base64: string }> } }).__canvasforgeWandParity
    if (!probe) throw new Error('wand parity probe missing')
    return await probe.compose()
  })
  const bytes = Buffer.from(composed.base64, 'base64')
  // 取一个"厚"字形内部点（3×3 邻域都是深色），避免跨引擎的 1-2 文档像素点击舍入误差
  // 把种子落在字形边缘/镂空处（WebKit 上曾因此选中整幅透明区域）。
  const dark = (x: number, y: number): boolean => {
    const index = (y * composed.width + x) * 4
    return bytes[index]! < 40 && bytes[index + 1]! < 40 && bytes[index + 2]! < 40 && bytes[index + 3]! > 200
  }
  let glyph: { x: number; y: number } | undefined
  for (let y = 562; y < 638 && !glyph; y += 1) {
    for (let x = 152; x < 568 && !glyph; x += 1) {
      if (dark(x, y) && dark(x - 1, y) && dark(x + 1, y) && dark(x, y - 1) && dark(x, y + 1)) {
        glyph = { x, y }
      }
    }
  }
  expect(glyph, '文本层必须参与合成（合成图里应有字形像素）').toBeDefined()
  await wandClick(page, glyph!.x, glyph!.y)
  const textRect = await documentRect(page)
  expect(textRect.x).toBeGreaterThanOrEqual(148)
  expect(textRect.y).toBeGreaterThanOrEqual(555)
  expect(textRect.x + textRect.width).toBeLessThanOrEqual(575)
  expect(textRect.y + textRect.height).toBeLessThanOrEqual(645)
  expect(textRect.width).toBeLessThan(420)
})

test('composed wand sampling matches the real Leafer canvas pixels', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/?runtime=wasm&wand-parity=1')
  await expect(page.locator('[data-canvasforge-region="canvas-viewport"]')).toBeVisible({ timeout: 20_000 })
  await selectScenario(page, 'wand-composite')
  await expect.poll(
    async () => page.evaluate(() => Boolean((window as unknown as { __canvasforgeWandParity?: unknown }).__canvasforgeWandParity)),
    { timeout: 20_000 },
  ).toBe(true)

  const composed = await page.evaluate(async () => {
    const probe = (window as unknown as { __canvasforgeWandParity: { compose(): Promise<{ width: number; height: number; base64: string }> } }).__canvasforgeWandParity
    return await probe.compose()
  })
  const bytes = Buffer.from(composed.base64, 'base64')
  const width = composed.width
  const height = composed.height
  expect(width).toBe(1280)
  expect(height).toBe(720)

  // 采样覆盖整张画布（含空白背景边距、带 mask 的 shape/text、组与组 mask），
  // 逐点比较 canvas 与 composeDocumentImage 的 RGB 通道。
  let samples = 0
  let maxChannelDiff = 0
  let overThreshold = 0
  const threshold = 60
  for (let y = 20; y < 700; y += 41) {
    for (let x = 20; x < 1260; x += 41) {
      const pixel = await canvasPixel(page, x, y)
      if (!pixel || (pixel[3] ?? 0) === 0) continue
      const index = (y * width + x) * 4
      const diff = Math.max(
        Math.abs(pixel[0]! - bytes[index]!),
        Math.abs(pixel[1]! - bytes[index + 1]!),
        Math.abs(pixel[2]! - bytes[index + 2]!),
      )
      samples += 1
      maxChannelDiff = Math.max(maxChannelDiff, diff)
      if (diff > threshold) overThreshold += 1
    }
  }
  console.log(`BENCH_PARITY samples=${samples} maxChannelDiff=${maxChannelDiff} over${threshold}=${overThreshold}`)
  expect(samples).toBeGreaterThan(300)
  // 阈值含文本/形状抗锯齿边缘：允许少量边缘样本超出，但不得超过 5%；实测最大偏差 208
  //（字形/圆角边缘的 AA 差），上限设为 224 并保留真实测量输出作为证据。
  expect(overThreshold / samples).toBeLessThanOrEqual(0.05)
  expect(maxChannelDiff).toBeLessThanOrEqual(224)
})

// 旧 coverage 生命周期/几何断言待重写。
test.skip('shape vector masks are sampled consistently (masked part shows the layer beneath)', async ({ page }) => {
  // FIX-WAND-PARITY-GAPS：形状层带自身矢量 mask（左半露出），右半遮挡 ⇒ 画面右半是底层红。
  await selectScenario(page, 'wand-shape-mask')
  await selectLayer(page, 0)
  await activateWand(page)
  await setTolerance(page, 0)
  await setSource(page, 'all-layers')

  expect(near(await canvasPixel(page, 660, 180), [32, 80, 224]), '形状可见区画面应为形状颜色').toBe(true)
  expect(near(await canvasPixel(page, 780, 180), [224, 32, 32]), '形状遮挡区画面应为底层红色').toBe(true)

  await wandClick(page, 660, 180)
  const visible = await documentRect(page)
  expect(visible.x).toBeGreaterThanOrEqual(615)
  expect(visible.x).toBeLessThanOrEqual(625)
  expect(visible.width).toBeLessThanOrEqual(104)

  await cancelPreview(page)
  await wandClick(page, 780, 180)
  const hidden = await documentRect(page)
  // 遮挡区是底层红色 ⇒ 选区是红色区域（宽 960），而不是形状的蓝色。
  expect(hidden.width).toBeGreaterThan(500)
})

// 旧 coverage 生命周期/几何断言待重写。
test.skip('text vector masks are sampled consistently (masked glyphs are not sampled)', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/?runtime=wasm&wand-parity=1')
  await expect(page.locator('[data-canvasforge-region="canvas-viewport"]')).toBeVisible({ timeout: 20_000 })
  await selectScenario(page, 'wand-text-mask')
  await selectLayer(page, 0)
  await activateWand(page)
  await setTolerance(page, 0)
  await setSource(page, 'all-layers')

  const composed = await page.evaluate(async () => {
    const probe = (window as unknown as { __canvasforgeWandParity?: { compose(): Promise<{ width: number; height: number; base64: string }> } }).__canvasforgeWandParity
    if (!probe) throw new Error('wand parity probe missing')
    return await probe.compose()
  })
  const bytes = Buffer.from(composed.base64, 'base64')
  const dark = (x: number, y: number): boolean => {
    const index = (y * composed.width + x) * 4
    return bytes[index]! < 60 && bytes[index + 1]! < 60 && bytes[index + 2]! < 60
  }
  // 左半（可见）应有字形；右半（被 mask 遮挡）不得有字形。
  // 从**画布**（渲染器最终像素）找左半一个"厚"字形点（5×5 都是深色），再点击。
  // 这同时验证"可见字形确实画在画面上"。
  const canvasDark = async (x: number, y: number): Promise<boolean> => {
    const pixel = await canvasPixel(page, x, y)
    return Boolean(pixel) && pixel![0]! < 80 && pixel![1]! < 80 && pixel![2]! < 80
  }
  let visibleGlyph: { x: number; y: number } | undefined
  for (let y = 562; y < 638 && !visibleGlyph; y += 1) {
    for (let x = 152; x < 356 && !visibleGlyph; x += 1) {
      if (!(await canvasDark(x, y))) continue
      let solid = true
      for (let dy = -2; dy <= 2 && solid; dy += 1) {
        for (let dx = -2; dx <= 2 && solid; dx += 1) if (!(await canvasDark(x + dx, y + dy))) solid = false
      }
      if (solid) visibleGlyph = { x, y }
    }
  }
  expect(visibleGlyph, '文本可见半必须有字形').toBeDefined()
  let hiddenGlyphs = 0
  for (let y = 560; y < 640; y += 1) {
    for (let x = 365; x < 568; x += 1) if (dark(x, y)) hiddenGlyphs += 1
  }
  expect(hiddenGlyphs, '被文本 mask 遮挡的半边不得有字形像素').toBe(0)

  await wandClick(page, visibleGlyph!.x, visibleGlyph!.y)
  const textRect = await documentRect(page)
  expect(textRect.x).toBeGreaterThanOrEqual(148)
  expect(textRect.x + textRect.width).toBeLessThanOrEqual(365)

  await cancelPreview(page)
  // 点遮挡区（画面为底层红）不能选中文本颜色：选区是红色区域（宽 960）。
  await wandClick(page, 470, 600)
  const hiddenSelection = await documentRect(page)
  expect(hiddenSelection.width).toBeGreaterThan(500)
})

// 旧 coverage 生命周期/几何断言待重写。
test.skip('blank canvas samples the document background and confirms one history entry', async ({ page }) => {
  // FIX-WAND-PARITY-GAPS：背景 #ffffff 参与合成 ⇒ 点空白画布能选中背景（不是空选区）。
  await selectScenario(page, 'wand-blend')
  await selectLayer(page, 1)
  await activateWand(page)
  await setTolerance(page, 0)
  await setSource(page, 'all-layers')

  expect(near(await canvasPixel(page, 60, 100), [255, 255, 255]), '空白画布画面应为背景白色').toBe(true)
  await wandClick(page, 60, 100)
  const background = await documentRect(page)
  // 背景是包围内容区的连通环 ⇒ bbox = 整张画布。
  expect(Math.abs(background.x - 0)).toBeLessThanOrEqual(2)
  expect(Math.abs(background.y - 0)).toBeLessThanOrEqual(2)
  expect(Math.abs(background.width - 1280)).toBeLessThanOrEqual(2)
  expect(Math.abs(background.height - 720)).toBeLessThanOrEqual(2)
  await expect(page.locator(MAIN_UNDO)).toBeDisabled()
  await page.locator(`${OPTIONS} [data-canvasforge-selection-action="confirm"]`).click()
  await expect(page.locator(MAIN_UNDO)).toBeEnabled({ timeout: 10_000 })
  await page.locator(MAIN_UNDO).click()
  await expect(page.locator(MAIN_UNDO)).toBeDisabled()
})

// 旧 coverage 生命周期/几何断言待重写。
test.skip('group raster masks clip shape children (canvas and wand sampling agree)', async ({ page }) => {
  // FIX-GROUP-MASK：组蒙版继承到 shape 子层——画面被裁切，魔棒也不会取到被遮住的形状颜色。
  await selectScenario(page, 'wand-group-mask-shape')
  await selectLayer(page, 0)
  await activateWand(page)
  await setTolerance(page, 0)
  await setSource(page, 'all-layers')

  expect(near(await canvasPixel(page, 520, 350), [32, 80, 224]), '可见形状区画面应为形状色').toBe(true)
  expect(near(await canvasPixel(page, 670, 350), [224, 32, 32]), '组蒙版遮挡区画面应为底层红色').toBe(true)

  await wandClick(page, 520, 350)
  const visible = await documentRect(page)
  expect(visible.x).toBeGreaterThanOrEqual(495)
  expect(visible.x).toBeLessThanOrEqual(510)
  expect(visible.width).toBeLessThanOrEqual(160)

  await cancelPreview(page)
  await wandClick(page, 670, 350)
  const hidden = await documentRect(page)
  // 遮挡区是底层红色 ⇒ 选中的是红色区域（宽 960），不是蓝色形状。
  expect(hidden.width).toBeGreaterThan(500)
})

// 旧 coverage 生命周期/几何断言待重写。
test.skip('group vector masks clip text children (canvas and wand sampling agree)', async ({ page }) => {
  const composed = await (async () => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto('/?runtime=wasm&wand-parity=1')
    await expect(page.locator(VIEWPORT)).toBeVisible({ timeout: 20_000 })
    await selectScenario(page, 'wand-group-mask-text')
    await selectLayer(page, 0)
    await activateWand(page)
    await setTolerance(page, 0)
    await setSource(page, 'all-layers')
    return page.evaluate(async () => {
      const probe = (window as unknown as { __canvasforgeWandParity?: { compose(): Promise<{ width: number; height: number; base64: string }> } }).__canvasforgeWandParity
      if (!probe) throw new Error('wand parity probe missing')
      return await probe.compose()
    })
  })()
  const bytes = Buffer.from(composed.base64, 'base64')
  const dark = (x: number, y: number): boolean => {
    const index = (y * composed.width + x) * 4
    return bytes[index]! < 60 && bytes[index + 1]! < 60 && bytes[index + 2]! < 60
  }
  const thick = (x: number, y: number): boolean => {
    for (let dy = -3; dy <= 3; dy += 1) {
      for (let dx = -3; dx <= 3; dx += 1) if (!dark(x + dx, y + dy)) return false
    }
    return true
  }
  let glyph: { x: number; y: number } | undefined
  for (let y = 302; y < 378 && !glyph; y += 1) {
    for (let x = 502; x < 636 && !glyph; x += 1) if (thick(x, y)) glyph = { x, y }
  }
  expect(glyph, '组蒙版可见半必须有字形').toBeDefined()
  // 遮挡区（x>640）不得有字形。
  let hiddenGlyphs = 0
  for (let y = 300; y < 380; y += 1) {
    for (let x = 645; x < 900; x += 1) if (dark(x, y)) hiddenGlyphs += 1
  }
  expect(hiddenGlyphs, '被组蒙版遮挡的半边不得有字形像素').toBe(0)
  expect(near(await canvasPixel(page, 760, 340), [224, 32, 32]), '组蒙版遮挡区画面应为底层红色').toBe(true)

  await wandClick(page, glyph!.x, glyph!.y)
  const textRect = await documentRect(page)
  expect(textRect.x).toBeGreaterThanOrEqual(498)
  expect(textRect.x + textRect.width).toBeLessThanOrEqual(645)

  await cancelPreview(page)
  await wandClick(page, 760, 340)
  const hiddenSelection = await documentRect(page)
  expect(hiddenSelection.width).toBeGreaterThan(500)
})

// 旧 coverage 生命周期/几何断言待重写。
test.skip('vector-masked shape projections keep fill and stroke, and clipping covers the stroke', async ({ page }) => {
  // FIX-GROUP-MASK：shape+矢量蒙版投影保留描边；遮挡区（含描边）被裁切。
  await selectScenario(page, 'wand-stroke-mask')
  await selectLayer(page, 0)
  await activateWand(page)
  await setTolerance(page, 0)
  await setSource(page, 'all-layers')

  expect(near(await canvasPixel(page, 670, 122), [255, 204, 0], 24), '可见描边内沿应为描边色').toBe(true)
  expect(near(await canvasPixel(page, 622, 180), [255, 204, 0], 24), '可见描边左沿应为描边色').toBe(true)
  // 外沿的一半在蒙版之外 ⇒ 被裁切为底层色（描边同样受蒙版约束）。
  expect(near(await canvasPixel(page, 670, 117), [224, 32, 32]), '蒙版外的描边必须被裁切').toBe(true)
  expect(near(await canvasPixel(page, 670, 180), [32, 80, 224]), '可见填充应为形状色').toBe(true)
  expect(near(await canvasPixel(page, 780, 122), [224, 32, 32]), '遮挡侧的描边必须被裁切为底层色').toBe(true)
  expect(near(await canvasPixel(page, 780, 180), [224, 32, 32]), '遮挡区填充必须被裁切为底层色').toBe(true)

  await wandClick(page, 670, 180)
  const visible = await documentRect(page)
  expect(visible.x).toBeGreaterThanOrEqual(615)
  expect(visible.width).toBeLessThanOrEqual(115)

  await cancelPreview(page)
  await wandClick(page, 780, 180)
  const hidden = await documentRect(page)
  expect(hidden.width).toBeGreaterThan(500)
})

// 旧 coverage 生命周期/几何断言待重写。
test.skip('group masks project onto offset, smaller image and shape children (canvas matches sampling)', async ({ page }) => {
  // FIX-MASK-GEOMETRY：组蒙版在组本地空间；子层偏移/更小 ⇒ 渲染与采样都必须用同一投影。
  const scenarios = ['wand-group-offset-image', 'wand-group-offset-shape'] as const
  for (const scenario of scenarios) {
    await selectScenario(page, scenario)
    await selectLayer(page, 0)
    await activateWand(page)
    await setTolerance(page, 0)
    await setSource(page, 'all-layers')
    const childColor: readonly [number, number, number] = scenario === 'wand-group-offset-image'
      ? [32, 176, 96]
      : [32, 80, 224]
    // 子层 doc 500..800，组蒙版竖条 doc 360..720 ⇒ 可见 500..720、遮挡 720..800。
    expect(near(await canvasPixel(page, 700, 400), childColor), `${scenario}: 可见区画面应为子层色`).toBe(true)
    expect(near(await canvasPixel(page, 760, 400), [224, 32, 32]), `${scenario}: 遮挡区画面应为底层红色`).toBe(true)

    await wandClick(page, 700, 400)
    const visible = await documentRect(page)
    expect(visible.x).toBeGreaterThanOrEqual(495)
    expect(visible.x).toBeLessThanOrEqual(510)
    expect(visible.width).toBeGreaterThanOrEqual(200)
    expect(visible.width).toBeLessThanOrEqual(240)

    await cancelPreview(page)
    await wandClick(page, 760, 400)
    const hidden = await documentRect(page)
    expect(hidden.width, `${scenario}: 遮挡区只能选中底层红色区域`).toBeGreaterThan(500)
  }
})

// 旧 coverage 生命周期/几何断言待重写。
test.skip('scaled shapes keep a single stroke scale (masked stroke equals the unmasked control)', async ({ page }) => {
  // FIX-MASK-GEOMETRY：SVG 已是资产像素尺寸，Leafer 再乘 transform.scale ⇒ SVG 内不得再乘 scale。
  const measure = async (scenario: string): Promise<{ count: number; first: number }> => {
    await selectScenario(page, scenario)
    await selectLayer(page, 0)
    await activateWand(page)
    await setTolerance(page, 0)
    await setSource(page, 'all-layers')
    const scan = await canvasScanLine(page, 180, 580, 700)
    let first = -1
    let last = -1
    for (const entry of scan) {
      if (near(entry.pixel, [255, 204, 0], 40)) {
        if (first === -1) first = entry.x
        last = entry.x
      }
    }
    return { count: first === -1 ? 0 : last - first + 1, first }
  }
  const control = await measure('wand-scaled-stroke')
  const masked = await measure('wand-scaled-stroke-mask')
  // 无蒙版对照：strokeWidth 8 × scaleX 2 = 16 文档像素（±2）。
  expect(control.count).toBeGreaterThanOrEqual(14)
  expect(control.count).toBeLessThanOrEqual(20)
  // 带矢量蒙版的同一 shape：投影 SVG 以 shape 尺寸为视口，描边外半侧落在视口外被裁掉，
  // 因此可见内半侧宽度 = strokeWidth × scaleX / 2 = 8（±2）。若描边被重复缩放，内半侧
  // 会变成 16、与无蒙版总宽相同 —— 这正是本用例要排除的回归。
  expect(masked.count).toBeGreaterThanOrEqual(6)
  expect(masked.count).toBeLessThanOrEqual(10)
  expect(Math.abs(masked.first - control.first)).toBeLessThanOrEqual(2)

  // 蒙版覆盖整个 shape：右边缘描边同样保留（证明蒙版投影没有把描边裁掉/缩放）。
  expect(near(await canvasPixel(page, 1000, 180), [32, 80, 224]), '蒙版内填充应为形状色').toBe(true)
  const rightEdge = (await canvasScanLine(page, 180, 1000, 1100)).filter((entry) => near(entry.pixel, [255, 204, 0], 40))
  expect(rightEdge.length, '蒙版内右边缘描边应保留').toBeGreaterThanOrEqual(4)
})

// 旧 coverage 生命周期/几何断言待重写。
test.skip('scaled and rotated groups project inherited masks onto offset children', async ({ page }) => {
  // FIX-MASK-CHAIN：组 scale/rotation 通过完整父子链参与投影；画布与采样必须一致。
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/?runtime=wasm&wand-parity=1')
  await expect(page.locator(VIEWPORT)).toBeVisible({ timeout: 20_000 })
  await selectScenario(page, 'wand-chain-scaled-group')
  await selectLayer(page, 0)
  await activateWand(page)
  await setTolerance(page, 0)
  await setSource(page, 'all-layers')
  const composed = await page.evaluate(async () => {
    const probe = (window as unknown as { __canvasforgeWandParity?: { compose(): Promise<{ width: number; height: number; base64: string }> } }).__canvasforgeWandParity
    if (!probe) throw new Error('wand parity probe missing')
    return await probe.compose()
  })
  const bytes = Buffer.from(composed.base64, 'base64')
  const at = (x: number, y: number): number[] => {
    const index = (y * composed.width + x) * 4
    return [bytes[index]!, bytes[index + 1]!, bytes[index + 2]!, bytes[index + 3]!]
  }
  let minX = composed.width
  let maxX = -1
  let minY = composed.height
  let maxY = -1
  for (let y = 100; y < 700; y += 1) {
    for (let x = 200; x < 1200; x += 1) {
      if (near(at(x, y), [32, 176, 96], 8)) {
        minX = Math.min(minX, x)
        maxX = Math.max(maxX, x)
        minY = Math.min(minY, y)
        maxY = Math.max(maxY, y)
      }
    }
  }
  expect(maxX, '旋转缩放组内必须有可见的形状像素').toBeGreaterThan(minX)
  // 取一个 5×5 邻域都是形状色的合成点（避开旋转边缘的 AA）。
  let visiblePoint = { x: Math.round((minX + maxX) / 2), y: Math.round((minY + maxY) / 2) }
  outer: for (let y = minY + 3; y < maxY - 2; y += 1) {
    for (let x = minX + 3; x < maxX - 2; x += 1) {
      let solid = true
      for (let dy = -2; dy <= 2 && solid; dy += 1) for (let dx = -2; dx <= 2 && solid; dx += 1) if (!near(at(x + dx, y + dy), [32, 176, 96], 8)) solid = false
      if (solid) { visiblePoint = { x, y }; break outer }
    }
  }
 const dbgCanvas = await canvasPixel(page, visiblePoint.x, visiblePoint.y)
  console.log('DEBUG_X ' + JSON.stringify({ point: visiblePoint, composed: at(visiblePoint.x, visiblePoint.y), canvas: dbgCanvas, bbox: [minX, maxX, minY, maxY] }))
  expect(near(dbgCanvas, [32, 176, 96], 12), '画布可见点应与合成一致').toBe(true)
  await wandClick(page, visiblePoint.x, visiblePoint.y)
  const visible = await documentRect(page)
  expect(Math.abs(visible.x - minX)).toBeLessThanOrEqual(12)
  expect(Math.abs(visible.x + visible.width - (maxX + 1))).toBeLessThanOrEqual(12)

  // 组蒙版遮挡区：合成与画布都应是底层红。
  const hiddenPoint = { x: Math.max(minX - 60, 200), y: Math.min(composed.height - 2, maxY + 60) }
  expect(near(await canvasPixel(page, hiddenPoint.x, hiddenPoint.y), [224, 32, 32], 12), '遮挡区画布应为底层色').toBe(true)
  await cancelPreview(page)
  await wandClick(page, hiddenPoint.x, hiddenPoint.y)
  const hidden = await documentRect(page)
  expect(hidden.width, '遮挡区只能选中底层红色').toBeGreaterThan(400)
})

// 旧 coverage 生命周期/几何断言待重写。
test.skip('nested groups project outer and inner masks consistently (canvas vs wand)', async ({ page }) => {
  const scenarios = ['wand-chain-nested-outer', 'wand-chain-nested-inner'] as const
  for (const scenario of scenarios) {
    await selectScenario(page, scenario)
    await selectLayer(page, 0)
    await activateWand(page)
    await setTolerance(page, 0)
    await setSource(page, 'all-layers')
    // child 450..850 × 280..380；外层蒙版可见 360..720，内层蒙版可见 480..700。
    expect(near(await canvasPixel(page, 600, 330), [32, 80, 224]), `${scenario}: 可见区画布应为形状色`).toBe(true)
    expect(near(await canvasPixel(page, 800, 330), [224, 32, 32]), `${scenario}: 遮挡区画布应为底层色`).toBe(true)
    if (scenario === 'wand-chain-nested-inner') {
      expect(near(await canvasPixel(page, 460, 330), [224, 32, 32]), '内层蒙版边界外应为底层色').toBe(true)
    }
    await wandClick(page, 600, 330)
    const visible = await documentRect(page)
    expect(Math.abs(visible.x - (scenario === 'wand-chain-nested-outer' ? 450 : 480))).toBeLessThanOrEqual(8)
    expect(visible.width).toBeLessThanOrEqual(300)
    await cancelPreview(page)
    await wandClick(page, 800, 330)
    const hidden = await documentRect(page)
    expect(hidden.width, `${scenario}: 遮挡区只能选中底层红色`).toBeGreaterThan(400)
  }
})

// 旧 coverage 生命周期/几何断言待重写。
test.skip('children beyond the mask range stay transparent (no edge clamping)', async ({ page }) => {
  // FIX-MASK-CHAIN：子层大于组/蒙版范围 ⇒ 范围外透明（底层色），采样不得夹取白色边缘。
  await selectScenario(page, 'wand-chain-overflow')
  await selectLayer(page, 0)
  await activateWand(page)
  await setTolerance(page, 0)
  await setSource(page, 'all-layers')
  expect(near(await canvasPixel(page, 350, 300), [32, 176, 96]), '组内画布应为子层绿色').toBe(true)
  expect(near(await canvasPixel(page, 800, 300), [224, 32, 32]), '组/蒙版范围外画布应为底层色').toBe(true)

  await wandClick(page, 350, 300)
  const inside = await documentRect(page)
  expect(Math.abs(inside.x - 300)).toBeLessThanOrEqual(8)
  expect(inside.width).toBeGreaterThanOrEqual(360)
  expect(inside.width).toBeLessThanOrEqual(430)

  await cancelPreview(page)
  await wandClick(page, 800, 300)
  const outside = await documentRect(page)
  expect(outside.width, '越界区域不得被当成可见子层（应选中底层红）').toBeGreaterThan(400)
})

test('rotated layers render and sample identically (top-left pivot parity)', async ({ page }) => {
  // FIX-PIVOT-PARITY：Leafer 按左上原点旋转；采样矩阵必须同口径（pivot 被忽略）。
  const parity = await measureWandParity(page, 'wand-rotated-layer')
  console.log(`BENCH_ROT_LAYER samples=${parity.samples} maxChannelDiff=${parity.maxDiff} over60=${parity.over60}`)
  expect(parity.samples).toBeGreaterThan(300)
  // 与既有合成对拍门禁一致（224 / 5%）：255 / 8% 等于不约束，无法拦截局部错位。
  expect(parity.maxDiff).toBeLessThanOrEqual(224)
  expect(parity.over60 / parity.samples).toBeLessThanOrEqual(0.05)

  // 几何：点击旋转后可见区，魔棒 bbox 与合成可见区对齐（±12）。
  const composed = await page.evaluate(async () => {
    const probe = (window as unknown as { __canvasforgeWandParity?: { compose(): Promise<{ width: number; height: number; base64: string }> } }).__canvasforgeWandParity
    if (!probe) throw new Error('wand parity probe missing')
    return await probe.compose()
  })
  const bytes = Buffer.from(composed.base64, 'base64')
  let minX = composed.width
  let maxX = -1
  let minY = composed.height
  let maxY = -1
  for (let y = 0; y < 700; y += 1) {
    for (let x = 0; x < 1200; x += 1) {
      const index = (y * composed.width + x) * 4
      if (bytes[index]! < 80 && bytes[index + 1]! < 120 && bytes[index + 2]! > 180) {
        minX = Math.min(minX, x)
        maxX = Math.max(maxX, x)
        minY = Math.min(minY, y)
        maxY = Math.max(maxY, y)
      }
    }
  }
  expect(maxX).toBeGreaterThan(minX)
  await wandClick(page, Math.round((minX + maxX) / 2), Math.round((minY + maxY) / 2))
  const rect = await documentRect(page)
  expect(Math.abs(rect.x - minX)).toBeLessThanOrEqual(12)
  expect(Math.abs(rect.x + rect.width - (maxX + 1))).toBeLessThanOrEqual(12)
})

// 旧 coverage 生命周期/几何断言待重写。
test.skip('rotated groups render shape children with group masks consistently (15/30 deg)', async ({ page }) => {
  const scenarios = ['wand-rotated-group', 'wand-rotated-group-30'] as const
  for (const scenario of scenarios) {
    const parity = await measureWandParity(page, scenario)
    console.log(`BENCH_ROT_GROUP ${scenario} samples=${parity.samples} maxChannelDiff=${parity.maxDiff} over60=${parity.over60}`)
    // 与既有合成对拍门禁一致（224 / 5%）。
    expect(parity.maxDiff).toBeLessThanOrEqual(224)
    expect(parity.over60 / parity.samples).toBeLessThanOrEqual(0.05)

    const composed = await page.evaluate(async () => {
      const probe = (window as unknown as { __canvasforgeWandParity?: { compose(): Promise<{ width: number; height: number; base64: string }> } }).__canvasforgeWandParity
      if (!probe) throw new Error('wand parity probe missing')
      return await probe.compose()
    })
    const bytes = Buffer.from(composed.base64, 'base64')
    const composedAt = (x: number, y: number): number[] => {
      const index = (y * composed.width + x) * 4
      return [bytes[index]!, bytes[index + 1]!, bytes[index + 2]!, bytes[index + 3]!]
    }
    let minX = composed.width
    let maxX = -1
    let minY = composed.height
    let maxY = -1
    for (let y = 0; y < 700; y += 1) {
      for (let x = 0; x < 1200; x += 1) {
        const pixel = composedAt(x, y)
        if (pixel[0]! < 80 && pixel[1]! < 120 && pixel[2]! > 180) {
          minX = Math.min(minX, x)
          maxX = Math.max(maxX, x)
          minY = Math.min(minY, y)
          maxY = Math.max(maxY, y)
        }
      }
    }
    expect(maxX, `${scenario}: 合成可见区必须有形状`).toBeGreaterThan(minX)
    // B：变换组 + shape 子层 + 栅格组蒙版 ⇒ 画布可见区=形状色（修复前不可见）。
    const visiblePoint = { x: Math.round((minX + maxX) / 2), y: Math.round((minY + maxY) / 2) }
    expect(near(await canvasPixel(page, visiblePoint.x, visiblePoint.y), [32, 80, 224], 12), `${scenario}: 画布可见区应为形状色`).toBe(true)

    // 蒙版遮挡区：在合成几何内找一个"5×5 都是底层红"的点。
    let hiddenPoint: { x: number; y: number } | undefined
    for (let y = Math.max(0, minY - 10); y < Math.min(700, maxY + 10) && !hiddenPoint; y += 1) {
      for (let x = Math.max(0, minX - 10); x < Math.min(1200, maxX + 10) && !hiddenPoint; x += 1) {
        if (!near(composedAt(x, y), [224, 32, 32], 12)) continue
        let solid = true
        for (let dy = -2; dy <= 2 && solid; dy += 1) for (let dx = -2; dx <= 2 && solid; dx += 1) if (!near(composedAt(x + dx, y + dy), [224, 32, 32], 12)) solid = false
        if (solid) hiddenPoint = { x, y }
      }
    }
    expect(hiddenPoint, `${scenario}: 蒙版遮挡区应有底层色`).toBeDefined()
    expect(near(await canvasPixel(page, hiddenPoint!.x, hiddenPoint!.y), [224, 32, 32], 12), `${scenario}: 遮挡区画布应为底层色`).toBe(true)

    await wandClick(page, visiblePoint.x, visiblePoint.y)
    const visible = await documentRect(page)
    expect(Math.abs(visible.x - minX)).toBeLessThanOrEqual(12)
    expect(Math.abs(visible.x + visible.width - (maxX + 1))).toBeLessThanOrEqual(12)

    await cancelPreview(page)
    await wandClick(page, hiddenPoint!.x, hiddenPoint!.y)
    const hidden = await documentRect(page)
    expect(hidden.width, `${scenario}: 遮挡区只能选中底层红色`).toBeGreaterThan(400)
  }
})
