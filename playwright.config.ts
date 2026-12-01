import { defineConfig, devices } from '@playwright/test'

/**
 * 跨浏览器矩阵（XB-01）。
 *
 * 处理器输入归一化（`src/processor/raster-input.ts`）依赖浏览器 `<img>` + canvas 把不可解码输入
 * （SVG）栅格化成 PNG，这是**引擎相关**行为，因此把直接断言该路径的 spec 放进多引擎矩阵。
 *
 * XB-01 实测结论：在**分离**的 `new Image()` + `await image.decode()` 路径（即生产实现）上，
 * chromium 与 webkit 对生产里真实出现的 SVG 形状（带/不带内在尺寸、viewBox、百分比几何）的
 * `naturalWidth`、`drawImage` 像素与 `toBlob` PNG 结果**完全一致**；若直接 `drawImage` 一个仍在
 * DOM 里的 `<img>`，WebKit 会按元素的 CSS 盒解析 SVG 百分比几何（缩略图只有 26x22）而画出近乎
 * 空白的快照 —— 所以所有取样一律走分离 Image（见各 spec 内注释）。
 *
 * XB-02 实测结论：WebKit 会把 `requestAnimationFrame` 推迟到 `pointerup` 之后，而平移帧回调
 * 原先在 flush 时才读 `panStartRef`（此时已被 pointerup 清空）⇒ 整段平移被丢弃。修复把平移原点
 * 随待处理记录一起带走，并在 pointerup 清空之前结掉未决帧（见 `canvas-viewport.tsx`）。
 * 这条失败原先只能在“完整 webkit 全量”里发现，所以 webkit project 现在跑**全部** spec。
 *
 * 本文件在本地工作区可能带有未提交的端口隔离改动（预览端口与 `reuseExistingServer`），
 * 那些改动**不属于**交付内容。
 */
export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: false,
  workers: 1,
  // 全量 UI 套件存在少量首帧/计时抖动；失败用例重试一次。
  retries: 1,
  reporter: 'list',
  use: {
    baseURL: 'http://127.0.0.1:4173',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
    {
      // 全量 webkit 矩阵。XB-01 修好取样（分离 Image）、XB-02 修好平移手势之后，完整 suite
      // 在 webkit 上实测 92/92 全绿（约 2 分钟），因此不再按文件裁剪：裁剪的代价是新用例
      // 只有在“完整 webkit 全量”里才可能被发现 —— XB-01 登记的那条 webkit 平移失败正是
      // 这样漏出来的。
      name: 'webkit',
      use: { ...devices['Desktop Safari'] },
    },
  ],
  webServer: {
    command: './node_modules/.bin/vite build --config playground/vite.config.ts && ./node_modules/.bin/vite preview --config playground/vite.config.ts',
    url: 'http://127.0.0.1:4173',
    reuseExistingServer: !process.env.CI,
    timeout: 60000,
  },
})
