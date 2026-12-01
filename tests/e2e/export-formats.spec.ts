import { expect, test, type Page } from '@playwright/test'

test.use({ locale: 'en-US' })
const VIEWPORT = '[data-canvasforge-region="canvas-viewport"]'
const EXPORT = '[data-canvasforge-action="export-png"]'

async function open(page: Page): Promise<void> {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/?runtime=wasm')
  await expect(page.locator(VIEWPORT)).toBeVisible({ timeout: 20_000 })
  await expect(page.locator(EXPORT)).toBeEnabled({ timeout: 30_000 })
}

async function download(page: Page): Promise<{ bytes: Buffer; name: string }> {
  const event = page.waitForEvent('download')
  await page.locator(EXPORT).click()
  const item = await event
  const stream = await item.createReadStream()
  const chunks: Buffer[] = []
  for await (const chunk of stream) chunks.push(Buffer.from(chunk))
  return { bytes: Buffer.concat(chunks), name: item.suggestedFilename() }
}

async function decode(page: Page, bytes: Buffer): Promise<{ width: number; height: number; pixel: number[] }> {
  return page.evaluate(async (base64) => {
    const binary = atob(base64)
    const data = new Uint8Array(binary.length)
    for (let index = 0; index < binary.length; index += 1) data[index] = binary.charCodeAt(index)
    const bitmap = await createImageBitmap(new Blob([data]))
    const canvas = document.createElement('canvas')
    canvas.width = bitmap.width
    canvas.height = bitmap.height
    const ctx = canvas.getContext('2d')!
    ctx.drawImage(bitmap, 0, 0)
    return { width: bitmap.width, height: bitmap.height, pixel: [...ctx.getImageData(40, 40, 1, 1).data] }
  }, bytes.toString('base64'))
}

test('exports JPEG and WebP through the Squoosh encoders at native size', async ({ page }) => {
  const squooshWasm: string[] = []
  page.on('request', (request) => {
    const url = request.url()
    if (url.includes('mozjpeg') || url.includes('webp_enc')) squooshWasm.push(url)
  })
  await open(page)
  const format = page.locator('[data-canvasforge-export-format]')
  await expect(format).toBeVisible()

  await format.selectOption('image/jpeg')
  await expect(page.locator('[data-canvasforge-export-quality]')).toBeVisible()
  const jpeg = await download(page)
  expect(jpeg.name.endsWith('.jpg')).toBe(true)
  expect(jpeg.bytes[0]).toBe(0xff)
  expect(jpeg.bytes[1]).toBe(0xd8)
  const jpegImage = await decode(page, jpeg.bytes)
  expect(jpegImage.width).toBe(1280)
  expect(jpegImage.height).toBe(720)

  await format.selectOption('image/webp')
  const webp = await download(page)
  expect(webp.name.endsWith('.webp')).toBe(true)
  expect(webp.bytes.subarray(0, 4).toString()).toBe('RIFF')
  expect(webp.bytes.subarray(8, 12).toString()).toBe('WEBP')
  const webpImage = await decode(page, webp.bytes)
  expect(webpImage.width).toBe(1280)
  expect(webpImage.height).toBe(720)
  // 有损编码不改变主体颜色（文档默认白底上的图像）。
  expect(webpImage.pixel[3]).toBe(255)
  expect(squooshWasm.some((url) => url.includes('mozjpeg'))).toBe(true)
  expect(squooshWasm.some((url) => url.includes('webp_enc'))).toBe(true)
})
