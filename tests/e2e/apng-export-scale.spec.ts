import { expect, test, type Page } from '@playwright/test'

test.use({ locale: 'en-US' })
const EXPORT = '[data-canvasforge-action="export-png"]'
const LAYERS = '[data-canvasforge-region="layers-panel"]'

/** 80×60、3 帧；第一帧红色内容 bbox = (10,10)-(50,40)。 */
const APNG_3_FRAMES = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAFAAAAA8CAYAAADxJz2MAAAACGFjVEwAAAADAAAAAM7tusAAAAAaZmNUTAAAAAAAAABQAAAAPAAAAAAAAAAAAAoAZAAA1udjTAAAAFpJREFUeNrt0AEJAAAIBDGjfP9UNtEaChtcgasCAAA4q5O5nIEGGmiggQYaaKCBBhpooIEGGmiggQYaaKCBBhpooIEGGmiggQYaaKCBBhpo4M+BAAAAAAAAjy05tPHYM0OGBQAAABpmY1RMAAAAAQAAACgAAAAeAAAACgAAAAoAAgBkAQEEC/f4AAAAMWZkQVQAAAACeNrtzjENAAAIBDGkvHScggQWxja5/aqAH+nMZwYNGjRo0KBBgwYB4LYl3DFzcTPqrgAAABpmY1RMAAAAAwAAABQAAAAUAAAAFAAAABQABQAAAgAxKNCZAAAAI2ZkQVQAAAAEeNpjYBgFQxcoKJz4TwweNXDUwJFt4CigHwAAJ6HKvR/aSb8AAAAASUVORK5CYII=', 'base64')

async function redBounds(page: Page, imageBase64: string): Promise<{ width: number; height: number }> {
  return page.evaluate(async (base64) => {
    const binary = atob(base64)
    const bytes = new Uint8Array(binary.length)
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
    const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }))
    const canvas = document.createElement('canvas')
    canvas.width = bitmap.width
    canvas.height = bitmap.height
    const context = canvas.getContext('2d')!
    context.drawImage(bitmap, 0, 0)
    const data = context.getImageData(0, 0, canvas.width, canvas.height).data
    let minX = canvas.width, minY = canvas.height, maxX = -1, maxY = -1
    for (let y = 0; y < canvas.height; y += 1) {
      for (let x = 0; x < canvas.width; x += 1) {
        const offset = (y * canvas.width + x) * 4
        if ((data[offset] ?? 0) > 200 && (data[offset + 1] ?? 255) < 80 && (data[offset + 2] ?? 255) < 80) {
          minX = Math.min(minX, x); minY = Math.min(minY, y)
          maxX = Math.max(maxX, x); maxY = Math.max(maxY, y)
        }
      }
    }
    return { width: maxX - minX + 1, height: maxY - minY + 1 }
  }, imageBase64)
}

test('APNG export keeps the layer display scale instead of shrinking it twice', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/?runtime=wasm')
  await expect(page.locator(EXPORT)).toBeEnabled({ timeout: 30_000 })

  // 空画布只放 APNG：Image 工具会把 80×60 放大到文档的 40%，图层约 384×288。
  const rows = page.locator(`${LAYERS} .canvasforge-layer-item`)
  await rows.first().click()
  await page.keyboard.press('Delete')
  await expect(rows).toHaveCount(0)
  await page.getByRole('button', { name: 'Image', exact: true }).click()
  await page.locator('.canvasforge-image-add input[type="file"]').setInputFiles({
    name: 'scaled.png',
    mimeType: 'image/png',
    buffer: APNG_3_FRAMES,
  })
  await expect(rows).toHaveCount(1)
  const layerWidth = Number(await page.getByLabel('Width', { exact: true }).inputValue())
  expect(layerWidth).toBeGreaterThan(300)

  const event = page.waitForEvent('download')
  await page.locator(EXPORT).click()
  const download = await event
  const stream = await download.createReadStream()
  const parts: Buffer[] = []
  for await (const part of stream) parts.push(Buffer.from(part))
  const bytes = Buffer.concat(parts)

  // 第一帧内容 bbox 应随图层一起放大：40×30 * (layerWidth / 80)。
  const bounds = await redBounds(page, bytes.toString('base64'))
  const scale = layerWidth / 80
  expect(Math.abs(bounds.width - 40 * scale)).toBeLessThanOrEqual(2)
  expect(Math.abs(bounds.height - 30 * scale)).toBeLessThanOrEqual(2)

  // 帧矩形优化：首帧全画布，后续帧只覆盖动画层矩形。
  const fctl: Array<{ width: number; height: number }> = []
  let offset = 8
  while (offset + 12 <= bytes.length) {
    const length = bytes.readUInt32BE(offset)
    const type = bytes.subarray(offset + 4, offset + 8).toString('ascii')
    if (type === 'fcTL') fctl.push({ width: bytes.readUInt32BE(offset + 12), height: bytes.readUInt32BE(offset + 16) })
    offset += 12 + length
    if (type === 'IEND') break
  }
  expect(fctl[0]?.width).toBe(1280)
  expect(fctl[0]?.height).toBe(720)
  expect(fctl[1]?.width).toBeLessThan(500)
  expect(fctl[1]?.height).toBeLessThan(400)
})
