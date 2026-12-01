import { expect, test, type Page } from '@playwright/test'

/**
 * ENGINE-PHANTOM-01：无指针手势的变换（方向键）必须是一步可撤销编辑，且不得留下幻影事务。
 *
 * 背景（task-33 阶段 A 取证 + PROBE7-B/PROBE8）：
 * Leafer 的 `TransformTool.move()` 对**方向键**（`EditBox.onArrow`）与指针拖拽派发同一个
 * `editor.move` 事件；旧实现在方向键路径上只 `startNativeInteraction()`、永远等不到
 * `interactionCommitted` —— 留下 0 补丁的"幻影事务"，而"先方向键再拖拽"时拖拽补丁会被
 * 吞进它、直到松手才一起提交（箭头位移被折叠进拖拽那一笔）。
 *
 * 判据全部落在**画布像素哈希**上（可证伪、几何等价）：tree 图层（文档内容）的像素哈希
 * 在 Undo/Redo 后是否**精确**回到目标状态。修复前：
 *  - 方向键后 `undo` 仍 disabled（不进 History）⇒ 用例 1 红；
 *  - "先方向键再拖拽" 只产生一笔 ⇒ 用例 3 的 `undo 一次 == 方向键后状态` 红。
 */

const VIEWPORT = '[data-canvasforge-region="canvas-viewport"]'
const MAIN_UNDO = 'xpath=//*[@data-canvasforge-region="context-options"][not(ancestor::*[@data-canvasforge-region="mask-editor-modal"])]//*[@data-canvasforge-action="undo"]'
const MAIN_REDO = 'xpath=//*[@data-canvasforge-region="context-options"][not(ancestor::*[@data-canvasforge-region="mask-editor-modal"])]//*[@data-canvasforge-action="redo"]'

/** fixture：`playground-subject` 图层文档矩形 (160,40) 960×640（见 playground/fixture-documents.ts）。 */
const LAYER = { x: 160, y: 40, width: 960, height: 640 }

declare global {
  interface Window {
    __phantomProbe: {
      /** tree 图层（文档内容）的像素哈希：同一文档状态必须给出同一值。 */
      treeHash: () => string
    }
  }
}

async function installProbe(page: Page): Promise<void> {
  await page.addInitScript(() => {
    window.__phantomProbe = {
      treeHash: () => {
        const canvas = [...document.querySelectorAll<HTMLCanvasElement>('[data-canvasforge-region="canvas-viewport"] canvas')][1]
        if (!canvas) return 'missing'
        const context = canvas.getContext('2d', { willReadFrequently: true })
        if (!context) return 'unreadable'
        const { data } = context.getImageData(0, 0, canvas.width, canvas.height)
        // FNV-1a（32-bit）：像素级精确比较，不需要把整幅图传回 Node。
        let hash = 0x811c9dc5
        for (let index = 0; index < data.length; index += 1) {
          hash ^= data[index]!
          hash = Math.imul(hash, 0x01000193) >>> 0
        }
        return `${canvas.width}x${canvas.height}:${hash.toString(16)}`
      },
    }
  })
}

async function openPlayground(page: Page): Promise<void> {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/')
  await expect(page.locator('.canvasforge-playground-shell')).toHaveAttribute('data-canvasforge-playground-fixture-format', 'native')
  // 等字体/图片就位并完成首帧渲染。
  await page.waitForTimeout(800)
}

async function treeHash(page: Page): Promise<string> {
  return page.evaluate(() => window.__phantomProbe.treeHash())
}

/**
 * 等到 tree 图层渲染出与 `previous` 不同的**稳定**状态。
 *
 * 只等"第一次变化"会在连发/拖拽仍在落像素时过早采样，后续 Undo/Redo 对的是过期 hash；
 * 这里要求连续两次采样一致才返回（只修断言时序，不放宽任何像素相等条件）。
 */
async function waitForChange(page: Page, previous: string, message: string): Promise<string> {
  await expect.poll(async () => treeHash(page), { timeout: 10_000, message })
    .not.toBe(previous)
  let last = await treeHash(page)
  for (let attempt = 0; attempt < 40; attempt += 1) {
    await page.waitForTimeout(50)
    const next = await treeHash(page)
    if (next === last) return next
    last = next
  }
  return last
}

/** 等到 tree 图层精确回到某个已记录的像素状态。 */
async function waitForHash(page: Page, expected: string, message: string): Promise<void> {
  await expect.poll(async () => treeHash(page), { timeout: 10_000, message }).toBe(expected)
}

/** 视口 → 文档坐标到屏幕坐标（与 bridge 同一套约定：screen = container + pan + doc*zoom）。 */
async function documentToScreen(page: Page, x: number, y: number): Promise<{ x: number; y: number }> {
  const viewport = page.locator(VIEWPORT).first()
  await viewport.scrollIntoViewIfNeeded()
  const box = await viewport.boundingBox()
  if (!box) throw new Error('Canvas viewport is not visible')
  const [zoom, panX, panY] = (await viewport.getAttribute('data-canvasforge-viewport'))!.split(',').map(Number) as [number, number, number]
  return { x: box.x + panX + x * zoom, y: box.y + panY + y * zoom }
}

