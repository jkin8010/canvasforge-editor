/**
 * 遮罩画笔预览的几何约定（FIX-VIEWPORT-COORD 缺陷 A）。
 *
 * 本仓库只有三套坐标，任何组件都必须明确声明自己用哪套：
 *  1. **文档坐标（document）**：掩码资源、Rust 提交、文档图层使用；
 *  2. **画布坐标（canvas）**：Leafer 的 world 坐标，原点在画布容器左上角，
 *     `canvas = pan + document * zoom`，**不含**标尺 inset；
 *  3. **标尺内容坐标（ruler）**：画布坐标再减去 `RULER_INSETS`（标尺元素被 inset 推开）。
 *
 * 预览 Pen 挂在 `sky` 层。viewport 插件里 `leafer.zoomLayer` 实际就是 `tree`
 * （见 Leafer `zoomLayerType()`：App → `tree.zoomLayer` → tree 自身），
 * 所以 `leafer.zoom(zoom)` / `zoomLayer.x/y = pan` 只变换 `tree`，
 * `sky` 仍停在**画布坐标**。因此：
 *  - 点位：必须用官方 API 把事件（world 坐标）换算到 Pen 的本地坐标系；
 *  - 屏幕粗细：画笔半径是**文档像素**，同一笔在画布坐标上的粗细 = `2 * radius * zoom`。
 * 提交侧走 `screenToDocument()` 得到文档坐标 —— 与预览的 `pan + doc*zoom` 互逆，
 * 所以松手后墨迹既不会跳位、也不会变粗。
 */
export function maskBrushPreviewStrokeWidth(radius: number, zoom: number): number {
  const value = Number(radius)
  if (!Number.isFinite(value) || value < 0) return 0
  const scale = Number(zoom)
  // 视口尚未就绪（zoom 非正/非有限）时退化为文档像素，避免把描边画成 0。
  if (!Number.isFinite(scale) || scale <= 0) return value * 2
  return value * 2 * scale
}
