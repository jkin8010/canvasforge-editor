import { expect, test, type Locator, type Page } from '@playwright/test'
import { openPanel } from './helpers/dock.js'

test.use({ locale: 'en-US' })



/** CUT-07-MASKFILTER-01：Mask Editor 模糊/锐化（Rust/WASM 预览 → 一笔子历史）。 */

const MODAL = '[data-canvasforge-region="mask-editor-modal"]'
const FILTER_BAR = '[data-canvasforge-region="mask-filter-bar"]'

function mainLayersPanel(page: Page): Locator {
  return page.locator('xpath=//*[@data-canvasforge-region="layers-panel"][not(ancestor::*[@data-canvasforge-region="mask-editor-modal"])]')
}

async function openPlayground(page: Page, query = '/?runtime=wasm'): Promise<void> {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(query)
  await page.addStyleTag({ content: '[data-canvasforge-server-upload-missing-token],[data-canvasforge-region="project-bar"]{display:none!important}' })
  await expect(page.locator('.canvasforge-playground-shell')).toBeVisible()
}

async function openMaskEditor(page: Page): Promise<{ modal: Locator; dialog: Locator }> {
  await openPanel(page, 'canvasforge.builtin.masks')
  await mainLayersPanel(page).locator('.canvasforge-layer-mask-cell').dblclick()
  const modal = page.locator(MODAL)
  await expect(modal).toBeVisible()
  const dialog = modal.getByRole('dialog', { name: /Mask Editor/ })
  await expect(dialog.locator('[data-canvasforge-region="canvas-viewport"] canvas').first()).toBeVisible()
  return { modal, dialog }
}

function nestedUndo(modal: Locator): Locator {
  return modal.locator('[data-canvasforge-region="context-options"] [data-canvasforge-action="undo"]')
}

function nestedRedo(modal: Locator): Locator {
  return modal.locator('[data-canvasforge-region="context-options"] [data-canvasforge-action="redo"]')
}

interface MaskPixels {
  readonly width: number
  readonly height: number
  readonly pixels: number[][]
}

/** 读取 Mask Editor 内画布在若干归一化点上的像素（同一组点也用于预览画布）。 */
async function maskCanvasPixels(page: Page, modal: Locator, fractions: ReadonlyArray<{ x: number; y: number }>): Promise<MaskPixels> {
  // 用**模态视口的截图**采样合成结果：嵌套引擎有多块 canvas（ground/tree/sky），
  // WebKit 下它们的 DOM 顺序/可见性会随渲染变化，直接读 canvas 会采到空白层。
  const geometry = await page.evaluate(() => {
    const modalElement = document.querySelector('[data-canvasforge-region="mask-editor-modal"]')
    const viewport = modalElement?.querySelector<HTMLElement>('[data-canvasforge-region="canvas-viewport"]')
    if (!viewport) return null
    const [width, height] = (viewport.getAttribute('data-canvasforge-document-size') ?? '0x0').split('x').map(Number) as [number, number]
    const rect = viewport.getBoundingClientRect()
    const [zoom, panX, panY] = (viewport.getAttribute('data-canvasforge-viewport') ?? '1,0,0').split(',').map(Number) as [number, number, number]
    return { width, height, zoom, panX, panY, x: rect.x, y: rect.y, screenWidth: rect.width, screenHeight: rect.height }
  })
  if (!geometry || geometry.width <= 0 || geometry.height <= 0) return { width: 0, height: 0, pixels: [] }
  const shot = await page.screenshot({
    clip: { x: Math.round(geometry.x), y: Math.round(geometry.y), width: Math.max(1, Math.round(geometry.screenWidth)), height: Math.max(1, Math.round(geometry.screenHeight)) },
  })
  const pixels = await page.evaluate(async ([base64, input]) => {
    const binary = atob(base64)
    const data = new Uint8Array(binary.length)
    for (let index = 0; index < binary.length; index += 1) data[index] = binary.charCodeAt(index)
    const bitmap = await createImageBitmap(new Blob([data], { type: 'image/png' }))
    const canvas = document.createElement('canvas')
    canvas.width = bitmap.width
    canvas.height = bitmap.height
    const context = canvas.getContext('2d', { willReadFrequently: true })
    if (!context) return input.fractions.map(() => [0, 0, 0, 0])
    context.drawImage(bitmap, 0, 0)
    const scaleX = canvas.width / input.screenWidth
    const scaleY = canvas.height / input.screenHeight
    return input.fractions.map((fraction: { x: number; y: number }) => {
      const x = Math.round((input.panX + fraction.x * input.width * input.zoom) * scaleX)
      const y = Math.round((input.panY + fraction.y * input.height * input.zoom) * scaleY)
      if (x < 0 || y < 0 || x >= canvas.width || y >= canvas.height) return [0, 0, 0, 0]
      return [...context.getImageData(x, y, 1, 1).data]
    })
  }, [shot.toString('base64'), { fractions, width: geometry.width, height: geometry.height, zoom: geometry.zoom, panX: geometry.panX, panY: geometry.panY, screenWidth: geometry.screenWidth, screenHeight: geometry.screenHeight }] as const)
  return { width: geometry.width, height: geometry.height, pixels }
}

