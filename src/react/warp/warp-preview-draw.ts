/**
 * 局部网格变形的**实时像素预览**（WARP-02 增强）。
 *
 * ## 目标
 *
 * 拖动控制点时，图片本身要跟着扭曲，而不是只有网格线在动。
 * PS 的直观感受来自"所见即所得"，只画网格线会让人以为这只是元素变换。
 *
 * ## 为什么不能直接用 `warpPoint`
 *
 * `warpPoint` 是**前向映射**（源坐标 → 目标坐标）。而光栅化需要**逆映射**：
 * 遍历目标像素，反查它来自源图的哪个位置。前向散射会留下空洞与重叠。
 *
 * ## 实现方式：逐单元仿射近似
 *
 * 规则网格的每个单元是一个双线性四边形。把每个单元**再细分成 n×n 小块**，
 * 每块用两次三角形仿射变换近似（与贴图预览同一手法）。
 * 细分越密越接近真实双线性弯曲，`SUBDIVISIONS=4` 时在常见缩放下已看不出折线。
 *
 * 为什么不用精确逆解：真实像素由 Rust 的 Newton 反解负责（应用时执行）；
 * 预览只需要"看起来对"，而细分的成本远低于每帧跑一次 WASM。
 */

import type { LocalWarpDefinition, LocalWarpPoint } from '../../core/index.js'
import { createLocalWarpGridFromDefinition } from '../../core/index.js'
import { warpPoint } from './warp-geometry.js'

/** 每个单元内部的细分数（每边）。 */
export const WARP_PREVIEW_SUBDIVISIONS = 4

/** 屏幕坐标映射函数：文档坐标 → 屏幕坐标。 */
export type DocumentToScreen = (point: LocalWarpPoint) => LocalWarpPoint

/**
 * 绘制变形后的源图。
 *
 * @param context Canvas 2D 上下文（已按 DPR 设置好变换）
 * @param image 源图（图层图像）
 * @param definition 当前变形定义
 * @param toScreen 文档坐标 → 屏幕坐标
 * @param subdivisions 每单元细分（默认 4）
 */
export function drawWarpedImage(input: {
  readonly context: CanvasRenderingContext2D
  readonly image: CanvasImageSource & { width: number; height: number }
  readonly definition: LocalWarpDefinition
  readonly toScreen: DocumentToScreen
  readonly subdivisions?: number
  /**
   * 设备像素比。
   *
   * `drawQuadTriangle` 用 `setTransform` 直接设置仿射变换，**会覆盖掉**
   * 调用方设置的 DPR 缩放。因此这里必须显式传入 dpr 并把缩放乘进仿射矩阵，
   * 否则在 Retina 屏（dpr=2）上图像会画错位置和尺寸。
   */
  readonly devicePixelRatio?: number
}): void {
  const { context, image, definition, toScreen } = input
  const dpr = input.devicePixelRatio ?? 1

  // 源图在**文档坐标**里的矩形 = 网格 bounds；纹理坐标按 bounds 归一化到图像像素。
  const { bounds, columns, rows } = definition
  const grid = createLocalWarpGridFromDefinition(definition)
  if (!grid || columns < 2 || rows < 2) return
  if (!(bounds.width > 0) || !(bounds.height > 0)) return

  const steps = Math.max(1, Math.min(16, Math.floor(input.subdivisions ?? WARP_PREVIEW_SUBDIVISIONS)))
  const imageWidth = image.width
  const imageHeight = image.height

  // 源坐标（网格坐标）→ 图像像素坐标：网格 bounds 铺满整张图。
  const imageOf = (point: LocalWarpPoint): LocalWarpPoint => ({
    x: ((point.x - bounds.x) / bounds.width) * imageWidth,
    y: ((point.y - bounds.y) / bounds.height) * imageHeight,
  })

  /**
   * 网格空间 → 变形后的同一空间。
   *
   * **不用 `warpPoint`**：它在点越出 bounds（例如正好落在右/下边界）时返回**原点**，
   * 会把最后一个子块拽到 (0,0)，导致每行/列末端错位。
   * 这里对边界做极小内缩，保证始终落在网格内。
   */
  const eps = 1e-6
  const clampX = (value: number): number => Math.min(bounds.x + bounds.width - eps, Math.max(bounds.x, value))
  const clampY = (value: number): number => Math.min(bounds.y + bounds.height - eps, Math.max(bounds.y, value))
  const warpPointLocal = (point: LocalWarpPoint): LocalWarpPoint =>
    warpPoint({ x: clampX(point.x), y: clampY(point.y) }, definition)

  context.save()
  context.imageSmoothingEnabled = true


  for (let row = 0; row < rows - 1; row += 1) {
    for (let column = 0; column < columns - 1; column += 1) {
      // 单元在**源空间**的四个角。
      const x0 = bounds.x + (column / (columns - 1)) * bounds.width
      const x1 = bounds.x + ((column + 1) / (columns - 1)) * bounds.width
      const y0 = bounds.y + (row / (rows - 1)) * bounds.height
      const y1 = bounds.y + ((row + 1) / (rows - 1)) * bounds.height

      for (let sy = 0; sy < steps; sy += 1) {
        for (let sx = 0; sx < steps; sx += 1) {
          // 子块在源空间的四角（含右/下边界，用 (steps) 而非 (steps-1)）。
          const fx0 = sx / steps
          const fx1 = (sx + 1) / steps
          const fy0 = sy / steps
          const fy1 = (sy + 1) / steps
          const lerpX = (t: number): number => x0 + (x1 - x0) * t
          const lerpY = (t: number): number => y0 + (y1 - y0) * t

          const s00 = { x: lerpX(fx0), y: lerpY(fy0) }
          const s10 = { x: lerpX(fx1), y: lerpY(fy0) }
          const s01 = { x: lerpX(fx0), y: lerpY(fy1) }
          const s11 = { x: lerpX(fx1), y: lerpY(fy1) }

          // 映射到目标（图层局部）后转屏幕。
          const d00 = toScreen(warpPointLocal(s00))
          const d10 = toScreen(warpPointLocal(s10))
          const d01 = toScreen(warpPointLocal(s01))
          const d11 = toScreen(warpPointLocal(s11))

          drawQuadTriangle(context, image, d00, d10, d11, imageOf(s00), imageOf(s10), imageOf(s11), dpr)
          drawQuadTriangle(context, image, d00, d11, d01, imageOf(s00), imageOf(s11), imageOf(s01), dpr)
        }
      }
    }
  }
  context.restore()
}

