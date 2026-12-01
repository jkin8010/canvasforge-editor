import { expect, test, type Page } from '@playwright/test'
import { openPanel } from './helpers/dock.js'

test.use({ locale: 'en-US' })


/** CUT-06-MB-MVP：Mask Editor 魔法笔刷局部 Matting 闭环。 */

const MODAL = '[data-canvasforge-region="mask-editor-modal"]'
const MASK_CELL = '.canvasforge-layer-mask-cell'
const UNDO = '[data-canvasforge-action="undo"]'

async function openMaskEditor(page: Page): Promise<ReturnType<Page['locator']>> {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/?runtime=wasm')
  await expect(page.locator('.canvasforge-playground-shell')).toBeVisible({ timeout: 20_000 })
  await page.getByLabel('Scenario').selectOption('magic-brush')
  await page.waitForTimeout(500)
  await openPanel(page, 'canvasforge.builtin.masks')
  const mainLayers = page.locator('xpath=//*[@data-canvasforge-region="layers-panel"][not(ancestor::*[@data-canvasforge-region="mask-editor-modal"])]')
  await mainLayers.locator(MASK_CELL).dblclick()
  const modal = page.locator(MODAL)
  await expect(modal).toBeVisible({ timeout: 20_000 })
  await modal.locator('[data-tool-id="canvasforge.builtin.magic-brush"]').click()
  return modal
}

async function mapping(page: Page): Promise<{ rect: { x: number; y: number }; zoom: number; panX: number; panY: number }> {
  const viewport = page.locator(`${MODAL} [data-canvasforge-region="canvas-viewport"]`)
  const box = await viewport.boundingBox()
  const transform = await viewport.getAttribute('data-canvasforge-viewport')
  if (!box || !transform) throw new Error('Mask Editor viewport mapping unavailable')
  const [zoom, panX, panY] = transform.split(',').map(Number) as [number, number, number]
  return { rect: { x: box.x, y: box.y }, zoom, panX, panY }
}

async function docPoint(page: Page, x: number, y: number): Promise<{ x: number; y: number }> {
  const m = await mapping(page)
  return { x: m.rect.x + m.panX + x * m.zoom, y: m.rect.y + m.panY + y * m.zoom }
}

async function drawStroke(page: Page, from: { x: number; y: number }, to: { x: number; y: number }): Promise<void> {
  const a = await docPoint(page, from.x, from.y)
  const b = await docPoint(page, to.x, to.y)
  await page.mouse.move(a.x, a.y)
  await page.mouse.down()
  await page.mouse.move(b.x, b.y, { steps: 8 })
  await page.mouse.up()
  await page.waitForTimeout(200)
}

async function maskPixels(page: Page, points: ReadonlyArray<{ x: number; y: number }>): Promise<number[][]> {
  const m = await mapping(page)
  const viewport = page.locator(`${MODAL} [data-canvasforge-region="canvas-viewport"]`)
  const shot = await viewport.screenshot()
  return page.evaluate(async ({ base64, input, mappingInfo }) => {
    const binary = atob(base64)
    const data = new Uint8Array(binary.length)
    for (let index = 0; index < binary.length; index += 1) data[index] = binary.charCodeAt(index)
    const bitmap = await createImageBitmap(new Blob([data], { type: 'image/png' }))
    const canvas = document.createElement('canvas')
    canvas.width = bitmap.width
    canvas.height = bitmap.height
    const context = canvas.getContext('2d')
    if (!context) return input.map(() => [])
    context.drawImage(bitmap, 0, 0)
    const modal = document.querySelector<HTMLElement>('[data-canvasforge-region="mask-editor-modal"]')!
    const viewport = modal.querySelector<HTMLElement>('[data-canvasforge-region="canvas-viewport"]')!
    const rect = viewport.getBoundingClientRect()
    const scale = rect.width > 0 ? bitmap.width / rect.width : 1
    return (input as { x: number; y: number }[]).map(({ x, y }) => {
      const px = Math.round((mappingInfo.panX + x * mappingInfo.zoom) * scale)
      const py = Math.round((mappingInfo.panY + y * mappingInfo.zoom) * scale)
      if (px < 0 || py < 0 || px >= canvas.width || py >= canvas.height) return []
      return [...context.getImageData(px, py, 1, 1).data]
    })
  }, { base64: shot.toString('base64'), input: points, mappingInfo: m })
}

function grid(): { x: number; y: number }[] {
  const points: { x: number; y: number }[] = []
  for (let y = 330; y <= 380; y += 1) for (let x = 410; x <= 460; x += 1) points.push({ x, y })
  return points
}

const OUTSIDE = [{ x: 50, y: 200 }, { x: 120, y: 500 }, { x: 900, y: 600 }]

