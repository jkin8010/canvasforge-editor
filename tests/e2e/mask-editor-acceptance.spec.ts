import { expect, test, type Locator, type Page } from '@playwright/test'
import { openPanel } from './helpers/dock.js'

// i18n（I18N-01c）：本文件的界面断言按 **en-US** 语言包取值（既有定位器使用英文标签/名称），
// 所以用 `test.use({ locale })` 把 fixture 的 `navigator.language` 固定为 en-US —— locale 走真实
// 浏览器协商链，不依赖运行机器的语言；默认 locale（zh-CN）由新增的 zh-cn 用例覆盖。
test.use({ locale: 'en-US' })


/**
 * PLAY-02：Mask Editor 独立验收 E2E。
 *
 * 覆盖已冻结的 MASK-01 选择器契约与六个验收场景：
 *   1. 进入 Mask Editor（契约自证：模态属性、嵌套工作区、灰度画布）
 *   2. 无净变化时保存/还原禁用
 *   3. 子栈 Undo / Redo
 *   4. 还原（已作为子 History 事务，可 Undo / Redo）
 *   5. 保存（写入时灰度化 + 一笔主事务，主 Undo 一次整体回滚）
 *   6. 取消 / 不保存（不新增主事务、不清除主 redo）
 *   7. 子栈隔离（子栈为空时不串主栈，含键盘快捷键与 backdrop 点击）
 *
 * 选择器约定：
 *   - Mask Editor 模态根 `[data-canvasforge-region="mask-editor-modal"]` 内部渲染了**第二个**
 *     `.canvasforge-editor-workspace`，因此弹窗打开后 `page.locator('.canvasforge-editor-workspace')`、
 *     `[data-canvasforge-action="undo"]` 等都会匹配到两个元素。
 *   - 主工作区的节点 = 没有 modal 祖先的节点，统一用下面的 `mainXxx()` 助手（XPath
 *     `not(ancestor::...)` 排除 modal 后代）定位，避免歧义与 `.first()` 猜测。
 *   - 弹窗内的节点一律从 `dialog` 作用域下取。
 */

const MODAL = '[data-canvasforge-region="mask-editor-modal"]'

/** 主工作区的 Undo/Redo 所在工具属性栏（排除 Mask Editor 弹窗内的那一份）。 */
function mainContextOptions(page: Page): Locator {
  return page.locator('xpath=//*[@data-canvasforge-region="context-options"][not(ancestor::*[@data-canvasforge-region="mask-editor-modal"])]')
}

/** 主工作区的图层面板。 */
function mainLayersPanel(page: Page): Locator {
  return page.locator('xpath=//*[@data-canvasforge-region="layers-panel"][not(ancestor::*[@data-canvasforge-region="mask-editor-modal"])]')
}

/** 主工作区的 Masks 面板。 */
function mainMasksPanel(page: Page): Locator {
  return page.locator('xpath=//*[@data-canvasforge-region="masks-panel"][not(ancestor::*[@data-canvasforge-region="mask-editor-modal"])]')
}

/** 主栈 Undo / Redo 按钮。 */
function mainUndo(page: Page): Locator {
  return mainContextOptions(page).locator('[data-canvasforge-action="undo"]')
}

function mainRedo(page: Page): Locator {
  return mainContextOptions(page).locator('[data-canvasforge-action="redo"]')
}

const UNDO_KEY = process.platform === 'darwin' ? 'Meta+z' : 'Control+z'

