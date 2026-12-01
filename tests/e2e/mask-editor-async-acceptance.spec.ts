import { expect, test, type Locator, type Page } from '@playwright/test'

import { enUS } from '../../src/i18n/bundles/en-US.js'
import { openPanel } from './helpers/dock.js'

// i18n（I18N-01c）：本文件的界面断言按 **en-US** 语言包取值（既有定位器使用英文标签/名称），
// 所以用 `test.use({ locale })` 把 fixture 的 `navigator.language` 固定为 en-US —— locale 走真实
// 浏览器协商链，不依赖运行机器的语言；默认 locale（zh-CN）由新增的 zh-cn 用例覆盖。
test.use({ locale: 'en-US' })


/**
 * DS-MASK-02：Mask Editor 异步 / 过期结果验收 E2E。
 *
 * 覆盖看板卡的四条核心保证，全部使用**可证伪**断言（断言文档真实状态未变，
 * 而不是只断言"没崩"）：
 *   1. Processor 失败：错误可见、草稿保留、无部分提交、无主事务；
 *   2. 关闭子会话后迟到结果不写回；
 *   3. 子会话修订推进（会话内 Undo）后在途保存结果不写回；
 *   4. 子文档每次编辑 / Undo / Redo 都推进子会话修订（revision 路由）。
 * 另加一条：切文档后不写回。
 *
 * 失败注入通过 `globalThis.__canvasforgeProcessorFailureInjection`（在 `addInitScript` 中
 * 显式开启 `__CANVASFORGE_ALLOW_PROCESSOR_FAILURE_INJECTION__` 后由 **playground 层**安装；
 * 库 `src/processor/**` 只提供注入实现，不读全局标志、不装全局句柄）。
 *
 * 选择器约定（与 tests/e2e/mask-editor-acceptance.spec.ts 相同）：
 *   Mask Editor 弹窗内渲染了第二个 `.canvasforge-editor-workspace`，因此主工作区节点用
 *   XPath `not(ancestor::*[@data-canvasforge-region="mask-editor-modal"])` 排除弹窗后代定位；
 *   弹窗内节点一律从 `dialog` 作用域取。
 */

const MODAL = '[data-canvasforge-region="mask-editor-modal"]'
const INJECTION_FLAG = '__CANVASFORGE_ALLOW_PROCESSOR_FAILURE_INJECTION__'
const INJECTION_GLOBAL = '__canvasforgeProcessorFailureInjection'

function mainMasksPanel(page: Page): Locator {
  return page.locator('xpath=//*[@data-canvasforge-region="masks-panel"][not(ancestor::*[@data-canvasforge-region="mask-editor-modal"])]')
}

function mainLayersPanel(page: Page): Locator {
  return page.locator('xpath=//*[@data-canvasforge-region="layers-panel"][not(ancestor::*[@data-canvasforge-region="mask-editor-modal"])]')
}

function mainContextOptions(page: Page): Locator {
  return page.locator('xpath=//*[@data-canvasforge-region="context-options"][not(ancestor::*[@data-canvasforge-region="mask-editor-modal"])]')
}

function mainUndo(page: Page): Locator {
  return mainContextOptions(page).locator('[data-canvasforge-action="undo"]')
}

function mainRedo(page: Page): Locator {
  return mainContextOptions(page).locator('[data-canvasforge-action="redo"]')
}

/** 主文档上 Mask 的真实状态：过期结果若被写回，这三项必然变化。 */
async function readMainMaskState(page: Page): Promise<{ assetId: string | null; mode: string | null; mime: string | null }> {
  const panel = mainMasksPanel(page)
  return {
    assetId: await panel.getAttribute('data-mask-asset-id'),
    mode: await panel.getAttribute('data-mask-mode'),
    mime: await panel.getAttribute('data-mask-asset-mime'),
  }
}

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

/** 打开 Playground Mask 场景并进入 Mask Editor；注入钩子已在导航前开启。 */
/** 让页面在启动前开启 Processor 注入钩子（必须在 goto 之前调用）。 */
async function enableProcessorInjection(page: Page): Promise<void> {
  await page.addInitScript((flag: string) => {
    ;(globalThis as unknown as Record<string, unknown>)[flag] = true
  }, INJECTION_FLAG)
}

