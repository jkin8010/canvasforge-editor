/**
 * 贴图预览的 Canvas 绘制（TEX-01）。
 *
 * ## 用什么方式画透视
 *
 * Canvas 2D 只支持**仿射**变换，画不出真正的透视。四角透视的正确画法是：
 * 把目标四边形**切成若干小三角形**，每个三角形用仿射近似贴图。
 * 切得越细越接近真实透视，但开销越大。
 *
 * 这里采用 `N×N` 网格细分（默认 8），误差在视觉上已不可见，且是**预览**用途——
 * 最终像素由 Rust 的逆映射精确计算，预览只需要"看起来对"。
 *
 * 为什么不直接用 Rust：预览需要每帧跟随拖拽，往返 WASM + PNG 编解码太慢。
 */

import type { LocalWarpPoint } from '../../core/index.js'
import type { TextureMatrix } from '../../core/index.js'

/** 预览细分数（每边）。8 已足够让 400px 内的四边形看不出折线。 */
export const TEXTURE_PREVIEW_SUBDIVISIONS = 8

/**
 * 按单应矩阵把纹理绘制到目标四边形。
 *
 * 做法：把**目标区域**切成 `n×n` 小四边形，逐块取四个角的**逆映射**（用目标点反推纹理坐标），
 * 再用两次三角形仿射变换绘制。这样纹理坐标始终来自同一个单应矩阵，与 Rust 侧语义一致。
 */
export function drawTextureHomography(input: {
  readonly context: CanvasRenderingContext2D
  readonly image: CanvasImageSource & { width: number; height: number }
  /** 目标四边形四角（屏幕或画布坐标，顺序：左上→右上→右下→左下）。 */
  readonly corners: readonly [LocalWarpPoint, LocalWarpPoint, LocalWarpPoint, LocalWarpPoint]
  /** 逆映射：目标点 → 归一化纹理坐标 [0,1]。由调用方用与 Rust 相同的矩阵构造。 */
  readonly inverse: (x: number, y: number) => LocalWarpPoint | undefined
  readonly opacity?: number
  readonly subdivisions?: number
  /**
   * 单应矩阵（单位方形 → 屏幕四边形）。
   *
   * 给出时细分点由它正投影得到，保证旋转/倾斜下纹理与外框严格贴合；
   * 缺省时退回双线性（仅对轴对齐矩形精确）。
   *
   * **坐标系**：矩阵产出的是图层空间坐标，而 `corners` 是屏幕坐标。
   * 因此必须同时提供 `projectToScreen` 把它转到屏幕；缺失时退回双线性。
   */
  readonly matrix?: TextureMatrix | null
  /** 图层空间 → 屏幕坐标（与 `corners` 同一坐标系）。 */
  readonly projectToScreen?: (point: LocalWarpPoint) => LocalWarpPoint
  /**
   * 设备像素比。`setTransform` 会覆盖调用方的 DPR 缩放，
   * 必须显式补偿，否则 Retina 屏上贴图会画错位置和尺寸。
   */
  readonly devicePixelRatio?: number
}): void {
  const { context, image, corners, inverse } = input
  const dpr = input.devicePixelRatio ?? 1
  const opacity = input.opacity ?? 1
  if (opacity <= 0) return
  const n = Math.max(1, Math.min(32, Math.floor(input.subdivisions ?? TEXTURE_PREVIEW_SUBDIVISIONS)))

  context.save()
  context.globalAlpha = Math.max(0, Math.min(1, opacity))

  // ## 细分的正确做法
  //
  // 曾在四边形参数空间用 `bilinear(u,v)` 取目标点，再反查纹理坐标。
  // 双线性插值**只在轴对齐矩形**上等价于透视变换；四边形一旦旋转或倾斜，
  // bilinear 给出的点与单应矩阵给出的点不同，纹理就会相对外框漂移
  // （表现为"外框转到一个位置、纹理转到另一个位置"）。
  //
  // 现在在**纹理空间**均匀取样 `(u,v)`，用单应矩阵正投影得到屏幕点：
  // 细分点始终贴合真实透视，任何旋转/倾斜都不会漂。
  const [topLeft, topRight, bottomRight, bottomLeft] = corners
  const bilinear = (u: number, v: number): LocalWarpPoint => ({
    x: (1 - u) * (1 - v) * topLeft.x + u * (1 - v) * topRight.x + u * v * bottomRight.x + (1 - u) * v * bottomLeft.x,
    y: (1 - u) * (1 - v) * topLeft.y + u * (1 - v) * topRight.y + u * v * bottomRight.y + (1 - u) * v * bottomLeft.y,
  })
  const matrix = input.matrix && input.projectToScreen ? input.matrix : null
  const projectToScreen = input.projectToScreen
  const project = matrix && projectToScreen
    ? (u: number, v: number): LocalWarpPoint => {
        const [a, b, c, d, e, f, g, h, i] = matrix.m as unknown as [
          number, number, number, number, number, number, number, number, number,
        ]
        const w = g * u + h * v + i
        if (Math.abs(w) < 1e-9) return bilinear(u, v)
        // 矩阵给出图层坐标，再映射到屏幕。
        return projectToScreen({ x: (a * u + b * v + c) / w, y: (d * u + e * v + f) / w })
      }
    : bilinear

  for (let row = 0; row < n; row += 1) {
    for (let column = 0; column < n; column += 1) {
      const u0 = column / n
      const u1 = (column + 1) / n
      const v0 = row / n
      const v1 = (row + 1) / n

      const p00 = project(u0, v0)
      const p10 = project(u1, v0)
      const p01 = project(u0, v1)
      const p11 = project(u1, v1)
      // 有矩阵时纹理由矩阵直接决定，纹理坐标取 (u,v)；否则按屏幕点反查。
      const t00 = matrix ? { x: u0, y: v0 } : inverse(p00.x, p00.y)
      const t10 = matrix ? { x: u1, y: v0 } : inverse(p10.x, p10.y)
      const t01 = matrix ? { x: u0, y: v1 } : inverse(p01.x, p01.y)
      const t11 = matrix ? { x: u1, y: v1 } : inverse(p11.x, p11.y)
      if (!t00 || !t10 || !t01 || !t11) continue

      drawTriangle(context, image, p00, p10, p11, t00, t10, t11, dpr)
      drawTriangle(context, image, p00, p11, p01, t00, t11, t01, dpr)
    }
  }
  context.restore()
}

