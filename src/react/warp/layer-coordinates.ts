/**
 * 图层局部坐标 → 文档坐标（WARP-02 坐标一致性）。
 *
 * ## 为什么需要它
 *
 * 局部网格变形的网格坐标是**源资产像素**（图层局部空间），而画布叠层按**文档坐标**绘制。
 * 若直接把局部坐标当文档坐标用，网格会画在文档原点，与图层实际位置（可能偏移、旋转、缩放）
 * 完全错位 —— 像素预览一加就会明显看出来。
 *
 * ## 变换语义
 *
 * 与 `src/core/document/layer-tree.ts` 的 `layerBounds` 一致：
 * `transform.x/y` 是**pivot 在文档中的位置**，点先相对 pivot 偏移、再旋转、缩放，
 * 最后平移到 `transform.x/y`。旋转单位是**度**。
 */

import type { EditorDocument, LocalWarpPoint } from '../../core/index.js'

/** 极简的图层变换输入（只取渲染需要的字段）。 */
export interface LayerTransformInput {
  readonly transform: {
    readonly x: number
    readonly y: number
    readonly scaleX: number
    readonly scaleY: number
    readonly rotation: number
    readonly skewX?: number
    readonly skewY?: number
    readonly flipX?: boolean
    readonly flipY?: boolean
    readonly pivot?: { readonly x: number; readonly y: number }
  }
  readonly size: { readonly width: number; readonly height: number }
}

/**
 * 构造"图层局部坐标 → 文档坐标"的映射函数。
 *
 * 局部坐标原点在图层左上角（与源资产像素一致）；`pivot` 是归一化值（0–1），
 * 缺省 `{0.5, 0.5}` 表示绕中心变换。
 */
export function createLayerToDocument(layer: LayerTransformInput): (point: LocalWarpPoint) => LocalWarpPoint {
  const { transform, size } = layer
  const pivotX = transform.pivot?.x ?? 0.5
  const pivotY = transform.pivot?.y ?? 0.5
  const angle = (transform.rotation * Math.PI) / 180
  const cos = Math.cos(angle)
  const sin = Math.sin(angle)
  const scaleX = (transform.flipX ? -1 : 1) * transform.scaleX
  const scaleY = (transform.flipY ? -1 : 1) * transform.scaleY

  // ## 关键：transform.x/y 是**图层左上角**在文档中的位置
  //
  // 引擎侧 `object.x = transform.x`（Leafer 的 x/y 即左上角），`pivot` 只决定
  // 旋转/缩放绕哪个点进行，**不改变左上角的落点**。
  // 早先版本按"pivot 在中心"把偏移减掉，导致缩放 ≠ 1 的图层整体偏移数百像素
  // （7008 × 0.13 × 0.5 ≈ 455px），这正是"网格与图片错位"的根因。
  //
  // 因此：局部(0,0) → (transform.x, transform.y)，缩放与旋转都在此之后应用。

  return (point: LocalWarpPoint): LocalWarpPoint => {
    // 相对 pivot 的偏移（用于旋转/缩放的轴心）。
    const pivotOffsetX = size.width * pivotX
    const pivotOffsetY = size.height * pivotY
    // 以 pivot 为原点做缩放与旋转。
    const localX = (point.x - pivotOffsetX) * scaleX
    const localY = (point.y - pivotOffsetY) * scaleY
    // 再平移回 pivot 在文档中的实际位置：
    // pivot 距左上角 (pivotOffset * scale)，而左上角就是 transform.x/y。
    return {
      x: transform.x + pivotOffsetX * scaleX + localX * cos - localY * sin,
      y: transform.y + pivotOffsetY * scaleY + localX * sin + localY * cos,
    }
  }
}

/**
 * 按图层 id 取映射；图层不存在或不是图像时返回恒等映射。
 *
 * 恒等映射是安全降级：位置可能不准，但不会抛错打断编辑。
 */
export function layerToDocumentFor(
  document: EditorDocument,
  layerId: string | undefined,
): (point: LocalWarpPoint) => LocalWarpPoint {
  const layer = layerId ? document.layers[layerId] : undefined
  if (!layer) return (point) => point
  return createLayerToDocument(layer as LayerTransformInput)
}

/**
 * 构造"文档坐标 → 图层局部坐标"的映射（`createLayerToDocument` 的逆）。
 *
 * 预览需要双向：正向画四边形，反向把屏幕点还原成图层坐标去查纹理。
 * 两者必须严格互逆，否则纹理与边框会错位。
 */
export function createDocumentToLayer(layer: LayerTransformInput): (point: LocalWarpPoint) => LocalWarpPoint {
  const forward = createLayerToDocument(layer)
  // 用三点求仿射逆（图层变换是刚体+缩放，直接解析求逆即可，避免数值迭代）。
  const origin = forward({ x: 0, y: 0 })
  const unitX = forward({ x: 1, y: 0 })
  const unitY = forward({ x: 0, y: 1 })
  const a = unitX.x - origin.x
  const b = unitY.x - origin.x
  const c = unitX.y - origin.y
  const d = unitY.y - origin.y
  const det = a * d - b * c
  if (Math.abs(det) < 1e-12) return (point) => point
  return (point: LocalWarpPoint): LocalWarpPoint => {
    const px = point.x - origin.x
    const py = point.y - origin.y
    return {
      x: (px * d - py * b) / det,
      y: (py * a - px * c) / det,
    }
  }
}

/** 按图层 id 取逆映射；图层不存在时返回恒等。 */
export function documentToLayerFor(
  document: EditorDocument,
  layerId: string | undefined,
): (point: LocalWarpPoint) => LocalWarpPoint {
  const layer = layerId ? document.layers[layerId] : undefined
  if (!layer) return (point) => point
  return createDocumentToLayer(layer as LayerTransformInput)
}