/** 把指针按在图层中心再拖到 +dx：真实指针拖拽（走 EditBox/对象拖拽路径）。 */
async function dragLayer(page: Page, dx: number, dy = 0): Promise<void> {
  const start = await documentToScreen(page, LAYER.x + LAYER.width / 2, LAYER.y + LAYER.height / 2)
  await page.mouse.move(start.x, start.y)
  await page.mouse.down()
  for (let step = 1; step <= 6; step += 1) {
    await page.mouse.move(start.x + (dx * step) / 6, start.y + (dy * step) / 6)
  }
  await page.mouse.up()
}

test.beforeEach(async ({ page }) => {
  await installProbe(page)
})

test('arrow key move is exactly one undoable edit (undo/redo are pixel-exact)', async ({ page }) => {
  await openPlayground(page)
  await expect(page.locator(MAIN_UNDO)).toBeDisabled()
  const before = await treeHash(page)

  await page.keyboard.press('ArrowRight')
  // 修复前：方向键不进 History，undo 永远 disabled —— 这里会红。
  await expect(page.locator(MAIN_UNDO), '方向键必须产生一笔可撤销编辑').toBeEnabled({ timeout: 5_000 })
  const moved = await waitForChange(page, before, '方向键必须真的移动图层（画布像素变化）')

  // Undo 一次精确回到按键前；若方向键产生了多笔，这里不会精确相等。
  await page.locator(MAIN_UNDO).click()
  await expect(page.locator(MAIN_REDO)).toBeEnabled()
  await waitForHash(page, before, 'Undo 一次必须精确回到方向键之前')

  // Redo 一次精确回到按键后。
  await page.locator(MAIN_REDO).click()
  await waitForHash(page, moved, 'Redo 一次必须精确回到方向键之后')
})

/**
 * ARROW-REPEAT-01：按住方向键的**连发**合并成一笔历史；**离散按键**仍各自成笔。
 *
 * burst 边界以物理按键生命周期为准：方向键 keydown（含自动重复）开始/延续，keyup 结束；
 * 另加 600ms 兜底超时、以及 pointerdown / 其它按键 / 窗口失焦 / 切层 / 切文档 的强制收尾。
 * 判据仍用 tree 图层的 FNV 像素哈希（像素级精确），不依赖截图比较。
 */
test('holding an arrow key merges the repeat burst into one undoable edit', async ({ page }) => {
  await openPlayground(page)
  await expect(page.locator(MAIN_UNDO)).toBeDisabled()
  const before = await treeHash(page)

  // 模拟"按住连发"：keydown + 重复 keydown（自动重复），最后才 keyup。
  await page.keyboard.down('ArrowRight')
  for (let step = 0; step < 10; step += 1) await page.keyboard.down('ArrowRight')
  const burst = await waitForChange(page, before, '连发必须真的移动图层')
  await page.keyboard.up('ArrowRight')
  await expect(page.locator(MAIN_UNDO)).toBeEnabled({ timeout: 5_000 })

  // 一笔：Undo 一次精确回到连发前，且没有更多历史（按钮随即 Disabled）。
  await page.locator(MAIN_UNDO).click()
  await waitForHash(page, before, '按住连发必须合并成一笔（Undo 一次回到连发前）')
  await expect(page.locator(MAIN_UNDO), '连发只能产生一笔历史').toBeDisabled()
  // Redo 一次精确回到连发后。
  await page.locator(MAIN_REDO).click()
  await waitForHash(page, burst, 'Redo 一次回到连发后')
})

test('separate arrow presses stay separate edits', async ({ page }) => {
  await openPlayground(page)
  const base = await treeHash(page)

  await page.keyboard.press('ArrowRight')
  const afterFirst = await waitForChange(page, base, '第一次按键必须移动图层')
  await page.keyboard.press('ArrowRight')
  const afterSecond = await waitForChange(page, afterFirst, '第二次按键必须再移动图层')

  // 两次 Undo 才回到起点；第一次只撤销第二笔。
  await page.locator(MAIN_UNDO).click()
  await waitForHash(page, afterFirst, '离散按键不得合并：第一次 Undo 只撤销第二笔')
  await expect(page.locator(MAIN_UNDO), '离散按键必须各自成笔').toBeEnabled()
  await page.locator(MAIN_UNDO).click()
  await waitForHash(page, base, '第二次 Undo 回到起点')
  await expect(page.locator(MAIN_UNDO)).toBeDisabled()
})

