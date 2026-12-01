import { createHash } from 'node:crypto'
import { expect, test, type Page } from '@playwright/test'

/** CUT-07-TRIM-01：非破坏 Trim（元数据 + 预览 + 导出裁剪 + 应用为裁切）。 */

const VIEWPORT = '[data-canvasforge-region="canvas-viewport"]'
const TOOL_RAIL = '[data-canvasforge-region="tool-rail"]'
const CROP_OPTIONS = '[data-canvasforge-region="crop-options"]'
const TRIM_OVERLAY = '[data-canvasforge-region="trim-overlay"]'
const CROP_OVERLAY = '[data-canvasforge-region="crop-overlay"]'
const EXPORT_BUTTON = '[data-canvasforge-action="export-png"]'
const OVERLAY = '[data-canvasforge-region="selection-coverage"]'
const MAIN_UNDO = 'xpath=//*[@data-canvasforge-region="context-options"][not(ancestor::*[@data-canvasforge-region="mask-editor-modal"])]//*[@data-canvasforge-action="undo"]'
const MAIN_REDO = 'xpath=//*[@data-canvasforge-region="context-options"][not(ancestor::*[@data-canvasforge-region="mask-editor-modal"])]//*[@data-canvasforge-action="redo"]'

async function openPlayground(page: Page): Promise<void> {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/?runtime=wasm')
  await expect(page.locator(VIEWPORT)).toBeVisible({ timeout: 20_000 })
  await expect(page.locator(EXPORT_BUTTON)).toBeEnabled({ timeout: 30_000 })
}