/**
 * 用一个三角形把纹理区域贴到目标三角形。
 *
 * 标准做法：构造把"纹理三角形 → 单位三角形"的仿射后，再套一层单位三角形 → 目标三角形。
 */
function drawTriangle(
  context: CanvasRenderingContext2D,
  image: CanvasImageSource & { width: number; height: number },
  d0: LocalWarpPoint,
  d1: LocalWarpPoint,
  d2: LocalWarpPoint,
  s0: LocalWarpPoint,
  s1: LocalWarpPoint,
  s2: LocalWarpPoint,
  dpr: number,
): void {
  const width = image.width
  const height = image.height
  // 归一化纹理坐标 → 纹理像素坐标。
  const a0 = { x: s0.x * width, y: s0.y * height }
  const a1 = { x: s1.x * width, y: s1.y * height }
  const a2 = { x: s2.x * width, y: s2.y * height }

  context.save()
  // 重置到基准（仅 DPR）：上次迭代的 setTransform 仍在上下文里，
  // 不重置会让按 CSS px 构造的裁剪路径被旧仿射矩阵再次变换。
  context.setTransform(dpr, 0, 0, dpr, 0, 0)
  context.beginPath()
  context.moveTo(d0.x, d0.y)
  context.lineTo(d1.x, d1.y)
  context.lineTo(d2.x, d2.y)
  context.closePath()
  context.clip()

  // 由源三角形构造仿射（把纹理三角形映射到目标三角形）。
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

  context.setTransform(m11 * dpr, m12 * dpr, m21 * dpr, m22 * dpr, dx * dpr, dy * dpr)
  context.drawImage(image as CanvasImageSource, 0, 0)
  context.restore()
}

/**
 * 由单应矩阵构造**逆映射**函数（目标 → 归一化纹理坐标）。
 *
 * 矩阵本身是"单位方形 → 目标"，因此预览需要的是它的逆；调用方传入的应是**逆矩阵**。
 */
export function createInverseMapper(matrix: TextureMatrix): (x: number, y: number) => LocalWarpPoint | undefined {
  const [a, b, c, d, e, f, g, h, i] = matrix.m as unknown as [
    number, number, number, number, number, number, number, number, number,
  ]
  return (x: number, y: number): LocalWarpPoint | undefined => {
    const w = g * x + h * y + i
    if (Math.abs(w) < 1e-9) return undefined
    return { x: (a * x + b * y + c) / w, y: (d * x + e * y + f) / w }
  }
}

/** 3×3 求逆；退化时返回 `undefined`（调用方据此跳过预览而不是画错）。 */
export function invertMatrix3(matrix: TextureMatrix): TextureMatrix | undefined {
  const [a, b, c, d, e, f, g, h, i] = matrix.m as unknown as [
    number, number, number, number, number, number, number, number, number,
  ]
  const det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g)
  if (Math.abs(det) < 1e-12) return undefined
  return {
    m: [
      (e * i - f * h) / det, (c * h - b * i) / det, (b * f - c * e) / det,
      (f * g - d * i) / det, (a * i - c * g) / det, (c * d - a * f) / det,
      (d * h - e * g) / det, (b * g - a * h) / det, (a * e - b * d) / det,
    ],
  }
}