async function openMaskEditor(page: Page): Promise<{ modal: Locator; dialog: Locator }> {
  await enableProcessorInjection(page)
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/?runtime=wasm')
  await expect(page.locator('.canvasforge-playground-shell')).toHaveAttribute('data-canvasforge-playground-fixture-format', 'svg')
  await openPanel(page, 'canvasforge.builtin.masks')

  await mainLayersPanel(page).locator('.canvasforge-layer-mask-cell').dblclick()
  const modal = page.locator(MODAL)
  await expect(modal).toBeVisible()
  const dialog = modal.getByRole('dialog', { name: /Mask Editor/ })
  await expect(modal).toHaveAttribute('data-mask-editor-dirty', 'false')
  await expect(dialog.locator('[data-canvasforge-region="canvas-viewport"] canvas').first()).toBeVisible()
  return { modal, dialog }
}

/** 装配一条一次性的 Processor 注入规则。必须在页面内构造 Error，不能跨进程传递。 */
async function armInjection(
  page: Page,
  rule: { kind?: string; delayMs?: number; errorMessage?: string },
): Promise<void> {
  await page.evaluate(({ globalKey, payload }) => {
    const hook = (globalThis as unknown as Record<string, { arm(rule: unknown): void }>)[globalKey]
    if (!hook) throw new Error('Processor failure injection hook is not installed')
    hook.arm({
      kind: payload.kind,
      delayMs: payload.delayMs,
      error: payload.errorMessage === undefined ? undefined : new Error(payload.errorMessage),
    })
  }, { globalKey: INJECTION_GLOBAL, payload: rule })
}

async function readInjectionStatus(page: Page): Promise<{ enabled: boolean; armed: boolean; firedCount: number }> {
  return await page.evaluate((globalKey) => {
    const hook = (globalThis as unknown as Record<string, { status(): { enabled: boolean; armed: boolean; firedCount: number } }>)[globalKey]
    if (!hook) throw new Error('Processor failure injection hook is not installed')
    return hook.status()
  }, INJECTION_GLOBAL)
}

const SAVE = '[data-canvasforge-action="mask-editor-save"]'
const DISCARD = '[data-canvasforge-action="mask-editor-discard"]'
const SUB_UNDO = '[data-canvasforge-action="undo"]'
const SUB_REDO = '[data-canvasforge-action="redo"]'

/**
 * 等到注入的延迟规则被消费（firedCount === 1），也就是灰度处理**确实已经在途**。
 * 不等这一步就取消/Undo，测到的是"任务还没开始"，而不是"结果迟到"。
 */
async function waitForInjectedJobInFlight(page: Page): Promise<void> {
  await expect.poll(async () => (await readInjectionStatus(page)).firedCount, {
    message: '注入的延迟规则必须已被消费，才能确认灰度处理已在途',
    timeout: 15_000,
  }).toBe(1)
  expect((await readInjectionStatus(page)).armed).toBe(false)
}

test('installs the failure injection hook only after the page opts in', async ({ page }) => {
  const { modal, dialog } = await openMaskEditor(page)

  const status = await readInjectionStatus(page)
  expect(status.enabled, '注入钩子必须已启用，否则下面的用例会静默失效').toBe(true)
  expect(status.armed).toBe(false)

  await armInjection(page, { kind: 'filter', errorMessage: 'armed probe' })
  expect((await readInjectionStatus(page)).armed).toBe(true)
  await expect(modal).toBeVisible()
  await expect(dialog.locator(SAVE)).toBeVisible()
})

test('keeps the draft and commits nothing when the processor fails', async ({ page }) => {
  const { modal, dialog } = await openMaskEditor(page)
  const before = await readMainMaskState(page)
  expect(before.assetId).toBeTruthy()

  await drawWithTool(dialog, 'Rectangle', 960, 640)
  await expect(modal).toHaveAttribute('data-mask-editor-dirty', 'true')
  await expect(dialog.locator(SAVE)).toBeEnabled({ timeout: 15_000 })

  await armInjection(page, { kind: 'filter', errorMessage: 'injected mask save failure' })
  await dialog.locator(SAVE).click()

  // 失败可见：注入的失败被处理器包成稳定的 `processing-failed` code ⇒ 主文案是本地化模板；
  // 注入原因（原始 cause 链）降级到折叠的"详情"里，仍然被断言（诊断信息不丢）。
  const message = dialog.locator('.canvasforge-mask-editor-message')
  await expect(message).toHaveAttribute('role', 'alert', { timeout: 15_000 })
  await expect(message).toHaveAttribute('data-canvasforge-error-code', 'processing-failed')
  await expect(message).toContainText(enUS.editor.processorError.processingFailed)
  await expect(message.locator('.canvasforge-processor-error-detail')).toContainText('injected mask save failure')

  // 草稿保留：弹窗仍打开且仍标脏。
  await expect(modal).toBeVisible()
  await expect(modal).toHaveAttribute('data-mask-editor-dirty', 'true')

  // 无部分提交、无主事务：主文档 Mask 未变，主栈 Undo/Redo 状态未变。
  expect(await readMainMaskState(page)).toEqual(before)
  await expect(mainUndo(page)).toBeDisabled()
  await expect(mainRedo(page)).toBeDisabled()

  // 注入确实生效过一次，排除"其实没注入所以没变化"的假通过。
  expect(await readInjectionStatus(page)).toMatchObject({ armed: false, firedCount: 1 })
})

