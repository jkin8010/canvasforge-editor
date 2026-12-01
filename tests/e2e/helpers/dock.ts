import { expect, type Page } from '@playwright/test'

/**
 * 通过 dock rail 显示面板。
 *
 * 旧的 Upper/Lower panel combobox 已移除；e2e 统一走 rail 图标。
 */
export async function openPanel(page: Page, panelId: string): Promise<void> {
  const items = page.locator('[data-canvasforge-dock-rail-item]')
  const active = await items.evaluateAll((nodes) => nodes
    .filter((node) => node.getAttribute('aria-pressed') === 'true')
    .map((node) => node.getAttribute('data-canvasforge-dock-rail-item')))
  // 复刻旧 Upper/Lower combobox 的切换语义：打开目标时收起其他面板，
  // 但保留 Layers（旧布局里它通常固定在下区）。
  for (const id of active) {
    if (!id || id === panelId || id === 'canvasforge.builtin.layers') continue
    await page.locator(`[data-canvasforge-dock-rail-item="${id}"]`).click()
  }
  const button = page.locator(`[data-canvasforge-dock-rail-item="${panelId}"]`)
  await expect(button).toHaveCount(1)
  if ((await button.getAttribute('aria-pressed')) !== 'true') await button.click()
  await expect(page.locator(`[data-canvasforge-dock-panel="${panelId}"]`)).toBeVisible()
}
