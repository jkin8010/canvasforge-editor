import { expect, test, type Page } from '@playwright/test'
import { openPanel } from './helpers/dock.js'

test.use({ locale: 'en-US' })

/** E6-APNG-04：APNG 导出（loop 参数 + 下载）。 */

const APNG = '[data-canvasforge-region="apng-info"]'
const EXPORT = '[data-canvasforge-apng-export]'
const LAYERS = '[data-canvasforge-region="layers-panel"]'
const DIRTY = '[data-canvasforge-project-dirty]'
const UNDO = 'xpath=//*[@data-canvasforge-region="context-options"]//*[@data-canvasforge-action="undo"]'

async function open(page: Page, scenario = 'apng-info', query = '/?runtime=wasm'): Promise<void> {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(query)
  await expect(page.locator('.canvasforge-playground-shell')).toBeVisible({ timeout: 20_000 })
  if (query.includes('runtime=wasm')) await expect(page.locator('[data-canvasforge-action="export-png"]')).toBeEnabled({ timeout: 30_000 })
  await page.getByLabel('Scenario').selectOption(scenario)
  await openPanel(page, 'canvasforge.builtin.layers')
  await page.locator(`${LAYERS} .canvasforge-layer-item`).first().click()
  await openPanel(page, 'canvasforge.builtin.apng')
  await page.waitForTimeout(300)
  const tabButton = page.locator('[data-canvasforge-apng-tab="export"]')
  if (await tabButton.count() > 0) await tabButton.click()
  await expect(page.locator(APNG)).toHaveAttribute('data-canvasforge-apng-state', query.includes('wasm') ? 'ready' : 'unavailable', { timeout: 20_000 })
}

function parseChunks(bytes: Buffer): { type: string; data: Buffer }[] {
  const chunks: { type: string; data: Buffer }[] = []
  let offset = 8
  while (offset + 12 <= bytes.length) {
    const length = bytes.readUInt32BE(offset)
    const type = bytes.subarray(offset + 4, offset + 8).toString('ascii')
    const data = bytes.subarray(offset + 8, offset + 8 + length)
    chunks.push({ type, data })
    offset += 12 + length
    if (type === 'IEND') break
  }
  return chunks
}

async function downloadWithLoop(page: Page, selection: string): Promise<Buffer> {
  await page.locator(`${EXPORT} [data-canvasforge-apng-export-loop]`).selectOption(selection)
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.locator(`${EXPORT} [data-canvasforge-apng-export-action="download"]`).click(),
  ])
  expect(download.suggestedFilename()).toMatch(/\.png$/)
  const path = await download.path()
  if (!path) throw new Error('download path missing')
  const fs = await import('node:fs/promises')
  return fs.readFile(path)
}

function assertApng(bytes: Buffer, plays: number): void {
  expect(bytes.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a')
  const chunks = parseChunks(bytes)
  const types = chunks.map((chunk) => chunk.type)
  expect(types).toContain('acTL')
  expect(types).toContain('fcTL')
  expect(types).toContain('fdAT')
  const actl = chunks.find((chunk) => chunk.type === 'acTL')!
  expect(actl.data.readUInt32BE(0)).toBe(3)
  expect(actl.data.readUInt32BE(4)).toBe(plays)
  const fctl = chunks.filter((chunk) => chunk.type === 'fcTL')
  expect(fctl).toHaveLength(3)
  const delays = fctl.map((chunk) => {
    const num = chunk.data.readUInt16BE(20)
    const den = chunk.data.readUInt16BE(22)
    return (num / (den || 100)) * 1000
  })
  expect(delays.reduce((sum, value) => sum + value, 0)).toBe(170)
  const ihdr = chunks.find((chunk) => chunk.type === 'IHDR')!
  expect(ihdr.data.readUInt32BE(0)).toBe(80)
  expect(ihdr.data.readUInt32BE(4)).toBe(60)
}

test('exports Infinite and 2-loop APNGs with preserved frames/durations and no document writes', async ({ page }) => {
  await open(page)
  await expect(page.locator(EXPORT)).toBeVisible()
  const infinite = await downloadWithLoop(page, 'infinite')
  assertApng(infinite, 0)
  const twice = await downloadWithLoop(page, '2')
  assertApng(twice, 2)
  const keep = await downloadWithLoop(page, 'keep')
  assertApng(keep, 0)
  await expect(page.locator(`${EXPORT} [data-canvasforge-apng-export-status]`)).toContainText('Downloaded')
  await expect(page.locator(DIRTY)).toHaveAttribute('data-canvasforge-project-dirty', 'false')
  await expect(page.locator(UNDO)).toBeDisabled()
})

test('static PNG and no-WASM have no export section', async ({ page }) => {
  await open(page, 'png-metadata')
  await expect(page.locator(APNG)).toHaveAttribute('data-canvasforge-apng-state', 'ready')
  await expect(page.locator(EXPORT)).toHaveCount(0)

  await open(page, 'apng-info', '/')
  await expect(page.locator(APNG)).toHaveAttribute('data-canvasforge-apng-state', 'unavailable')
  await expect(page.locator(EXPORT)).toHaveCount(0)
})

test('switching scenarios after exporting leaves no stale export controls', async ({ page }) => {
  await open(page)
  await downloadWithLoop(page, 'infinite')
  await page.getByLabel('Scenario').selectOption('png-metadata')
  await openPanel(page, 'canvasforge.builtin.layers')
  await page.locator(`${LAYERS} .canvasforge-layer-item`).first().click()
  await openPanel(page, 'canvasforge.builtin.apng')
  await expect(page.locator(APNG)).toHaveAttribute('data-canvasforge-apng-state', 'ready', { timeout: 20_000 })
  await expect(page.locator(EXPORT)).toHaveCount(0)
  await expect(page.locator(DIRTY)).toHaveAttribute('data-canvasforge-project-dirty', 'false')
})