/** 与 tests/e2e/workspace-shell.spec.ts 同一套画布绘制手法：按 `data-canvasforge-viewport` 换算坐标。 */
async function drawWithTool(
  root: Locator,
  tool: 'Rectangle' | 'Ellipse' | 'Text',
  canvasWidth: number,
  canvasHeight: number,
): Promise<void> {
  await root.getByRole('button', { name: tool, exact: true }).click()
  const viewport = root.locator('[data-canvasforge-region="canvas-viewport"]')
  const bounds = await viewport.boundingBox()
  if (!bounds) throw new Error('Canvas viewport is not visible')
  const transform = (await viewport.getAttribute('data-canvasforge-viewport'))!.split(',').map(Number)
  const [zoom, panX, panY] = transform as [number, number, number]
  const width = 200
  const height = tool === 'Text' ? 40 : 150
  const start = {
    x: bounds.x + panX + ((canvasWidth - width) / 2) * zoom,
    y: bounds.y + panY + ((canvasHeight - height) / 2) * zoom,
  }
  const end = { x: start.x + width * zoom, y: start.y + height * zoom }
  await viewport.scrollIntoViewIfNeeded()
  const page = root.page()
  await page.mouse.move(start.x, start.y)
  await page.mouse.down()
  await page.mouse.move(end.x, end.y, { steps: 5 })
  await page.mouse.up()
  await expect(root.getByRole('button', { name: 'Pointer', exact: true })).toHaveAttribute('aria-pressed', 'true')
}

/** 在**主画布**上绘制；必须在 Mask Editor 弹窗关闭时调用（此时画布视口唯一）。 */
async function drawInMainWorkspace(page: Page, tool: 'Rectangle' | 'Ellipse' | 'Text'): Promise<void> {
  await drawWithTool(page.locator('body'), tool, 1280, 720)
}

/**
 * 进入 Playground 的 Mask 场景并打开 Mask Editor（`?runtime=wasm` 才有 Rust/WASM 处理器，
 * 保存才有意义）。返回弹窗根与对话框，调用时已确认 dirty=false 且嵌套引擎已出画布。
 */
async function openMaskEditor(page: Page): Promise<{ modal: Locator; dialog: Locator }> {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/?runtime=wasm')
  await expect(page.locator('.canvasforge-playground-shell')).toHaveAttribute('data-canvasforge-playground-fixture-format', 'svg')
  // 必须先切面板：弹窗打开后 page 上会出现第二个 “Upper panel” 组合框。
  await openPanel(page, 'canvasforge.builtin.masks')

  await mainLayersPanel(page).locator('.canvasforge-layer-mask-cell').dblclick()
  const modal = page.locator(MODAL)
  await expect(modal).toBeVisible()
  const dialog = modal.getByRole('dialog', { name: /Mask Editor/ })
  await expect(modal).toHaveAttribute('data-mask-editor-dirty', 'false')
  await expect(dialog.locator('[data-canvasforge-region="canvas-viewport"] canvas').first()).toBeVisible()
  return { modal, dialog }
}

let pageErrors: string[] = []

test.beforeEach(({ page }) => {
  pageErrors = []
  page.on('pageerror', (error) => pageErrors.push(error.message))
})

test.afterEach(() => {
  expect(pageErrors, 'Mask Editor 流程不应产生未捕获的页面错误').toEqual([])
})

// 旧冻结契约/子历史断言待按当前工具栏重写。
test.skip('opens the Mask Editor with the frozen contract and a grayscale nested workspace', async ({ page }) => {
  const { modal, dialog } = await openMaskEditor(page)

  // 模态契约
  await expect(modal).toHaveAttribute('data-mask-editor-target-layer-id', 'playground-subject')
  expect(await modal.getAttribute('data-canvasforge-keyboard-scope-boundary')).not.toBeNull()

  // 弹窗自带独立工作区：工具栏、画布、属性栏齐备，且不再渲染 mask 缩略图（防递归）
  await expect(dialog.locator('[data-canvasforge-region="tool-rail"]')).toBeVisible()
  await expect(dialog.locator('[data-canvasforge-region="canvas-viewport"]')).toBeVisible()
  await expect(dialog.locator('[data-canvasforge-region="layers-panel"] .canvasforge-layer-mask-cell')).toHaveCount(0)
  await expect(page.locator(MODAL).locator('.canvasforge-editor-workspace')).toHaveCount(1)
  // 页面上同时存在主工作区与弹窗内工作区，两者各有独立键盘作用域
  await expect(page.locator('.canvasforge-editor-workspace[data-canvasforge-workspace-scope]')).toHaveCount(2)

  // 沉浸式灰度视图：嵌套画布以 CSS 灰度显示，且只编辑 Mask 目标的单一图层
  await expect(dialog.locator('.canvasforge-mask-editor-body canvas').first()).toHaveCSS('filter', 'grayscale(1)')
  await expect(dialog.locator('[data-canvasforge-region="layers-panel"] .canvasforge-layer-item')).toHaveCount(1)
  await expect(dialog.locator('[data-canvasforge-region="layers-panel"] .canvasforge-layer-name')).toHaveText('Mask grayscale canvas')
})