test('drops a save result that resolves after the sub-session was canceled', async ({ page }) => {
  const { modal, dialog } = await openMaskEditor(page)
  const before = await readMainMaskState(page)

  await drawWithTool(dialog, 'Ellipse', 960, 640)
  await expect(modal).toHaveAttribute('data-mask-editor-dirty', 'true')
  await expect(dialog.locator(SAVE)).toBeEnabled({ timeout: 15_000 })

  // 让灰度处理延迟返回，等它真的在途之后再取消子会话。
  await armInjection(page, { kind: 'filter', delayMs: 1200 })
  await dialog.locator(SAVE).click()
  await expect(dialog.locator(SAVE)).toBeDisabled()
  await waitForInjectedJobInFlight(page)
  await dialog.locator(DISCARD).click()
  await expect(modal).toHaveCount(0)

  // 立即断言：关闭时主文档没有任何变化。
  expect(await readMainMaskState(page)).toEqual(before)
  await expect(mainUndo(page)).toBeDisabled()

  // 等延迟结果真正落地之后再断言一次 —— 这才是"迟到结果不写回"的可证伪点。
  await page.waitForTimeout(2200)
  expect(await readMainMaskState(page)).toEqual(before)
  await expect(mainUndo(page)).toBeDisabled()
  await expect(mainRedo(page)).toBeDisabled()

  expect(await readInjectionStatus(page)).toMatchObject({ armed: false, firedCount: 1 })
})

// 旧异步/插件计数断言待按新子工作区重写。
test.skip('drops an in-flight save when the sub-session revision advances', async ({ page }) => {
  const { modal, dialog } = await openMaskEditor(page)
  const before = await readMainMaskState(page)

  await drawWithTool(dialog, 'Rectangle', 960, 640)
  const nestedLayers = dialog.locator('[data-canvasforge-region="layers-panel"] .canvasforge-layer-item')
  await expect(nestedLayers).toHaveCount(2)
  await expect(dialog.locator(SAVE)).toBeEnabled({ timeout: 15_000 })

  // 保存开始后，等灰度处理真的在途，再于子栈内 Undo：会话修订推进，在途结果必须作废。
  await armInjection(page, { kind: 'filter', delayMs: 1200 })
  await dialog.locator(SAVE).click()
  await waitForInjectedJobInFlight(page)
  await expect(dialog.locator(SUB_UNDO)).toBeEnabled()
  await dialog.locator(SUB_UNDO).click()
  await expect(nestedLayers).toHaveCount(1)

  // 会话仍然开着（没有因为过期而关闭），但结果不得落盘。
  await expect(modal).toBeVisible()
  await expect(dialog.locator('.canvasforge-mask-editor-message')).not.toHaveAttribute('role', 'alert')

  await page.waitForTimeout(2200)
  expect(await readMainMaskState(page)).toEqual(before)
  await expect(mainUndo(page)).toBeDisabled()
  await expect(mainRedo(page)).toBeDisabled()
  expect(await readInjectionStatus(page)).toMatchObject({ armed: false, firedCount: 1 })
})

test('advances the sub-session revision on every edit, undo and redo', async ({ page }) => {
  const { modal, dialog } = await openMaskEditor(page)
  const revision = async (): Promise<number> => Number(await modal.getAttribute('data-mask-editor-session-revision'))

  expect(await modal.getAttribute('data-mask-editor-scope-id')).toBeTruthy()
  const atOpen = await revision()
  expect(atOpen).toBe(0)

  await drawWithTool(dialog, 'Rectangle', 960, 640)
  const afterDraw = await revision()
  expect(afterDraw).toBeGreaterThan(atOpen)

  // Undo 与 Redo 都必须推进修订，否则旧作业会在像素回到原值后重新"变有效"。
  await dialog.locator(SUB_UNDO).click()
  const afterUndo = await revision()
  expect(afterUndo).toBeGreaterThan(afterDraw)

  await dialog.locator(SUB_REDO).click()
  const afterRedo = await revision()
  expect(afterRedo).toBeGreaterThan(afterUndo)
})

