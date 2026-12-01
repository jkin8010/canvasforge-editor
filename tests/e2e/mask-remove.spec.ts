import { expect, test, type Page } from '@playwright/test'
import { openPanel } from './helpers/dock.js'

// i18n（I18N-01c）：本文件的界面断言按 **en-US** 语言包取值（既有定位器使用英文标签/名称），
// 所以用 `test.use({ locale })` 把 fixture 的 `navigator.language` 固定为 en-US —— locale 走真实
// 浏览器协商链，不依赖运行机器的语言；默认 locale（zh-CN）由新增的 zh-cn 用例覆盖。
test.use({ locale: 'en-US' })

/**
 * PROC-02 回归 E2E：Masks 面板「Remove」不得因重复删除补丁抛 page error。
 *
 * 历史缺陷：`createRemoveRasterMaskPatches` 在 `mask.originalAssetId === mask.assetId` 的文档上
 * 会生成**两条**相同路径的删除补丁，应用第二条时抛
 * `pageerror: Cannot remove missing path: assets.<id>`，整笔事务回滚 ⇒ 用户点什么都没发生。
 *
 * 注意（LAB-01 之后）：playground fixture 已经是**保真**形状（`originalAssetId !== assetId`），
 * 所以本 spec 现在覆盖的是**真实**删除路径；那条“共享资产 id”的收敛逻辑由
 * `tests/core/document/mask-types.test.ts` 的单测直接覆盖（不要因为 fixture 改了而删掉它）。
 *
 * 可证伪性：让删除补丁/事务失败，遮罩不会被移除（`img[alt="Mask preview"]` 仍在）且出现上面那条 pageerror。
 */

const MASKS_PANEL = '[data-canvasforge-region="masks-panel"]'
const MASK_THUMB = '[data-canvasforge-region="layers-panel"] img[alt="Mask preview"]'
const REMOVE_MISSING_PATH = /Cannot remove missing path/

async function openFixtureWithSharedMaskAsset(page: Page): Promise<void> {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/?runtime=wasm')
  await expect(page.locator('.canvasforge-playground-shell')).toHaveAttribute('data-canvasforge-playground-fixture-format', 'svg')
  await openPanel(page, 'canvasforge.builtin.masks')
  await expect(page.locator(MASKS_PANEL)).toHaveAttribute('data-mask-asset-id', 'playground-source-mask')
  await expect(page.locator(MASK_THUMB)).toHaveCount(1)
}

test('removes the layer mask without a page error', async ({ page }) => {
  const pageErrors: string[] = []
  page.on('pageerror', (error) => pageErrors.push(error.message))

  await openFixtureWithSharedMaskAsset(page)

  await page.locator(MASKS_PANEL).getByRole('button', { name: 'Remove', exact: true }).click()

  // 确定性后置条件：遮罩真的被移除（Masks 面板切回「Add mask」，遮罩缩略图消失）。
  await expect(page.locator(MASKS_PANEL).getByRole('button', { name: 'Add mask', exact: true })).toBeVisible()
  await expect(page.locator(MASK_THUMB)).toHaveCount(0)
  await expect(page.locator(MASKS_PANEL)).not.toHaveAttribute('data-mask-asset-id', 'playground-source-mask')

  // 失败的那一版会在这里之前就抛出 pageerror 并回滚，上面两条等待会超时。
  expect(pageErrors.filter((message) => REMOVE_MISSING_PATH.test(message))).toEqual([])
})
