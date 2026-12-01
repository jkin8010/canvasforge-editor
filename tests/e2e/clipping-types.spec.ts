import { expect, test, type Page } from '@playwright/test'

test.use({ locale: 'en-US' })

/** CLIP-TYPES-03：clipped shape/text/group + group base 的拖入校验。 */

const LAYERS = '[data-canvasforge-region="layers-panel"]'
const BASE_ZONE = '[data-canvasforge-layer-clip-drop="playground-clip-base-group"]'
const UNDO = 'xpath=//*[@data-canvasforge-region="context-options"][not(ancestor::*[@data-canvasforge-region="mask-editor-modal"])]//*[@data-canvasforge-action="undo"]'

async function open(page: Page): Promise<void> {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/?runtime=wasm')
  await expect(page.locator('.canvasforge-playground-shell')).toBeVisible({ timeout: 20_000 })
  await page.getByLabel('Scenario').selectOption('clipping-raster')
  await expect(page.locator(`${LAYERS} .canvasforge-layer-item`).first()).toBeVisible()
  await page.waitForTimeout(500)
}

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

function near(actual: number[] | null, expected: readonly number[], tolerance = 24): boolean {
  return Boolean(actual && actual.length >= 3 && expected.every((value, index) => Math.abs(actual[index]! - value) <= tolerance))
}

async function canvasHasYellow(page: Page, fromX: number, toX: number): Promise<boolean> {
  return page.evaluate(([startX, endX]) => {
    const viewport = document.querySelector<HTMLElement>('[data-canvasforge-region="canvas-viewport"]')
    if (!viewport) return false
    const viewportRect = viewport.getBoundingClientRect()
    const [zoom, panX, panY] = (viewport.getAttribute('data-canvasforge-viewport') ?? '1,0,0').split(',').map(Number) as [number, number, number]
    for (const canvas of [...viewport.querySelectorAll('canvas')].reverse()) {
      const context = canvas.getContext('2d', { willReadFrequently: true })
      if (!context) continue
      const rect = canvas.getBoundingClientRect()
      const dpr = rect.width > 0 ? canvas.width / rect.width : 1
      for (let docY = 300; docY <= 380; docY += 4) {
        for (let docX = startX; docX <= endX; docX += 4) {
          const x = Math.round((panX + docX * zoom - (rect.left - viewportRect.left)) * dpr)
          const y = Math.round((panY + docY * zoom - (rect.top - viewportRect.top)) * dpr)
          if (x < 0 || y < 0 || x >= canvas.width || y >= canvas.height) continue
          const pixel = context.getImageData(x, y, 1, 1).data
          if (pixel[0]! > 150 && pixel[1]! > 60 && pixel[2]! < 100 && pixel[3]! > 0) return true
        }
      }
    }
    return false
  }, [fromX, toX] as const)
}

async function dragLayerTo(page: Page, sourceLayerText: string, targetSelector: string): Promise<void> {
  await page.evaluate((text) => {
    const rows = [...document.querySelectorAll<HTMLElement>('[data-canvasforge-region="layers-panel"] .canvasforge-layer-item')]
    const source = rows.find((row) => row.textContent?.includes(text))
    if (!source) throw new Error('clip drag source missing')
    const dataTransfer = new DataTransfer()
    ;(window as unknown as { __clipDragDT?: DataTransfer }).__clipDragDT = dataTransfer
    source.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer }))
  }, sourceLayerText)
  await page.waitForTimeout(80)
  await page.evaluate((selector) => {
    const target = document.querySelector<HTMLElement>(selector)
    const dataTransfer = (window as unknown as { __clipDragDT?: DataTransfer }).__clipDragDT
    if (!target || !dataTransfer) throw new Error('clip drag target missing')
    target.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer }))
    target.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer }))
    ;(window as unknown as { __clipDragDT?: DataTransfer }).__clipDragDT = undefined
  }, targetSelector)
  await page.waitForTimeout(100)
}

