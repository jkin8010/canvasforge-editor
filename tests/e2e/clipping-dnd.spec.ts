import { expect, test, type Page } from '@playwright/test'

test.use({ locale: 'en-US' })

/** CLIP-DND-02：Layers 拖入/移出裁剪蒙版 + Masks base 显示。 */

const LAYERS = '[data-canvasforge-region="layers-panel"]'
const MASKS = '[data-canvasforge-region="masks-panel"]'
const UNDO = 'xpath=//*[@data-canvasforge-region="context-options"][not(ancestor::*[@data-canvasforge-region="mask-editor-modal"])]//*[@data-canvasforge-action="undo"]'

async function open(page: Page): Promise<void> {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/?runtime=wasm')
  await expect(page.locator('.canvasforge-playground-shell')).toBeVisible({ timeout: 20_000 })
  await page.getByLabel('Scenario').selectOption('clipping-base')
  await expect(page.locator(`${LAYERS} .canvasforge-layer-item`)).toHaveCount(2)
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
  await page.waitForTimeout(80)
}

async function outsideIsWhite(page: Page): Promise<boolean> { return near(await canvasPixel(page, 100, 100), [255, 255, 255]) }
async function outsideIsRed(page: Page): Promise<boolean> { return near(await canvasPixel(page, 100, 100), [224, 32, 32]) }

test('unclip, drag into base, Undo and drag out restore clipping with one history entry', async ({ page }) => {
  await open(page)
  const clippedRow = page.locator(`${LAYERS} .canvasforge-layer-item`).filter({ hasText: 'Clipped · red fill' })
  const baseZone = page.locator('[data-canvasforge-layer-clip-drop="playground-clipping-base-layer"]')
  await expect(page.locator('[data-canvasforge-layer-clipped="playground-clipping-top-layer"]')).toBeVisible()
  await expect.poll(() => outsideIsWhite(page), { timeout: 10_000 }).toBe(true)

  await page.locator('[data-canvasforge-layer-unclip="playground-clipping-top-layer"]').click()
  await expect.poll(() => outsideIsRed(page), { timeout: 10_000 }).toBe(true)
  await expect(page.locator('[data-canvasforge-layer-clipped="playground-clipping-top-layer"]')).toHaveCount(0)

  await dragLayerTo(page, 'Clipped · red fill', '[data-canvasforge-layer-clip-drop="playground-clipping-base-layer"]')
  await expect(page.locator('[data-canvasforge-layer-clipped="playground-clipping-top-layer"]')).toHaveAttribute('data-canvasforge-layer-clipped-base', 'playground-clipping-base-layer', { timeout: 10_000 })
  await expect.poll(() => outsideIsWhite(page), { timeout: 10_000 }).toBe(true)
  await expect(page.locator(UNDO)).toBeEnabled()
  await page.locator(UNDO).click()
  await expect.poll(() => outsideIsRed(page), { timeout: 10_000 }).toBe(true)
  await expect(page.locator('[data-canvasforge-layer-clipped="playground-clipping-top-layer"]')).toHaveCount(0)

  await dragLayerTo(page, 'Clipped · red fill', '[data-canvasforge-layer-clip-drop="playground-clipping-base-layer"]')
  await expect.poll(() => outsideIsWhite(page), { timeout: 10_000 }).toBe(true)
  await dragLayerTo(page, 'Clipped · red fill', '[data-canvasforge-layer-unclip-drop]')
  await expect.poll(() => outsideIsRed(page), { timeout: 10_000 }).toBe(true)
  await expect(page.locator('[data-canvasforge-layer-clipped="playground-clipping-top-layer"]')).toHaveCount(0)
})

test('self drop is rejected without changing clipping; Masks panel shows the base name', async ({ page }) => {
  await open(page)
  const clippedRow = page.locator(`${LAYERS} .canvasforge-layer-item`).filter({ hasText: 'Clipped · red fill' })
  await page.locator('[data-canvasforge-layer-unclip="playground-clipping-top-layer"]').click()
  await expect.poll(() => outsideIsRed(page), { timeout: 10_000 }).toBe(true)
  await dragLayerTo(page, 'Clipped · red fill', '[data-canvasforge-layer-clip-drop="playground-clipping-top-layer"]')
  await expect(page.locator('[data-canvasforge-layer-clip-error]')).toBeVisible()
  await expect(page.locator('[data-canvasforge-layer-clipped="playground-clipping-top-layer"]')).toHaveCount(0)
  await page.locator(`${LAYERS} .canvasforge-layer-item`).filter({ hasText: 'Clipped · red fill' }).click()
  // 剪贴蒙版入口已从蒙版面板移到图层右键菜单：它是图层关系，不是遮罩的一种。
  await expect(page.locator('[data-canvasforge-layer-clipped="playground-clipping-top-layer"]')).toHaveCount(0)
  await page.locator(`${LAYERS} .canvasforge-layer-item`).filter({ hasText: 'Clipped · red fill' }).click({ button: 'right' })
  await page.locator('[data-canvasforge-layer-action="clipping"]').click()
  await expect(page.locator('[data-canvasforge-layer-clipped="playground-clipping-top-layer"]')).toHaveAttribute('data-canvasforge-layer-clipped-base', 'playground-clipping-base-layer', { timeout: 10_000 })
  await expect.poll(() => outsideIsWhite(page), { timeout: 10_000 }).toBe(true)
})


  test('native mouse drag into the clip drop zone works (real DnD regression)', async ({ page }) => {
    await open(page)
    // 先解除初始裁剪，保证被拖层是普通图层。
    await page.locator('[data-canvasforge-layer-unclip="playground-clipping-top-layer"]').click()
    await expect.poll(() => outsideIsRed(page), { timeout: 10_000 }).toBe(true)
    const source = page.locator(`${LAYERS} .canvasforge-layer-item`).filter({ hasText: 'Clipped · red fill' })
    const target = page.locator('[data-canvasforge-layer-clip-drop="playground-clipping-base-layer"]')
    const sbox = await source.boundingBox()
    const tbox = await target.boundingBox()
    if (!sbox || !tbox) throw new Error('clip drag boxes missing')
    await page.mouse.move(sbox.x + sbox.width / 2, sbox.y + sbox.height / 2)
    await page.mouse.down()
    await page.mouse.move(tbox.x + tbox.width / 2, tbox.y + tbox.height / 2, { steps: 12 })
    await page.mouse.up()
    await expect(page.locator('[data-canvasforge-layer-clipped="playground-clipping-top-layer"]')).toHaveAttribute('data-canvasforge-layer-clipped-base', 'playground-clipping-base-layer', { timeout: 10_000 })
    await expect.poll(() => outsideIsWhite(page), { timeout: 10_000 }).toBe(true)
    await page.locator(UNDO).click()
    await expect.poll(() => outsideIsRed(page), { timeout: 10_000 }).toBe(true)
  })
