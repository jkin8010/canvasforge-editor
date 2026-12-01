import { expect, test, type Page } from '@playwright/test'

test.use({ locale: 'en-US' })
const EXPORT = '[data-canvasforge-action="export-png"]'

function chunks(bytes: Buffer): Array<{ type: string; data: Buffer }> {
  const result: Array<{ type: string; data: Buffer }> = []
  let offset = 8
  while (offset + 12 <= bytes.length) {
    const size = bytes.readUInt32BE(offset)
    const type = bytes.subarray(offset + 4, offset + 8).toString('ascii')
    result.push({ type, data: bytes.subarray(offset + 8, offset + 8 + size) })
    offset += 12 + size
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

test('an APNG added to a static document keeps animating on export', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/?runtime=wasm')
  await expect(page.locator(EXPORT)).toBeEnabled({ timeout: 30_000 })

  // 先从 APNG fixture 导出一份真实 APNG 作为“用户添加的图片”。
  await page.getByLabel('Scenario').selectOption('apng-info')
  await page.waitForTimeout(500)
  const sourceApng = await download(page)
  expect(sourceApng.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a')
  expect(chunks(sourceApng).some((chunk) => chunk.type === 'acTL')).toBe(true)

  // 回到静态文档（默认 fixture），用 Image 工具添加这张 APNG。
  await page.goto('/?runtime=wasm')
  await expect(page.locator(EXPORT)).toBeEnabled({ timeout: 30_000 })
  await page.getByRole('button', { name: 'Image', exact: true }).click()
  const input = page.locator('.canvasforge-image-add input[type="file"]')
  await input.setInputFiles({ name: 'added.png', mimeType: 'image/png', buffer: sourceApng })
  await expect(page.locator('[data-canvasforge-region="layers-panel"] .canvasforge-layer-item').filter({ hasText: 'added.png' })).toHaveCount(1)
  await page.waitForTimeout(500)

  const exported = await download(page)
  const parts = chunks(exported)
  const types = parts.map((part) => part.type)
  expect(types).toContain('acTL')
  expect(types).toContain('fcTL')
  expect(types).toContain('fdAT')
  expect(parts.filter((part) => part.type === 'fcTL')).toHaveLength(3)
})

test('a blank canvas containing only the added APNG also exports as APNG', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/?runtime=wasm')
  await expect(page.locator(EXPORT)).toBeEnabled({ timeout: 30_000 })
  await page.getByLabel('Scenario').selectOption('apng-info')
  await page.waitForTimeout(500)
  const sourceApng = await download(page)

  await page.goto('/?runtime=wasm')
  await expect(page.locator(EXPORT)).toBeEnabled({ timeout: 30_000 })
  // 删除静态文档的 fixture 图层，模拟“新画布”。
  const rows = page.locator('[data-canvasforge-region="layers-panel"] .canvasforge-layer-item')
  await rows.first().click()
  await page.keyboard.press('Delete')
  await expect(rows).toHaveCount(0)

  await page.getByRole('button', { name: 'Image', exact: true }).click()
  await page.locator('.canvasforge-image-add input[type="file"]').setInputFiles({
    name: 'only.png',
    mimeType: 'image/png',
    buffer: sourceApng,
  })
  await expect(rows.filter({ hasText: 'only.png' })).toHaveCount(1)
  await page.waitForTimeout(500)

  const exported = await download(page)
  const types = chunks(exported).map((part) => part.type)
  expect(types).toContain('acTL')
  expect(types.filter((type) => type === 'fcTL')).toHaveLength(3)
})