test('clipped shape/text/group can be dragged onto a group base and Undo restores unclipped', async ({ page }) => {
  await open(page)
  // shape: outside base red while unclipped, clipped after drop
  await page.locator('[data-canvasforge-layer-unclip="playground-clip-shape"]').click()
  await expect.poll(async () => near(await canvasPixel(page, 150, 150), [224, 32, 32]), { timeout: 10_000 }).toBe(true)
  await dragLayerTo(page, 'Clipped shape · red', BASE_ZONE)
  await expect(page.locator('[data-canvasforge-layer-clipped="playground-clip-shape"]')).toHaveAttribute('data-canvasforge-layer-clipped-base', 'playground-clip-base-group', { timeout: 10_000 })
  await expect.poll(async () => near(await canvasPixel(page, 100, 100), [255, 255, 255]), { timeout: 10_000 }).toBe(true)
  await expect.poll(async () => near(await canvasPixel(page, 350, 180), [224, 32, 32]), { timeout: 10_000 }).toBe(true)
  await expect(page.locator(UNDO)).toBeEnabled()
  await page.locator(UNDO).click()
  await expect.poll(async () => near(await canvasPixel(page, 150, 150), [224, 32, 32]), { timeout: 10_000 }).toBe(true)

  // text: outside base yellow while unclipped, clipped after drop
  await page.locator('[data-canvasforge-layer-unclip="playground-clip-text"]').click()
  await expect.poll(() => canvasHasYellow(page, 100, 300), { timeout: 10_000 }).toBe(true)
  await dragLayerTo(page, 'Clipped text · RASTER', BASE_ZONE)
  await expect(page.locator('[data-canvasforge-layer-clipped="playground-clip-text"]')).toBeVisible()
  await expect.poll(() => canvasHasYellow(page, 100, 300), { timeout: 10_000 }).toBe(false)

  // group: full green content is clipped to the group base
  await page.locator('[data-canvasforge-layer-unclip="playground-clip-group"]').click()
  await expect.poll(async () => near(await canvasPixel(page, 800, 100), [32, 160, 96]), { timeout: 10_000 }).toBe(true)
  await dragLayerTo(page, 'Clipped group · green bar', BASE_ZONE)
  await expect(page.locator('[data-canvasforge-layer-clipped="playground-clip-group"]')).toBeVisible()
  await expect.poll(async () => near(await canvasPixel(page, 800, 100), [255, 255, 255]), { timeout: 10_000 }).toBe(true)
  await expect.poll(async () => near(await canvasPixel(page, 600, 200), [32, 160, 96]), { timeout: 10_000 }).toBe(true)
})

test('ancestor/self rejection leaves clipping unchanged', async ({ page }) => {
  await open(page)
  // self-drop on the clipped shape row
  await page.locator('[data-canvasforge-layer-unclip="playground-clip-shape"]').click()
  await dragLayerTo(page, 'Clipped shape · red', '[data-canvasforge-layer-clip-drop="playground-clip-shape"]')
  await expect(page.locator('[data-canvasforge-layer-clip-error]')).toBeVisible()
  await expect(page.locator('[data-canvasforge-layer-clipped="playground-clip-shape"]')).toHaveCount(0)
})

test('Masks panel can clip shape/text layers to the nearest visible layer below', async ({ page }) => {
  await open(page)
  await page.locator('[data-canvasforge-layer-unclip="playground-clip-text"]').click()
  await page.locator(`${LAYERS} .canvasforge-layer-item`).filter({ hasText: 'Clipped text · RASTER' }).first().click()
  // 剪贴蒙版入口已从蒙版面板移到图层右键菜单：它是图层关系，不是遮罩的一种。
  await page.locator(`${LAYERS} .canvasforge-layer-item`).filter({ hasText: 'Clipped text · RASTER' }).first().click({ button: 'right' })
  await page.locator('[data-canvasforge-layer-action="clipping"]').click()
  await expect(page.locator('[data-canvasforge-layer-clipped="playground-clip-text"]')).toBeVisible({ timeout: 10_000 })
  await page.locator(`${LAYERS} .canvasforge-layer-item`).filter({ hasText: 'Clipped text · RASTER' }).first().click({ button: 'right' })
  await page.locator('[data-canvasforge-layer-action="clipping"]').click()
  await expect(page.locator('[data-canvasforge-layer-clipped="playground-clip-text"]')).toHaveCount(0)
})
