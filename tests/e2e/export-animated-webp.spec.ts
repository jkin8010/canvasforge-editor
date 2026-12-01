import { expect, test, type Page } from '@playwright/test'

test.use({ locale: 'en-US' })
const EXPORT = '[data-canvasforge-action="export-png"]'

function u32(bytes: Buffer, offset: number): number {
  return bytes.readUInt32LE(offset)
}

function chunks(bytes: Buffer): Array<{ type: string; data: Buffer }> {
  const result: Array<{ type: string; data: Buffer }> = []
  let offset = 12
  while (offset + 8 <= bytes.length) {
    const type = bytes.subarray(offset, offset + 4).toString('ascii')
    const size = u32(bytes, offset + 4)
    result.push({ type, data: bytes.subarray(offset + 8, offset + 8 + size) })
    offset += 8 + size + (size % 2)
  }
  return result
}

test('a document containing an APNG layer exports an animated WebP', async ({ page }: { page: Page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/?runtime=wasm')
  await expect(page.locator('[data-canvasforge-action="export-png"]')).toBeEnabled({ timeout: 30_000 })
  await page.getByLabel('Scenario').selectOption('apng-info')
  await page.waitForTimeout(500)

  await page.locator('[data-canvasforge-export-format]').selectOption('image/webp')
  const event = page.waitForEvent('download')
  await page.locator(EXPORT).click()
  const download = await event
  expect(download.suggestedFilename().endsWith('.webp')).toBe(true)
  const stream = await download.createReadStream()
  const parts: Buffer[] = []
  for await (const part of stream) parts.push(Buffer.from(part))
  const bytes = Buffer.concat(parts)

  expect(bytes.subarray(0, 4).toString()).toBe('RIFF')
  expect(bytes.subarray(8, 12).toString()).toBe('WEBP')
  const list = chunks(bytes)
  const types = list.map((part) => part.type)
  expect(types).toContain('VP8X')
  expect(types).toContain('ANIM')
  const frames = list.filter((part) => part.type === 'ANMF')
  expect(frames).toHaveLength(3)
  for (const frame of frames) {
    // ANMF 16 字节帧头之后是图像 chunk：有损为 ALPH/VP8，无损为 VP8L。
    expect(['ALPH', 'VP8 ', 'VP8L']).toContain(frame.data.subarray(16, 20).toString())
  }

  const size = await page.evaluate(async (base64) => {
    const binary = atob(base64)
    const data = new Uint8Array(binary.length)
    for (let index = 0; index < binary.length; index += 1) data[index] = binary.charCodeAt(index)
    const bitmap = await createImageBitmap(new Blob([data], { type: 'image/webp' }))
    return { width: bitmap.width, height: bitmap.height }
  }, bytes.toString('base64'))
  expect(size.width).toBeGreaterThan(0)
  expect(size.height).toBeGreaterThan(0)
})