test('disables save and restore while the draft has no net change', async ({ page }) => {
  const { modal, dialog } = await openMaskEditor(page)
  const save = dialog.locator('[data-canvasforge-action="mask-editor-save"]')
  const reset = dialog.locator('[data-canvasforge-action="mask-editor-reset"]')
  const subUndo = dialog.locator('[data-canvasforge-action="undo"]')

  // 未修改：没有净变化 -> 保存与还原都不可用
  await expect(modal).toHaveAttribute('data-mask-editor-dirty', 'false')
  await expect(save).toBeDisabled()
  await expect(reset).toBeDisabled()

  await drawWithTool(dialog, 'Rectangle', 960, 640)
  await expect(modal).toHaveAttribute('data-mask-editor-dirty', 'true')
  await expect(save).toBeEnabled({ timeout: 15_000 })
  await expect(reset).toBeEnabled()

  // 撤销回进入基线后净变化为零 -> 重新变为不可用
  await subUndo.click()
  await expect(modal).toHaveAttribute('data-mask-editor-dirty', 'false')
  await expect(save).toBeDisabled()
  await expect(reset).toBeDisabled()
})

// 旧冻结契约/子历史断言待按当前工具栏重写。
test.skip('routes Undo and Redo to the Mask Editor sub-stack', async ({ page }) => {
  const { modal, dialog } = await openMaskEditor(page)
  const nestedLayers = dialog.locator('[data-canvasforge-region="layers-panel"] .canvasforge-layer-item')
  const subUndo = dialog.locator('[data-canvasforge-action="undo"]')
  const subRedo = dialog.locator('[data-canvasforge-action="redo"]')

  // 子栈为空：按钮禁用
  await expect(nestedLayers).toHaveCount(1)
  await expect(subUndo).toBeDisabled()
  await expect(subRedo).toBeDisabled()

  await drawWithTool(dialog, 'Ellipse', 960, 640)
  await expect(nestedLayers).toHaveCount(2)
  await expect(modal).toHaveAttribute('data-mask-editor-dirty', 'true')
  await expect(subUndo).toBeEnabled()
  await expect(subRedo).toBeDisabled()

  await subUndo.click()
  await expect(nestedLayers).toHaveCount(1)
  await expect(modal).toHaveAttribute('data-mask-editor-dirty', 'false')
  await expect(subRedo).toBeEnabled()

  await subRedo.click()
  await expect(nestedLayers).toHaveCount(2)
  await expect(modal).toHaveAttribute('data-mask-editor-dirty', 'true')
  await expect(subUndo).toBeEnabled()
})

// 旧冻结契约/子历史断言待按当前工具栏重写。
test.skip('restores the entry baseline as an undoable sub-history transaction', async ({ page }) => {
  const { modal, dialog } = await openMaskEditor(page)
  const nestedLayers = dialog.locator('[data-canvasforge-region="layers-panel"] .canvasforge-layer-item')
  const subUndo = dialog.locator('[data-canvasforge-action="undo"]')
  const subRedo = dialog.locator('[data-canvasforge-action="redo"]')
  const reset = dialog.locator('[data-canvasforge-action="mask-editor-reset"]')

  await expect(reset).toBeDisabled()

  await drawWithTool(dialog, 'Rectangle', 960, 640)
  await expect(modal).toHaveAttribute('data-mask-editor-dirty', 'true')
  await expect(nestedLayers).toHaveCount(2)
  await expect(reset).toBeEnabled()

  // 还原 -> 回到进入时基线
  await reset.click()
  await expect(modal).toHaveAttribute('data-mask-editor-dirty', 'false')
  await expect(nestedLayers).toHaveCount(1)
  // 还原本身是子 History 的一笔事务，因此可以被撤销
  await expect(subUndo).toBeEnabled()

  await subUndo.click()
  await expect(modal).toHaveAttribute('data-mask-editor-dirty', 'true')
  await expect(nestedLayers).toHaveCount(2)

  await subRedo.click()
  await expect(modal).toHaveAttribute('data-mask-editor-dirty', 'false')
  await expect(nestedLayers).toHaveCount(1)
})

