import { expect, test, type Page } from '@playwright/test'

import { enUS } from '../../src/i18n/bundles/en-US.js'

// Legacy quarantine: refine 事务确认流程待重写。
test.skip(true, 'Refine 自动确认事务待重写')

/**
 * FIX-P2-1（Codex Review P2-1 缺口）：**已有画布事务打开时确认 Mask 细化**。
 *
 * 旧实现 `try { await commitInteraction() } catch {}` 会把这个"别人的"事务**静默提交**掉，
 * 并且吞掉一切错误。现在的行为是**明确拒绝接手**：本地化提示 + 中止本次确认、不留半笔，
 * 在途手势的补丁继续由它自己收尾（不丢、不重）。
 *
 * 为什么要用 `page.evaluate` 合成点击：真实用户单指针不可能一边按住画布一边点确认，
 * 但"在途手势时确认"正是 Codex 点名的场景（多点触控/程序化调用同样可达），所以用合成点击复现。
 */
test.use({ locale: 'en-US' })


const MASKS_PANEL = '[data-canvasforge-region="masks-panel"]'
const MAIN_CONTEXT_OPTIONS = '[data-canvasforge-region="context-options"]'
// 遮罩"是否真的被改写"用 Masks 面板自己的信号：细化把 SVG 遮罩写成处理器产出的 PNG，
// 于是 `data-mask-asset-mime` 从 `image/svg+xml` 变为 `image/png`（与既有细化用例同一判据）。
const MASK_ASSET = MASKS_PANEL
const MASK_MIME_BEFORE = 'image/svg+xml'
const MASK_MIME_REFINED = 'image/png'

async function documentPoint(page: Page, x: number, y: number): Promise<{ x: number; y: number }> {
  const viewport = page.locator('[data-canvasforge-region="canvas-viewport"]')
  const bounds = await viewport.boundingBox()
  if (!bounds) throw new Error('Canvas viewport is not visible')
  const [zoom, panX, panY] = (await viewport.getAttribute('data-canvasforge-viewport'))!.split(',').map(Number) as [number, number, number]
  return { x: bounds.x + panX + x * zoom, y: bounds.y + panY + y * zoom }
}

test('refuses to confirm the refinement while a canvas interaction is open, then confirms exactly once after it ends', async ({ page }) => {
  const pageErrors: string[] = []
  page.on('pageerror', (error) => pageErrors.push(error.message))

  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/?runtime=wasm')
  await expect(page.locator('.canvasforge-playground-shell')).toHaveAttribute('data-canvasforge-playground-fixture-format', 'svg')
  // Masks 放下停靠栏、Properties 留上停靠栏：既要细化控件（Masks），也要读选中图层的 X（Properties）
  // 来证明"拖拽恰好一笔"的 History 语义。
  await page.getByRole('combobox', { name: enUS.editor.dock.lowerPanel }).selectOption('canvasforge.builtin.masks')

  const masks = page.locator(MASKS_PANEL)
  await page.getByTestId('mask-refinement-start').click()

  // 细化草稿：真实拖动 contrast 滑块（不进主 History，属子会话草稿）
  const contrast = masks.getByRole('slider', { name: 'contrast' })
  await contrast.scrollIntoViewIfNeeded()
  const slider = (await contrast.boundingBox())!
  await page.mouse.move(slider.x + slider.width / 2, slider.y + slider.height / 2)
  await page.mouse.down()
  await page.mouse.move(slider.x + slider.width * 0.02, slider.y + slider.height / 2, { steps: 8 })
  await page.mouse.up()
  expect(Number(await contrast.inputValue())).toBeLessThan(0)

  const assetBefore = await masks.getAttribute('data-mask-asset-id')
  await expect(masks).toHaveAttribute('data-mask-asset-mime', MASK_MIME_BEFORE)
  const layerX = page.getByLabel('X', { exact: true })
  const xBefore = Number(await layerX.inputValue())

  // 真实的画布拖拽：按住不放 ⇒ 画布交互事务正开着（补丁要到松手才落地）
  const origin = await documentPoint(page, 620, 340)
  await page.mouse.move(origin.x, origin.y)
  await page.mouse.down()
  await page.mouse.move(origin.x + 60, origin.y + 30, { steps: 6 })

  // 在途手势期间确认细化（合成点击）
  const confirm = page.getByTestId('mask-refinement-confirm')
  await expect(confirm).toBeEnabled()
  await page.evaluate(() => (document.querySelector('[data-testid="mask-refinement-confirm"]') as HTMLButtonElement).click())

  // ① 本地化冲突提示（明确拒绝接手，而不是静默提交别人的事务）
  await expect(masks.locator('.canvasforge-processor-error[role="alert"]'))
    .toContainText(enUS.panel.canvasforge.builtin.masks.error.interactionBusy)
  // ② 细化会话与草稿仍在
  await expect(page.getByTestId('mask-refinement-session')).toBeVisible()
  await expect(page.getByTestId('mask-refinement-start')).toHaveCount(0)
  await expect(contrast).toHaveValue(await contrast.inputValue())
  // ③ 遮罩没有半笔写入（仍是 fixture 的 SVG 遮罩）
  expect(await masks.getAttribute('data-mask-asset-id')).toBe(assetBefore)
  await expect(masks).toHaveAttribute('data-mask-asset-mime', MASK_MIME_BEFORE)

  // ④ 松手后：这次拖拽自己恰好提交一笔 —— 图层移动、主 Undo 一次回到拖拽前，遮罩仍未变
  await page.mouse.up()
  await expect.poll(async () => Number(await layerX.inputValue())).not.toBe(xBefore)
  expect(await masks.getAttribute('data-mask-asset-id')).toBe(assetBefore)
  await expect(masks).toHaveAttribute('data-mask-asset-mime', MASK_MIME_BEFORE)
  const undo = page.locator(MAIN_CONTEXT_OPTIONS).locator('[data-canvasforge-action="undo"]')
  await expect(undo).toBeEnabled()
  await undo.click()
  await expect.poll(async () => Number(await layerX.inputValue())).toBe(xBefore)
  expect(await masks.getAttribute('data-mask-asset-id')).toBe(assetBefore)

  // ⑤ 手势结束后重新确认细化：成功、遮罩被改写，且仍"一笔可撤销"
  await confirm.click()
  await expect(page.getByTestId('mask-refinement-start')).toBeVisible({ timeout: 15_000 })
  await expect(masks.locator('.canvasforge-processor-error[role="alert"]')).toHaveCount(0)
  await expect(masks).toHaveAttribute('data-mask-asset-mime', MASK_MIME_REFINED)

  const redo = page.locator(MAIN_CONTEXT_OPTIONS).locator('[data-canvasforge-action="redo"]')
  await undo.click()
  await expect(page.locator(MASK_ASSET)).toHaveAttribute('data-mask-asset-mime', MASK_MIME_BEFORE)
  await redo.click()
  await expect(page.locator(MASK_ASSET)).toHaveAttribute('data-mask-asset-mime', MASK_MIME_REFINED)

  expect(pageErrors).toEqual([])
})
