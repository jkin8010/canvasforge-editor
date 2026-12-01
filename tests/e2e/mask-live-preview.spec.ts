import { expect, test, type Page } from '@playwright/test'

test.use({ locale: 'en-US' })


/** MASK-LIVE-PREVIEW-01：Mask Editor 实时效果预览只读覆盖层。 */

const MODAL = '[data-canvasforge-region="mask-editor-modal"]'
const TOGGLE = '[data-canvasforge-mask-live-preview-toggle]'
const PREVIEW = '[data-canvasforge-region="mask-live-preview"]'

async function openMaskEditor(page: Page): Promise<ReturnType<Page['locator']>> {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/?runtime=wasm')
  await expect(page.locator('.canvasforge-playground-shell')).toBeVisible({ timeout: 20_000 })
  await page.getByLabel('Scenario').selectOption({ label: 'Transparent subject cutout' })
  await page.waitForTimeout(500)
  const mainLayers = page.locator('xpath=//*[@data-canvasforge-region="layers-panel"][not(ancestor::*[@data-canvasforge-region="mask-editor-modal"])]')
  await mainLayers.locator('.canvasforge-layer-mask-cell').first().dblclick()
  const modal = page.locator(MODAL)
  await expect(modal).toBeVisible({ timeout: 20_000 })
  return modal
}

test('live preview shows a coloured masked composite and toggles off without writing history', async ({ page }) => {
  const modal = await openMaskEditor(page)
  await expect(modal.locator(TOGGLE)).toBeEnabled()
  await expect(modal.locator(PREVIEW)).toHaveCount(0)
  await modal.locator(TOGGLE).click()
  await expect(modal.locator(TOGGLE)).toHaveAttribute('aria-pressed', 'true')
  const preview = modal.locator(PREVIEW)
  await expect(preview).toBeVisible({ timeout: 10_000 })
  await page.waitForTimeout(900)

  const pixels = await preview.evaluate((canvas) => {
    const context = (canvas as HTMLCanvasElement).getContext('2d', { willReadFrequently: true })
    if (!context) return null
    const width = (canvas as HTMLCanvasElement).width
    const height = (canvas as HTMLCanvasElement).height
    // sample the subject face area (fixture coordinates 480,232 in a 960x640 document)
    const x = Math.round(width * 0.5)
    const y = Math.round(height * 0.36)
    return [...context.getImageData(x, y, 1, 1).data]
  })
  expect(pixels).not.toBeNull()
  expect(pixels![3]).toBeGreaterThan(0)
  expect(new Set(pixels!.slice(0, 3)).size).toBeGreaterThan(1)
  await expect(modal).toHaveAttribute('data-mask-editor-dirty', 'false')
  await expect(modal.locator('[data-canvasforge-action="undo"]')).toBeDisabled()

  await modal.locator(TOGGLE).click()
  await expect(modal.locator(TOGGLE)).toHaveAttribute('aria-pressed', 'false')
  await expect(modal.locator(PREVIEW)).toHaveCount(0)
  await expect(modal).toHaveAttribute('data-mask-editor-dirty', 'false')
})

// Edge Refine 改为即时写入，旧的 unconfirmed matte 预览语义已移除。
test.skip('live preview reflects the unconfirmed edge-refine matte before the mask is confirmed', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/?runtime=wasm')
  await expect(page.locator('.canvasforge-playground-shell')).toBeVisible({ timeout: 20_000 })
  await page.getByLabel('Scenario').selectOption({ label: 'Refine edge · synthetic soft edge' })
  await page.waitForTimeout(500)
  const mainLayers = page.locator('xpath=//*[@data-canvasforge-region="layers-panel"][not(ancestor::*[@data-canvasforge-region="mask-editor-modal"])]')
  await mainLayers.locator('.canvasforge-layer-mask-cell').first().dblclick()
  const modal = page.locator(MODAL)
  await expect(modal).toBeVisible({ timeout: 20_000 })
  await modal.locator(TOGGLE).click()
  await expect(modal.locator(PREVIEW)).toBeVisible({ timeout: 10_000 })
  await page.waitForTimeout(900)

  const signature = async (): Promise<string> => modal.locator(PREVIEW).evaluate((canvas) => {
    const context = (canvas as HTMLCanvasElement).getContext('2d', { willReadFrequently: true })
    if (!context) return ''
    const { data, width, height } = context.getImageData(0, 0, (canvas as HTMLCanvasElement).width, (canvas as HTMLCanvasElement).height)
    let hash = 2166136261
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const offset = (y * width + x) * 4
        hash = (hash ^ data[offset]! ^ (data[offset + 1]! << 8) ^ (data[offset + 2]! << 16) ^ (data[offset + 3]! << 24)) >>> 0
      }
    }
    return `${width}x${height}:${hash}`
  })
  const before = await signature()

  const viewport = modal.locator('[data-canvasforge-region="canvas-viewport"]')
  const box = await viewport.boundingBox()
  const transform = await viewport.getAttribute('data-canvasforge-viewport')
  if (!box || !transform) throw new Error('Mask Editor viewport mapping unavailable')
  const [zoom, panX, panY] = transform.split(',').map(Number) as [number, number, number]
  const stroke = async (x1: number, y1: number, x2: number, y2: number): Promise<void> => {
    const a = { x: box.x + panX + x1 * zoom, y: box.y + panY + y1 * zoom }
    const b = { x: box.x + panX + x2 * zoom, y: box.y + panY + y2 * zoom }
    await page.mouse.move(a.x, a.y)
    await page.mouse.down()
    await page.mouse.move(b.x, b.y, { steps: 8 })
    await page.mouse.up()
    await page.waitForTimeout(200)
  }
  await modal.locator('[data-canvasforge-edge-refine-toggle]').click()
  await stroke(300, 350, 330, 350)
  await modal.locator('[data-canvasforge-magic-brush-kind="background"]').click()
  await page.waitForTimeout(100)
  await stroke(500, 350, 530, 350)
  await expect(modal.locator('[data-canvasforge-magic-brush-status]')).toContainText('Edge preview ready', { timeout: 20_000 })
  await expect(modal.locator(PREVIEW)).toHaveAttribute('data-mask-live-preview-source', 'matte', { timeout: 10_000 })
  await page.waitForTimeout(700)
  const after = await signature()
  expect(after).not.toBe(before)
  await expect(modal).toHaveAttribute('data-mask-editor-dirty', 'false')
  await expect(modal.locator('[data-canvasforge-action="undo"]')).toBeDisabled()
})