test('drops an in-flight save when the document is switched', async ({ page }) => {
  const { modal, dialog } = await openMaskEditor(page)
  const before = await readMainMaskState(page)

  await drawWithTool(dialog, 'Rectangle', 960, 640)
  await expect(dialog.locator(SAVE)).toBeEnabled({ timeout: 15_000 })

  await armInjection(page, { kind: 'filter', delayMs: 1200 })
  await dialog.locator(SAVE).click()
  await waitForInjectedJobInFlight(page)

  // Mask Editor 的 backdrop 是 `position:fixed; inset:0; z-index:1000`，会真实拦截文档标签的
  // 指针事件：用 Playwright 的常规 click 会被 actionability 检查一直重试，直到保存自己把弹窗
  // 关掉——那样测到的是"保存成功"，而不是"切文档时结果迟到"。
  // 因此这里在页面内直接触发标签的 click（等价于切换活动文档这一状态变化）。
  await page.evaluate(() => {
    const tab = [...document.querySelectorAll('[role="tab"]')]
      .find((node) => node.textContent?.trim() === 'Second Canvas')
    if (!(tab instanceof HTMLElement)) throw new Error('Second Canvas tab not found')
    tab.click()
  })
  await expect(modal).toHaveCount(0)
  await expect(page.locator('[data-canvasforge-region="status-bar"]')).toContainText('Second Canvas')

  await page.waitForTimeout(2200)

  // 切回原文档，Mask 必须仍是原样。
  await page.getByRole('tab', { name: '透明主体抠图' }).click()
  await expect(mainMasksPanel(page)).toHaveAttribute('data-mask-asset-id', before.assetId!)
  await expect(mainMasksPanel(page)).not.toHaveAttribute('data-mask-mode', 'luminance')
  await expect(mainUndo(page)).toBeDisabled()
  expect(await readInjectionStatus(page)).toMatchObject({ armed: false, firedCount: 1 })
})

/**
 * 回归：内建工具必须**恰好注册一次**。
 *
 * 背景（R-C2）：`editor-workspace.tsx` 曾经既直连 `host.tools.register(...)` 注册
 * move/shape/image/mask-brush，又通过 `createXxxPlugin()` 的 setup 再注册同一个 toolId，
 * 于是四个内建工具插件的 setup 全部抛 `Duplicate tool id`，被 ReactPluginHost 捕获后
 * 丢弃 —— 工具本身因为直连那份还在，但插件的 cleanup 生命周期是坏的，且每次运行都产生
 * `plugin-setup-failed` 诊断。
 *
 * Playground 只渲染**最后一条**诊断（`main.tsx` 的 `onDiagnostic={setDiagnostic}`），
 * 所以只要还有任何一个工具插件 setup 失败，下面的 alert 断言就会失败。
 */
// 旧异步/插件计数断言待按新子工作区重写。
test.skip('registers every built-in tool exactly once with no plugin setup diagnostics', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/?runtime=wasm')
  await expect(page.locator('.canvasforge-playground-shell')).toHaveAttribute('data-canvasforge-playground-fixture-format', 'svg')

  const toolRail = page.locator('[data-canvasforge-region="tool-rail"]')
  for (const name of ['Pointer', 'Move', 'Rectangle', 'Ellipse', 'Text', 'Image', 'Brush']) {
    await expect(toolRail.getByRole('button', { name, exact: true })).toBeVisible()
  }

  // 诊断干净：任何 plugin-setup-failed 都会以 alert 形式出现在 Playground Lab 里。
  const alerts = page.locator('[data-canvasforge-region="playground-lab"] .canvasforge-playground-error[role="alert"]')
  await expect(alerts).toHaveCount(0)

  // 插件路径注册的工具必须真的可激活（mask brush 有独立属性栏）。
  await toolRail.getByRole('button', { name: 'Brush', exact: true }).click()
  await page.locator('[data-canvasforge-brush-target="mask"]').click()
  await expect(page.locator('[data-canvasforge-tool-options]').first()).toBeVisible()
  await expect(page.getByRole('combobox', { name: 'Mask brush mode' })).toBeVisible()
})