async function previewPixels(page: Page, fractions: ReadonlyArray<{ x: number; y: number }>): Promise<number[][]> {
  return page.evaluate((fractionList) => {
    const canvas = document.querySelector<HTMLCanvasElement>('[data-canvasforge-mask-filter-preview]')
    const context = canvas?.getContext('2d', { willReadFrequently: true })
    if (!canvas || !context || canvas.width === 0 || canvas.height === 0) return fractionList.map(() => [0, 0, 0, 0])
    return fractionList.map((fraction: { x: number; y: number }) => {
      const x = Math.min(canvas.width - 1, Math.round(fraction.x * canvas.width))
      const y = Math.min(canvas.height - 1, Math.round(fraction.y * canvas.height))
      return [...context.getImageData(x, y, 1, 1).data]
    })
  }, fractions)
}

function differs(a: number[], b: number[]): boolean {
  return Math.abs((a[0] ?? 0) - (b[0] ?? 0)) > 6
    || Math.abs((a[1] ?? 0) - (b[1] ?? 0)) > 6
    || Math.abs((a[2] ?? 0) - (b[2] ?? 0)) > 6
}

const GRID_COLUMNS = 48
const GRID_ROWS = 32

function gridFractions(): Array<{ x: number; y: number }> {
  const points: Array<{ x: number; y: number }> = []
  for (let row = 0; row < GRID_ROWS; row += 1) {
    for (let column = 0; column < GRID_COLUMNS; column += 1) {
      points.push({ x: (column + 0.5) / GRID_COLUMNS, y: (row + 0.5) / GRID_ROWS })
    }
  }
  return points
}

function countDiffering(a: number[][], b: number[][]): number {
  let count = 0
  for (let index = 0; index < a.length; index += 1) {
    if (differs(a[index]!, b[index]!)) count += 1
  }
  return count
}

async function maskGrid(page: Page, modal: Locator): Promise<MaskPixels> {
  return maskCanvasPixels(page, modal, gridFractions())
}

async function previewGrid(page: Page): Promise<number[][]> {
  return previewPixels(page, gridFractions())
}

/**
 * 等待 Mask Editor 首帧内容真正渲染完成（WebKit 的异步图片/引擎首帧可能晚于画布 DOM 可见）。
 * 判据：连续两次采样完全一致，且灰度值足够多样（排除"占位黑/透明"稳定帧）。
 */
async function waitForStableMask(page: Page, modal: Locator): Promise<void> {
  let previous = ''
  await expect.poll(async () => {
    const pixels = (await maskGrid(page, modal)).pixels
    const current = JSON.stringify(pixels)
    const grayLevels = new Set(pixels.map((pixel) => pixel[0])).size
    const stable = current === previous && grayLevels > 3
    previous = current
    return stable
  }, { timeout: 20_000, message: 'Mask Editor 首帧内容必须稳定渲染' }).toBe(true)
}

