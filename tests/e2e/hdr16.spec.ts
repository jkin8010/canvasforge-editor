import { readFile } from 'node:fs/promises'
import { expect, test, type Download, type Page } from '@playwright/test'

import { parsePngIhdr } from '../../src/processor/png-ihdr.js'
import { openPanel } from './helpers/dock.js'

/** HDR-16BIT-01：16-bit 原始 bytes 保真 + SDR 边界提示。 */

const VIEWPORT = '[data-canvasforge-region="canvas-viewport"]'
const LAYERS = '[data-canvasforge-region="layers-panel"]'
const IMAGE_INPUT = '[data-canvasforge-import-image]'
const HDR_NOTICE = '[data-canvasforge-hdr-notice]'
const PANEL = '[data-canvasforge-region="png-metadata"]'
const SAVE = '[data-canvasforge-project-action="save"]'
const FILE_INPUT = '[data-canvasforge-project-file]'
const PROJECT_STATUS = '[data-canvasforge-project-status]'
const EXPORT = '[data-canvasforge-action="export-png"]'
const FIXTURE = 'tests/fixtures/png/16bit-rgb.png'

async function open(page: Page): Promise<void> {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/?runtime=wasm&project-test=1&storage-test=1')
  await expect(page.locator('.canvasforge-playground-shell')).toBeVisible({ timeout: 20_000 })
  await expect(page.locator(EXPORT)).toBeEnabled({ timeout: 30_000 })
  await openPanel(page, 'canvasforge.builtin.layers')
}

async function importedLayer(page: Page): Promise<void> {
  await expect(page.locator(`${LAYERS} .canvasforge-layer-item[data-layer-type="image"]`).first()).toBeVisible({ timeout: 20_000 })
}

async function downloadBytes(download: Download): Promise<Buffer> {
  const path = await download.path()
  if (!path) throw new Error('download path missing')
  return readFile(path)
}

async function unpack(page: Page, bytes: Buffer): Promise<{ ok: boolean; assets: { bytesBase64: string }[] }> {
  return page.evaluate(async (base64) => {
    const api = (window as unknown as { __canvasforgeProjectTest: { unpack(value: string): Promise<unknown> } }).__canvasforgeProjectTest
    return await api.unpack(base64) as { ok: boolean; assets: { bytesBase64: string }[] }
  }, bytes.toString('base64'))
}

test('16-bit PNG keeps original bytes through save/open and is exported as 8-bit SDR', async ({ page }) => {
  test.setTimeout(300_000)
  const fixture = await readFile(FIXTURE)
  const ihdr = parsePngIhdr(new Uint8Array(fixture))
  expect(ihdr).toMatchObject({ bitDepth: 16, colorType: 2, width: 32, height: 32 })
  await open(page)
  await page.locator(IMAGE_INPUT).setInputFiles(FIXTURE)
  await importedLayer(page)
  await expect(page.locator(HDR_NOTICE)).toBeVisible()
  await expect(page.locator(HDR_NOTICE)).toContainText('16-bit')
  await expect(page.locator(HDR_NOTICE)).toContainText('SDR')

  // 图层选中后元信息面板显示 bitDepth/colorType/HDR 标识。
  await page.locator(`${LAYERS} .canvasforge-layer-item[data-layer-type="image"]`).first().click()
  await openPanel(page, 'canvasforge.builtin.image-metadata')
  await expect(page.locator(PANEL)).toHaveAttribute('data-png-metadata-state', 'ready', { timeout: 20_000 })
  await expect(page.locator(`${PANEL} [data-png-metadata-row="bitDepth"] code`)).toHaveText('16-bit')
  await expect(page.locator(`${PANEL} [data-png-metadata-row="colorType"] code`)).toHaveText('rgb (2)')
  await expect(page.locator(`${PANEL} [data-png-metadata-row="hdr"] code`)).toHaveText('16-bit / HDR')

  const saved = await Promise.all([
    page.waitForEvent('download', { timeout: 60_000 }),
    page.locator(SAVE).click(),
  ]).then(([download]) => downloadBytes(download))
  const unpacked = await unpack(page, saved)
  expect(unpacked.ok).toBe(true)
  const asset = unpacked.assets.find((entry) => Buffer.from(entry.bytesBase64, 'base64').equals(fixture))
  expect(asset).toBeTruthy()

  await page.locator(FILE_INPUT).setInputFiles({ name: 'hdr16.canvasforge', mimeType: 'application/x-canvasforge', buffer: saved })
  await expect(page.locator(PROJECT_STATUS)).toHaveAttribute('data-canvasforge-project-status', 'opened', { timeout: 60_000 })
  await expect(page.locator(HDR_NOTICE)).toBeVisible()
  await expect(page.locator(HDR_NOTICE)).toContainText('16-bit')

  const exported = await Promise.all([
    page.waitForEvent('download', { timeout: 60_000 }),
    page.locator(EXPORT).click(),
  ]).then(([download]) => downloadBytes(download))
  expect(parsePngIhdr(new Uint8Array(exported))).toMatchObject({ bitDepth: 8, highBitDepth: false })
})

test('8-bit PNG import has no HDR notice', async ({ page }) => {
  await open(page)
  const png8 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')
  expect(parsePngIhdr(new Uint8Array(png8))?.bitDepth).toBe(8)
  await page.locator(IMAGE_INPUT).setInputFiles({ name: 'sdr.png', mimeType: 'image/png', buffer: png8 })
  await importedLayer(page)
  await expect(page.locator(HDR_NOTICE)).toHaveCount(0)
})