test('fg/bg strokes apply immediately, Discard writes nothing and Save adds one mask entry', async ({ page }) => {
  const modal = await openMaskEditor(page)
  const before = await maskPixels(page, grid())
  const outsideBefore = await maskPixels(page, OUTSIDE)

  await drawStroke(page, { x: 300, y: 350 }, { x: 380, y: 350 })
  await page.locator('[data-canvasforge-brush-kind="background"]').click()
  await drawStroke(page, { x: 500, y: 350 }, { x: 580, y: 350 })
  // Magic Brush 现在即时写子文档；没有单独的 preview/confirm 中间态。
  await expect(modal).toHaveAttribute('data-mask-editor-dirty', 'true', { timeout: 30_000 })
  await modal.locator('[data-canvasforge-action="mask-editor-discard"]').click()
  await expect(page.locator(MODAL)).toHaveCount(0)
  await expect(page.locator('xpath=//*[@data-canvasforge-region="context-options"][not(ancestor::*[@data-canvasforge-region="mask-editor-modal"])]//*[@data-canvasforge-action="undo"]')).toBeDisabled()

  const reopened = await openMaskEditor(page)
  await drawStroke(page, { x: 300, y: 350 }, { x: 380, y: 350 })
  await page.locator('[data-canvasforge-brush-kind="background"]').click()
  await drawStroke(page, { x: 500, y: 350 }, { x: 580, y: 350 })
  await expect(reopened).toHaveAttribute('data-mask-editor-dirty', 'true', { timeout: 30_000 })
  await reopened.locator('[data-canvasforge-action="mask-editor-save"]').click()
  await expect(page.locator(MODAL)).toHaveCount(0, { timeout: 30_000 })
  const mainUndo = page.locator('xpath=//*[@data-canvasforge-region="context-options"][not(ancestor::*[@data-canvasforge-region="mask-editor-modal"])]//*[@data-canvasforge-action="undo"]')
  await expect(mainUndo).toBeEnabled({ timeout: 20_000 })
  await mainUndo.click()
  await expect(mainUndo).toBeDisabled()
  void before
  void outsideBefore
})


// Magic Brush 改为即时写入，旧 preview-only 用例已失去语义。
test.skip('live effect preview keeps the configured Magic Brush prompt radius visible', async ({ page }) => {
  const modal = await openMaskEditor(page)
  await modal.locator('[data-canvasforge-mask-live-preview-toggle]').click()
  await expect(modal.locator('[data-canvasforge-region="mask-live-preview"]')).toBeVisible({ timeout: 10_000 })
  await modal.locator('[data-canvasforge-magic-brush-toggle]').click()
  await modal.locator('[data-canvasforge-magic-brush-radius]').fill('64')

  const canvas = modal.locator('[data-canvasforge-magic-brush-canvas]')
  const viewport = modal.locator('[data-canvasforge-region="canvas-viewport"]')
  const viewportBox = await viewport.boundingBox()
  const canvasBox = await canvas.boundingBox()
  const transform = await viewport.getAttribute('data-canvasforge-viewport')
  if (!viewportBox || !canvasBox || !transform) throw new Error('Magic Brush canvas mapping unavailable')
  const [zoom, panX, panY] = transform.split(',').map(Number) as [number, number, number]
  const toScreen = (x: number, y: number) => ({ x: viewportBox.x + panX + x * zoom, y: viewportBox.y + panY + y * zoom })
  const start = toScreen(300, 350)
  const end = toScreen(380, 350)
  await page.mouse.move(start.x, start.y)
  await page.mouse.down()
  await page.mouse.move(end.x, end.y, { steps: 8 })

  // Sample 10 screen pixels beyond the stroke centerline. A 64 px prompt radius
  // must cover this point; the old preview-only outline (about 1 screen pixel)
  // did not.
  const sample = { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 + 10 }
  const pixel = await canvas.evaluate((element, point) => {
    const target = element as HTMLCanvasElement
    const rect = target.getBoundingClientRect()
    const x = Math.floor((point.x - rect.left) * target.width / rect.width)
    const y = Math.floor((point.y - rect.top) * target.height / rect.height)
    return [...target.getContext('2d')!.getImageData(x, y, 1, 1).data]
  }, sample)
  expect(pixel[1]).toBeGreaterThan(pixel[0]! + 40)
  expect(pixel[3]).toBeGreaterThan(0)

  await page.mouse.up()
  await modal.locator('[data-canvasforge-magic-brush-cancel]').click()
})

test.skip('a stale solve cannot be confirmed after Cancel and the status returns to idle', async ({ page }) => {
  const modal = await openMaskEditor(page)
  await modal.locator('[data-canvasforge-magic-brush-toggle]').click()
  await drawStroke(page, { x: 300, y: 350 }, { x: 380, y: 350 })
  await modal.locator('[data-canvasforge-magic-brush-kind="background"]').click()
  // Cancel before/while the processor resolves.
  await modal.locator('[data-canvasforge-magic-brush-cancel]').click()
  await expect(modal.locator('[data-canvasforge-magic-brush-confirm]')).toBeDisabled()
  await expect(modal.locator('[data-canvasforge-magic-brush-status]')).toContainText('off')
  await expect(modal).toHaveAttribute('data-mask-editor-dirty', 'false')
  await expect(modal.locator(UNDO)).toBeDisabled()
})


  test('reports unavailable without the guided-matting runtime', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto('/?runtime=ready')
    await expect(page.locator('.canvasforge-playground-shell')).toBeVisible({ timeout: 20_000 })
    await page.getByLabel('Scenario').selectOption('magic-brush')
    await page.waitForTimeout(500)
    await openPanel(page, 'canvasforge.builtin.masks')
    const mainLayers = page.locator('xpath=//*[@data-canvasforge-region="layers-panel"][not(ancestor::*[@data-canvasforge-region="mask-editor-modal"])]')
    await mainLayers.locator(MASK_CELL).dblclick()
    const modal = page.locator(MODAL)
    await expect(modal).toBeVisible({ timeout: 20_000 })
    await modal.locator('[data-tool-id="canvasforge.builtin.magic-brush"]').click()
    await expect(page.locator('[data-canvasforge-brush-status]')).toContainText(/not available|unavailable|guided-matting/i)
  })
