import { expect, test, type Page } from '@playwright/test'
import { openPanel } from './helpers/dock.js'

test.use({ locale: 'en-US' })

/** E5-METADATA-04：PNG 元数据编辑写回（tEXt/gAMA/pHYs + 一笔 History）。 */

const PANEL = '[data-canvasforge-region="png-metadata"]'
const LAYERS = '[data-canvasforge-region="layers-panel"]'
const PROPERTIES = '[data-canvasforge-region="properties-panel"]'
const VIEWPORT = '[data-canvasforge-region="canvas-viewport"]'
const UNDO = 'xpath=//*[@data-canvasforge-region="context-options"]//*[@data-canvasforge-action="undo"]'
const REDO = 'xpath=//*[@data-canvasforge-region="context-options"]//*[@data-canvasforge-action="redo"]'
const JPEG_WITH_EXIF = Buffer.from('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', 'base64')

async function open(page: Page, query = '/?runtime=wasm'): Promise<void> {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(query)
  await expect(page.locator('.canvasforge-playground-shell')).toBeVisible({ timeout: 20_000 })
  await expect(page.locator(VIEWPORT)).toBeVisible()
  if (query.includes('runtime=wasm')) await expect(page.locator('[data-canvasforge-action="export-png"]')).toBeEnabled({ timeout: 30_000 })
}

async function selectMetadataScenario(page: Page): Promise<void> {
  await page.getByLabel('Scenario').selectOption('png-metadata')
  await page.locator(`${LAYERS} .canvasforge-layer-item`).first().click()
  await openPanel(page, 'canvasforge.builtin.image-metadata')
  await expect(page.locator(PANEL)).toHaveAttribute('data-png-metadata-state', 'ready', { timeout: 20_000 })
}

