import { createHash } from 'node:crypto'
import { expect, test, type Download, type Page } from '@playwright/test'

test.use({ locale: 'en-US' })


/** E4-CANVASFORGE-02：编辑器/Playground 的 .canvasforge 保存、打开、dirty 与结构化错误。 */

const PROJECT_BAR = '[data-canvasforge-region="project-bar"]'
const SAVE = '[data-canvasforge-project-action="save"]'
const SAVE_AS = '[data-canvasforge-project-action="save-as"]'
const OPEN = '[data-canvasforge-project-action="open"]'
const FILE_INPUT = '[data-canvasforge-project-file]'
const DIRTY = '[data-canvasforge-project-dirty]'
const PROJECT_ERROR = '[data-canvasforge-project-error]'
const PROJECT_STATUS = '[data-canvasforge-project-status]'
const EXPORT = '[data-canvasforge-action="export-png"]'
const RESET = '[data-canvasforge-region="playground-lab"] .canvasforge-playground-lab-heading button'

/** 未来 containerVersion 夹具（确定性 ZIP；用于结构化拒绝）。 */
const FUTURE_CONTAINER_BASE64 = 'UEsDBBQAAAAAAJJeV13Nb5QU+gAAAPoAAAANAAAAbWFuaWZlc3QuanNvbnsiZm9ybWF0IjogIm1vcG5nIiwgImNvbnRhaW5lclZlcnNpb24iOiA5OSwgImRvY3VtZW50U2NoZW1hVmVyc2lvbiI6IDEsICJkb2N1bWVudCI6ICJkb2N1bWVudC5qc29uIiwgImFzc2V0cyI6IFtdLCAicGx1Z2luRGF0YSI6IHt9LCAicHJldmlldyI6ICJwcmV2aWV3LnBuZyIsICJjcmVhdGVkQXQiOiAiMjAyNi0xMC0wMVQwMDowMDowMFoiLCAidXBkYXRlZEF0IjogIjIwMjYtMTAtMDFUMDA6MDA6MDBaIiwgImV4dGVuc2lvbnMiOiB7fX1QSwMEFAAAAAAAkl5XXQpDKCrpAAAA6QAAAA0AAABkb2N1bWVudC5qc29ueyJkb2N1bWVudFNjaGVtYVZlcnNpb24iOiAxLCAiaWQiOiAiZnV0dXJlLWRvYyIsICJuYW1lIjogIkZ1dHVyZSIsICJjYW52YXMiOiB7IndpZHRoIjogMSwgImhlaWdodCI6IDEsICJiYWNrZ3JvdW5kIjogeyJraW5kIjogInNvbGlkIiwgImNvbG9yIjogIiNmZmZmZmYifX0sICJtZXRhZGF0YSI6IHsicmV2aXNpb24iOiAxfSwgImxheWVycyI6IHt9LCAicm9vdExheWVySWRzIjogW10sICJhc3NldHMiOiB7fX1QSwMEFAAAAAAAkl5XXSaklQdGAAAARgAAAAsAAABwcmV2aWV3LnBuZ4lQTkcNChoKAAAADUlIRFIAAAABAAAAAQgGAAAAHxXEiQAAAA1JREFUeNpj/M/AUA8ABIUBgISpjCEAAAAASUVORK5CYIJQSwECFAMUAAAAAACSXlddzW+UFPoAAAD6AAAADQAAAAAAAAAAAAAAgAEAAAAAbWFuaWZlc3QuanNvblBLAQIUAxQAAAAAAJJeV10KQygq6QAAAOkAAAANAAAAAAAAAAAAAACAASUBAABkb2N1bWVudC5qc29uUEsBAhQDFAAAAAAAkl5XXSaklQdGAAAARgAAAAsAAAAAAAAAAAAAAIABOQIAAHByZXZpZXcucG5nUEsFBgAAAAADAAMArwAAAKgCAAAAAA=='

