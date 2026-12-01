import { readFile } from 'node:fs/promises'
import { expect, test, type Download, type Page } from '@playwright/test'

test.use({ locale: 'en-US' })

/** METADATA-EXTRAS-01：打开→保存→unpack 保留独立 metadata 条目。 */

const FILE_INPUT = '[data-canvasforge-project-file]'
const SAVE = '[data-canvasforge-project-action="save"]'
const STATUS = '[data-canvasforge-project-status]'
const VIDEO_INPUT = '[data-canvasforge-import-video]'
const DIALOG = '[data-canvasforge-video-dialog]'
const EXPORT = '[data-canvasforge-action="export-png"]'

async function open(page: Page): Promise<void> {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/?runtime=wasm&project-test=1&storage-test=1&storage-threshold=100000')
  await expect(page.locator('.canvasforge-playground-shell')).toBeVisible({ timeout: 20_000 })
  await expect(page.locator(EXPORT)).toBeEnabled({ timeout: 30_000 })
}

async function downloadBytes(download: Download): Promise<Buffer> {
  const path = await download.path()
  if (!path) throw new Error('download path missing')
  return await readFile(path)
}

async function saveAndUnpack(page: Page): Promise<Record<string, unknown>> {
  const bytes = await Promise.all([
    page.waitForEvent('download', { timeout: 90_000 }),
    page.locator(SAVE).click(),
  ]).then(([download]) => downloadBytes(download))
  expect(bytes.subarray(0, 4).toString('binary')).toBe('PK\u0003\u0004')
  return page.evaluate(async (base64) => {
    const api = (window as unknown as { __canvasforgeProjectTest: { unpack(value: string): Promise<Record<string, unknown>> } }).__canvasforgeProjectTest
    return await api.unpack(base64)
  }, bytes.toString('base64'))
}

