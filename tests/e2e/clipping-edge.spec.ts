import { createHash } from 'node:crypto'
import { expect, test, type Download, type Page } from '@playwright/test'

test.use({ locale: 'en-US' })

/**
 * CLIP-EDGE-02：裁剪专项端到端验收。
 *
 * 1) clipped text 双击内联编辑：Leafer 官方 inner editor 只注册给 Text tag，而被裁剪层在场景里是
 *    proxy Rect ⇒ 引擎为其挂一个与文档空间对齐的镜像 Text 作为编辑目标；编辑结果写回文档并刷新
 *    clipping 纹理，选择/拖拽不受影响。
 * 2) 被裁剪层位于带 scale/rotation 的父组内时，overlay 不得二次变换：画布像素与导出必须一致
 *    （内部平色点相等；红色内容包围盒相差 ≤ 1px）。
 * 3) 保存 .canvasforge → 刷新页面 → 重新打开：徽标/base/像素一致，且可继续 unclip/reclip。
 * 4) 超宽画布自动降采样：不报 CLIPPING_RASTER_TOO_LARGE，内容仍按窗口正确显示。
 */

const VIEWPORT = '[data-canvasforge-region="canvas-viewport"]'
const LAYERS = '[data-canvasforge-region="layers-panel"]'
const PROPERTIES = '[data-canvasforge-region="properties-panel"]'
const EXPORT = '[data-canvasforge-action="export-png"]'
const PROJECT_BAR = '[data-canvasforge-region="project-bar"]'
const SAVE = '[data-canvasforge-project-action="save"]'
const FILE_INPUT = '[data-canvasforge-project-file]'
const PROJECT_STATUS = '[data-canvasforge-project-status]'
const UNDO = 'xpath=//*[@data-canvasforge-region="context-options"][not(ancestor::*[@data-canvasforge-region="mask-editor-modal"])]//*[@data-canvasforge-action="undo"]'

async function open(page: Page, scenario: string): Promise<void> {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/?runtime=wasm&project-test=1')
  await expect(page.locator(VIEWPORT)).toBeVisible({ timeout: 20_000 })
  await expect(page.locator(EXPORT)).toBeEnabled({ timeout: 30_000 })
  if (scenario !== 'default') {
    await page.getByLabel('Scenario').selectOption(scenario)
    await page.waitForTimeout(700)
  }
}

