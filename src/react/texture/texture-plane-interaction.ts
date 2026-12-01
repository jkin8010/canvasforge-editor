/**
 * 平面模式（`plane` 投影）的**直接操作**几何。
 *
 * ## 为什么需要它
 *
 * 平面模式原本只能填三个数值（偏移/缩放/旋转），拖动没有任何反馈——
 * 用户看到纹理却无法直接调整位置，只能猜数字。
 *
 * ## 交互语义（与常见图像编辑器一致）
 *
 * - **拖内部** → 平移（改 `offset`）
 * - **拖四角** → 以对角为锚点等比缩放（改 `scale`）
 * - **拖顶部旋转柄** → 旋转（改 `rotation`，单位：度）
 *
 * 三者都作用于**图层局部坐标**（与 Rust 合成一致），由调用方负责与文档坐标互转。
 */

import type { LocalWarpPoint, TexturePlaneTransform } from '../../core/index.js'

/**
 * 角度（度）→ 弧度。
 *
 * 草稿与 UI 中的 `rotation` 都是**度**；直接传给 `Math.cos` 会把 90° 当作 90 弧度。
 * 所有几何换算必须经由这个函数，避免各处各自换算。
 */
function toRadians(degrees: number): number {
  return (degrees * Math.PI) / 180
}

/** 平面在图层局部空间的四个角（与 `planeToQuad` 同一公式，便于共用）。 */
export function planeCorners(plane: TexturePlaneTransform, textureWidth: number, textureHeight: number): {
  readonly topLeft: LocalWarpPoint
  readonly topRight: LocalWarpPoint
  readonly bottomRight: LocalWarpPoint
  readonly bottomLeft: LocalWarpPoint
} {
  const sx = textureWidth * plane.scale.x
  const sy = textureHeight * plane.scale.y
  const cos = Math.cos(toRadians(plane.rotation))
  const sin = Math.sin(toRadians(plane.rotation))
  // **绕中心旋转**，与 `planeToQuad`、`createPlaneMatrix` 完全一致。
  // 早先这里绕左上角（rotate(0,0) 恒为固定点），而纹理按中心旋转，
  // 于是外框与纹理出现固定偏置——绿色旋转柄也就看起来"偏在一边"。
  const cx = sx / 2
  const cy = sy / 2
  const rotate = (x: number, y: number): LocalWarpPoint => {
    const dx = x - cx
    const dy = y - cy
    return {
      x: plane.offset.x + cx + dx * cos - dy * sin,
      y: plane.offset.y + cy + dx * sin + dy * cos,
    }
  }
  return {
    topLeft: rotate(0, 0),
    topRight: rotate(sx, 0),
    bottomRight: rotate(sx, sy),
    bottomLeft: rotate(0, sy),
  }
}

/** 旋转柄相对顶边中点的位置（图层局部坐标）。 */
export function planeRotationHandle(
  plane: TexturePlaneTransform,
  textureWidth: number,
  textureHeight: number,
  offsetPixels = 24,
): LocalWarpPoint {
  const corners = planeCorners(plane, textureWidth, textureHeight)
  const midX = (corners.topLeft.x + corners.topRight.x) / 2
  const midY = (corners.topLeft.y + corners.topRight.y) / 2
  // 沿"顶边法线"向外偏移；旋转角已知，直接构造单位法线。
  const cos = Math.cos(toRadians(plane.rotation))
  const sin = Math.sin(toRadians(plane.rotation))
  return { x: midX + sin * offsetPixels, y: midY - cos * offsetPixels }
}

/** 把旋转角归一化到 (-180, 180]，避免数值无限增大。 */
export function normalizeRotation(degrees: number): number {
  let value = degrees % 360
  if (value > 180) value -= 360
  if (value <= -180) value += 360
  return value
}

/**
 * 平移：把整个平面移动一个局部空间位移。
 *
 * 直接加到 `offset` 上；`scale`/`rotation` 不变，因此纹理形状保持。
 */
