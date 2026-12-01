import { expect, test } from '@playwright/test'

test.use({ locale: 'en-US' })

/** vector mask 源图层在 Mask Editor 中可见、可编辑，并写回主文档。 */

const VIEWPORT = '[data-canvasforge-region="canvas-viewport"]'
const MODAL = '[data-canvasforge-region="mask-editor-modal"]'

async function pixel(page: import('@playwright/test').Page, x: number, y: number): Promise<number[]> {
  return page.evaluate(([dx, dy]) => {
    const v = document.querySelector<HTMLElement>('[data-canvasforge-region="canvas-viewport"]')!
    const vr = v.getBoundingClientRect()
    const [z, px, py] = (v.getAttribute('data-canvasforge-viewport') ?? '1,0,0').split(',').map(Number) as [number, number, number]
    for (const c of [...v.querySelectorAll('canvas')].reverse()) {
      const ctx = c.getContext('2d', { willReadFrequently: true })!
      const r = c.getBoundingClientRect()
      const d = c.width / r.width
      const cx = Math.round((px + dx * z - (r.left - vr.left)) * d)
      const cy = Math.round((py + dy * z - (r.top - vr.top)) * d)
      const p = [...ctx.getImageData(cx, cy, 1, 1).data]
      if ((p[3] ?? 0) > 0) return p
    }
    return [0, 0, 0, 0]
  }, [x, y] as const)
}

test('opens a vector mask source in the Mask Editor and writes edits back', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/?runtime=wasm')
  await page.getByLabel('Scenario').selectOption('wand-vector-mask')
  await page.waitForTimeout(500)

  const row = page.locator('[data-canvasforge-region="layers-panel"] .canvasforge-layer-item').filter({ hasText: 'Wand · vector top' }).first()
  await row.locator('.canvasforge-layer-mask-cell').dblclick()
  await expect(page.locator(MODAL)).toBeVisible({ timeout: 10_000 })
  await expect(page.locator(MODAL)).toHaveAttribute('data-mask-editor-mode', 'vector')
  // 源图层在子编辑器里可见并被选中。
  await expect(page.locator(MODAL).locator('[data-canvasforge-region="layers-panel"] .canvasforge-layer-item').filter({ hasText: 'vector mask source' })).toHaveCount(1)
  await expect(page.locator(MODAL).locator('[data-canvasforge-region="properties-panel"]')).toBeVisible()

  const x = page.locator(MODAL).locator('[data-canvasforge-region="properties-panel"] input[aria-label="X"]').first()
  await x.fill('380')
  await x.press('Enter')
  await page.waitForTimeout(300)
  await expect(page.locator(MODAL).locator('[data-canvasforge-action="mask-editor-save"]')).toBeEnabled()
  await page.locator(MODAL).locator('[data-canvasforge-action="mask-editor-save"]').click()
  await expect(page.locator(MODAL)).toHaveCount(0, { timeout: 10_000 })

  // 主画布：窗口右移 100（380..620），300 处应露出红色底图。
  expect((await pixel(page, 300, 300))[0]).toBeGreaterThan(180)
  expect((await pixel(page, 500, 300))[1]).toBeGreaterThan(100)
  // 源图层在主画布仍隐藏。
  const sourceRow = page.locator('[data-canvasforge-region="layers-panel"] .canvasforge-layer-item').filter({ hasText: 'vector mask source' }).first()
  await expect(sourceRow).toHaveAttribute('data-selected', 'false')
})
