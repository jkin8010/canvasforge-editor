// AI 抠图栏已从 Mask Editor 移除；保留用例直到产品恢复入口。
import { expect, test, type Locator, type Page } from '@playwright/test'
import { openPanel } from './helpers/dock.js'

test.use({ locale: 'en-US' })

/** E3-AI-01：AI 抠图 Job 闭环（Mock Provider / 预览 / 接受 / 拒绝 / 取消 / 重试 / 过期）。 */

const MODAL = '[data-canvasforge-region="mask-editor-modal"]'
const AI_BAR = '[data-canvasforge-region="ai-cutout-bar"]'
const AI_PROVIDER = '[data-canvasforge-ai-provider]'
const AI_STATE = '[data-canvasforge-ai-state]'
const AI_PREVIEW = '[data-canvasforge-ai-preview]'
const AI_RUN = '[data-canvasforge-ai-action="run"]'
const AI_CANCEL = '[data-canvasforge-ai-action="cancel"]'
const AI_RETRY = '[data-canvasforge-ai-action="retry"]'
const AI_ACCEPT = '[data-canvasforge-ai-action="accept"]'
const AI_REJECT = '[data-canvasforge-ai-action="reject"]'
const AI_UNAVAILABLE = '[data-canvasforge-ai-unavailable]'

function mainLayersPanel(page: Page): Locator {
  return page.locator('xpath=//*[@data-canvasforge-region="layers-panel"][not(ancestor::*[@data-canvasforge-region="mask-editor-modal"])]')
}

async function openPlayground(page: Page, query = '/?runtime=wasm'): Promise<void> {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(query)
  await expect(page.locator('.canvasforge-playground-shell')).toBeVisible({ timeout: 20_000 })
}

async function openMaskEditor(page: Page): Promise<{ modal: Locator; dialog: Locator }> {
  await openPanel(page, 'canvasforge.builtin.masks')
  await mainLayersPanel(page).locator('.canvasforge-layer-mask-cell').dblclick()
  const modal = page.locator(MODAL)
  await expect(modal).toBeVisible()
  const dialog = modal.getByRole('dialog', { name: /Mask Editor/ })
  await expect(dialog.locator('[data-canvasforge-region="canvas-viewport"] canvas').first()).toBeVisible()
  return { modal, dialog }
}

function nestedUndo(modal: Locator): Locator {
  return modal.locator('[data-canvasforge-region="context-options"] [data-canvasforge-action="undo"]')
}

function nestedRedo(modal: Locator): Locator {
  return modal.locator('[data-canvasforge-region="context-options"] [data-canvasforge-action="redo"]')
}

async function maskGrid(page: Page, modal: Locator): Promise<number[][]> {
  const geometry = await page.evaluate(() => {
    const modalElement = document.querySelector('[data-canvasforge-region="mask-editor-modal"]')
    const viewport = modalElement?.querySelector<HTMLElement>('[data-canvasforge-region="canvas-viewport"]')
    if (!viewport) return null
    const [width, height] = (viewport.getAttribute('data-canvasforge-document-size') ?? '0x0').split('x').map(Number) as [number, number]
    const rect = viewport.getBoundingClientRect()
    const [zoom, panX, panY] = (viewport.getAttribute('data-canvasforge-viewport') ?? '1,0,0').split(',').map(Number) as [number, number, number]
    return { width, height, zoom, panX, panY, x: rect.x, y: rect.y, screenWidth: rect.width, screenHeight: rect.height }
  })
  if (!geometry || geometry.width <= 0 || geometry.height <= 0) return []
  const shot = await page.screenshot({
    clip: { x: Math.round(geometry.x), y: Math.round(geometry.y), width: Math.max(1, Math.round(geometry.screenWidth)), height: Math.max(1, Math.round(geometry.screenHeight)) },
  })
  return page.evaluate(async ([base64, input]) => {
    const binary = atob(base64)
    const data = new Uint8Array(binary.length)
    for (let index = 0; index < binary.length; index += 1) data[index] = binary.charCodeAt(index)
    const bitmap = await createImageBitmap(new Blob([data], { type: 'image/png' }))
    const canvas = document.createElement('canvas')
    canvas.width = bitmap.width
    canvas.height = bitmap.height
    const context = canvas.getContext('2d', { willReadFrequently: true })
    if (!context) return []
    context.drawImage(bitmap, 0, 0)
    const pixels: number[][] = []
    const scaleX = canvas.width / input.screenWidth
    const scaleY = canvas.height / input.screenHeight
    for (let row = 0; row < 32; row += 1) {
      for (let column = 0; column < 48; column += 1) {
        const fractionX = (column + 0.5) / 48
        const fractionY = (row + 0.5) / 32
        const x = Math.round((input.panX + fractionX * input.width * input.zoom) * scaleX)
        const y = Math.round((input.panY + fractionY * input.height * input.zoom) * scaleY)
        pixels.push(x < 0 || y < 0 || x >= canvas.width || y >= canvas.height
          ? [0, 0, 0, 0]
          : [...context.getImageData(x, y, 1, 1).data])
      }
    }
    return pixels
  }, [shot.toString('base64'), geometry] as const)
}

