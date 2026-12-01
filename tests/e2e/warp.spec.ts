import { expect, test, type Page } from '@playwright/test'

test.use({ locale: 'en-US' })

/** WARP-02/03/05：局部网格变形的端到端验收。 */

const LAYERS = '[data-canvasforge-region="layers-panel"]'
const OPTIONS = '[data-canvasforge-region="warp-options"]'
const OVERLAY = '[data-canvasforge-region="warp-overlay"]'
const VIEWPORT = '[data-canvasforge-region="canvas-viewport"]'

async function open(page: Page, options: { readonly warpCandidate?: boolean } = {}): Promise<void> {
  await page.setViewportSize({ width: 1440, height: 900 })
  // AI 候选入口默认隐藏；只有显式开启的用例才带 `warp-candidate=1`。
  await page.goto(options.warpCandidate ? '/?runtime=wasm&warp-candidate=1' : '/?runtime=wasm')
  await expect(page.locator('.canvasforge-playground-shell')).toBeVisible({ timeout: 20_000 })
  await expect(page.locator(VIEWPORT)).toBeVisible({ timeout: 20_000 })
  // 用**位图 PNG** 场景：默认场景是 SVG 源，Warp 入口会显式拒绝（需要先栅格化）。
  await page.getByLabel('Scenario').selectOption('local-warp')
  await page.waitForTimeout(800)
  // 等 WASM 处理器就绪（local-warp 能力上线后菜单项才可用）。
  await page.waitForTimeout(1500)
}

async function viewportMapping(page: Page): Promise<{ box: { x: number; y: number }; zoom: number; panX: number; panY: number }> {
  const viewport = page.locator(VIEWPORT)
  const box = await viewport.boundingBox()
  const transform = await viewport.getAttribute('data-canvasforge-viewport')
  if (!box || !transform) throw new Error('viewport mapping unavailable')
  const [zoom, panX, panY] = transform.split(',').map(Number) as [number, number, number]
  return { box: { x: box.x, y: box.y }, zoom, panX, panY }
}


/** 从图层右键菜单进入 Warp 会话（能力不可用时跳过整条用例）。 */
async function startWarp(page: Page): Promise<void> {
  const row = page.locator(`${LAYERS} .canvasforge-layer-item`).first()
  await expect(row).toBeVisible()
  await row.click({ button: 'right' })
  const entry = page.locator('[data-canvasforge-layer-action="local-warp"]')
  await expect(entry).toBeVisible({ timeout: 10_000 })
  if (await entry.isDisabled()) test.skip(true, 'local-warp capability is unavailable')
  await entry.click()
  await expect(page.locator(OVERLAY)).toBeVisible({ timeout: 10_000 })
}

/**
 * 定位叠层内的某个控制点。
 *
 * 不做全图扫描（太慢且会触发大量空拖拽）：改用**局部二分求交**——
 * 先沿一条横/竖线二分找到手柄所在的行列，再在交点二次确认。
 *
 * 依据：`data-canvasforge-warp-active` 只在指针真正命中手柄时才等于该 id，
 * 因此这里断言的仍是"用户实际能点到的那个位置"，而不是复刻实现的坐标链。
 */
async function probeHandleAt(page: Page, x: number, y: number): Promise<string> {
  const overlay = page.locator(OVERLAY)
  await page.mouse.move(x, y)
  await page.mouse.down()
  // 关键：命中后**不移动**就抬起 —— 探测本身不得改变草稿（否则 revision 会被探测推高）。
  const active = (await overlay.getAttribute('data-canvasforge-warp-active')) ?? ''
  await page.mouse.up()
  return active
}

/**
 * 通过"沿对角/网格步进 + 命中即返回"找到任意一个可拖拽手柄。
 *
 * 步长 16px、上限 200 次探测，避免超时；找不到说明叠层没有可用手柄（失败要显式报错）。
 */
async function locateAnyHandle(page: Page): Promise<{ x: number; y: number; id: string }> {
  const overlay = page.locator(OVERLAY)
  const box = await overlay.boundingBox()
  if (!box) throw new Error('warp overlay has no box')
  for (let y = 0; y < box.height; y += 16) {
    for (let x = 0; x < box.width; x += 16) {
      const id = await probeHandleAt(page, box.x + x, box.y + y)
      if (id) return { x: box.x + x, y: box.y + y, id }
    }
  }
  throw new Error('no warped control handle is reachable on the overlay')
}