/** 用一个三角形把源图的对应区域贴到目标三角形。 */
function drawQuadTriangle(
  context: CanvasRenderingContext2D,
  image: CanvasImageSource & { width: number; height: number },
  d0: LocalWarpPoint,
  d1: LocalWarpPoint,
  d2: LocalWarpPoint,
  a0: LocalWarpPoint,
  a1: LocalWarpPoint,
  a2: LocalWarpPoint,
  dpr: number,
): void {
  context.save()
  // **必须**先重置为"仅 DPR 缩放"的基准变换：
  // 上一次迭代的 setTransform 仍留在上下文里，若不重置，
  // 下面按 CSS px 构造的裁剪路径会被那套仿射矩阵再次变换，导致大部分三角形被裁掉。
  context.setTransform(dpr, 0, 0, dpr, 0, 0)
  context.beginPath()
  context.moveTo(d0.x, d0.y)
  context.lineTo(d1.x, d1.y)
  context.lineTo(d2.x, d2.y)
  context.closePath()
  context.clip()

  // 源三角形 → 目标三角形的仿射。
  //
  // `a0/a1/a2` 是**图像像素坐标**，且随单元变化（第 2 个单元的 a0 可能是 (3504, 2336)）。
  // 仿射矩阵是把「源三角形」映射到「目标三角形」，因此绘制时必须让**源三角形的 a0
  // 落在原点**：用 `drawImage(image, a0.x, a0.y, w, h, 0, 0, w, h)` 把 (a0..a1/a2) 这段
  // 抠成新的原点矩形（即 9 参数形式），否则整图会被画在 (0,0) 而不是 a0 处，
  // 导致除第一个单元外的三角形成片错位/出界——这正是"只画出左上 1/4"的原因。
  const denom = (a1.x - a0.x) * (a2.y - a0.y) - (a2.x - a0.x) * (a1.y - a0.y)
  if (Math.abs(denom) < 1e-9) {
    context.restore()
    return
  }
  const m11 = ((d1.x - d0.x) * (a2.y - a0.y) - (d2.x - d0.x) * (a1.y - a0.y)) / denom
  const m12 = ((d1.y - d0.y) * (a2.y - a0.y) - (d2.y - d0.y) * (a1.y - a0.y)) / denom
  const m21 = ((d2.x - d0.x) * (a1.x - a0.x) - (d1.x - d0.x) * (a2.x - a0.x)) / denom
  const m22 = ((d2.y - d0.y) * (a1.x - a0.x) - (d1.y - d0.y) * (a2.x - a0.x)) / denom
  const dx = d0.x - m11 * a0.x - m21 * a0.y
  const dy = d0.y - m12 * a0.x - m22 * a0.y

  // 乘上 dpr：setTransform 会覆盖调用方的 DPR 缩放，必须在这里补回来。
  //
  // **只绘制源三角形的包围盒**：整图 `drawImage(image, 0, 0)` 会把整张图塞进
  // 这个三角形区域（看起来正确），但配合 clip 后，后画的三角形会覆盖先画的，
  // 且大图整绘的开销是包围盒的数倍。改用 9 参数形式只上传需要的源区域。
  const minX = Math.max(0, Math.floor(Math.min(a0.x, a1.x, a2.x)))
  const minY = Math.max(0, Math.floor(Math.min(a0.y, a1.y, a2.y)))
  const maxX = Math.min(image.width, Math.ceil(Math.max(a0.x, a1.x, a2.x)))
  const maxY = Math.min(image.height, Math.ceil(Math.max(a0.y, a1.y, a2.y)))
  const sourceWidth = maxX - minX
  const sourceHeight = maxY - minY
  if (sourceWidth <= 0 || sourceHeight <= 0) {
    context.restore()
    return
  }
  context.setTransform(m11 * dpr, m12 * dpr, m21 * dpr, m22 * dpr, dx * dpr, dy * dpr)
  context.drawImage(
    image,
    minX, minY, sourceWidth, sourceHeight,
    minX, minY, sourceWidth, sourceHeight,
  )
  context.restore()
}