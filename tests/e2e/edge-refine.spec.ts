import { expect, test, type Page } from '@playwright/test'
import { openPanel } from './helpers/dock.js'

test.use({ locale: 'en-US' })

/** EDGE-REFINE-01：Mask Editor 内 Refine Edge Brush（合成软边 fixture）。 */

const MODAL = '[data-canvasforge-region="mask-editor-modal"]'
const UNDO = '[data-canvasforge-action="undo"]'

async function openMaskEditor(page: Page): Promise<ReturnType<Page['locator']>> {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/?runtime=wasm')
  await expect(page.locator('.canvasforge-playground-shell')).toBeVisible({ timeout: 20_000 })
  await page.getByLabel('Scenario').selectOption('edge-refine')
  await page.waitForTimeout(500)
  await openPanel(page, 'canvasforge.builtin.masks')
  const mainLayers = page.locator('xpath=//*[@data-canvasforge-region="layers-panel"][not(ancestor::*[@data-canvasforge-region="mask-editor-modal"])]')
  await mainLayers.locator('.canvasforge-layer-mask-cell').dblclick()
  const modal = page.locator(MODAL)
  await expect(modal).toBeVisible({ timeout: 20_000 })
  await modal.locator('[data-tool-id="canvasforge.builtin.edge-refine"]').click()
  await expect(page.locator('[data-canvasforge-brush-status]')).toBeVisible({ timeout: 20_000 })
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

async function drawStroke(page: Page, from: { x: number; y: number }, to: { x: number; y: number }): Promise<void> {
  const m = await mapping(page)
  const a = { x: m.rect.x + m.panX + from.x * m.zoom, y: m.rect.y + m.panY + from.y * m.zoom }
  const b = { x: m.rect.x + m.panX + to.x * m.zoom, y: m.rect.y + m.panY + to.y * m.zoom }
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

test('edge brush applies locally, Discard writes nothing and Save adds one mask entry', async ({ page }) => {
  const modal = await openMaskEditor(page)
  await page.locator('[data-canvasforge-brush-slider="edgeBand"]').fill('6')

  await drawStroke(page, { x: 300, y: 350 }, { x: 330, y: 350 })
  await page.locator('[data-canvasforge-brush-kind="background"]').click()
  await page.waitForTimeout(100)
  await drawStroke(page, { x: 500, y: 350 }, { x: 530, y: 350 })
  // Edge Refine 现在即时写子文档，没有单独的 preview/confirm 中间态。
  await expect(modal).toHaveAttribute('data-mask-editor-dirty', 'true', { timeout: 30_000 })
  await modal.locator('[data-canvasforge-action="mask-editor-discard"]').click()
  await expect(page.locator(MODAL)).toHaveCount(0)
  const mainUndo = page.locator('xpath=//*[@data-canvasforge-region="context-options"][not(ancestor::*[@data-canvasforge-region="mask-editor-modal"])]//*[@data-canvasforge-action="undo"]')
  await expect(mainUndo).toBeDisabled()

  // Reopen, apply again and Save: exactly one main-history entry.
  const reopened = await openMaskEditor(page)
  await drawStroke(page, { x: 300, y: 350 }, { x: 330, y: 350 })
  await page.locator('[data-canvasforge-brush-kind="background"]').click()
  await page.waitForTimeout(100)
  await drawStroke(page, { x: 500, y: 350 }, { x: 530, y: 350 })
  await expect(reopened).toHaveAttribute('data-mask-editor-dirty', 'true', { timeout: 30_000 })
  await reopened.locator('[data-canvasforge-action="mask-editor-save"]').click()
  await expect(page.locator(MODAL)).toHaveCount(0, { timeout: 30_000 })
  await expect(mainUndo).toBeEnabled({ timeout: 20_000 })
  await mainUndo.click()
  await expect(mainUndo).toBeDisabled()
})

// Edge Refine 现在即时写蒙版，不再保留可切换的持久 preview；这两个旧 preview 用例已失去产品语义。
test.skip('switching the edge preview to black/white and transparent keeps the ROI pixel underlay unchanged until confirm', async ({ page }) => {
  const modal = await openMaskEditor(page)
  await drawStroke(page, { x: 300, y: 350 }, { x: 330, y: 350 })
  await page.locator('[data-canvasforge-brush-kind="background"]').click()
  await page.waitForTimeout(100)
  await drawStroke(page, { x: 500, y: 350 }, { x: 530, y: 350 })
  await expect(page.locator('[data-canvasforge-brush-status]')).toContainText('Edge preview ready', { timeout: 20_000 })
  await page.locator('[data-canvasforge-edge-refine-preview]').selectOption('black-white')
  await expect(modal.locator('[data-canvasforge-magic-brush-canvas]')).toHaveAttribute('data-canvasforge-magic-brush-preview', 'true')
  await page.locator('[data-canvasforge-edge-refine-preview]').selectOption('transparent')
  await expect(modal).toHaveAttribute('data-mask-editor-dirty', 'false')
  await expect(modal.locator(UNDO)).toBeDisabled()
})


test.skip('onion-skin shows the source underlay and switching it does not write history', async ({ page }) => {
  const modal = await openMaskEditor(page)
  await drawStroke(page, { x: 300, y: 350 }, { x: 330, y: 350 })
  await page.locator('[data-canvasforge-brush-kind="background"]').click()
  await page.waitForTimeout(100)
  await drawStroke(page, { x: 500, y: 350 }, { x: 530, y: 350 })
  await expect(page.locator('[data-canvasforge-brush-status]')).toContainText('Edge preview ready', { timeout: 20_000 })

  await page.locator('[data-canvasforge-edge-refine-preview]').selectOption('black-white')
  const blackWhite = await maskPixels(page, [{ x: 450, y: 350 }])
  await page.locator('[data-canvasforge-edge-refine-preview]').selectOption('onion-skin')
  await expect(modal.locator('[data-canvasforge-magic-brush-canvas]')).toHaveAttribute('data-canvasforge-magic-brush-preview', 'true')
  const onion = await maskPixels(page, [{ x: 450, y: 350 }])
  expect(onion[0]).not.toEqual(blackWhite[0])
  await expect(modal).toHaveAttribute('data-mask-editor-dirty', 'false')
  await expect(modal.locator(UNDO)).toBeDisabled()
  await page.locator('[data-canvasforge-edge-refine-preview]').selectOption('transparent')
  await expect(modal).toHaveAttribute('data-mask-editor-dirty', 'false')
})