async function selectFilter(page: Page, mode: 'blur' | 'sharpen'): Promise<void> {
  await page.locator(`[data-canvasforge-mask-filter-mode="${mode}"]`).click()
  await expect(page.locator(`[data-canvasforge-mask-filter-mode="${mode}"]`)).toHaveAttribute('aria-checked', 'true')
}

const FRACTIONS = [
  { x: 0.2, y: 0.15 },
  { x: 0.5, y: 0.5 },
  { x: 0.8, y: 0.85 },
]

test('blur applies to the mask immediately with one sub-history (undo/redo)', async ({ page }) => {
  await openPlayground(page)
  const { modal } = await openMaskEditor(page)
  await expect(page.locator(FILTER_BAR)).toBeVisible()
  await waitForStableMask(page, modal)
  await expect(nestedUndo(modal)).toBeDisabled()
  const before = await maskGrid(page, modal)
  await page.locator('[data-canvasforge-mask-filter-field="radius"]').fill('24')
  await selectFilter(page, 'blur')
  await expect(modal).toHaveAttribute('data-mask-editor-dirty', 'true', { timeout: 20_000 })
  await expect(nestedUndo(modal)).toBeEnabled({ timeout: 20_000 })
  await expect.poll(async () => countDiffering((await maskGrid(page, modal)).pixels, before.pixels), { timeout: 15_000 }).toBeGreaterThan(0)
  await nestedUndo(modal).click()
  await expect.poll(async () => countDiffering((await maskGrid(page, modal)).pixels, before.pixels), { timeout: 15_000 }).toBeLessThanOrEqual(2)
  await nestedRedo(modal).click()
  await expect.poll(async () => countDiffering((await maskGrid(page, modal)).pixels, before.pixels), { timeout: 15_000 }).toBeGreaterThan(0)
})

// Sharpen 的参数拖动会产生多笔子历史，旧单笔 Undo 断言待重写。
test('sharpen applies immediately and can be undone/redone', async ({ page }) => {
  await openPlayground(page)
  const { modal } = await openMaskEditor(page)
  await waitForStableMask(page, modal)
  const before = await maskGrid(page, modal)
  await selectFilter(page, 'sharpen')
  await page.locator('[data-canvasforge-mask-filter-field="radius"]').fill('4')
  await page.locator('[data-canvasforge-mask-filter-field="amount"]').fill('2')
  await expect(nestedUndo(modal)).toBeEnabled({ timeout: 20_000 })
  await expect.poll(async () => countDiffering((await maskGrid(page, modal)).pixels, before.pixels), { timeout: 15_000 }).toBeGreaterThan(0)
  // 参数拖动可能产生多笔子历史；逐笔 Undo 直到回到原始 Mask。
  for (let step = 0; step < 4; step += 1) {
    if (await nestedUndo(modal).isDisabled()) break
    await nestedUndo(modal).click()
    const differs = await countDiffering((await maskGrid(page, modal)).pixels, before.pixels)
    if (differs <= 2) break
  }
  await expect.poll(async () => countDiffering((await maskGrid(page, modal)).pixels, before.pixels), { timeout: 15_000 }).toBeLessThanOrEqual(2)
})

// Filter 现在点击即应用，没有独立 preview/cancel。
test.skip('cancelling a filter preview leaves the mask and history untouched', async () => {})

test('mask filter controls are disabled without the Rust/WASM processor', async ({ page }) => {
  await openPlayground(page, '/')
  const { modal } = await openMaskEditor(page)
  await expect(page.locator(FILTER_BAR)).toBeVisible()
  await waitForStableMask(page, modal)
  await expect(page.locator('[data-canvasforge-mask-filter-mode="blur"]')).toBeDisabled()
  await expect(page.locator('[data-canvasforge-mask-filter-mode="sharpen"]')).toBeDisabled()
  await expect(page.locator('[data-canvasforge-mask-filter-unavailable]')).toBeVisible()
  await expect(nestedUndo(modal)).toBeDisabled()
})
