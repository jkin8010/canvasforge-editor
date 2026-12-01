import { expect, test, type Page } from '@playwright/test'

test.use({ locale: 'en-US' })

/** CUT-EXPORT-01：透明/文档/自定义颜色/自定义图片背景导出。 */

const VIEWPORT = '[data-canvasforge-region="canvas-viewport"]'
const EXPORT = '[data-canvasforge-action="export-png"]'
const BACKGROUND = '[data-canvasforge-export-background]'
const UNDO = 'xpath=//*[@data-canvasforge-region="context-options"][not(ancestor::*[@data-canvasforge-region="mask-editor-modal"])]//*[@data-canvasforge-action="undo"]'
const GREEN_PNG_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAFUlEQVR4nGNk+M/wn4GBgYEJRIAwAB4YAgKxtDcvAAAAAElFTkSuQmCC'

async function open(page: Page): Promise<void> {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/?runtime=wasm')
  await expect(page.locator(VIEWPORT)).toBeVisible({ timeout: 20_000 })
  await expect(page.locator(EXPORT)).toBeEnabled({ timeout: 30_000 })
}

async function downloadBytes(page: Page): Promise<Buffer> {
  const downloadPromise = page.waitForEvent('download')
  await page.locator(EXPORT).click()
  const download = await downloadPromise
  expect(download.suggestedFilename()).toMatch(/\.png$/)
  const stream = await download.createReadStream()
  const chunks: Buffer[] = []
  for await (const chunk of stream) chunks.push(Buffer.from(chunk))
  return Buffer.concat(chunks)
}

function pngSize(bytes: Buffer): { width: number; height: number } {
  expect(bytes.subarray(0, 8)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) }
}

async function exportedPixels(page: Page, bytes: Buffer, points: ReadonlyArray<{ x: number; y: number }>): Promise<number[][]> {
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
    return (input as { x: number; y: number }[]).map(({ x, y }) => [...context.getImageData(x, y, 1, 1).data])
  }, [bytes.toString('base64'), points] as const)
}

async function selectBackground(page: Page, kind: string): Promise<void> {
  // 导出背景下拉现在是悬停才出现的浮层；先悬停导出按钮，
  // 否则用户（和这里的脚本）面对的是一个不可交互的隐藏面板。
  await page.locator(EXPORT).hover()
  await page.locator(BACKGROUND).waitFor({ state: 'visible' })
  await page.locator(BACKGROUND).selectOption(kind)
}

test('transparent, document, custom color and custom image backgrounds export at native size', async ({ page }) => {
  await open(page)
  await expect(page.locator(UNDO)).toBeDisabled()

  await selectBackground(page, 'transparent')
  const transparent = await downloadBytes(page)
  expect(pngSize(transparent)).toEqual({ width: 1280, height: 720 })
  const [transparentCorner, transparentInside] = await exportedPixels(page, transparent, [{ x: 40, y: 40 }, { x: 640, y: 320 }])
  expect(transparentCorner![3]).toBe(0)
  expect(transparentCorner!.slice(0, 3)).toEqual([0, 0, 0])
  expect(transparentInside![3]).toBe(255)

  await selectBackground(page, 'document')
  const document = await downloadBytes(page)
  const [documentCorner] = await exportedPixels(page, document, [{ x: 40, y: 40 }])
  expect(documentCorner).toEqual([255, 255, 255, 255])

  await selectBackground(page, 'custom-color')
  await page.locator('[data-canvasforge-export-background-color]').evaluate((element) => {
    const input = element as HTMLInputElement
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
    setter?.call(input, '#ff00ff')
    input.dispatchEvent(new Event('input', { bubbles: true }))
    input.dispatchEvent(new Event('change', { bubbles: true }))
  })
  const customColor = await downloadBytes(page)
  const [colorCorner] = await exportedPixels(page, customColor, [{ x: 40, y: 40 }])
  expect(colorCorner).toEqual([255, 0, 255, 255])

  await selectBackground(page, 'custom-image')
  await page.locator('[data-canvasforge-export-background-image]').setInputFiles({
    name: 'green.png',
    mimeType: 'image/png',
    buffer: Buffer.from(GREEN_PNG_BASE64, 'base64'),
  })
  await page.waitForTimeout(200)
  const customImage = await downloadBytes(page)
  const [imageCorner] = await exportedPixels(page, customImage, [{ x: 40, y: 40 }])
  expect(imageCorner).toEqual([0, 255, 0, 255])

  await expect(page.locator(UNDO)).toBeDisabled()
})
