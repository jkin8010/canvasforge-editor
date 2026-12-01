import { expect, test } from '@playwright/test'

test.use({ locale: 'en-US' })
const MODAL = '[data-canvasforge-region="mask-editor-modal"]'
const LAYERS = '[data-canvasforge-region="layers-panel"]'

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

test('opens the clipping chain in the editor and writes base/content edits back', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/?runtime=wasm')
  await page.getByLabel('Scenario').selectOption('clipping-base')
  await page.waitForTimeout(500)

  const badge = page.locator(`${LAYERS} [data-canvasforge-layer-clipped="playground-clipping-top-layer"]`)
  await badge.dblclick()
  await expect(page.locator(MODAL)).toBeVisible({ timeout: 10_000 })
  await expect(page.locator(MODAL)).toHaveAttribute('data-mask-editor-mode', 'clipping')
  await expect(page.locator(MODAL).locator(`${LAYERS} .canvasforge-layer-item`)).toHaveCount(2)

  // 在子编辑器里把 base 右移 100：窗口 320..640 → 420..740。
  await page.locator(MODAL).locator(`${LAYERS} .canvasforge-layer-item`).filter({ hasText: 'Clipping base' }).first().click()
  const x = page.locator(MODAL).locator('[data-canvasforge-region="properties-panel"] input[aria-label="X"]').first()
  await x.fill('100')
  await x.press('Enter')
  await page.waitForTimeout(300)
  await page.locator(MODAL).locator('[data-canvasforge-action="mask-editor-save"]').click()
  await expect(page.locator(MODAL)).toHaveCount(0, { timeout: 10_000 })

  // 原窗口边缘 330 变白，新窗口内 430 仍是红色内容。
  expect((await pixel(page, 330, 180))[0]).toBeGreaterThan(240)
  expect((await pixel(page, 430, 180))[0]).toBeGreaterThan(180)
})

test('opens a clipping chain whose base is a group', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/?runtime=wasm')
  await page.getByLabel('Scenario').selectOption('clipping-raster')
  await page.waitForTimeout(500)
  await page.locator(`${LAYERS} [data-canvasforge-layer-clipped="playground-clip-shape"]`).dblclick()
  await expect(page.locator(MODAL)).toBeVisible({ timeout: 10_000 })
  await expect(page.locator(MODAL)).toHaveAttribute('data-mask-editor-mode', 'clipping')
  await expect(page.locator(MODAL).locator(`${LAYERS} .canvasforge-layer-item`).filter({ hasText: 'Base shape' })).toHaveCount(1)
  await page.locator(MODAL).getByRole('button', { name: 'Close' }).click()
  await expect(page.locator(MODAL)).toHaveCount(0)
})
