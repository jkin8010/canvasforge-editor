import { expect, test, type Page } from '@playwright/test'

/**
 * CUT-07-CROP-01：破坏式 Crop（拖框/控制点/参数栏、一笔 History、导出尺寸联动）。
 */

const VIEWPORT = '[data-canvasforge-region="canvas-viewport"]'
const TOOL_RAIL = '[data-canvasforge-region="tool-rail"]'
const CROP_OPTIONS = '[data-canvasforge-region="crop-options"]'
const CROP_OVERLAY = '[data-canvasforge-region="crop-overlay"]'
const EXPORT_BUTTON = '[data-canvasforge-action="export-png"]'
const OVERLAY = '[data-canvasforge-region="selection-coverage"]'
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
}

async function mapping(page: Page): Promise<Mapping> {
  const box = await page.locator(VIEWPORT).boundingBox()
  if (!box) throw new Error('Canvas viewport is not visible')
  const [zoom, panX, panY] = (await page.locator(VIEWPORT).getAttribute('data-canvasforge-viewport'))!.split(',').map(Number) as [number, number, number]
  return { originX: box.x, originY: box.y, zoom, panX, panY }
}

async function toScreen(page: Page, x: number, y: number): Promise<{ x: number; y: number }> {
  const current = await mapping(page)
  return { x: current.originX + current.panX + x * current.zoom, y: current.originY + current.panY + y * current.zoom }
}

async function dragDocumentRect(page: Page, x0: number, y0: number, x1: number, y1: number): Promise<void> {
  const start = await toScreen(page, x0, y0)
  const end = await toScreen(page, x1, y1)
  await page.mouse.move(start.x, start.y)
  await page.mouse.down()
  await page.mouse.move(end.x, end.y, { steps: 10 })
  await page.mouse.up()
}

async function selectCropTool(page: Page): Promise<void> {
  await page.locator(TOOL_RAIL).getByRole('button', { name: 'Crop', exact: true }).click()
  await expect(page.locator(CROP_OPTIONS)).toBeVisible()
}

async function activeCropFields(page: Page): Promise<{ x: number; y: number; width: number; height: number }> {
  const read = async (field: string): Promise<number> => Number(await page.locator(`[data-canvasforge-crop-field="${field}"]`).inputValue())
  return { x: await read('x'), y: await read('y'), width: await read('width'), height: await read('height') }
}

async function exportPng(page: Page): Promise<Buffer> {
  await expect(page.locator(EXPORT_BUTTON)).toBeEnabled({ timeout: 30_000 })
  const downloadPromise = page.waitForEvent('download')
  await page.locator(EXPORT_BUTTON).click()
  const download = await downloadPromise
  const stream = await download.createReadStream()
  const chunks: Buffer[] = []
  for await (const chunk of stream) chunks.push(Buffer.from(chunk))
  return Buffer.concat(chunks)
}

function readPngSize(bytes: Buffer): { width: number; height: number } {
  expect(bytes.subarray(0, 8)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  expect(bytes.subarray(12, 16).toString('ascii')).toBe('IHDR')
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) }
}

