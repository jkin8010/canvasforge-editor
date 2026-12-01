import { readFile } from 'node:fs/promises'
import { expect, test, type Download, type Page } from '@playwright/test'
import { openPanel } from './helpers/dock.js'

test.use({ locale: 'en-US' })

/** CACHE-01：缓存保护按保存计划口径 + 会话历史；逐条/未引用清理。 */

const VIDEO_INPUT = '[data-canvasforge-import-video]'
const DIALOG = '[data-canvasforge-video-dialog]'
const CACHE = '[data-canvasforge-asset-cache]'
const MANAGE = '[data-canvasforge-asset-cache-manage]'
const CACHE_DIALOG = '[data-canvasforge-asset-cache-dialog]'
const ROW = '[data-canvasforge-asset-cache-row]'
const DELETE = '[data-canvasforge-asset-cache-delete]'
const CLEAN = '[data-canvasforge-asset-cache-clean]'
const CLOSE = '[data-canvasforge-asset-cache-dialog-close]'
const LAYERS = '[data-canvasforge-region="layers-panel"]'
const EXPORT = '[data-canvasforge-action="export-png"]'
const SAVE = '[data-canvasforge-project-action="save"]'
const PROJECT_STATUS = '[data-canvasforge-project-status]'
const RESET = '[data-canvasforge-region="playground-lab"] .canvasforge-playground-lab-heading button'

async function open(page: Page): Promise<void> {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/?runtime=wasm&project-test=1&storage-test=1&storage-threshold=100000')
  await expect(page.locator('.canvasforge-playground-shell')).toBeVisible({ timeout: 20_000 })
  await expect(page.locator(EXPORT)).toBeEnabled({ timeout: 30_000 })
  await openPanel(page, 'canvasforge.builtin.layers')
}

async function importClip(page: Page, fileName: string, path: string, outSec: string): Promise<void> {
  const buffer = await readFile(path)
  await page.locator(VIDEO_INPUT).setInputFiles({ name: fileName, mimeType: 'video/mp4', buffer })
  await expect(page.locator(DIALOG)).toBeVisible({ timeout: 20_000 })
  await page.locator('[data-canvasforge-video-in]').fill('0')
  await page.locator('[data-canvasforge-video-out]').fill(outSec)
  await page.locator('[data-canvasforge-video-fps]').selectOption('10')
  await expect(page.locator('[data-canvasforge-video-estimate-loading]')).toHaveCount(0, { timeout: 60_000 })
  await page.locator('[data-canvasforge-video-action="import"]').click()
  await expect(page.locator(DIALOG)).toHaveCount(0, { timeout: 300_000 })
}

async function openManager(page: Page): Promise<void> {
  await page.locator(MANAGE).click()
  await expect(page.locator(CACHE_DIALOG)).toBeVisible()
}

async function downloadBytes(download: Download): Promise<Buffer> {
  const path = await download.path()
  if (!path) throw new Error('download path missing')
  return await readFile(path)
}

async function saveAndUnpack(page: Page): Promise<{ assets?: { id: string }[] }> {
  const bytes = await Promise.all([
    page.waitForEvent('download', { timeout: 90_000 }),
    page.locator(SAVE).click(),
  ]).then(([download]) => downloadBytes(download))
  expect(bytes.subarray(0, 4).toString('binary')).toBe('PK\u0003\u0004')
  return page.evaluate(async (base64) => {
    const api = (window as unknown as { __canvasforgeProjectTest: { unpack(value: string): Promise<{ assets?: { id: string }[] }> } }).__canvasforgeProjectTest
    return await api.unpack(base64)
  }, bytes.toString('base64'))
}