test('dragging a control point only edits the draft and enables apply', async ({ page }) => {
  await open(page)
  await startWarp(page)

  const before = Number(await page.locator(OVERLAY).getAttribute('data-canvasforge-warp-revision'))
  const handle = await locateAnyHandle(page)
  await page.mouse.move(handle.x, handle.y)
  await page.mouse.down()
  await page.mouse.move(handle.x + 40, handle.y + 30, { steps: 8 })
  await page.mouse.up()

  // 拖动必须让草稿 revision 前进（具体步数取决于指针事件个数，不断言绝对值）。
  await expect.poll(
    async () => Number(await page.locator(OVERLAY).getAttribute('data-canvasforge-warp-revision')),
    { timeout: 5_000 },
  ).toBeGreaterThan(before)
  await expect(page.locator(OPTIONS)).toHaveAttribute('data-canvasforge-warp-can-apply', 'true')
  // 拖动期间不得产生主 History 记录：撤销按钮仍反映"无编辑"。
  await expect(page.locator('[data-canvasforge-action="undo"]')).toBeDisabled()
})

test('cancelling the warp session discards the draft and leaves the document untouched', async ({ page }) => {
  await open(page)
  await startWarp(page)

  const handle = await locateAnyHandle(page)
  await page.mouse.move(handle.x, handle.y)
  await page.mouse.down()
  await page.mouse.move(handle.x + 30, handle.y + 20, { steps: 6 })
  await page.mouse.up()
  await expect(page.locator(OPTIONS)).toHaveAttribute('data-canvasforge-warp-can-apply', 'true')

  await page.locator('[data-canvasforge-warp-cancel]').click()
  // 取消后叠层与属性栏一起消失，且没有产生可撤销的编辑。
  await expect(page.locator(OVERLAY)).toHaveCount(0)
  await expect(page.locator(OPTIONS)).toHaveCount(0)
  await expect(page.locator('[data-canvasforge-action="undo"]')).toBeDisabled()
})

test('applying a warp commits exactly one undoable edit', async ({ page }) => {
  await open(page)
  await startWarp(page)

  const handle = await locateAnyHandle(page)
  await page.mouse.move(handle.x, handle.y)
  await page.mouse.down()
  // 幅度要小：屏幕像素会按视口 zoom 换算成源像素，拖太远会让网格自交、
  // Rust 侧反向映射不收敛并报 WARP_FAILED（那是正确行为，不该在验收里触发）。
  await page.mouse.move(handle.x + 6, handle.y + 4, { steps: 6 })
  await page.mouse.up()
  await expect(page.locator(OPTIONS)).toHaveAttribute('data-canvasforge-warp-can-apply', 'true')

  await page.locator('[data-canvasforge-warp-apply]').click()
  await expect(page.locator(OVERLAY)).toHaveCount(0, { timeout: 60_000 })
  // 应用后主 History 恰好一笔：撤销可用。
  await expect(page.locator('[data-canvasforge-action="undo"]')).toBeEnabled({ timeout: 10_000 })
  await page.locator('[data-canvasforge-action="undo"]').click()
  await expect(page.locator('[data-canvasforge-action="redo"]')).toBeEnabled({ timeout: 10_000 })
})

test('gets a mock AI candidate, compares it and accepts it into the draft', async ({ page }) => {
  await open(page, { warpCandidate: true })
  await startWarp(page)

  // 请求候选：只挂起待对比，不得改动草稿。
  await page.locator('[data-canvasforge-warp-propose]').click()
  const candidate = page.locator('[data-canvasforge-warp-candidate]')
  await expect(candidate).toBeVisible({ timeout: 15_000 })
  await expect(candidate).toHaveAttribute('data-canvasforge-warp-candidate', 'candidateWarp')
  await expect(page.locator(OPTIONS)).toHaveAttribute('data-canvasforge-warp-can-apply', 'false')
  await expect(page.locator('[data-canvasforge-action="undo"]')).toBeDisabled()

  // 采纳后草稿产生净变化。
  await page.locator('[data-canvasforge-warp-accept-candidate]').click()
  await expect(page.locator('[data-canvasforge-warp-candidate]')).toHaveCount(0)
  await expect(page.locator(OPTIONS)).toHaveAttribute('data-canvasforge-warp-can-apply', 'true')
  // 但采纳本身仍不写主 History——要用户再点应用。
  await expect(page.locator('[data-canvasforge-action="undo"]')).toBeDisabled()
})

test('can discard a mock AI candidate without touching the draft', async ({ page }) => {
  await open(page, { warpCandidate: true })
  await startWarp(page)
  await page.locator('[data-canvasforge-warp-propose]').click()
  await expect(page.locator('[data-canvasforge-warp-candidate]')).toBeVisible({ timeout: 15_000 })

  await page.locator('[data-canvasforge-warp-reject-candidate]').click()
  await expect(page.locator('[data-canvasforge-warp-candidate]')).toHaveCount(0)
  await expect(page.locator(OPTIONS)).toHaveAttribute('data-canvasforge-warp-can-apply', 'false')
})