async function decodeExportedPixels(page: Page, bytes: Buffer, points: ReadonlyArray<{ x: number; y: number }>): Promise<number[][]> {
  return page.evaluate(async ([base64, input]) => {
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
    return input.map(({ x, y }) => [...context.getImageData(x, y, 1, 1).data])
  }, [bytes.toString('base64'), points] as const)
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

test('applies a dragged crop with exactly one history entry and restores on undo/redo', async ({ page }) => {
  await openPlayground(page)
  await selectCropTool(page)
  await expect(page.locator('[data-canvasforge-crop-hint]')).toBeVisible()
  await dragDocumentRect(page, 300, 200, 700, 500)
  await expect(page.locator(CROP_OVERLAY)).toBeVisible()
  const fields = await activeCropFields(page)
  expect(Math.abs(fields.x - 300)).toBeLessThanOrEqual(2)
  expect(Math.abs(fields.y - 200)).toBeLessThanOrEqual(2)
  expect(Math.abs(fields.width - 400)).toBeLessThanOrEqual(2)
  expect(Math.abs(fields.height - 300)).toBeLessThanOrEqual(2)
  await expect(page.locator('[data-canvasforge-crop-action="apply"]')).toBeEnabled()
  await page.locator('[data-canvasforge-crop-action="apply"]').click()
  await expect(page.locator(CROP_OVERLAY)).toHaveCount(0)
  await expect(page.locator(MAIN_UNDO)).toBeEnabled()

  const cropped = await exportPng(page)
  expect(readPngSize(cropped)).toEqual({ width: fields.width, height: fields.height })

  await page.locator(MAIN_UNDO).click()
  await expect(page.locator(MAIN_UNDO)).toBeDisabled()
  const restored = await exportPng(page)
  expect(readPngSize(restored)).toEqual({ width: 1280, height: 720 })

  await page.locator(MAIN_REDO).click()
  await expect(page.locator(MAIN_REDO)).toBeDisabled()
  const redone = await exportPng(page)
  expect(readPngSize(redone)).toEqual({ width: fields.width, height: fields.height })
})

test('Escape cancels the crop draft without any history', async ({ page }) => {
  await openPlayground(page)
  await selectCropTool(page)
  await dragDocumentRect(page, 200, 150, 600, 450)
  await expect(page.locator(CROP_OVERLAY)).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator(CROP_OVERLAY)).toHaveCount(0)
  await expect(page.locator(MAIN_UNDO)).toBeDisabled()
  const exported = await exportPng(page)
  expect(readPngSize(exported)).toEqual({ width: 1280, height: 720 })
})

test('crop keeps group children at the same relative position (Enter applies)', async ({ page }) => {
  await openPlayground(page)
  await page.getByLabel('Scenario').selectOption('wand-group')
  await page.waitForTimeout(400)
  const samples = [
    { x: 50, y: 50 },
    { x: 200, y: 200 },
    { x: 350, y: 250 },
  ]
  const before = []
  for (const sample of samples) before.push(await canvasPixel(page, 300 + sample.x, 200 + sample.y))
  await selectCropTool(page)
  await dragDocumentRect(page, 300, 200, 700, 500)
  const fields = await activeCropFields(page)
  expect(Math.abs(fields.width - 400)).toBeLessThanOrEqual(2)
  expect(Math.abs(fields.height - 300)).toBeLessThanOrEqual(2)
  await page.keyboard.press('Enter')
  await expect(page.locator(CROP_OVERLAY)).toHaveCount(0)
  await expect(page.locator(MAIN_UNDO)).toBeEnabled()
  const exported = await exportPng(page)
  expect(readPngSize(exported)).toEqual({ width: fields.width, height: fields.height })
  const after = await decodeExportedPixels(page, exported, samples)
  for (let index = 0; index < samples.length; index += 1) {
    const expected = before[index]!
    const actual = after[index]!
    expect(expected, `裁切前画布 ${samples[index]!.x},${samples[index]!.y} 应有像素`).not.toBeNull()
    for (let channel = 0; channel < 4; channel += 1) {
      expect(Math.abs((actual[channel] ?? 0) - (expected[channel] ?? 0))).toBeLessThanOrEqual(2)
    }
  }
})

