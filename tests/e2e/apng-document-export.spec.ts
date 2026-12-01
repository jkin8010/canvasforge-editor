import { expect, test, type Page } from '@playwright/test'

test.use({ locale: 'en-US' })
const VIEWPORT = '[data-canvasforge-region="canvas-viewport"]'
const EXPORT = '[data-canvasforge-action="export-png"]'

function chunks(bytes: Buffer): Array<{ type: string; data: Buffer }> {
  const result: Array<{ type: string; data: Buffer }> = []
  let offset = 8
  while (offset + 12 <= bytes.length) {
    const length = bytes.readUInt32BE(offset)
    const type = bytes.subarray(offset + 4, offset + 8).toString('ascii')
    const data = bytes.subarray(offset + 8, offset + 8 + length)
    result.push({ type, data })
    offset += 12 + length
    if (type === 'IEND') break
  }
  return result
}

async function download(page: Page): Promise<Buffer> {
  const event = page.waitForEvent('download')
  await page.locator(EXPORT).click()
  const item = await event
  const stream = await item.createReadStream()
  const parts: Buffer[] = []
  for await (const part of stream) parts.push(Buffer.from(part))
  return Buffer.concat(parts)
}

test('a document containing an APNG layer exports an animated PNG', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/?runtime=wasm')
  await expect(page.locator(VIEWPORT)).toBeVisible({ timeout: 20_000 })
  await page.getByLabel('Scenario').selectOption('apng-info')
  await expect(page.locator(EXPORT)).toBeEnabled({ timeout: 30_000 })
  await page.waitForTimeout(500)

  const bytes = await download(page)
  expect(bytes.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a')
  const parts = chunks(bytes)
  const types = parts.map((part) => part.type)
  expect(types).toContain('acTL')
  expect(types).toContain('fcTL')
  expect(types).toContain('fdAT')
  const actl = parts.find((part) => part.type === 'acTL')!
  expect(actl.data.readUInt32BE(0)).toBe(3)
})