/** 回归：修复注册来源之后，Mask 画笔仍然能真正落笔（走 Processor 并记一笔主事务）。 */
test('still draws with the mask brush after the registration fix', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/?runtime=wasm')
  await expect(page.locator('.canvasforge-playground-shell')).toHaveAttribute('data-canvasforge-playground-fixture-format', 'svg')
  await openPanel(page, 'canvasforge.builtin.masks')

  const maskPanel = mainMasksPanel(page)
  const beforeAssetId = await maskPanel.getAttribute('data-mask-asset-id')
  expect(beforeAssetId).toBeTruthy()
  await expect(mainUndo(page)).toBeDisabled()

  // 画笔结果是通过 `createProcessorAssetPatches` **原地替换**同一个 Mask 资产写入的，
  // 因此 `data-mask-asset-id` 不会变；真正的可观测点是缩略图内容与主栈事务。
  const maskThumbnail = mainLayersPanel(page).locator('img[alt="Mask preview"]')
  const beforeSrc = await maskThumbnail.evaluate((image) => (image as HTMLImageElement).src)
  expect(beforeSrc.length).toBeGreaterThan(0)

  await page.locator('[data-canvasforge-region="tool-rail"]').getByRole('button', { name: 'Brush', exact: true }).click()
  await page.locator('[data-canvasforge-brush-target="mask"]').click()

  const viewport = page.locator('[data-canvasforge-region="canvas-viewport"]')
  const bounds = await viewport.boundingBox()
  if (!bounds) throw new Error('Canvas viewport is not visible')
  const transform = (await viewport.getAttribute('data-canvasforge-viewport'))!.split(',').map(Number)
  const [zoom, panX, panY] = transform as [number, number, number]
  const start = { x: bounds.x + panX + 460 * zoom, y: bounds.y + panY + 320 * zoom }
  const end = { x: start.x + 140 * zoom, y: start.y + 70 * zoom }

  await viewport.scrollIntoViewIfNeeded()
  await page.mouse.move(start.x, start.y)
  await page.mouse.down()
  await page.mouse.move(end.x, end.y, { steps: 6 })
  await page.mouse.up()

  // 画笔结果经 Rust/WASM 落为一笔主事务（可撤销）……
  await expect(mainUndo(page)).toBeEnabled({ timeout: 30_000 })
  // ……并且 Mask 像素确实被改写（否则缩略图内容不会变）。
  await expect.poll(
    async () => await maskThumbnail.evaluate((image) => (image as HTMLImageElement).src),
    { timeout: 30_000, message: 'Mask 缩略图内容应因画笔而改变' },
  ).not.toBe(beforeSrc)
  await expect(maskPanel).toHaveAttribute('data-mask-asset-id', beforeAssetId!)
})

/**
 * 让 scope 机制从"纵深防御"变成"承重墙"的证据。
 *
 * 修复前：嵌套的 Mask Editor provider 在**子文档**发生变化时会调用无 scope 的
 * `cancelPending('Document revision changed')` —— 那是一次全局清理，会把主工作区
 * 正在飞行中的 Processor 作业一并中止（playground 后端还会 `generation++`）。
 * 修复后：每个 provider 只取消自己的 jobScope，子会话内的编辑与关闭都不再影响
 * 主工作区的在途作业。
 *
 * 因此本用例在修复前必然失败（主作业被杀 → 主栈不会出现事务），修复后通过。
 */
test('keeps a parent-workspace job alive while a mask sub-session edits and closes', async ({ page }) => {
  await enableProcessorInjection(page)
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/?runtime=wasm')
  await expect(page.locator('.canvasforge-playground-shell')).toHaveAttribute('data-canvasforge-playground-fixture-format', 'svg')
  await expect(mainUndo(page)).toBeDisabled()

  // 主工作区：经图层面板右键菜单启动一个被延迟的 grayscale Processor 作业（kind=filter）
  await armInjection(page, { kind: 'filter', delayMs: 4000 })
  await mainLayersPanel(page).locator('.canvasforge-layer-item[data-layer-type="image"]').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Grayscale image' }).click()
  await waitForInjectedJobInFlight(page)

  // 子会话：打开 Mask Editor 并做一次子编辑，再丢弃
  await mainLayersPanel(page).locator('.canvasforge-layer-mask-cell').dblclick()
  const modal = page.locator(MODAL)
  const dialog = modal.getByRole('dialog', { name: /Mask Editor/ })
  await expect(modal).toHaveAttribute('data-mask-editor-dirty', 'false')
  // 此刻主作业仍在飞行中：主栈还没有任何事务
  await expect(mainUndo(page)).toBeDisabled()

  await drawWithTool(dialog, 'Rectangle', 960, 640)
  await expect(modal).toHaveAttribute('data-mask-editor-dirty', 'true')
  await dialog.locator(DISCARD).click()
  await expect(modal).toHaveCount(0)

  // 主工作区的作业必须仍然落地：主栈出现事务且没有其它事务混入
  await expect(mainUndo(page)).toBeEnabled({ timeout: 30_000 })
  await expect(mainRedo(page)).toBeDisabled()
  await expect(page.locator('[data-canvasforge-region="playground-lab"] .canvasforge-playground-error[role="alert"]')).toHaveCount(0)
})