export function translatePlane(plane: TexturePlaneTransform, delta: LocalWarpPoint): TexturePlaneTransform {
  return { ...plane, offset: { x: plane.offset.x + delta.x, y: plane.offset.y + delta.y } }
}

/**
 * 缩放：拖某个角时，保持**对角**不动。
 *
 * 推导：对角在局部空间的固定点 → 用对角到拖动点的向量重新求 scale。
 * 只改 `scale`，不动 `offset`/`rotation`。
 */
export function scalePlaneFromCorner(input: {
  readonly plane: TexturePlaneTransform
  readonly textureSize: { readonly width: number; readonly height: number }
  readonly corner: 'topLeft' | 'topRight' | 'bottomRight' | 'bottomLeft'
  /** 拖动后该角在图层局部空间的目标位置。 */
  readonly pointer: LocalWarpPoint
}): TexturePlaneTransform {
  const { plane, textureSize, corner, pointer } = input
  if (!(textureSize.width > 0) || !(textureSize.height > 0)) return plane

  // 对角是锚点，保持不动。
  const anchorCorner = corner === 'topLeft' ? 'bottomRight'
    : corner === 'topRight' ? 'bottomLeft'
      : corner === 'bottomRight' ? 'topLeft'
        : 'topRight'
  const before = planeCorners(plane, textureSize.width, textureSize.height)
  const anchor = before[anchorCorner]

  // 指针相对锚点的位移（去掉旋转）。
  const cos = Math.cos(-plane.rotation)
  const sin = Math.sin(-plane.rotation)
  const dx = pointer.x - anchor.x
  const dy = pointer.y - anchor.y
  const localX = dx * cos - dy * sin
  const localY = dx * sin + dy * cos

  const minimum = 1e-4
  // 指针在新平面里位于拖动角：宽度 = |localX|，高度 = |localY|。
  const width = Math.max(minimum, Math.abs(localX))
  const height = Math.max(minimum, Math.abs(localY))
  const nextScale = {
    x: Math.max(minimum, width / textureSize.width),
    y: Math.max(minimum, height / textureSize.height),
  }

  // 计算新 offset：让锚点仍落在原位置。
  // 未旋转空间里，锚点相对左上角的坐标为 (anchorUnitX * width, anchorUnitY * height)，
  // 其中单位坐标由锚点决定。
  const anchorUnitX = anchorCorner === 'topLeft' || anchorCorner === 'bottomLeft' ? 0 : 1
  const anchorUnitY = anchorCorner === 'topLeft' || anchorCorner === 'topRight' ? 0 : 1
  const anchorLocalX = anchorUnitX * width
  const anchorLocalY = anchorUnitY * height
  const cosR = Math.cos(toRadians(plane.rotation))
  const sinR = Math.sin(toRadians(plane.rotation))
  const nextOffset = {
    x: anchor.x - (anchorLocalX * cosR - anchorLocalY * sinR),
    y: anchor.y - (anchorLocalX * sinR + anchorLocalY * cosR),
  }

  return { ...plane, scale: nextScale, offset: nextOffset }
}

/** 旋转：拖旋转柄时，以平面中心为轴。 */
export function rotatePlaneToPointer(input: {
  readonly plane: TexturePlaneTransform
  readonly textureSize: { readonly width: number; readonly height: number }
  readonly pointer: LocalWarpPoint
}): TexturePlaneTransform {
  const { plane, textureSize, pointer } = input
  const cx = plane.offset.x
    + (textureSize.width * plane.scale.x) / 2
  const cy = plane.offset.y
    + (textureSize.height * plane.scale.y) / 2
  if (Math.abs(pointer.x - cx) < 1e-6 && Math.abs(pointer.y - cy) < 1e-6) return plane
  // 旋转柄在顶边中点上方，故角度从 -90° 起算。
  const radians = Math.atan2(pointer.y - cy, pointer.x - cx)
  return { ...plane, rotation: normalizeRotation((radians * 180) / Math.PI + 90) }
}