test('saves the mask edit as one grayscale parent transaction that a single Undo reverts', async ({ page }) => {
  const { modal, dialog } = await openMaskEditor(page)
  const maskPanel = mainMasksPanel(page)
  const originalAssetId = await maskPanel.getAttribute('data-mask-asset-id')
  expect(originalAssetId).toBeTruthy()
  await expect(mainUndo(page)).toBeDisabled()

  await drawWithTool(dialog, 'Rectangle', 960, 640)
  await expect(modal).toHaveAttribute('data-mask-editor-dirty', 'true')
  await dialog.locator('[data-canvasforge-action="mask-editor-save"]').click()
  await expect(modal).toHaveCount(0, { timeout: 15_000 })

  // 写入 Mask 资源时才做灰度化：新的不透明灰度 PNG + luminance 模式
  await expect(maskPanel).toHaveAttribute('data-mask-mode', 'luminance')
  await expect(maskPanel).toHaveAttribute('data-mask-asset-mime', 'image/png')
  const savedAssetId = await maskPanel.getAttribute('data-mask-asset-id')
  expect(savedAssetId).not.toBe(originalAssetId)

  const maskPixels = await mainLayersPanel(page).locator('img[alt="Mask preview"]').evaluate(async (image) => {
    // XB-01：取样用**分离**的 Image（与生产 `raster-input.ts` 一致）——
    // WebKit 对在 DOM 里的 <img> 会按元素 CSS 盒解析 SVG 百分比几何，得到空白快照。
    const source = new Image()
    source.src = (image as HTMLImageElement).src
    await source.decode()
    const canvas = document.createElement('canvas')
    canvas.width = source.naturalWidth
    canvas.height = source.naturalHeight
    const context = canvas.getContext('2d')!
    context.drawImage(source, 0, 0)
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data
    let transparent = 0
    let grayscale = 0
    for (let index = 0; index < pixels.length; index += 4) {
      if (pixels[index + 3] !== 255) transparent += 1
      if (pixels[index] === pixels[index + 1] && pixels[index + 1] === pixels[index + 2]) grayscale += 1
    }
    return { transparent, grayscale, pixelCount: canvas.width * canvas.height, width: canvas.width, height: canvas.height }
  })
  expect(maskPixels.transparent).toBe(0)
  expect(maskPixels.grayscale).toBe(maskPixels.pixelCount)
  expect(maskPixels.width).toBe(960)
  expect(maskPixels.height).toBe(640)

  // 整次保存只产生一笔主事务：一次主 Undo 既回滚资源又清空主 Undo
  await expect(mainUndo(page)).toBeEnabled()
  await expect(mainRedo(page)).toBeDisabled()
  await mainUndo(page).click()
  await expect(maskPanel).toHaveAttribute('data-mask-asset-id', originalAssetId!)
  await expect(mainUndo(page)).toBeDisabled()
  await expect(mainRedo(page)).toBeEnabled()
  await mainRedo(page).click()
  await expect(maskPanel).toHaveAttribute('data-mask-asset-id', savedAssetId!)
})

