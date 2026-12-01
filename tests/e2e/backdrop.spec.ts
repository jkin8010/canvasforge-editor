import { createHash } from 'node:crypto'
import { expect, test, type Page } from '@playwright/test'

/** CUT-07-BACKDROP-01：背景检查（文档/透明棋盘/黑/白）仅视图，不影响导出。 */

const VIEWPORT = '[data-canvasforge-region="canvas-viewport"]'
const BACKDROP = '[data-canvasforge-backdrop]'
const CHECKER = '[data-canvasforge-region="backdrop-checker"]'
const EXPORT_BUTTON = '[data-canvasforge-action="export-png"]'
const TOOL_RAIL = '[data-canvasforge-region="tool-rail"]'
const CROP_OPTIONS = '[data-canvasforge-region="crop-options"]'
const CROP_OVERLAY = '[data-canvasforge-region="crop-overlay"]'
const MAIN_UNDO = 'xpath=//*[@data-canvasforge-region="context-options"][not(ancestor::*[@data-canvasforge-region="mask-editor-modal"])]//*[@data-canvasforge-action="undo"]'
const MAIN_REDO = 'xpath=//*[@data-canvasforge-region="context-options"][not(ancestor::*[@data-canvasforge-region="mask-editor-modal"])]//*[@data-canvasforge-action="redo"]'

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
  await expect(page.locator(VIEWPORT)).toBeVisible({ timeout: 20_000 })
  await expect(page.locator(EXPORT_BUTTON)).toBeEnabled({ timeout: 30_000 })
  // 等首帧渲染完成（背景 Rect 需要一次 render）。
  await page.waitForTimeout(400)
}

async function mapping(page: Page): Promise<Mapping> {
  const box = await page.locator(VIEWPORT).boundingBox()
  if (!box) throw new Error('Canvas viewport is not visible')
  const [zoom, panX, panY] = (await page.locator(VIEWPORT).getAttribute('data-canvasforge-viewport'))!.split(',').map(Number) as [number, number, number]
  return { originX: box.x, originY: box.y, zoom, panX, panY }
}

async function toPage(page: Page, docX: number, docY: number): Promise<{ x: number; y: number }> {
  const current = await mapping(page)
  return { x: current.originX + current.panX + docX * current.zoom, y: current.originY + current.panY + docY * current.zoom }
}

/** 取一张截图 clip，在页面内解码 PNG 并采样 clip 内的相对点。 */
async function sampleScreenshot(page: Page, clip: { x: number; y: number; width: number; height: number }, points: ReadonlyArray<{ x: number; y: number }>): Promise<number[][]> {
  const shot = await page.screenshot({ clip })
  return page.evaluate(async ([base64, input]) => {
    const binary = atob(base64)
    const data = new Uint8Array(binary.length)
    for (let index = 0; index < binary.length; index += 1) data[index] = binary.charCodeAt(index)
    const bitmap = await createImageBitmap(new Blob([data], { type: 'image/png' }))
    const canvas = document.createElement('canvas')
    canvas.width = bitmap.width
    canvas.height = bitmap.height
    const context = canvas.getContext('2d')
    if (!context) return input.map(() => [0, 0, 0, 0])
    context.drawImage(bitmap, 0, 0)
    return input.map(({ x, y }) => [...context.getImageData(x, y, 1, 1).data])
  }, [shot.toString('base64'), points] as const)
}

interface RegionColors {
  readonly min: number
  readonly max: number
  readonly pixels: number[][]
}

async function sampleDocRegion(page: Page, docX: number, docY: number, size = 40): Promise<RegionColors> {
  const point = await toPage(page, docX, docY)
  const clip = { x: Math.round(point.x - 10), y: Math.round(point.y - 10), width: size, height: size }
  const points: Array<{ x: number; y: number }> = []
  for (let y = 0; y < size; y += 4) for (let x = 0; x < size; x += 4) points.push({ x, y })
  const pixels = await sampleScreenshot(page, clip, points)
  let min = 255
  let max = 0
  for (const pixel of pixels) {
    const gray = Math.round(((pixel[0] ?? 0) + (pixel[1] ?? 0) + (pixel[2] ?? 0)) / 3)
    min = Math.min(min, gray)
    max = Math.max(max, gray)
  }
  return { min, max, pixels }
}

async function selectBackdrop(page: Page, mode: 'document' | 'transparent' | 'black' | 'white'): Promise<void> {
  await page.locator(BACKDROP).selectOption(mode)
  await page.waitForTimeout(200)
}

async function exportPng(page: Page): Promise<Buffer> {
  const downloadPromise = page.waitForEvent('download')
  await page.locator(EXPORT_BUTTON).click()
  const download = await downloadPromise
  const stream = await download.createReadStream()
  const chunks: Buffer[] = []
  for await (const chunk of stream) chunks.push(Buffer.from(chunk))
  return Buffer.concat(chunks)
}