test('a pointer gesture inside the burst window flushes the burst first', async ({ page }) => {
  await openPlayground(page)
  const before = await treeHash(page)

  // 连发尚未结束（没有 keyup）就按下指针拖拽：burst 必须先收尾，拖拽独立成笔。
  await page.keyboard.down('ArrowRight')
  for (let step = 0; step < 6; step += 1) await page.keyboard.down('ArrowRight')
  const burst = await waitForChange(page, before, '连发必须已移动图层')
  await dragLayer(page, 72)
  const dragged = await waitForChange(page, burst, '拖拽必须再移动图层')
  await page.keyboard.up('ArrowRight')

  await page.locator(MAIN_UNDO).click()
  await waitForHash(page, burst, 'Undo 一次只撤销拖拽（burst 已独立成笔）')
  await page.locator(MAIN_UNDO).click()
  await waitForHash(page, before, 'Undo 两次回到连发之前')
  await expect(page.locator(MAIN_UNDO), 'burst 被拖拽打断后不得留下幻影事务').toBeDisabled()
  await page.locator(MAIN_REDO).click()
  await waitForHash(page, burst, 'Redo 第一次回到连发之后')
  await page.locator(MAIN_REDO).click()
  await waitForHash(page, dragged, 'Redo 第二次回到拖拽之后')
})

test('losing focus inside the burst window commits the burst without a phantom', async ({ page }) => {
  await openPlayground(page)
  const before = await treeHash(page)

  await page.keyboard.down('ArrowRight')
  for (let step = 0; step < 8; step += 1) await page.keyboard.down('ArrowRight')
  const burst = await waitForChange(page, before, '连发必须已移动图层')
  // 窗口失焦（keyup 可能收不到）⇒ 必须安全收尾；兜底超时同样会收尾。
  await page.evaluate(() => { window.dispatchEvent(new Event('blur')) })
  await expect(page.locator(MAIN_UNDO)).toBeEnabled({ timeout: 5_000 })
  await page.keyboard.up('ArrowRight')

  await page.locator(MAIN_UNDO).click()
  await waitForHash(page, before, '失焦后 burst 必须已经成笔（Undo 一次回到连发前）')
  await expect(page.locator(MAIN_UNDO)).toBeDisabled()
  await page.locator(MAIN_REDO).click()
  await waitForHash(page, burst, 'Redo 回到连发后')
})

test('pointer drag of a layer is still exactly one edit', async ({ page }) => {
  await openPlayground(page)
  const before = await treeHash(page)
  await dragLayer(page, 72)
  await expect(page.locator(MAIN_UNDO)).toBeEnabled({ timeout: 5_000 })
  const dragged = await waitForChange(page, before, '指针拖拽必须移动图层')
  await expect(page.locator(MAIN_REDO)).toBeDisabled()

  // 恰好一笔：Undo 一次回到拖拽前。
  await page.locator(MAIN_UNDO).click()
  await waitForHash(page, before, '指针拖拽必须恰好一笔（Undo 一次回到拖拽前）')
  await page.locator(MAIN_REDO).click()
  await waitForHash(page, dragged, 'Redo 必须回到拖拽后')
})

test('arrow key then drag: the drag commits its own edit (no phantom swallow)', async ({ page }) => {
  await openPlayground(page)
  const beforeArrow = await treeHash(page)

  await page.keyboard.press('ArrowRight')
  await expect(page.locator(MAIN_UNDO)).toBeEnabled({ timeout: 5_000 })
  const afterArrow = await waitForChange(page, beforeArrow, '方向键必须移动图层')

  // 第二笔：真实指针拖拽。修复前箭头位移会被折叠进这一笔（拖拽补丁被幻影事务吞掉）。
  await dragLayer(page, 72)
  const afterDrag = await waitForChange(page, afterArrow, '拖拽必须再移动图层')

  // 关键断言：Undo 一次只撤销拖拽，必须精确回到"方向键之后"的状态。
  await page.locator(MAIN_UNDO).click()
  await waitForHash(page, afterArrow, '拖拽补丁必须独立成笔（Undo 一次回到方向键后的状态）')
  // Undo 第二次回到最初；Redo 两步精确复原。
  await page.locator(MAIN_UNDO).click()
  await waitForHash(page, beforeArrow, 'Undo 两次必须回到方向键之前')
  await page.locator(MAIN_REDO).click()
  await waitForHash(page, afterArrow, 'Redo 第一次必须回到方向键之后')
  await page.locator(MAIN_REDO).click()
  await waitForHash(page, afterDrag, 'Redo 第二次必须回到拖拽之后')
})

test('shape tool keeps its atomic path (draw is one edit)', async ({ page }) => {
  await openPlayground(page)
  const before = await treeHash(page)

  await page.locator('[data-canvasforge-region="tool-rail"]').getByRole('button', { name: 'Rectangle', exact: true }).click()
  const start = await documentToScreen(page, 120, 460)
  const end = await documentToScreen(page, 360, 620)
  await page.mouse.move(start.x, start.y)
  await page.mouse.down()
  for (let step = 1; step <= 6; step += 1) {
    await page.mouse.move(start.x + ((end.x - start.x) * step) / 6, start.y + ((end.y - start.y) * step) / 6)
  }
  await page.mouse.up()

  await expect(page.locator(MAIN_UNDO)).toBeEnabled({ timeout: 5_000 })
  const drawn = await waitForChange(page, before, '形状工具必须画出内容')
  await page.locator(MAIN_UNDO).click()
  await waitForHash(page, before, '形状工具必须恰好一笔（Undo 一次回到空白画布）')
  await page.locator(MAIN_REDO).click()
  await waitForHash(page, drawn, 'Redo 必须恢复形状')
})
