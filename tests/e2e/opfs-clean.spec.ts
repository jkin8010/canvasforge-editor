import { crc32, deflateSync } from 'node:zlib'
import { expect, test, type Page } from '@playwright/test'
import { openPanel } from './helpers/dock.js'

test.use({ locale: 'en-US' })

/** OPFS-CLEAN-01：OPFS 工程文件列表/体积/删除/清理，不影响 IDB。 */

const IMAGE_INPUT = '[data-canvasforge-import-image]'
const SAVE = '[data-canvasforge-project-action="save"]'
const MANAGE = '[data-canvasforge-asset-cache-manage]'
const DIALOG = '[data-canvasforge-asset-cache-dialog]'
const OPFS = '[data-canvasforge-opfs-cache]'
const OPFS_SUMMARY = '[data-canvasforge-opfs-summary]'
const OPFS_FILE = '[data-canvasforge-opfs-file]'
const OPFS_CLEAR = '[data-canvasforge-opfs-clear]'
const OPFS_REFRESH = '[data-canvasforge-opfs-refresh]'

function chunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4); length.writeUInt32BE(data.length)
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body) >>> 0)
  return Buffer.concat([length, body, crc])
}
function makeNoisePng(size: number): Buffer {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 6
  let state = 0x3c4d5e6f
  const raw = Buffer.alloc((size * 4 + 1) * size)
  for (let y = 0; y < size; y += 1) {
    const row = y * (size * 4 + 1)
    for (let x = 0; x < size; x += 1) {
      state ^= state << 13; state ^= state >>> 17; state ^= state << 5
      const offset = row + 1 + x * 4
      raw[offset] = state & 0xff; raw[offset + 1] = (state >>> 8) & 0xff; raw[offset + 2] = (state >>> 16) & 0xff; raw[offset + 3] = 255
    }
  }
  return Buffer.concat([signature, chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))])
}
async function open(page: Page): Promise<void> {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/?runtime=wasm&project-test=1&storage-test=1&storage-threshold=100000&opfs-test=1')
  await expect(page.locator('.canvasforge-playground-shell')).toBeVisible({ timeout: 20_000 })
  await expect(page.locator('[data-canvasforge-action="export-png"]')).toBeEnabled({ timeout: 30_000 })
  await openPanel(page, 'canvasforge.builtin.layers')
}
async function save(page: Page): Promise<void> {
  await Promise.all([
    page.waitForEvent('download', { timeout: 120_000 }),
    page.locator(SAVE).click(),
  ])
}
async function openManage(page: Page): Promise<void> {
  await page.locator(MANAGE).click()
  await expect(page.locator(DIALOG)).toBeVisible()
  await expect(page.locator(OPFS)).toBeVisible()
}
async function opfsCount(page: Page): Promise<number> {
  return Number((await page.locator(OPFS_SUMMARY).getAttribute('data-canvasforge-opfs-count')) ?? -1)
}

test('Chromium lists OPFS saves, deletes one and clears all with confirm', async ({ page }) => {
  test.setTimeout(300_000)
  await open(page)
  await openManage(page)
  if (await page.locator(OPFS).getAttribute('data-canvasforge-opfs-supported') === 'false') {
    await expect(page.locator('[data-canvasforge-opfs-unsupported]')).toBeVisible()
    return
  }
  await page.locator('[data-canvasforge-asset-cache-dialog-close]').click()
  await page.locator(IMAGE_INPUT).setInputFiles({ name: 'opfs-local.png', mimeType: 'image/png', buffer: makeNoisePng(256) })
  await expect(page.locator('[data-canvasforge-region="layers-panel"] .canvasforge-layer-item[data-layer-type="image"]').filter({ hasText: 'opfs-local.png' })).toHaveCount(1, { timeout: 60_000 })
  await save(page)
  await openManage(page)
  await expect(page.locator(OPFS)).toHaveAttribute('data-canvasforge-opfs-supported', 'true')
  await expect.poll(() => opfsCount(page), { timeout: 20_000 }).toBe(1)
  await expect(page.locator(OPFS_FILE)).toHaveCount(1)
  const bytes = Number((await page.locator(OPFS_SUMMARY).getAttribute('data-canvasforge-opfs-bytes')) ?? 0)
  expect(bytes).toBeGreaterThan(0)

  await page.locator(`${OPFS_FILE} [data-canvasforge-opfs-delete]`).click()
  await expect.poll(() => opfsCount(page), { timeout: 20_000 }).toBe(0)
  await expect(page.locator(`${OPFS_SUMMARY}`)).toContainText('0 files')

  await page.locator(DIALOG).getByRole('button', { name: 'Close' }).click().catch(async () => { await page.keyboard.press('Escape') })
  await save(page)
  await openManage(page)
  await expect.poll(() => opfsCount(page), { timeout: 20_000 }).toBe(1)
  await expect(page.locator(OPFS_CLEAR)).toBeEnabled()

  page.once('dialog', (dialog) => { void dialog.dismiss() })
  await page.locator(OPFS_CLEAR).click()
  await page.waitForTimeout(200)
  expect(await opfsCount(page)).toBe(1)
  page.once('dialog', (dialog) => { void dialog.accept() })
  await page.locator(OPFS_CLEAR).click()
  await expect.poll(() => opfsCount(page), { timeout: 20_000 }).toBe(0)
  await page.locator(OPFS_REFRESH).click()
  expect(await opfsCount(page)).toBe(0)
})

test('WebKit without writable OPFS shows an unsupported notice without crashing', async ({ page }) => {
  await open(page)
  await openManage(page)
  const supported = await page.locator(OPFS).getAttribute('data-canvasforge-opfs-supported')
  if (supported === 'false') {
    await expect(page.locator('[data-canvasforge-opfs-unsupported]')).toBeVisible()
    await expect(page.locator(OPFS_FILE)).toHaveCount(0)
  } else {
    await expect(page.locator(OPFS_SUMMARY)).toBeVisible()
  }
  await expect(page.locator(DIALOG)).toBeVisible()
})