test('deleting a layer keeps the asset protected by the save plan; reset releases it', async ({ page }) => {
  test.setTimeout(600_000)
  await open(page)
  await importClip(page, 'clip-1080p.mp4', 'tests/fixtures/video/clip-1080p.mp4', '0.5')
  await expect(page.locator(CACHE)).toHaveAttribute('data-canvasforge-asset-cache-count', '1', { timeout: 20_000 })
  await openManager(page)
  await expect(page.locator(ROW)).toHaveAttribute('data-canvasforge-asset-cache-referenced', 'true')
  await expect(page.locator(DELETE)).toBeDisabled()
  await page.locator(CLOSE).click()

  await page.locator(`${LAYERS} .canvasforge-layer-item[data-layer-type="image"]`).filter({ hasText: 'clip-1080p' }).click()
  await page.keyboard.press('Delete')
  await expect(page.locator(`${LAYERS} .canvasforge-layer-item[data-layer-type="image"]`)).toHaveCount(1)

  // 图层删了，但 document.assets 仍含 local 资产（撤销历史/保存计划），必须继续保护。
  await openManager(page)
  await expect(page.locator(ROW)).toHaveAttribute('data-canvasforge-asset-cache-referenced', 'true', { timeout: 20_000 })
  await expect(page.locator(DELETE)).toBeDisabled()
  await page.locator(CLOSE).click()

  const unpacked = await saveAndUnpack(page)
  expect(unpacked.assets?.length ?? 0).toBeGreaterThan(0)
  await expect(page.locator(PROJECT_STATUS)).toHaveAttribute('data-canvasforge-project-status', 'saved')

  // 重置场景 = 历史清空；旧 key 不再受会话保护，可清理。
  await page.locator(RESET).click()
  await openManager(page)
  await expect(page.locator(ROW)).toHaveAttribute('data-canvasforge-asset-cache-referenced', 'false', { timeout: 20_000 })
  await expect(page.locator(DELETE)).toBeEnabled()
  page.once('dialog', (dialog) => { void dialog.accept() })
  await page.locator(CLEAN).click()
  await expect(page.locator(ROW)).toHaveCount(0)
  await expect(page.locator(CACHE)).toHaveAttribute('data-canvasforge-asset-cache-count', '0')
  await page.locator(CLOSE).click()
  await saveAndUnpack(page)
})

test('clean deletes only keys outside current document and session protection (cancel keeps)', async ({ page }) => {
  test.setTimeout(600_000)
  await open(page)
  await importClip(page, 'clip-1080p.mp4', 'tests/fixtures/video/clip-1080p.mp4', '0.5')
  // 清空历史：旧 key 从会话保护集合移除，成为未引用项。
  page.once('dialog', (dialog) => { void dialog.accept() })
  await page.locator(RESET).click()
  await expect(page.locator(CACHE)).toHaveAttribute('data-canvasforge-asset-cache-count', '1', { timeout: 20_000 })
  await importClip(page, 'clip-1080p-3s.mp4', 'tests/fixtures/video/clip-1080p-3s.mp4', '3')
  await expect(page.locator(CACHE)).toHaveAttribute('data-canvasforge-asset-cache-count', '2', { timeout: 20_000 })
  await openManager(page)
  await expect(page.locator(ROW)).toHaveCount(2)
  await expect(page.locator(`${ROW}[data-canvasforge-asset-cache-referenced="true"]`)).toHaveCount(1)
  await expect(page.locator(`${ROW}[data-canvasforge-asset-cache-referenced="false"]`)).toHaveCount(1)

  page.once('dialog', (dialog) => { void dialog.dismiss() })
  await page.locator(CLEAN).click()
  await expect(page.locator(ROW)).toHaveCount(2)
  page.once('dialog', (dialog) => { void dialog.accept() })
  await page.locator(CLEAN).click()
  await expect(page.locator(ROW)).toHaveCount(1, { timeout: 20_000 })
  await expect(page.locator(ROW)).toHaveAttribute('data-canvasforge-asset-cache-referenced', 'true')
  await page.locator(CLOSE).click()
  await expect(page.locator(CACHE)).toHaveAttribute('data-canvasforge-asset-cache-count', '1')
  await saveAndUnpack(page)
  await expect(page.locator('.canvasforge-playground-shell')).toBeVisible()
})