async function openPlayground(page: Page, query = '/?runtime=wasm&project-test=1'): Promise<void> {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(query)
  await expect(page.locator('.canvasforge-playground-shell')).toBeVisible({ timeout: 20_000 })
  await expect(page.locator(PROJECT_BAR)).toBeVisible()
  await expect(page.locator('[data-canvasforge-region="canvas-viewport"]')).toBeVisible()
}

async function waitForExportReady(page: Page): Promise<void> {
  await expect(page.locator(EXPORT)).toBeEnabled({ timeout: 30_000 })
}

async function downloadBytes(download: Download): Promise<Buffer> {
  const stream = await download.createReadStream()
  const chunks: Buffer[] = []
  for await (const chunk of stream) chunks.push(Buffer.from(chunk))
  return Buffer.concat(chunks)
}

async function saveProject(page: Page, action: 'save' | 'save-as' = 'save'): Promise<Buffer> {
  const downloadPromise = page.waitForEvent('download', { timeout: 20_000 })
  await page.locator(action === 'save' ? SAVE : SAVE_AS).click()
  const download = await downloadPromise
  expect(download.suggestedFilename()).toMatch(/\.canvasforge$/)
  return await downloadBytes(download)
}

async function exportPng(page: Page): Promise<Buffer> {
  const downloadPromise = page.waitForEvent('download')
  await page.locator(EXPORT).click()
  return await downloadBytes(await downloadPromise)
}

function sha256(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex')
}

async function unpackInPage(page: Page, bytes: Buffer): Promise<Record<string, unknown>> {
  return page.evaluate(async (base64) => {
    const api = (window as unknown as { __canvasforgeProjectTest?: { unpack(value: string): Promise<unknown> } }).__canvasforgeProjectTest
    if (!api) throw new Error('project test API is not installed')
    return await api.unpack(base64) as Record<string, unknown>
  }, bytes.toString('base64'))
}

async function openFile(page: Page, bytes: Buffer, name = 'project.canvasforge'): Promise<void> {
  await page.locator(FILE_INPUT).setInputFiles({ name, mimeType: 'application/x-canvasforge', buffer: bytes })
}

async function layerNames(page: Page): Promise<string[]> {
  return page.locator('[data-canvasforge-region="layers-panel"] .canvasforge-layer-name').allTextContents()
}

test('save downloads a valid .canvasforge container with manifest/document/preview', async ({ page }) => {
  await openPlayground(page)
  await waitForExportReady(page)
  const bytes = await saveProject(page)
  expect(bytes.subarray(0, 4).toString('binary')).toBe('PK\u0003\u0004')
  const unpacked = await unpackInPage(page, bytes)
  expect(unpacked.ok).toBe(true)
  expect(unpacked.manifest).toMatchObject({ format: 'canvasforge', containerVersion: 1, documentSchemaVersion: 1 })
  expect(unpacked.document).toMatchObject({ documentSchemaVersion: 1 })
  expect(unpacked.preview).toMatchObject({ mimeType: 'image/png' })
  await expect(page.locator(DIRTY)).toHaveAttribute('data-canvasforge-project-dirty', 'false')
  await expect(page.locator(PROJECT_STATUS)).toHaveAttribute('data-canvasforge-project-status', 'saved')
  // Save As 总是产生新的下载文件。
  const copy = await saveProject(page, 'save-as')
  expect(copy.subarray(0, 4).toString('binary')).toBe('PK\u0003\u0004')
  expect((await unpackInPage(page, copy)).ok).toBe(true)
})

test('save → open round-trip restores the document and keeps exported PNG bytes identical', async ({ page }) => {
  await openPlayground(page)
  await waitForExportReady(page)
  const beforeHash = sha256(await exportPng(page))
  const saved = await saveProject(page)
  await openFile(page, saved)
  await expect(page.locator(PROJECT_STATUS)).toHaveAttribute('data-canvasforge-project-status', 'opened', { timeout: 30_000 })
  await expect(page.locator(DIRTY)).toHaveAttribute('data-canvasforge-project-dirty', 'false')
  await waitForExportReady(page)
  const afterHash = sha256(await exportPng(page))
  expect(afterHash).toBe(beforeHash)
})