test('crop clears selection ants and exports at the new canvas size', async ({ page }) => {
  await openPlayground(page)
  // 先用选区工具画出选区（ants 可见）。
  await page.locator(TOOL_RAIL).getByRole('button', { name: 'Selection', exact: true }).click()
  await dragDocumentRect(page, 300, 160, 520, 300)
  await expect(page.locator(OVERLAY)).toBeVisible({ timeout: 20_000 })
  await expect(page.locator(MAIN_UNDO)).toBeDisabled()

  await selectCropTool(page)
  await dragDocumentRect(page, 250, 180, 650, 480)
  await page.locator('[data-canvasforge-crop-action="apply"]').click()
  await expect(page.locator(CROP_OVERLAY)).toHaveCount(0)
  await expect(page.locator(OVERLAY)).toHaveCount(0)
  await expect(page.locator('[data-canvasforge-region="editor-selection"]')).toHaveCount(0)
  await expect(page.locator(CROP_OPTIONS)).toBeVisible()
  const fields = await activeCropFields(page)
  const exported = await exportPng(page)
  expect(readPngSize(exported)).toEqual({ width: fields.width, height: fields.height })
})

test('dragging a corner handle resizes the crop frame', async ({ page }) => {
  await openPlayground(page)
  await selectCropTool(page)
  await dragDocumentRect(page, 300, 200, 700, 500)
  const before = await activeCropFields(page)
  const handle = page.locator('[data-crop-handle="se"]')
  const box = await handle.boundingBox()
  if (!box) throw new Error('crop handle is not visible')
  const current = await mapping(page)
  const delta = 40 * current.zoom
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width / 2 + delta, box.y + box.height / 2 + delta, { steps: 6 })
  await page.mouse.up()
  const after = await activeCropFields(page)
  expect(after.width).toBeGreaterThanOrEqual(before.width + 30)
  expect(after.height).toBeGreaterThanOrEqual(before.height + 30)
  expect(after.x).toBe(before.x)
  expect(after.y).toBe(before.y)
  await page.locator('[data-canvasforge-crop-action="apply"]').click()
  await expect(page.locator(CROP_OVERLAY)).toHaveCount(0)
  const exported = await exportPng(page)
  expect(readPngSize(exported)).toEqual({ width: after.width, height: after.height })
})

test('switching tools or documents discards the unapplied crop draft', async ({ page }) => {
  await openPlayground(page)
  await selectCropTool(page)
  await dragDocumentRect(page, 300, 200, 700, 500)
  await expect(page.locator(CROP_OVERLAY)).toBeVisible()

  await page.locator(TOOL_RAIL).getByRole('button', { name: 'Selection', exact: true }).click()
  await expect(page.locator(CROP_OVERLAY)).toHaveCount(0)
  await selectCropTool(page)
  await expect(page.locator(CROP_OVERLAY)).toHaveCount(0)
  await expect(page.locator('[data-canvasforge-crop-hint]')).toBeVisible()

  await dragDocumentRect(page, 300, 200, 700, 500)
  await expect(page.locator(CROP_OVERLAY)).toBeVisible()
  await page.getByLabel('Scenario').selectOption('wand-blend')
  await page.waitForTimeout(400)
  await expect(page.locator(CROP_OVERLAY)).toHaveCount(0)
  await expect(page.locator(MAIN_UNDO)).toBeDisabled()
})

test('dragging inside the crop frame moves it and keeps its size (no new draw, no history)', async ({ page }) => {
  await openPlayground(page)
  await selectCropTool(page)
  await dragDocumentRect(page, 300, 200, 700, 500)
  const before = await activeCropFields(page)
  expect(before.width).toBeGreaterThan(300)
  expect(before.height).toBeGreaterThan(250)
  await expect(page.locator(MAIN_UNDO)).toBeDisabled()
  const current = await mapping(page)
  const center = await toScreen(page, before.x + before.width / 2, before.y + before.height / 2)
  const screenDelta = { x: 80, y: 60 }
  await page.mouse.move(center.x, center.y)
  await page.mouse.down()
  await page.mouse.move(center.x + screenDelta.x, center.y + screenDelta.y, { steps: 10 })
  await page.mouse.up()
  const moved = await activeCropFields(page)
  // 移动：宽高不变，x/y 按指针位移（屏幕 → 文档）平移。
  expect(moved.width).toBe(before.width)
  expect(moved.height).toBe(before.height)
  expect(moved.x).toBeCloseTo(before.x + screenDelta.x / current.zoom, 0)
  expect(moved.y).toBeCloseTo(before.y + screenDelta.y / current.zoom, 0)
  // 移动只是草稿，不应产生历史。
  await expect(page.locator(MAIN_UNDO)).toBeDisabled()
})