async function screenPixel(page: Page, docX: number, docY: number): Promise<number[]> {
  const box = await page.locator(VIEWPORT).boundingBox()
  if (!box) throw new Error('viewport not visible')
  const [zoom, panX, panY] = (await page.locator(VIEWPORT).getAttribute('data-canvasforge-viewport'))!.split(',').map(Number) as [number, number, number]
  const x = Math.round(box.x + panX + docX * zoom)
  const y = Math.round(box.y + panY + docY * zoom)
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

function roughColor(a: number[], b: number[]): boolean {
  return Math.abs(a[0]! - b[0]!) <= 16 && Math.abs(a[1]! - b[1]!) <= 16 && Math.abs(a[2]! - b[2]!) <= 16
}

async function startEdit(page: Page): Promise<void> {
  await page.locator(`${PANEL} [data-canvasforge-metadata-action="edit"]`).click()
  await expect(page.locator(`${PANEL} [data-canvasforge-metadata-editor]`)).toBeVisible()
}

async function waitMetaText(page: Page, keyword: string, expected: string): Promise<void> {
  await expect(page.locator(`${PANEL} [data-png-metadata-text="${keyword}"] code`)).toContainText(expected, { timeout: 20_000 })
}

test('edits text/gamma/phys, preserves pixels and records exactly one history entry', async ({ page }) => {
  await open(page)
  await selectMetadataScenario(page)
  const before = await screenPixel(page, 250, 185)
  await startEdit(page)
  await page.locator(`${PANEL} [data-canvasforge-metadata-text-row="0"] [data-canvasforge-metadata-input="text"]`).fill('CanvasForge Edited')
  await page.locator(`${PANEL} [data-canvasforge-metadata-input="gamma"]`).fill('0.5')
  await page.locator(`${PANEL} [data-canvasforge-metadata-input="phys-x"]`).fill('2000')
  await page.locator(`${PANEL} [data-canvasforge-metadata-input="phys-y"]`).fill('2000')
  await page.locator(`${PANEL} [data-canvasforge-metadata-action="save"]`).click()
  await waitMetaText(page, 'Author', 'CanvasForge Edited')
  await expect(page.locator(`${PANEL} [data-png-metadata-row="gamma"] code`)).toHaveText('0.5')
  await expect(page.locator(`${PANEL} [data-png-metadata-row="phys"] code`)).toContainText('2000 × 2000')
  await expect(page.locator(`${PANEL} [data-canvasforge-metadata-editor]`)).toHaveCount(0)
  // gAMA 被浏览器颜色管理解释时屏幕采样会有轻微 gamma 位移；像素数据本身由 Rust/IDAT 断言保证不变。
  await expect.poll(async () => roughColor(await screenPixel(page, 250, 185), before), { timeout: 10_000 }).toBe(true)
  await expect(page.locator(UNDO)).toBeEnabled()
  await page.locator(UNDO).click()
  await waitMetaText(page, 'Author', 'CanvasForge')
  await expect(page.locator(`${PANEL} [data-png-metadata-row="gamma"] code`)).toHaveText('0.45455')
  await expect(page.locator(UNDO)).toBeDisabled()
  await page.locator(REDO).click()
  await waitMetaText(page, 'Author', 'CanvasForge Edited')
})

test('deletes a text entry and undo restores it', async ({ page }) => {
  await open(page)
  await selectMetadataScenario(page)
  await startEdit(page)
  await page.locator(`${PANEL} [data-canvasforge-metadata-delete="Author"]`).click()
  await page.locator(`${PANEL} [data-canvasforge-metadata-action="save"]`).click()
  await expect(page.locator(`${PANEL} [data-png-metadata-text="Author"]`)).toHaveCount(0, { timeout: 20_000 })
  await page.locator(UNDO).click()
  await waitMetaText(page, 'Author', 'CanvasForge')
})

test('invalid input is rejected with a structured error and no write', async ({ page }) => {
  await open(page)
  await selectMetadataScenario(page)
  await startEdit(page)
  await page.locator(`${PANEL} [data-canvasforge-metadata-text-row="0"] [data-canvasforge-metadata-input="keyword"]`).fill('')
  await page.locator(`${PANEL} [data-canvasforge-metadata-action="save"]`).click()
  await expect(page.locator(PANEL)).toHaveAttribute('data-canvasforge-metadata-error', 'INVALID_KEYWORD')
  await expect(page.locator(`${PANEL} [data-canvasforge-metadata-editor]`)).toBeVisible()
  await expect(page.locator(UNDO)).toBeDisabled()
  await page.locator(`${PANEL} [data-canvasforge-metadata-action="cancel"]`).click()
  await waitMetaText(page, 'Author', 'CanvasForge')
})

test('JPEG assets disable metadata editing with a reason', async ({ page }) => {
  await open(page)
  const input = page.locator('input[type="file"][accept*="jpeg"]')
  await input.setInputFiles({ name: 'photo.jpg', mimeType: 'image/jpeg', buffer: JPEG_WITH_EXIF })
  await expect(page.locator(`${LAYERS} .canvasforge-layer-item`).first()).toBeVisible({ timeout: 20_000 })
  await page.locator(`${LAYERS} .canvasforge-layer-item`).first().click()
  await openPanel(page, 'canvasforge.builtin.image-metadata')
  await expect(page.locator(PANEL)).toHaveAttribute('data-png-metadata-state', 'ready', { timeout: 20_000 })
  const edit = page.locator(`${PANEL} [data-canvasforge-metadata-action="edit"]`)
  await expect(edit).toBeDisabled()
  await expect(edit).toHaveAttribute('title', /PNG|WASM/i)
})

test('without Rust/WASM metadata editing is unavailable', async ({ page }) => {
  await open(page, '/')
  await page.getByLabel('Scenario').selectOption('png-metadata')
  await page.locator(`${LAYERS} .canvasforge-layer-item`).first().click()
  await openPanel(page, 'canvasforge.builtin.image-metadata')
  await expect(page.locator(PANEL)).toHaveAttribute('data-png-metadata-state', 'unavailable')
  await expect(page.locator(`${PANEL} [data-canvasforge-metadata-action="edit"]`)).toHaveCount(0)
})