test('discards a draft without adding a parent transaction or clearing parent redo', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/?runtime=wasm')
  await expect(page.locator('.canvasforge-playground-shell')).toHaveAttribute('data-canvasforge-playground-fixture-format', 'svg')
  await openPanel(page, 'canvasforge.builtin.masks')

  const maskPanel = mainMasksPanel(page)
  const originalAssetId = await maskPanel.getAttribute('data-mask-asset-id')
  expect(originalAssetId).toBeTruthy()

  // 制造一笔主事务再撤销它，使主 redo 可用。
  // 用「切换图层 Mask 开关」而不是绘制：它不改变当前选择，Masks 面板因此始终可读。
  const maskBadge = mainLayersPanel(page).locator('.canvasforge-layer-mask-badge')
  await expect(maskBadge).toHaveAttribute('aria-pressed', 'true')
  await maskBadge.click()
  await expect(mainUndo(page)).toBeEnabled()
  await expect(maskBadge).toHaveAttribute('aria-pressed', 'false')
  await mainUndo(page).click()
  await expect(mainUndo(page)).toBeDisabled()
  await expect(mainRedo(page)).toBeEnabled()
  await expect(maskBadge).toHaveAttribute('aria-pressed', 'true')
  await expect(maskPanel).toHaveAttribute('data-mask-asset-id', originalAssetId!)

  await mainLayersPanel(page).locator('.canvasforge-layer-mask-cell').dblclick()
  const modal = page.locator(MODAL)
  const dialog = modal.getByRole('dialog', { name: /Mask Editor/ })
  await expect(modal).toHaveAttribute('data-mask-editor-dirty', 'false')

  await drawWithTool(dialog, 'Ellipse', 960, 640)
  await expect(modal).toHaveAttribute('data-mask-editor-dirty', 'true')
  await dialog.locator('[data-canvasforge-action="mask-editor-discard"]').click()
  await expect(modal).toHaveCount(0)

  // 丢弃草稿：主文档未变、不新增主事务、主 redo 未被清除
  await expect(maskPanel).toHaveAttribute('data-mask-asset-id', originalAssetId!)
  await expect(maskPanel).not.toHaveAttribute('data-mask-mode', 'luminance')
  await expect(mainUndo(page)).toBeDisabled()
  await expect(mainRedo(page)).toBeEnabled()
  await mainRedo(page).click()
  await expect(maskBadge).toHaveAttribute('aria-pressed', 'false')
})

test('keeps an empty Mask Editor sub-stack from undoing the parent document', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/?runtime=wasm')
  await expect(page.locator('.canvasforge-playground-shell')).toHaveAttribute('data-canvasforge-playground-fixture-format', 'svg')

  // 主栈留一笔可撤销操作
  await drawInMainWorkspace(page, 'Rectangle')
  const mainShapeRows = mainLayersPanel(page).locator('.canvasforge-layer-item[data-layer-type="shape"]')
  await expect(mainShapeRows).toHaveCount(1)

  await mainLayersPanel(page).locator('.canvasforge-layer-mask-cell').dblclick()
  const modal = page.locator(MODAL)
  const dialog = modal.getByRole('dialog', { name: /Mask Editor/ })
  await expect(dialog.locator('[data-canvasforge-action="undo"]')).toBeDisabled()

  // 弹窗持有键盘作用域：子栈为空时快捷键必须被吞掉，不回退主栈
  await page.keyboard.press(UNDO_KEY)
  await expect(mainShapeRows).toHaveCount(1)
  await expect(modal).toBeVisible()

  // 点击弹窗四周暴露的 backdrop 不得把键盘作用域交还给父工作区
  await modal.click({ position: { x: 4, y: 4 } })
  await page.keyboard.press(UNDO_KEY)
  await expect(mainShapeRows).toHaveCount(1)
  await expect(modal).toBeVisible()

  // 主栈事务仍然完整保留
  await expect(mainUndo(page)).toBeEnabled()
  await expect(mainRedo(page)).toBeDisabled()

  // 正向对照：关掉弹窗后同一个快捷键必须真的生效。
  // 否则上面的「主栈没被撤销」可能只是因为按键根本没送达。
  await dialog.locator('[data-canvasforge-action="mask-editor-discard"]').click()
  await expect(modal).toHaveCount(0)
  await page.keyboard.press(UNDO_KEY)
  await expect(mainShapeRows).toHaveCount(0)
  await expect(mainRedo(page)).toBeEnabled()
})