async function mapping(page: Page): Promise<{ originX: number; originY: number; zoom: number; panX: number; panY: number }> {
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

async function enableTrim(page: Page): Promise<void> {
  const toggle = page.locator('[data-canvasforge-trim-toggle]')
  if ((await toggle.getAttribute('aria-pressed')) !== 'true') await toggle.click()
  await expect(toggle).toHaveAttribute('aria-pressed', 'true')
}

async function readTrimFields(page: Page): Promise<{ x: number; y: number; width: number; height: number }> {
  const read = async (field: string): Promise<number> => Number(await page.locator(`[data-canvasforge-trim-field="${field}"]`).inputValue())
  return { x: await read('x'), y: await read('y'), width: await read('width'), height: await read('height') }
}

async function documentSize(page: Page): Promise<string> {
  return (await page.locator(VIEWPORT).getAttribute('data-canvasforge-document-size')) ?? ''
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

function sha256(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex')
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

test('applies trim metadata and exports at the trim size; undo/redo', async ({ page }) => {
  await openPlayground(page)
  await selectCropTool(page)
  await enableTrim(page)
  await dragDocumentRect(page, 300, 200, 700, 500)
  const fields = await readTrimFields(page)
  expect(Math.abs(fields.width - 400)).toBeLessThanOrEqual(2)
  expect(Math.abs(fields.height - 300)).toBeLessThanOrEqual(2)
  await page.locator('[data-canvasforge-trim-action="apply"]').click()
  await expect(page.locator(TRIM_OVERLAY)).toBeVisible()
  await expect(page.locator(CROP_OVERLAY)).toHaveCount(0)
  expect(await documentSize(page)).toBe('1280x720')
  await expect(page.locator(MAIN_UNDO)).toBeEnabled()
  const trimmed = await exportPng(page)
  expect(readPngSize(trimmed)).toEqual({ width: fields.width, height: fields.height })

  await page.locator(MAIN_UNDO).click()
  await expect(page.locator(TRIM_OVERLAY)).toHaveCount(0)
  const restored = await exportPng(page)
  expect(readPngSize(restored)).toEqual({ width: 1280, height: 720 })

  await page.locator(MAIN_REDO).click()
  await expect(page.locator(TRIM_OVERLAY)).toBeVisible()
  const redone = await exportPng(page)
  expect(readPngSize(redone)).toEqual({ width: fields.width, height: fields.height })
})

test('clearing trim restores the full canvas export', async ({ page }) => {
  await openPlayground(page)
  await selectCropTool(page)
  await enableTrim(page)
  await dragDocumentRect(page, 300, 200, 700, 500)
  const fields = await readTrimFields(page)
  await page.locator('[data-canvasforge-trim-action="apply"]').click()
  await expect(page.locator(TRIM_OVERLAY)).toBeVisible()

  await page.locator('[data-canvasforge-trim-action="clear"]').click()
  await expect(page.locator(TRIM_OVERLAY)).toHaveCount(0)
  const full = await exportPng(page)
  expect(readPngSize(full)).toEqual({ width: 1280, height: 720 })

  await page.locator(MAIN_UNDO).click()
  await expect(page.locator(TRIM_OVERLAY)).toBeVisible()
  const restoredTrim = await exportPng(page)
  expect(readPngSize(restoredTrim)).toEqual({ width: fields.width, height: fields.height })

  await page.locator(MAIN_REDO).click()
  await expect(page.locator(TRIM_OVERLAY)).toHaveCount(0)
  const cleared = await exportPng(page)
  expect(readPngSize(cleared)).toEqual({ width: 1280, height: 720 })
})

test('converting trim applies a destructive crop with correct layer offsets', async ({ page }) => {
  await openPlayground(page)
  // 使用包含组内子层的场景，验证转换后相对画面位置正确。
  await page.getByLabel('Scenario').selectOption('wand-group')
  await page.waitForTimeout(400)
  const trim = { x: 300, y: 200, width: 400, height: 300 }
  const samplePoints = [{ x: 50, y: 50 }, { x: 200, y: 200 }]
  const before = []
  for (const point of samplePoints) before.push(await canvasPixel(page, trim.x + point.x, trim.y + point.y))
  await selectCropTool(page)
  await enableTrim(page)
  await dragDocumentRect(page, trim.x, trim.y, trim.x + trim.width, trim.y + trim.height)
  const fields = await readTrimFields(page)
  await page.locator('[data-canvasforge-trim-action="apply"]').click()
  await expect(page.locator(TRIM_OVERLAY)).toBeVisible()
  await page.locator('[data-canvasforge-trim-action="convert"]').click()
  await expect(page.locator(TRIM_OVERLAY)).toHaveCount(0)
  expect(await documentSize(page)).toBe(`${fields.width}x${fields.height}`)
  const exported = await exportPng(page)
  expect(readPngSize(exported)).toEqual({ width: fields.width, height: fields.height })
  const after = await decodeExportedPixels(page, exported, samplePoints)
  for (let index = 0; index < samplePoints.length; index += 1) {
    const expected = before[index]!
    expect(expected).not.toBeNull()
    for (let channel = 0; channel < 4; channel += 1) {
      expect(Math.abs((after[index]![channel] ?? 0) - (expected[channel] ?? 0))).toBeLessThanOrEqual(2)
    }
  }

  await page.locator(MAIN_UNDO).click()
  expect(await documentSize(page)).toBe('1280x720')
  await expect(page.locator(TRIM_OVERLAY)).toBeVisible()
  const afterUndo = await exportPng(page)
  expect(readPngSize(afterUndo)).toEqual({ width: fields.width, height: fields.height })
  await page.locator(MAIN_REDO).click()
  expect(await documentSize(page)).toBe(`${fields.width}x${fields.height}`)
})

test('Enter applies trim and Escape discards the draft without history', async ({ page }) => {
  await openPlayground(page)
  await selectCropTool(page)
  await enableTrim(page)
  await dragDocumentRect(page, 300, 200, 700, 500)
  const applied = await readTrimFields(page)
  await page.keyboard.press('Enter')
  await expect(page.locator(TRIM_OVERLAY)).toBeVisible()
  const first = await exportPng(page)
  expect(readPngSize(first)).toEqual({ width: applied.width, height: applied.height })

  // 再次进入编辑并拖一个新草稿，Esc 丢弃草稿、已保存 Trim 不变。
  await enableTrim(page)
  await dragDocumentRect(page, 200, 150, 500, 400)
  await page.keyboard.press('Escape')
  await expect(page.locator(CROP_OVERLAY)).toHaveCount(0)
  await expect(page.locator(TRIM_OVERLAY)).toBeVisible()
  const afterEscape = await exportPng(page)
  expect(readPngSize(afterEscape)).toEqual({ width: applied.width, height: applied.height })
})

test('switching tools or documents discards the trim draft', async ({ page }) => {
  await openPlayground(page)
  await selectCropTool(page)
  await enableTrim(page)
  await dragDocumentRect(page, 300, 200, 700, 500)
  await expect(page.locator(CROP_OVERLAY)).toBeVisible()

  await page.locator(TOOL_RAIL).getByRole('button', { name: 'Selection', exact: true }).click()
  await expect(page.locator(TRIM_OVERLAY)).toHaveCount(0)
  await selectCropTool(page)
  await expect(page.locator('[data-canvasforge-trim-toggle]')).toHaveAttribute('aria-pressed', 'false')
  const full = await exportPng(page)
  expect(readPngSize(full)).toEqual({ width: 1280, height: 720 })

  await enableTrim(page)
  await dragDocumentRect(page, 300, 200, 700, 500)
  await page.getByLabel('Scenario').selectOption('wand-blend')
  await page.waitForTimeout(400)
  await expect(page.locator(TRIM_OVERLAY)).toHaveCount(0)
  const afterSwitch = await exportPng(page)
  expect(readPngSize(afterSwitch)).toEqual({ width: 1280, height: 720 })
})

test('trim export is unaffected by selection ants', async ({ page }) => {
  await openPlayground(page)
  await selectCropTool(page)
  await enableTrim(page)
  await dragDocumentRect(page, 300, 200, 700, 500)
  await page.locator('[data-canvasforge-trim-action="apply"]').click()
  await expect(page.locator(TRIM_OVERLAY)).toBeVisible()
  const baseline = sha256(await exportPng(page))

  await page.locator(TOOL_RAIL).getByRole('button', { name: 'Selection', exact: true }).click()
  await dragDocumentRect(page, 320, 220, 520, 380)
  await expect(page.locator(OVERLAY)).toBeVisible({ timeout: 20_000 })
  await selectCropTool(page)
  const withSelection = sha256(await exportPng(page))
  expect(withSelection).toBe(baseline)
})