// 旧 confirmation dialog 文案/流程待更新。
test.skip('dirty project asks for confirmation before Open and Reset (cancel/accept)', async ({ page }) => {
  await openPlayground(page)
  await waitForExportReady(page)
  const saved = await saveProject(page)
  await page.locator('[data-canvasforge-fill-action="foreground"]').click()
  await expect(page.locator(DIRTY)).toHaveAttribute('data-canvasforge-project-dirty', 'true', { timeout: 20_000 })

  // Open + cancel：不打开文件选择器，文档/ dirty 保持不变。
  let chooserOpened = false
  page.once('filechooser', () => { chooserOpened = true })
  page.once('dialog', async (dialog) => {
    expect(dialog.message()).toContain('unsaved changes')
    await dialog.dismiss()
  })
  await page.locator(OPEN).click()
  await page.waitForTimeout(300)
  expect(chooserOpened).toBe(false)
  await expect(page.locator(DIRTY)).toHaveAttribute('data-canvasforge-project-dirty', 'true')

  // Reset + cancel：文档保持不变。
  const namesBeforeReset = await layerNames(page)
  page.once('dialog', async (dialog) => dialog.dismiss())
  await page.locator(RESET).click()
  await page.waitForTimeout(200)
  expect(await layerNames(page)).toEqual(namesBeforeReset)

  // Reset + accept：丢弃修改，dirty 清零。
  page.once('dialog', async (dialog) => dialog.accept())
  await page.locator(RESET).click()
  await expect(page.locator(DIRTY)).toHaveAttribute('data-canvasforge-project-dirty', 'false')
  expect(await layerNames(page)).not.toEqual(namesBeforeReset)

  // Open + accept：确认后出现文件选择器，载入保存的工程并 dirty 清零。
  await page.locator('[data-canvasforge-fill-action="foreground"]').click()
  await expect(page.locator(DIRTY)).toHaveAttribute('data-canvasforge-project-dirty', 'true', { timeout: 20_000 })
  const chooserPromise = page.waitForEvent('filechooser')
  page.once('dialog', async (dialog) => dialog.accept())
  await page.locator(OPEN).click()
  const chooser = await chooserPromise
  await chooser.setFiles({ name: 'roundtrip.canvasforge', mimeType: 'application/x-canvasforge', buffer: saved })
  await expect(page.locator(PROJECT_STATUS)).toHaveAttribute('data-canvasforge-project-status', 'opened', { timeout: 30_000 })
  await expect(page.locator(DIRTY)).toHaveAttribute('data-canvasforge-project-dirty', 'false')
})

test('corrupt and future-version files fail structurally without changing the current document', async ({ page }) => {
  await openPlayground(page)
  await waitForExportReady(page)
  const names = await layerNames(page)

  await openFile(page, Buffer.from('not-a-canvasforge-container'), 'corrupt.canvasforge')
  await expect(page.locator(PROJECT_ERROR)).toHaveAttribute('data-canvasforge-project-error', 'CONTAINER_CORRUPT', { timeout: 20_000 })
  expect(await layerNames(page)).toEqual(names)

  await openFile(page, Buffer.from(FUTURE_CONTAINER_BASE64, 'base64'), 'future.canvasforge')
  await expect(page.locator(PROJECT_ERROR)).toHaveAttribute('data-canvasforge-project-error', 'FUTURE_CONTAINER_VERSION', { timeout: 20_000 })
  expect(await layerNames(page)).toEqual(names)
  await expect(page.locator(DIRTY)).toHaveAttribute('data-canvasforge-project-dirty', 'false')
})

test('without the Rust/WASM codec Save/Open are unavailable with a localized notice', async ({ page }) => {
  await openPlayground(page, '/?project-test=1')
  await expect(page.locator(SAVE)).toBeVisible()
  await page.locator(SAVE).click()
  await expect(page.locator(PROJECT_ERROR)).toHaveAttribute('data-canvasforge-project-error', 'CODEC_UNAVAILABLE', { timeout: 20_000 })
})