function sha256(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex')
}

test('document/transparent/black/white backdrops render correctly and restore', async ({ page }) => {
  await openPlayground(page)
  await expect(page.locator(BACKDROP)).toHaveValue('document')

  // 1) 默认文档背景（画布角落远离主体）= 白。
  const documentDefault = await sampleDocRegion(page, 20, 20)
  expect(documentDefault.min).toBeGreaterThanOrEqual(240)
  expect(documentDefault.max).toBeGreaterThanOrEqual(250)

  // 2) 透明棋盘：同一区域出现浅/深两种明显不同的灰度（不得为纯白/纯黑）。
  await selectBackdrop(page, 'transparent')
  await expect(page.locator(CHECKER)).toHaveCount(1)
  const checker = await sampleDocRegion(page, 20, 20)
  expect(checker.min).toBeLessThanOrEqual(235)
  expect(checker.max).toBeGreaterThanOrEqual(245)
  expect(checker.max - checker.min).toBeGreaterThan(10)
  expect(checker.min).toBeGreaterThan(5)

  // 3) 黑底 / 白底。
  await selectBackdrop(page, 'black')
  await expect(page.locator(CHECKER)).toHaveCount(0)
  const black = await sampleDocRegion(page, 20, 20)
  expect(black.max).toBeLessThanOrEqual(20)
  await selectBackdrop(page, 'white')
  const white = await sampleDocRegion(page, 20, 20)
  expect(white.min).toBeGreaterThanOrEqual(240)

  // 4) 切回文档背景恢复原色。
  await selectBackdrop(page, 'document')
  const restored = await sampleDocRegion(page, 20, 20)
  expect(restored.min).toBeGreaterThanOrEqual(240)
  expect(restored.max).toBeGreaterThanOrEqual(250)

  // 画布外仍为编辑器背景（四种模式下一致，clip veil 遮住引擎内容）。
  const outsidePoint = await toPage(page, -12, -12)
  const outsideClip = { x: Math.round(outsidePoint.x), y: Math.round(outsidePoint.y), width: 8, height: 8 }
  const outsideSamples: number[][] = []
  for (const mode of ['document', 'transparent', 'black', 'white'] as const) {
    await selectBackdrop(page, mode)
    const pixels = await sampleScreenshot(page, outsideClip, [{ x: 4, y: 4 }])
    outsideSamples.push(pixels[0]!)
  }
  for (const sample of outsideSamples) {
    expect(Math.abs((sample[0] ?? 0) - (outsideSamples[0]![0] ?? 0))).toBeLessThanOrEqual(2)
    expect(Math.abs((sample[1] ?? 0) - (outsideSamples[0]![1] ?? 0))).toBeLessThanOrEqual(2)
    expect(Math.abs((sample[2] ?? 0) - (outsideSamples[0]![2] ?? 0))).toBeLessThanOrEqual(2)
  }
})

test('backdrop switching never changes exported bytes or history state', async ({ page }) => {
  await openPlayground(page)
  await expect(page.locator(MAIN_UNDO)).toBeDisabled()
  await expect(page.locator(MAIN_REDO)).toBeDisabled()

  const modes = ['document', 'transparent', 'black', 'white'] as const
  const hashes: string[] = []
  for (const mode of modes) {
    await selectBackdrop(page, mode)
    hashes.push(sha256(await exportPng(page)))
  }
  expect(new Set(hashes).size).toBe(1)
  await expect(page.locator(MAIN_UNDO)).toBeDisabled()
  await expect(page.locator(MAIN_REDO)).toBeDisabled()

  // 有历史时切换背景也不改变 Undo/Redo 可用性（无 History 写入）。
  await page.locator(TOOL_RAIL).getByRole('button', { name: 'Crop', exact: true }).click()
  await expect(page.locator(CROP_OPTIONS)).toBeVisible()
  const start = await toPage(page, 300, 200)
  const end = await toPage(page, 700, 500)
  await page.mouse.move(start.x, start.y)
  await page.mouse.down()
  await page.mouse.move(end.x, end.y, { steps: 8 })
  await page.mouse.up()
  await expect(page.locator(CROP_OVERLAY)).toBeVisible()
  await page.locator('[data-canvasforge-crop-action="apply"]').click()
  await expect(page.locator(MAIN_UNDO)).toBeEnabled()
  const undoWasEnabled = await page.locator(MAIN_UNDO).isEnabled()
  for (const mode of modes) await selectBackdrop(page, mode)
  expect(await page.locator(MAIN_UNDO).isEnabled()).toBe(undoWasEnabled)
  await expect(page.locator(MAIN_REDO)).toBeDisabled()
})