test('preserves JSON and binary metadata through Open → Save (one-shot and streaming)', async ({ page }) => {
  test.setTimeout(600_000)
  await open(page)
  const projectBase64 = await page.evaluate(async () => {
    const api = (window as unknown as { __canvasforgeProjectTest: { pack(request: unknown): Promise<string> } }).__canvasforgeProjectTest
    const request = {
      manifest: {
        format: 'canvasforge', containerVersion: 1, documentSchemaVersion: 1, document: 'document.json',
        createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', generator: '@canvasforge/test', extensions: {},
      },
      document: {
        documentSchemaVersion: 1, id: 'meta-doc', metadata: { name: 'Meta Doc', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', revision: 1 },
        canvas: { width: 32, height: 32, background: { kind: 'solid', color: '#ffffff' } },
        layers: {}, rootLayerIds: [], assets: {}, guides: [],
      },
      metadata: {
        'note.json': { bytesBase64: btoa(JSON.stringify({ hello: 'metadata' })), mimeType: 'application/json' },
        'raw.bin': { bytesBase64: btoa(String.fromCharCode(0, 1, 2, 255)), mimeType: 'application/octet-stream' },
      },
    }
    return await api.pack(request)
  })
  await page.locator(FILE_INPUT).setInputFiles({ name: 'meta.canvasforge', mimeType: 'application/x-canvasforge', buffer: Buffer.from(projectBase64, 'base64') })
  await expect(page.locator(STATUS)).toHaveAttribute('data-canvasforge-project-status', 'opened', { timeout: 60_000 })

  const oneShot = await saveAndUnpack(page) as { ok: boolean; metadata: Record<string, { bytesBase64: string; mimeType: string }>; manifest: { metadata?: Record<string, { mimeType?: string }> }; document: { metadata?: { name?: string } } }
  expect(oneShot.ok).toBe(true)
  expect(Buffer.from(oneShot.metadata['metadata/note.json']!.bytesBase64, 'base64').toString()).toBe(JSON.stringify({ hello: 'metadata' }))
  expect([...Buffer.from(oneShot.metadata['metadata/raw.bin']!.bytesBase64, 'base64')]).toEqual([0, 1, 2, 255])
  expect(oneShot.metadata['metadata/note.json']?.mimeType).toBe('application/json')
  expect(oneShot.metadata['metadata/raw.bin']?.mimeType).toBe('application/octet-stream')
  expect(oneShot.manifest.metadata).toMatchObject({
    'metadata/note.json': { byteSize: expect.any(Number), mimeType: 'application/json' },
    'metadata/raw.bin': { byteSize: expect.any(Number), mimeType: 'application/octet-stream' },
  })
  expect(oneShot.document.metadata?.name).toBe('Meta Doc')

  // 加入一个 local 资产，走流式保存，再验证 metadata 未被丢弃。
  const video = await readFile('tests/fixtures/video/clip-1080p.mp4')
  await page.locator(VIDEO_INPUT).setInputFiles({ name: 'clip-1080p.mp4', mimeType: 'video/mp4', buffer: video })
  await expect(page.locator(DIALOG)).toBeVisible({ timeout: 20_000 })
  await page.locator('[data-canvasforge-video-in]').fill('0')
  await page.locator('[data-canvasforge-video-out]').fill('0.5')
  await page.locator('[data-canvasforge-video-fps]').selectOption('10')
  await expect(page.locator('[data-canvasforge-video-estimate-loading]')).toHaveCount(0, { timeout: 60_000 })
  await page.locator('[data-canvasforge-video-action="import"]').click()
  await expect(page.locator(DIALOG)).toHaveCount(0, { timeout: 300_000 })
  const streamed = await saveAndUnpack(page) as { ok: boolean; metadata: Record<string, { bytesBase64: string; mimeType: string }> }
  expect(streamed.ok).toBe(true)
  expect(Buffer.from(streamed.metadata['metadata/note.json']!.bytesBase64, 'base64').toString()).toBe(JSON.stringify({ hello: 'metadata' }))
  expect([...Buffer.from(streamed.metadata['metadata/raw.bin']!.bytesBase64, 'base64')]).toEqual([0, 1, 2, 255])
  expect(streamed.metadata['metadata/note.json']?.mimeType).toBe('application/json')
  expect(streamed.metadata['metadata/raw.bin']?.mimeType).toBe('application/octet-stream')
})

test('legacy metadata without mimeType falls back to octet-stream and saves without corruption', async ({ page }) => {
  await open(page)
  const projectBase64 = await page.evaluate(async () => {
    const api = (window as unknown as { __canvasforgeProjectTest: { pack(request: unknown): Promise<string> } }).__canvasforgeProjectTest
    return await api.pack({
      manifest: {
        format: 'canvasforge', containerVersion: 1, documentSchemaVersion: 1, document: 'document.json',
        createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', generator: '@canvasforge/test', extensions: {},
      },
      document: {
        documentSchemaVersion: 1, id: 'legacy-mime-doc', metadata: { name: 'Legacy MIME', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', revision: 1 },
        canvas: { width: 8, height: 8, background: { kind: 'solid', color: '#ffffff' } },
        layers: {}, rootLayerIds: [], assets: {}, guides: [],
      },
      metadata: { 'old.bin': { bytesBase64: btoa(String.fromCharCode(9, 8, 7)) } },
    })
  })
  await page.locator(FILE_INPUT).setInputFiles({ name: 'legacy-mime.canvasforge', mimeType: 'application/x-canvasforge', buffer: Buffer.from(projectBase64, 'base64') })
  await expect(page.locator(STATUS)).toHaveAttribute('data-canvasforge-project-status', 'opened', { timeout: 60_000 })
  const unpacked = await saveAndUnpack(page) as { ok: boolean; metadata: Record<string, { bytesBase64: string; mimeType: string }> }
  expect(unpacked.ok).toBe(true)
  expect([...Buffer.from(unpacked.metadata['metadata/old.bin']!.bytesBase64, 'base64')]).toEqual([9, 8, 7])
  expect(unpacked.metadata['metadata/old.bin']?.mimeType).toBe('application/octet-stream')
})

test('projects without metadata keep no metadata field or entries', async ({ page }) => {
  await open(page)
  const unpacked = await saveAndUnpack(page) as { ok: boolean; metadata: Record<string, unknown>; manifest: Record<string, unknown> }
  expect(unpacked.ok).toBe(true)
  expect(Object.keys(unpacked.metadata)).toHaveLength(0)
  expect('metadata' in unpacked.manifest).toBe(false)
})