function countDifferent(a: number[][], b: number[][]): number {
  let count = 0
  for (let index = 0; index < Math.min(a.length, b.length); index += 1) {
    const left = a[index]!
    const right = b[index]!
    if (Math.abs((left[0] ?? 0) - (right[0] ?? 0)) > 6
      || Math.abs((left[1] ?? 0) - (right[1] ?? 0)) > 6
      || Math.abs((left[2] ?? 0) - (right[2] ?? 0)) > 6) count += 1
  }
  return count
}

async function waitForStableMask(page: Page, modal: Locator): Promise<void> {
  let previous = ''
  await expect.poll(async () => {
    const pixels = await maskGrid(page, modal)
    const current = JSON.stringify(pixels)
    const levels = new Set(pixels.map((pixel) => pixel[0])).size
    const stable = current === previous && levels > 3
    previous = current
    return stable
  }, { timeout: 20_000, message: 'Mask Editor 首帧内容必须稳定渲染' }).toBe(true)
}

async function waitForAiState(page: Page, status: string): Promise<void> {
  await expect(page.locator(AI_STATE)).toHaveAttribute('data-canvasforge-ai-state', status, { timeout: 20_000 })
}

async function selectProvider(page: Page, provider: string): Promise<void> {
  await page.locator(AI_PROVIDER).selectOption(provider)
  await expect(page.locator(AI_PROVIDER)).toHaveValue(provider)
}

test.skip('run → preview → accept writes the mask as exactly one sub-history entry (undo/redo)', async ({ page }) => {
  await openPlayground(page)
  const { modal } = await openMaskEditor(page)
  await waitForStableMask(page, modal)
  const before = await maskGrid(page, modal)
  await expect(page.locator(AI_BAR)).toBeVisible()
  await selectProvider(page, 'mock')
  await page.locator(AI_RUN).click()
  await waitForAiState(page, 'running')
  await waitForAiState(page, 'preview')
  await expect(page.locator(AI_PREVIEW)).toHaveAttribute('data-ai-preview-state', 'ready')
  // 预览不写文档。
  expect(countDifferent(await maskGrid(page, modal), before)).toBeLessThanOrEqual(2)
  await page.locator(AI_ACCEPT).click()
  await waitForAiState(page, 'accepted')
  await expect(modal).toHaveAttribute('data-mask-editor-dirty', 'true', { timeout: 20_000 })
  await expect(nestedUndo(modal)).toBeEnabled()
  await expect.poll(async () => countDifferent(await maskGrid(page, modal), before), { timeout: 15_000 }).toBeGreaterThan(0)
  await nestedUndo(modal).click()
  await expect.poll(async () => countDifferent(await maskGrid(page, modal), before), { timeout: 15_000 }).toBeLessThanOrEqual(2)
  await nestedRedo(modal).click()
  await expect.poll(async () => countDifferent(await maskGrid(page, modal), before), { timeout: 15_000 }).toBeGreaterThan(0)
})

test.skip('reject leaves the mask and history untouched', async ({ page }) => {
  await openPlayground(page)
  const { modal } = await openMaskEditor(page)
  await waitForStableMask(page, modal)
  const before = await maskGrid(page, modal)
  await selectProvider(page, 'mock')
  await page.locator(AI_RUN).click()
  await waitForAiState(page, 'preview')
  await page.locator(AI_REJECT).click()
  await waitForAiState(page, 'rejected')
  await expect(page.locator(AI_PREVIEW)).toHaveAttribute('data-ai-preview-state', 'empty')
  await expect(modal).toHaveAttribute('data-mask-editor-dirty', 'false')
  await expect(nestedUndo(modal)).toBeDisabled()
  expect(countDifferent(await maskGrid(page, modal), before)).toBeLessThanOrEqual(2)
})