test('moving and drawing the crop frame never exceed the document canvas', async ({ page }) => {
  await openPlayground(page)
  await selectCropTool(page)
  await dragDocumentRect(page, 300, 200, 400, 300)
  const frame = await activeCropFields(page)
  // 框内向右下大力拖拽 ⇒ 被夹在 [0, canvas - size]。
  const center = await toScreen(page, frame.x + frame.width / 2, frame.y + frame.height / 2)
  await page.mouse.move(center.x, center.y)
  await page.mouse.down()
  await page.mouse.move(center.x + 3000, center.y + 3000, { steps: 6 })
  await page.mouse.up()
  const moved = await activeCropFields(page)
  expect(moved.width).toBe(frame.width)
  expect(moved.height).toBe(frame.height)
  expect(moved.x + moved.width).toBe(1280)
  expect(moved.y + moved.height).toBe(720)
  // 反向拖到左上角之外 ⇒ 夹到 0。
  const movedCenter = await toScreen(page, moved.x + moved.width / 2, moved.y + moved.height / 2)
  await page.mouse.move(movedCenter.x, movedCenter.y)
  await page.mouse.down()
  await page.mouse.move(movedCenter.x - 3000, movedCenter.y - 3000, { steps: 6 })
  await page.mouse.up()
  const clamped = await activeCropFields(page)
  expect(clamped.x).toBe(0)
  expect(clamped.y).toBe(0)
  expect(clamped.width).toBe(frame.width)
  expect(clamped.height).toBe(frame.height)

  // 从画布外开始拖拽 ⇒ 矩形被夹在画布内，不出现负坐标/越界尺寸。
  const outside = await toScreen(page, -120, -80)
  const inside = await toScreen(page, 300, 260)
  await page.mouse.move(outside.x, outside.y)
  await page.mouse.down()
  await page.mouse.move(inside.x, inside.y, { steps: 10 })
  await page.mouse.up()
  const redrawn = await activeCropFields(page)
  expect(redrawn.x).toBeGreaterThanOrEqual(0)
  expect(redrawn.y).toBeGreaterThanOrEqual(0)
  expect(redrawn.x + redrawn.width).toBeLessThanOrEqual(1280)
  expect(redrawn.y + redrawn.height).toBeLessThanOrEqual(720)
  // 拖到画布外结束 ⇒ 同样夹住。
  const startInside = await toScreen(page, 1000, 560)
  const beyond = await toScreen(page, 1500, 900)
  await page.mouse.move(startInside.x, startInside.y)
  await page.mouse.down()
  await page.mouse.move(beyond.x, beyond.y, { steps: 10 })
  await page.mouse.up()
  const clampedDraw = await activeCropFields(page)
  expect(clampedDraw.x + clampedDraw.width).toBeLessThanOrEqual(1280)
  expect(clampedDraw.y + clampedDraw.height).toBeLessThanOrEqual(720)
})

test('aspect lock constrains the drag live and the applied crop matches the ratio', async ({ page }) => {
  await openPlayground(page)
  await selectCropTool(page)
  await page.locator('[data-canvasforge-crop-aspect]').selectOption('1:1')
  const start = await toScreen(page, 200, 160)
  const end = await toScreen(page, 700, 320)
  await page.mouse.move(start.x, start.y)
  await page.mouse.down()
  await page.mouse.move(end.x, end.y, { steps: 10 })
  // 绘制过程中（尚未松手）就应按锁定比例显示。
  const during = await activeCropFields(page)
  expect(during.width / during.height).toBeCloseTo(1, 1)
  await page.mouse.up()
  const square = await activeCropFields(page)
  expect(square.width / square.height).toBeCloseTo(1, 1)
  await page.locator('[data-canvasforge-crop-action="apply"]').click()
  await expect(page.locator(MAIN_UNDO)).toBeEnabled()
  const bytes = await exportPng(page)
  const size = readPngSize(bytes)
  expect(size.width / size.height).toBeCloseTo(1, 1)
})