async function canvasPixels(page: Page, points: Array<[number, number]>): Promise<Array<number[] | null>> {
  return page.evaluate((pts) => {
    const viewport = document.querySelector<HTMLElement>('[data-canvasforge-region="canvas-viewport"]')
    if (!viewport) return pts.map(() => null)
    const viewportRect = viewport.getBoundingClientRect()
    const [zoom, panX, panY] = (viewport.getAttribute('data-canvasforge-viewport') ?? '1,0,0').split(',').map(Number) as [number, number, number]
    const canvases = [...viewport.querySelectorAll('canvas')].reverse()
    return pts.map(([docX, docY]) => {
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

async function canvasPixel(page: Page, x: number, y: number): Promise<number[] | null> {
  return (await canvasPixels(page, [[x, y]]))[0] ?? null
}

/** 文档矩形内接近某颜色的像素数（用于证明 clipping 纹理确实随文档刷新）。 */
async function countColor(
  page: Page,
  area: { x: number; y: number; width: number; height: number },
  color: readonly number[],
  tolerance = 40,
): Promise<number> {
  return page.evaluate(([rect, rgb, tol]) => {
    const viewport = document.querySelector<HTMLElement>('[data-canvasforge-region="canvas-viewport"]')
    if (!viewport) return 0
    const viewportRect = viewport.getBoundingClientRect()
    const [zoom, panX, panY] = (viewport.getAttribute('data-canvasforge-viewport') ?? '1,0,0').split(',').map(Number) as [number, number, number]
    const canvases = [...viewport.querySelectorAll('canvas')].reverse()
    for (const canvas of canvases) {
      const context = canvas.getContext('2d', { willReadFrequently: true })
      if (!context) continue
      const view = canvas.getBoundingClientRect()
      const dpr = view.width > 0 ? canvas.width / view.width : 1
      const x = Math.round((panX + rect.x * zoom - (view.left - viewportRect.left)) * dpr)
      const y = Math.round((panY + rect.y * zoom - (view.top - viewportRect.top)) * dpr)
      const width = Math.max(1, Math.round(rect.width * zoom * dpr))
      const height = Math.max(1, Math.round(rect.height * zoom * dpr))
      if (x < 0 || y < 0 || x + width > canvas.width || y + height > canvas.height) continue
      const data = context.getImageData(x, y, width, height).data
      let count = 0
      for (let index = 0; index < data.length; index += 4) {
        if ((data[index + 3] ?? 0) === 0) continue
        if (rgb.every((value: number, channel: number) => Math.abs((data[index + channel] ?? 0) - value) <= tol)) count += 1
      }
      if (count > 0) return count
    }
    return 0
  }, [area, color, tolerance] as const)
}

/** 画布区域内的颜色覆盖率（0..1，按设备像素归一化 ⇒ webkit 的 2x DPR 不影响判据）。 */
async function canvasCoverage(
  page: Page,
  area: { x: number; y: number; width: number; height: number },
  color: readonly number[],
  tolerance = 40,
): Promise<number> {
  const { hits, pixels } = await page.evaluate(([rect, rgb, tol]) => {
    const viewport = document.querySelector<HTMLElement>('[data-canvasforge-region="canvas-viewport"]')
    if (!viewport) return { hits: 0, pixels: 1 }
    const viewportRect = viewport.getBoundingClientRect()
    const [zoom, panX, panY] = (viewport.getAttribute('data-canvasforge-viewport') ?? '1,0,0').split(',').map(Number) as [number, number, number]
    for (const canvas of [...viewport.querySelectorAll('canvas')].reverse()) {
      const context = canvas.getContext('2d', { willReadFrequently: true })
      if (!context) continue
      const view = canvas.getBoundingClientRect()
      const dpr = view.width > 0 ? canvas.width / view.width : 1
      const x = Math.round((panX + rect.x * zoom - (view.left - viewportRect.left)) * dpr)
      const y = Math.round((panY + rect.y * zoom - (view.top - viewportRect.top)) * dpr)
      const width = Math.max(1, Math.round(rect.width * zoom * dpr))
      const height = Math.max(1, Math.round(rect.height * zoom * dpr))
      if (x < 0 || y < 0 || x + width > canvas.width || y + height > canvas.height) continue
      const data = context.getImageData(x, y, width, height).data
      let hits = 0
      for (let index = 0; index < data.length; index += 4) {
        if ((data[index + 3] ?? 0) === 0) continue
        if (rgb.every((value: number, channel: number) => Math.abs((data[index + channel] ?? 0) - value) <= tol)) hits += 1
      }
      if (hits === 0) continue
      return { hits, pixels: width * height }
    }
    return { hits: 0, pixels: 1 }
  }, [area, color, tolerance] as const)
  return hits / Math.max(1, pixels)
}

/** 导出图上同一区域的颜色覆盖率（导出 1x = 文档坐标）。 */
async function exportCoverage(
  page: Page,
  area: { x: number; y: number; width: number; height: number },
  color: readonly number[],
  tolerance = 40,
): Promise<number> {
  const bytes = await exportBytes(page)
  return decodeInPage<number>(page, bytes, `
    const data = context.getImageData(0, 0, width, height).data
    let hits = 0
    let pixels = 0
    for (let y = ${area.y}; y < ${area.y + area.height}; y += 1) {
      for (let x = ${area.x}; x < ${area.x + area.width}; x += 1) {
        pixels += 1
        const index = (y * width + x) * 4
        if ((data[index + 3] ?? 0) === 0) continue
        if (${JSON.stringify(color)}.every((value, channel) => Math.abs((data[index + channel] ?? 0) - value) <= ${tolerance})) hits += 1
      }
    }
    return hits / Math.max(1, pixels)
  `)
}

function near(actual: number[] | null, expected: readonly number[], tolerance = 24): boolean {
  return Boolean(actual && actual.length >= 3 && expected.every((value, index) => Math.abs(actual[index]! - value) <= tolerance))
}

async function downloadBytes(download: Download): Promise<Buffer> {
  const stream = await download.createReadStream()
  const chunks: Buffer[] = []
  for await (const chunk of stream) chunks.push(Buffer.from(chunk))
  return Buffer.concat(chunks)
}

async function exportBytes(page: Page): Promise<Buffer> {
  const downloadPromise = page.waitForEvent('download')
  await page.locator(EXPORT).click()
  return downloadBytes(await downloadPromise)
}

async function saveProject(page: Page): Promise<Buffer> {
  const downloadPromise = page.waitForEvent('download', { timeout: 20_000 })
  await page.locator(SAVE).click()
  return downloadBytes(await downloadPromise)
}

function sha256(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex')
}

async function decodeInPage<T>(page: Page, bytes: Buffer, reader: string): Promise<T> {
  return page.evaluate(async ([base64, source]) => {
    const binary = atob(base64)
    const data = new Uint8Array(binary.length)
    for (let index = 0; index < binary.length; index += 1) data[index] = binary.charCodeAt(index)
    const bitmap = await createImageBitmap(new Blob([data], { type: 'image/png' }))
    const canvas = document.createElement('canvas')
    canvas.width = bitmap.width
    canvas.height = bitmap.height
    const context = canvas.getContext('2d')!
    context.drawImage(bitmap, 0, 0)
    // eslint-disable-next-line @typescript-eslint/no-implied-eval
    return (new Function('context', 'width', 'height', source) as (c: CanvasRenderingContext2D, w: number, h: number) => unknown)(context, canvas.width, canvas.height)
  }, [bytes.toString('base64'), reader] as const) as Promise<T>
}

/** 导出 PNG 里若干像素（导出坐标 = 文档坐标）。 */
async function exportPixels(page: Page, points: Array<[number, number]>): Promise<number[][]> {
  const bytes = await exportBytes(page)
  return decodeInPage<number[][]>(page, bytes, `
    return points.map(([x, y]) => [...context.getImageData(x, y, 1, 1).data])
  `.replace('points', JSON.stringify(points)))
}

/** 导出 PNG 里"红色内容"的包围盒（文档坐标）。 */
async function exportRedBox(page: Page): Promise<{ minX: number; minY: number; maxX: number; maxY: number } | null> {
  const bytes = await exportBytes(page)
  return decodeInPage(page, bytes, `
    const data = context.getImageData(0, 0, width, height).data
    let minX = Infinity, minY = Infinity, maxX = -1, maxY = -1
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const index = (y * width + x) * 4
        if ((data[index + 3] ?? 0) < 200) continue
        if (data[index] > 170 && data[index + 1] < 90 && data[index + 2] < 90) {
          if (x < minX) minX = x
          if (y < minY) minY = y
          if (x > maxX) maxX = x
          if (y > maxY) maxY = y
        }
      }
    }
    return maxX < 0 ? null : { minX, minY, maxX, maxY }
  `)
}

/** 导出 PNG 里某个文档矩形内接近某颜色的像素数（与画布覆盖度对拍）。 */
async function countExportColor(
  page: Page,
  area: { x: number; y: number; width: number; height: number },
  color: readonly number[],
  tolerance = 40,
): Promise<number> {
  const bytes = await exportBytes(page)
  return decodeInPage<number>(page, bytes, `
    const data = context.getImageData(0, 0, width, height).data
    let count = 0
    for (let y = ${area.y}; y < ${area.y + area.height}; y += 1) {
      for (let x = ${area.x}; x < ${area.x + area.width}; x += 1) {
        const index = (y * width + x) * 4
        if ((data[index + 3] ?? 0) === 0) continue
        if (${JSON.stringify(color)}.every((value, channel) => Math.abs((data[index + channel] ?? 0) - value) <= ${tolerance})) count += 1
      }
    }
    return count
  `)
}

/** 画布上"红色内容"的包围盒（换算回文档坐标），用于与导出对拍。 */
async function canvasRedBox(page: Page): Promise<{ minX: number; minY: number; maxX: number; maxY: number } | null> {
  return page.evaluate(() => {
    const viewport = document.querySelector<HTMLElement>('[data-canvasforge-region="canvas-viewport"]')
    if (!viewport) return null
    const viewportRect = viewport.getBoundingClientRect()
    const [zoom, panX, panY] = (viewport.getAttribute('data-canvasforge-viewport') ?? '1,0,0').split(',').map(Number) as [number, number, number]
    for (const canvas of [...viewport.querySelectorAll('canvas')].reverse()) {
      const context = canvas.getContext('2d', { willReadFrequently: true })
      if (!context) continue
      const view = canvas.getBoundingClientRect()
      const dpr = view.width > 0 ? canvas.width / view.width : 1
      const data = context.getImageData(0, 0, canvas.width, canvas.height).data
      let minX = Infinity, minY = Infinity, maxX = -1, maxY = -1
      for (let py = 0; py < canvas.height; py += 1) {
        for (let px = 0; px < canvas.width; px += 1) {
          const index = (py * canvas.width + px) * 4
          if ((data[index + 3] ?? 0) < 200) continue
          if (!(data[index]! > 170 && data[index + 1]! < 90 && data[index + 2]! < 90)) continue
          const docX = (px / dpr + (view.left - viewportRect.left) - panX) / zoom
          const docY = (py / dpr + (view.top - viewportRect.top) - panY) / zoom
          if (docX < minX) minX = docX
          if (docY < minY) minY = docY
          if (docX > maxX) maxX = docX
          if (docY > maxY) maxY = docY
        }
      }
      if (maxX >= 0 && maxX - minX > 20) return { minX, minY, maxX, maxY }
    }
    return null
  })
}

async function clientPoint(page: Page, docX: number, docY: number): Promise<{ x: number; y: number }> {
  return page.evaluate(([dx, dy]) => {
    const viewport = document.querySelector<HTMLElement>('[data-canvasforge-region="canvas-viewport"]')!
    const rect = viewport.getBoundingClientRect()
    const [zoom, panX, panY] = (viewport.getAttribute('data-canvasforge-viewport') ?? '1,0,0').split(',').map(Number) as [number, number, number]
    return { x: rect.left + panX + dx * zoom, y: rect.top + panY + dy * zoom }
  }, [docX, docY] as const)
}

async function dragCanvas(page: Page, from: [number, number], to: [number, number]): Promise<void> {
  const start = await clientPoint(page, from[0], from[1])
  const mid = await clientPoint(page, (from[0] + to[0]) / 2, (from[1] + to[1]) / 2)
  const end = await clientPoint(page, to[0], to[1])
  await page.mouse.move(start.x, start.y)
  await page.mouse.down()
  await page.mouse.move(mid.x, mid.y, { steps: 4 })
  await page.waitForTimeout(120)
  await page.mouse.move(end.x, end.y, { steps: 4 })
  await page.waitForTimeout(100)
  await page.mouse.up()
  await page.waitForTimeout(400)
}

function layerRow(page: Page, text: string) {
  return page.locator(`${LAYERS} .canvasforge-layer-item`).filter({ hasText: text }).first()
}

async function openSavedProject(page: Page, bytes: Buffer): Promise<void> {
  await page.locator(FILE_INPUT).setInputFiles({ name: 'clip-edge.canvasforge', mimeType: 'application/x-canvasforge', buffer: bytes })
  await expect(page.locator(PROJECT_STATUS)).toHaveAttribute('data-canvasforge-project-status', 'opened', { timeout: 30_000 })
  await expect(page.locator(EXPORT)).toBeEnabled({ timeout: 30_000 })
  await page.waitForTimeout(600)
}

test('edits clipped text inline through the Leafer text editor and refreshes the clipping texture', async ({ page }) => {
  await open(page, 'clipping-raster')
  const yellow = [240, 208, 32] as const
  // 窗口是 base 方块的 320..640；文本 'RASTER' 从 x=100 起，只有落在窗口内的字形可见。
  const visibleTextArea = { x: 330, y: 300, width: 160, height: 80 }
  const leftOfWindow = { x: 110, y: 300, width: 190, height: 80 }
  await expect.poll(() => canvasCoverage(page, visibleTextArea, yellow), { timeout: 10_000 }).toBeGreaterThan(0.03)
  // 与导出一致：窗口内可见的裁剪文字覆盖率与导出相当（DPR 归一化，webkit 2x 也成立）。
  const visibleBefore = await canvasCoverage(page, visibleTextArea, yellow)
  const exportVisibleBefore = await exportCoverage(page, visibleTextArea, yellow)
  expect(Math.abs(visibleBefore - exportVisibleBefore) / Math.max(0.0001, exportVisibleBefore), `visible text canvas=${visibleBefore} export=${exportVisibleBefore}`).toBeLessThan(0.35)

  const editorPoint = await clientPoint(page, 200, 340)
  await page.mouse.dblclick(editorPoint.x, editorPoint.y)
  const editor = page.locator('.leafer-text-editor[contenteditable="true"]')
  await expect(editor).toBeVisible({ timeout: 10_000 })
  // 预填的是文档文案（修复前 proxy Rect 没有 text，Leafer 会把它当 HTML 文本显示 "undefined"）。
  await expect(editor).toHaveText('RASTER')
  await editor.fill('EDITED')
  await editor.press('Escape')
  await expect(editor).toHaveCount(0)

  // 写回文档（属性面板口径）。
  await layerRow(page, 'Clipped text').click()
  await expect(page.locator(`${PROPERTIES} input[aria-label="Text content"]`)).toHaveValue('EDITED')
  // clipping 纹理确实刷新了：较短的 'EDITED' 整段落在窗口左侧 ⇒ 窗口内的黄色字形消失（画布与导出一致）。
  // 'EDITED' 更短且整体落在窗口左侧 ⇒ 窗口内可见字形覆盖率大幅下降（AA 残留允许少量）。
  await expect.poll(() => canvasCoverage(page, visibleTextArea, yellow), { timeout: 10_000 }).toBeLessThan(0.012)
  expect(await exportCoverage(page, visibleTextArea, yellow), 'export agrees the edited text left the window').toBeLessThan(0.012)
  // 左侧区域在裁剪状态下仍不可见。
  expect(await canvasCoverage(page, leftOfWindow, yellow)).toBe(0)

  // 选择/拖拽未被破坏：拖拽后图层 X 变化、窗口边界不动、clipping 关系保持。
  const xInput = page.locator(`${PROPERTIES} input[aria-label="X"]`).first()
  const xBefore = Number(await xInput.inputValue())
  await dragCanvas(page, [200, 340], [320, 340])
  expect(Number(await xInput.inputValue()), 'clipped text moved by the drag').toBeGreaterThan(xBefore + 60)
  expect(near(await canvasPixel(page, 310, 180), [255, 255, 255]), 'base window edge stays fixed').toBe(true)
  await expect(page.locator(`${LAYERS} [data-canvasforge-layer-clipped="playground-clip-text"]`)).toBeVisible()

  // 两次 Undo（拖拽 + 文案编辑）回到编辑前状态。
  await page.locator(UNDO).click()
  await page.waitForTimeout(400)
  await page.locator(UNDO).click()
  await page.waitForTimeout(400)
  await layerRow(page, 'Clipped text').click()
  await expect(page.locator(`${PROPERTIES} input[aria-label="Text content"]`)).toHaveValue('RASTER')
})

test('keeps canvas pixels consistent with export for clipped layers inside a scaled and rotated parent group', async ({ page }) => {
  await open(page, 'clipping-nested')
  // 内部平色点（避开图形边缘）：窗口内红色内容、黄色文字与窗口外白色。
  const interior: Array<[number, number]> = [[360, 260], [420, 280], [330, 470], [380, 480], [740, 560], [60, 40]]
  const canvasSample = await canvasPixels(page, interior)
  const exportSample = await exportPixels(page, interior)
  for (let index = 0; index < interior.length; index += 1) {
    const canvas = canvasSample[index]!
    const exported = exportSample[index]!
    expect(canvas, `canvas pixel missing at ${interior[index]!.join(',')}`).not.toBeNull()
    expect(near(canvas, exported, 24), `canvas != export at ${interior[index]!.join(',')} canvas=${canvas?.join(',')} export=${exported.join(',')}`).toBe(true)
  }
  // 红色内容包围盒：画布（经视口换算回文档坐标）与导出相差 ≤ 1px ⇒ 父组变换没有在 overlay 上二次作用。
  const canvasBox = await canvasRedBox(page)
  const exportBox = await exportRedBox(page)
  expect(canvasBox, 'red content bounding box must exist on canvas').not.toBeNull()
  expect(exportBox, 'red content bounding box must exist in export').not.toBeNull()
  expect(Math.abs(canvasBox!.minX - exportBox!.minX), 'content left edge').toBeLessThanOrEqual(1.5)
  expect(Math.abs(canvasBox!.minY - exportBox!.minY), 'content top edge').toBeLessThanOrEqual(1.5)
  expect(Math.abs(canvasBox!.maxX - exportBox!.maxX), 'content right edge').toBeLessThanOrEqual(1.5)
  expect(Math.abs(canvasBox!.maxY - exportBox!.maxY), 'content bottom edge').toBeLessThanOrEqual(1.5)

  // 继续旋转父组（12° → 27°）：烘焙 overlay 必须随祖先变换刷新（缓存 key 含祖先链），
  // 变换后画布仍与导出一致，且内容包围盒没有累积二次变换。
  await layerRow(page, 'Nested outer group').click()
  const rotation = page.locator(`${PROPERTIES} input[aria-label="Rotation"]`).first()
  await rotation.fill('27')
  await rotation.press('Enter')
  await page.waitForTimeout(700)
  const rotatedCanvas = await canvasRedBox(page)
  const rotatedExport = await exportRedBox(page)
  expect(rotatedCanvas, 'red content box after rotating the parent group').not.toBeNull()
  expect(rotatedExport, 'export box after rotating the parent group').not.toBeNull()
  expect(Math.abs(rotatedCanvas!.minX - rotatedExport!.minX), 'rotated content left edge').toBeLessThanOrEqual(1.5)
  expect(Math.abs(rotatedCanvas!.minY - rotatedExport!.minY), 'rotated content top edge').toBeLessThanOrEqual(1.5)
  expect(Math.abs(rotatedCanvas!.maxX - rotatedExport!.maxX), 'rotated content right edge').toBeLessThanOrEqual(1.5)
  expect(Math.abs(rotatedCanvas!.maxY - rotatedExport!.maxY), 'rotated content bottom edge').toBeLessThanOrEqual(1.5)
  // 旋转确实改变了文档几何（导出为基准）；画布四条边在上面的断言里已与导出对齐 ⇒ 烘焙 overlay 随祖先变换刷新。
  const geometryMoved = Math.abs(rotatedExport!.minX - exportBox!.minX) > 0.5
    || Math.abs(rotatedExport!.minY - exportBox!.minY) > 0.5
    || Math.abs(rotatedExport!.maxX - exportBox!.maxX) > 0.5
    || Math.abs(rotatedExport!.maxY - exportBox!.maxY) > 0.5
  expect(geometryMoved, 'parent rotation must change the exported content geometry').toBe(true)

  // Undo 回到初始父组变换。
  await page.locator(UNDO).click()
  await page.waitForTimeout(600)
  const undoneBox = await canvasRedBox(page)
  expect(undoneBox, 'red content box after undo').not.toBeNull()
  expect(Math.abs(undoneBox!.minX - canvasBox!.minX), 'undo restores the baked overlay').toBeLessThanOrEqual(1.5)
})

test('saves and reopens a clipped document with identical badges, base and pixels, then unclips and reclips', async ({ page }) => {
  await open(page, 'clipping-raster')
  await expect(page.locator(`${LAYERS} [data-canvasforge-layer-clipped]`)).toHaveCount(3)
  await expect.poll(async () => near(await canvasPixel(page, 500, 180), [32, 160, 96], 40), { timeout: 10_000 }).toBe(true)
  const beforeHash = sha256(await exportBytes(page))
  const bytes = await saveProject(page)

  // 刷新（回到初始文档）后再打开保存的 .canvasforge。
  await page.reload()
  await expect(page.locator(VIEWPORT)).toBeVisible({ timeout: 20_000 })
  await expect(page.locator(PROJECT_BAR)).toBeVisible()
  await expect(page.locator(`${LAYERS} [data-canvasforge-layer-clipped]`)).toHaveCount(0)
  await openSavedProject(page, bytes)

  // 徽标 / base / 像素 / 导出字节一致。
  await expect(page.locator(`${LAYERS} [data-canvasforge-layer-clipped]`)).toHaveCount(3)
  await expect(page.locator(`${LAYERS} [data-canvasforge-layer-clipped="playground-clip-text"]`))
    .toHaveAttribute('data-canvasforge-layer-clipped-base', 'playground-clip-base-group')
  await expect.poll(async () => near(await canvasPixel(page, 500, 180), [32, 160, 96], 40), { timeout: 10_000 })
    .toBe(true)
  expect(sha256(await exportBytes(page)), 'export bytes identical after reopen').toBe(beforeHash)

  // 重新打开后 clipped text 仍可内联编辑（第 1 项与保存/打开的交叉验证）。
  const editorPoint = await clientPoint(page, 200, 340)
  await page.mouse.dblclick(editorPoint.x, editorPoint.y)
  const editor = page.locator('.leafer-text-editor[contenteditable="true"]')
  await expect(editor).toBeVisible({ timeout: 10_000 })
  await expect(editor).toHaveText('RASTER')
  await editor.press('Escape')
  await expect(editor).toHaveCount(0)

  // 可继续 unclip → reclip。
  const leftOfWindow = { x: 110, y: 300, width: 190, height: 80 }
  await expect.poll(() => canvasCoverage(page, leftOfWindow, [240, 208, 32]), { timeout: 10_000 }).toBe(0)
  await page.locator(`${LAYERS} [data-canvasforge-layer-unclip="playground-clip-text"]`).click()
  await expect(page.locator(`${LAYERS} [data-canvasforge-layer-clipped]`)).toHaveCount(2)
  // unclip 后文本层直接可见：窗口左侧（x<320）原本被裁掉的文字重新出现。
  await expect.poll(() => canvasCoverage(page, leftOfWindow, [240, 208, 32]), { timeout: 10_000 }).toBeGreaterThan(0.02)
  await page.evaluate(() => {
    const rows = [...document.querySelectorAll<HTMLElement>('[data-canvasforge-region="layers-panel"] .canvasforge-layer-item')]
    const source = rows.find((row) => row.textContent?.includes('Clipped text'))
    if (!source) throw new Error('clip drag source missing')
    const dataTransfer = new DataTransfer()
    ;(window as unknown as { __clipDragDT?: DataTransfer }).__clipDragDT = dataTransfer
    source.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer }))
  })
  await page.waitForTimeout(120)
  await page.evaluate(() => {
    const target = document.querySelector<HTMLElement>('[data-canvasforge-layer-clip-drop="playground-clip-base-group"]')
    const dataTransfer = (window as unknown as { __clipDragDT?: DataTransfer }).__clipDragDT
    if (!target || !dataTransfer) throw new Error('clip drag target missing')
    target.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer }))
    target.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer }))
    ;(window as unknown as { __clipDragDT?: DataTransfer }).__clipDragDT = undefined
  })
  await page.waitForTimeout(120)
  await expect(page.locator(`${LAYERS} [data-canvasforge-layer-clipped="playground-clip-text"]`)).toBeVisible({ timeout: 10_000 })
  // 重新裁剪后又只剩窗口内的文字：左侧区域回到 0。
  await expect.poll(() => canvasCoverage(page, leftOfWindow, [240, 208, 32]), { timeout: 10_000 }).toBe(0)
  await expect(page.locator(UNDO)).toBeEnabled()
  await page.locator(UNDO).click()
  await expect(page.locator(`${LAYERS} [data-canvasforge-layer-clipped]`)).toHaveCount(2)
})

test('downsamples an oversized clipping canvas instead of failing', async ({ page }) => {
  await open(page, 'clipping-large')
  // 5000px 宽 > 4096 上限 ⇒ 自动降采样；不出现画布错误条（错误码横幅）。
  expect(await page.locator('.canvasforge-canvas-error').count()).toBe(0)
  await expect(page.locator(`${LAYERS} [data-canvasforge-layer-clipped]`)).toHaveCount(1)
  // 几何按比例缩放后仍正确：窗口内红色（内容 × base alpha），窗口外白色。
  await expect.poll(async () => near(await canvasPixel(page, 1600, 300), [224, 32, 32], 40), { timeout: 15_000 }).toBe(true)
  expect(near(await canvasPixel(page, 600, 300), [255, 255, 255], 20)).toBe(true)
  expect(near(await canvasPixel(page, 3400, 300), [255, 255, 255], 20)).toBe(true)
  // 导出仍是完整 5000×640 画布。
  const bytes = await exportBytes(page)
  const size = await decodeInPage<{ width: number; height: number }>(page, bytes, 'return { width, height }')
  expect(size).toEqual({ width: 5000, height: 640 })
})
