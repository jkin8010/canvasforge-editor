import { expect, test, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'

test.use({ locale: 'en-US' })

/** CLIP-PAINT-FLASH-01：clipping overlay 占位图不能出现整屏蓝紫瞬态。 */

const VIEWPORT = '[data-canvasforge-region="canvas-viewport"]'
const FILE_INPUT = '[data-canvasforge-project-file]'
const LAYERS = '[data-canvasforge-region="layers-panel"]'
const PROPERTIES = '[data-canvasforge-region="properties-panel"]'
const UNDO = 'xpath=//*[@data-canvasforge-region="context-options"][not(ancestor::*[@data-canvasforge-region="mask-editor-modal"])]//*[@data-canvasforge-action="undo"]'

async function openProject(page: Page): Promise<void> {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/?runtime=wasm')
  await expect(page.locator(VIEWPORT)).toBeVisible({ timeout: 20_000 })
  await page.locator(FILE_INPUT).setInputFiles({
    name: 'shape-text-group.canvasforge',
    mimeType: 'application/x-canvasforge',
    buffer: readFileSync('tests/fixtures/shape-text-group.canvasforge'),
  })
  await expect(page.locator(`${LAYERS} .canvasforge-layer-item`).filter({ hasText: 'Rectangle' }).first()).toBeVisible({ timeout: 20_000 })
  await page.locator(`${LAYERS} .canvasforge-layer-item`).filter({ hasText: 'Rectangle' }).first().click()
  await expect(page.locator(PROPERTIES)).toBeVisible()
}

async function screenPoint(page: Page, documentX: number, documentY: number): Promise<{ x: number; y: number }> {
  const viewport = page.locator(VIEWPORT)
  const box = await viewport.boundingBox()
  const mapping = await viewport.getAttribute('data-canvasforge-viewport')
  if (!box || !mapping) throw new Error('viewport mapping unavailable')
  const [zoom, panX, panY] = mapping.split(',').map(Number) as [number, number, number]
  return { x: box.x + panX + documentX * zoom, y: box.y + panY + documentY * zoom }
}

/** 取页面合成后的像素（screenshot 走 compositor，能捕获 canvas 瞬态）。 */
async function screenPixel(page: Page, documentX: number, documentY: number): Promise<number[]> {
  const point = await screenPoint(page, documentX, documentY)
  const shot = await page.screenshot({ clip: { x: Math.round(point.x) - 1, y: Math.round(point.y) - 1, width: 3, height: 3 } })
  return page.evaluate(async (base64) => {
    const binary = atob(base64)
    const data = new Uint8Array(binary.length)
    for (let index = 0; index < binary.length; index += 1) data[index] = binary.charCodeAt(index)
    const bitmap = await createImageBitmap(new Blob([data], { type: 'image/png' }))
    const canvas = document.createElement('canvas')
    canvas.width = bitmap.width
    canvas.height = bitmap.height
    const context = canvas.getContext('2d')
    if (!context) return []
    context.drawImage(bitmap, 0, 0)
    return [...context.getImageData(1, 1, 1, 1).data]
  }, shot.toString('base64'))
}

async function fillColor(page: Page, color: string): Promise<void> {
  await page.getByRole('button', { name: 'Fill color' }).first().click()
  await page.locator('input.canvasforge-color-native-input').first().evaluate((element, next) => {
    const input = element as HTMLInputElement
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
    setter?.call(input, next)
    input.dispatchEvent(new Event('input', { bubbles: true }))
    input.dispatchEvent(new Event('change', { bubbles: true }))
  }, color)
}

function isBlueFlash(pixel: number[]): boolean {
  return Boolean(pixel.length >= 3 && pixel[2]! > pixel[0]! + 30 && pixel[2]! > 180)
}

test('fill changes never expose a full-canvas blue/purple clipping placeholder', async ({ page }) => {
  await openProject(page)
  await page.waitForTimeout(600)
  // 页面空白处（base 窗口外）：正常接近白色；旧占位图会把它变成蓝紫半透明。
  const baseline = await screenPixel(page, 50, 550)
  expect(isBlueFlash(baseline)).toBe(false)

  for (const color of ['#ff00ff', '#00ff00', '#0000ff', '#ff0000']) {
    await fillColor(page, color)
    // 多帧采样：单张截图也能捕获旧实现的 1–2 帧蓝紫瞬态。
    for (let frame = 0; frame < 8; frame += 1) {
      const pixel = await screenPixel(page, 50, 550)
      expect(isBlueFlash(pixel), `unexpected flash after ${color}: ${JSON.stringify(pixel)}`).toBe(false)
    }
    const pixel = await screenPixel(page, 50, 550)
    expect(pixel.slice(0, 3).every((value, index) => Math.abs(value - baseline[index]!) <= 3)).toBe(true)
  }

  await expect(page.locator(PROPERTIES).getByLabel('Fill color').first()).toHaveValue('#ff0000')
  await page.locator(UNDO).click()
  await page.waitForTimeout(300)
  expect(isBlueFlash(await screenPixel(page, 50, 550))).toBe(false)
  expect(Math.min(...(await screenPixel(page, 50, 550)).slice(0, 3))).toBeGreaterThan(230)

  const downloadPromise = page.waitForEvent('download')
  await page.locator('[data-canvasforge-action="export-png"]').click()
  const download = await downloadPromise
  const stream = await download.createReadStream()
  const chunks: Buffer[] = []
  for await (const chunk of stream) chunks.push(Buffer.from(chunk))
  const bytes = Buffer.concat(chunks)
  const exported = await page.evaluate(async (base64) => {
    const binary = atob(base64)
    const data = new Uint8Array(binary.length)
    for (let index = 0; index < binary.length; index += 1) data[index] = binary.charCodeAt(index)
    const bitmap = await createImageBitmap(new Blob([data], { type: 'image/png' }))
    const canvas = document.createElement('canvas')
    canvas.width = bitmap.width
    canvas.height = bitmap.height
    const context = canvas.getContext('2d')
    if (!context) return []
    context.drawImage(bitmap, 0, 0)
    return [...context.getImageData(50, 550, 1, 1).data]
  }, bytes.toString('base64'))
  expect(Math.min(...exported.slice(0, 3))).toBeGreaterThan(230)
})