test('aspect lock re-fits an existing frame and keeps the ratio at canvas edges', async ({ page }) => {
  await openPlayground(page)
  await selectCropTool(page)
  // 自由框 → 切 16:9：立即调整比例，且等比缩进画布。
  await dragDocumentRect(page, 120, 100, 500, 400)
  const free = await activeCropFields(page)
  expect(free.width / free.height).not.toBeCloseTo(16 / 9, 1)
  await page.locator('[data-canvasforge-crop-aspect]').selectOption('16:9')
  await page.waitForTimeout(200)
  const wide = await activeCropFields(page)
  expect(wide.width / wide.height).toBeCloseTo(16 / 9, 1)
  expect(wide.x).toBeGreaterThanOrEqual(0)
  expect(wide.y).toBeGreaterThanOrEqual(0)
  expect(wide.x + wide.width).toBeLessThanOrEqual(1280)
  expect(wide.y + wide.height).toBeLessThanOrEqual(720)
  // 4:3 拖到画布外：保持比例并夹在画布内。
  await page.locator('[data-canvasforge-crop-aspect]').selectOption('4:3')
  await page.locator('[data-canvasforge-crop-action="cancel"]').click()
  await dragDocumentRect(page, 1000, 560, 1700, 900)
  const clamped = await activeCropFields(page)
  expect(clamped.width / clamped.height).toBeCloseTo(4 / 3, 1)
  expect(clamped.x + clamped.width).toBeLessThanOrEqual(1280)
  expect(clamped.y + clamped.height).toBeLessThanOrEqual(720)
})

test('the cropped canvas clips overflowing layer content on screen', async ({ page }) => {
  await openPlayground(page)
  await selectCropTool(page)
  await dragDocumentRect(page, 300, 200, 700, 500)
  await page.locator('[data-canvasforge-crop-action="apply"]').click()
  await expect(page.locator(MAIN_UNDO)).toBeEnabled()

  const screenshotPixel = async (documentX: number, documentY: number): Promise<number[]> => {
    const screen = await toScreen(page, documentX, documentY)
    const shot = await page.screenshot({
      clip: { x: Math.round(screen.x), y: Math.round(screen.y), width: 1, height: 1 },
    })
    return page.evaluate(async (base64) => {
      const bytes = Uint8Array.from(atob(base64), (character) => character.charCodeAt(0))
      const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }))
      const canvas = document.createElement('canvas')
      canvas.width = bitmap.width
      canvas.height = bitmap.height
      const context = canvas.getContext('2d')
      if (!context) return [0, 0, 0, 0]
      context.drawImage(bitmap, 0, 0)
      return [...context.getImageData(0, 0, 1, 1).data]
    }, shot.toString('base64'))
  }
  const sum = (pixel: number[]): number => (pixel[0] ?? 0) + (pixel[1] ?? 0) + (pixel[2] ?? 0)

  // 新画布 400×300：内部有内容（皮肤/衣服），原图溢出到画布外的区域必须显示为画布背景（暗色）。
  const inside = await screenshotPixel(200, 150)
  const outside = await screenshotPixel(520, 250)
  expect(sum(inside), `内部应为图像内容：${inside.join(',')}`).toBeGreaterThan(300)
  expect(sum(outside), `画布外不得显示溢出内容：${outside.join(',')}`).toBeLessThan(sum(inside) - 200)
})