test.skip('failing provider reports failed and Retry starts a fresh attempt without writes', async ({ page }) => {
  await openPlayground(page)
  const { modal } = await openMaskEditor(page)
  await selectProvider(page, 'mock-fail')
  await page.locator(AI_RUN).click()
  await waitForAiState(page, 'failed')
  await expect(page.locator(AI_STATE)).toHaveAttribute('data-canvasforge-ai-error', 'MockProviderError')
  await expect(page.locator(AI_RETRY)).toBeEnabled()
  const attempt = Number(await page.locator(AI_STATE).getAttribute('data-canvasforge-ai-attempt'))
  expect(attempt).toBe(1)
  await page.locator(AI_RETRY).click()
  await waitForAiState(page, 'failed')
  await expect(page.locator(AI_STATE)).toHaveAttribute('data-canvasforge-ai-attempt', '2')
  await expect(modal).toHaveAttribute('data-mask-editor-dirty', 'false')
  await expect(nestedUndo(modal)).toBeDisabled()
})

test.skip('cancelling a slow run keeps the cancelled state and ignores the late result', async ({ page }) => {
  await openPlayground(page)
  const { modal } = await openMaskEditor(page)
  await waitForStableMask(page, modal)
  const before = await maskGrid(page, modal)
  await selectProvider(page, 'mock-slow')
  await page.locator(AI_RUN).click()
  await waitForAiState(page, 'running')
  await page.locator(AI_CANCEL).click()
  await waitForAiState(page, 'cancelled')
  await page.waitForTimeout(1500)
  await expect(page.locator(AI_STATE)).toHaveAttribute('data-canvasforge-ai-state', 'cancelled')
  await expect(page.locator(AI_PREVIEW)).toHaveAttribute('data-ai-preview-state', 'empty')
  await expect(modal).toHaveAttribute('data-mask-editor-dirty', 'false')
  await expect(nestedUndo(modal)).toBeDisabled()
  expect(countDifferent(await maskGrid(page, modal), before)).toBeLessThanOrEqual(2)
})

test.skip('closing the Mask Editor while running expires the job and writes nothing', async ({ page }) => {
  await openPlayground(page)
  const first = await openMaskEditor(page)
  await waitForStableMask(page, first.modal)
  const before = await maskGrid(page, first.modal)
  await first.modal.locator('[data-canvasforge-ai-provider]').selectOption('mock-slow')
  await page.locator(AI_RUN).click()
  await waitForAiState(page, 'running')
  await page.locator('[data-canvasforge-action="mask-editor-discard"]').click()
  await expect(first.modal).toBeHidden()
  await page.waitForTimeout(1500)
  const reopened = await openMaskEditor(page)
  await expect(reopened.modal).toHaveAttribute('data-mask-editor-dirty', 'false')
  await expect(nestedUndo(reopened.modal)).toBeDisabled()
  await waitForStableMask(page, reopened.modal)
  expect(countDifferent(await maskGrid(page, reopened.modal), before)).toBeLessThanOrEqual(2)
})

test.skip('without any registered provider the AI section is unavailable and the saved mask is intact', async ({ page }) => {
  await openPlayground(page, '/?runtime=wasm&ai=off')
  const { modal } = await openMaskEditor(page)
  await expect(page.locator(AI_BAR)).toBeVisible()
  await waitForAiState(page, 'unavailable')
  await expect(page.locator(AI_UNAVAILABLE)).toBeVisible()
  await expect(page.locator(AI_RUN)).toBeDisabled()
  await expect(page.locator(AI_PROVIDER)).toBeDisabled()
  await waitForStableMask(page, modal)
  expect((await maskGrid(page, modal)).length).toBeGreaterThan(0)
})


test.skip('real matting provider is registered and labelled as real', async ({ page }) => {
  await openPlayground(page)
  const { modal } = await openMaskEditor(page)
  const realOptions = modal.locator(`${AI_PROVIDER} option[data-canvasforge-ai-provider-kind="real"]`)
  await expect(realOptions).toHaveCount(1)
  await expect(realOptions).toContainText('AI Workflow Matting')
})
