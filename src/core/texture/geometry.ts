/**
 * 贴图几何（TEX-01）：纹理坐标 → 目标空间的映射。
 *
 * 全部是**纯函数**，不含渲染、不做 I/O。Canvas 预览与最终的 Processor 合成必须共用
 * 这里的映射，否则"预览所见"与"确认所得"会不一致（与 Local Warp 同一纪律）。
 *
 * 两种模式：
 * - `plane`：平移 + 缩放 + 旋转（仿射），闭式解，性能最好；
 * - `quad`：四角透视，用**单应矩阵**（3×3，8 自由度）把单位方形映射到四边形。
 *   这里的实现是标准的"单位方形 → 四边形"闭式解，避免解线性方程组。
 */

import type { LocalWarpPoint } from '../warp/types.js'
import type {
  TextureDraftDefinition,
  TextureErrorCode,
  TextureQuad,
  TextureValidationError,
  TextureValidationResult,
} from './types.js'
import {
  TEXTURE_BLEND_MODES,
  TEXTURE_MESH_MAX_COLUMNS,
  TEXTURE_MESH_MAX_ROWS,
  TEXTURE_MESH_MIN_COLUMNS,
  TEXTURE_MESH_MIN_ROWS,
  TEXTURE_PROJECTION_MODES,
  type TextureMeshTransform,
} from './types.js'

const EPSILON = 1e-9

/** 2D 仿射/单应结果：把归一化纹理坐标 (u, v) ∈ [0,1]² 映射到目标空间。 */
export interface TextureMatrix {
  /** 行主序 3×3；`[a, b, c, d, e, f, g, h, i]`。 */
  readonly m: readonly number[]
}

/**
 * 平面贴图：构造把单位方形映射到目标矩形的仿射矩阵。
 *
 * 纹理坐标 (u,v) 先按纹理尺寸缩放到目标像素尺度（`scale`），旋转 `rotation`，
 * 再平移到 `offset`。u/v = 0 对应目标空间里纹理的左上角。
 */
export function createPlaneMatrix(definition: TextureDraftDefinition): TextureMatrix | undefined {
  const plane = definition.plane
  if (!plane) return undefined
  const { textureSize } = definition
  // `rotation` 的单位是度；必须换算成弧度（直接传给 Math.cos 会把 90° 当 90 弧度）。
  const radians = (plane.rotation * Math.PI) / 180
  const cos = Math.cos(radians)
  const sin = Math.sin(radians)
  // 纹理像素尺寸 × scale ⇒ 目标空间尺寸。
  const sx = textureSize.width * plane.scale.x
  const sy = textureSize.height * plane.scale.y
  // 绕纹理中心旋转：先把中心移到原点，旋转后再移回并加上 offset。
  const cx = sx / 2
  const cy = sy / 2
  const a = cos * sx
  const b = -sin * sy
  const d = sin * sx
  const e = cos * sy
  const c = plane.offset.x + cx - (cos * cx - sin * cy)
  const f = plane.offset.y + cy - (sin * cx + cos * cy)
  return { m: [a, b, c, d, e, f, 0, 0, 1] }
}

/**
 * 四角透视：构造把单位方形映射到四边形的单应矩阵。
 *
 * 采用标准的单位方形 → 四边形闭式解（Heckbert）：
 * 先取投影变换矩阵 P，再对四角求 dx/dy 修正，得到 H = T · P。
 * 四边形退化（面积过小）或非凸时返回 `undefined`，由调用方报错。
 */
export function createQuadMatrix(quad: TextureQuad): TextureMatrix | undefined {
  const p0 = quad.topLeft
  const p1 = quad.topRight
  const p2 = quad.bottomRight
  const p3 = quad.bottomLeft

  const dx1 = p1.x - p2.x
  const dx2 = p3.x - p2.x
  const dx3 = p0.x - p1.x + p2.x - p3.x
  const dy1 = p1.y - p2.y
  const dy2 = p3.y - p2.y
  const dy3 = p0.y - p1.y + p2.y - p3.y

  // 仿射情形（第四点由其余三点确定）：dx3 ≈ dy3 ≈ 0。
  if (Math.abs(dx3) < EPSILON && Math.abs(dy3) < EPSILON) {
    return { m: [p1.x - p0.x, p3.x - p0.x, p0.x, p1.y - p0.y, p3.y - p0.y, p0.y, 0, 0, 1] }
  }

  const denominator = dx1 * dy2 - dx2 * dy1
  if (Math.abs(denominator) < EPSILON) return undefined
  const g = (dx3 * dy2 - dx2 * dy3) / denominator
  const h = (dx1 * dy3 - dx3 * dy1) / denominator

  // (a, b, c) / (d, e, f) / (g, h, 1)
  return {
    m: [
      p1.x - p0.x + g * p1.x, p3.x - p0.x + h * p3.x, p0.x,
      p1.y - p0.y + g * p1.y, p3.y - p0.y + h * p3.y, p0.y,
      g, h, 1,
    ],
  }
}

/** 对归一化纹理坐标 (u,v) 应用矩阵（含透视除法）。 */
export function applyTextureMatrix(matrix: TextureMatrix, u: number, v: number): LocalWarpPoint | undefined {
  const [a, b, c, d, e, f, g, h, i] = matrix.m as unknown as [
    number, number, number, number, number, number, number, number, number,
  ]
  const w = g * u + h * v + i
  // 齐次坐标退化（w≈0）意味着该点在投影的"无穷远线"上，无法映射。
  if (Math.abs(w) < EPSILON) return undefined
  return { x: (a * u + b * v + c) / w, y: (d * u + e * v + f) / w }
}

/**
 * 按定义选模式构造**单一单应矩阵**。
 *
 * `mesh` 没有对应矩阵：网格逐单元双线性映射，无法用单个 3×3 单应表达。
 * 网格预览请用 `sampleTextureMesh`，不要在这里伪造一个近似矩阵。
 */
export function createTextureMatrix(definition: TextureDraftDefinition): TextureMatrix | undefined {
  if (definition.projection === 'plane') return createPlaneMatrix(definition)
  if (definition.projection === 'quad') return definition.quad ? createQuadMatrix(definition.quad) : undefined
  return undefined
}

/**
 * 网格贴图的逆映射：目标空间点 → 归一化纹理坐标 `(u, v)`。
 *
 * 与 Rust 侧 `MeshInverse::to_texture` 同一算法（逐单元解双线性），
 * 保证预览与最终合成落在同一几何上。未命中任何单元返回 `undefined`。
 */
export function sampleTextureMesh(
  mesh: TextureMeshTransform,
  x: number,
  y: number,
): { readonly u: number; readonly v: number } | undefined {
  const { columns, rows, points } = mesh
  if (columns < 2 || rows < 2 || points.length !== columns * rows) return undefined
  const cellsX = columns - 1
  const cellsY = rows - 1
  const tolerance = 1e-6

  for (let row = 0; row < cellsY; row += 1) {
    for (let column = 0; column < cellsX; column += 1) {
      const p00 = points[row * columns + column]!
      const p10 = points[row * columns + column + 1]!
      const p01 = points[(row + 1) * columns + column]!
      const p11 = points[(row + 1) * columns + column + 1]!
      const solved = solveBilinearCell(p00, p10, p01, p11, x, y)
      if (!solved) continue
      const { s, t } = solved
      if (s < -tolerance || s > 1 + tolerance || t < -tolerance || t > 1 + tolerance) continue
      return {
        u: (column + Math.min(1, Math.max(0, s))) / cellsX,
        v: (row + Math.min(1, Math.max(0, t))) / cellsY,
      }
    }
  }
  return undefined
}

/** 单元内双线性逆解（与 Rust `solve_bilinear` 一致：解一元二次方程，不用牛顿迭代）。 */
function solveBilinearCell(
  p00: LocalWarpPoint,
  p10: LocalWarpPoint,
  p01: LocalWarpPoint,
  p11: LocalWarpPoint,
  x: number,
  y: number,
): { s: number; t: number } | undefined {
  const bx = p10.x - p00.x
  const by = p10.y - p00.y
  const cx = p01.x - p00.x
  const cy = p01.y - p00.y
  const dx = p00.x - p10.x - p01.x + p11.x
  const dy = p00.y - p10.y - p01.y + p11.y
  const ex = x - p00.x
  const ey = y - p00.y
  const cross = (ax: number, ay: number, bx2: number, by2: number): number => ax * by2 - ay * bx2

  const c0 = cross(ex, ey, bx, by)
  const c1 = cross(ex, ey, dx, dy) - cross(cx, cy, bx, by)
  const c2 = -cross(cx, cy, dx, dy)

  const candidates: number[] = []
  if (Math.abs(c2) < 1e-12) {
    if (Math.abs(c1) > 1e-12) candidates.push(-c0 / c1)
  } else {
    const disc = c1 * c1 - 4 * c2 * c0
    if (disc >= 0) {
      const root = Math.sqrt(disc)
      candidates.push((-c1 + root) / (2 * c2), (-c1 - root) / (2 * c2))
    }
  }

  let best: { s: number; t: number; residual: number } | undefined
  for (const t of candidates) {
    if (!Number.isFinite(t)) continue
    const denomX = bx + dx * t
    const denomY = by + dy * t
    let s: number
    if (Math.abs(denomX) >= Math.abs(denomY)) {
      if (Math.abs(denomX) < 1e-12) continue
      s = (ex - cx * t) / denomX
    } else {
      if (Math.abs(denomY) < 1e-12) continue
      s = (ey - cy * t) / denomY
    }
    if (!Number.isFinite(s)) continue
    const px = p00.x + bx * s + cx * t + dx * s * t
    const py = p00.y + by * s + cy * t + dy * s * t
    const residual = Math.hypot(px - x, py - y)
    if (residual > 1) continue
    if (!best || residual < best.residual) best = { s, t, residual }
  }
  return best ? { s: best.s, t: best.t } : undefined
}

/** 四边形有向面积（正 = 顺时针/屏幕坐标 y 向下时的一致朝向）。 */
export function quadSignedArea(quad: TextureQuad): number {
  const points = [quad.topLeft, quad.topRight, quad.bottomRight, quad.bottomLeft]
  let sum = 0
  for (let index = 0; index < 4; index += 1) {
    const current = points[index]!
    const next = points[(index + 1) % 4]!
    sum += current.x * next.y - next.x * current.y
  }
  return sum / 2
}

/** 判断四边形是否自交（蝴蝶形），自交时透视映射会翻转，必须拒绝。 */
export function isQuadSelfIntersecting(quad: TextureQuad): boolean {
  const points = [quad.topLeft, quad.topRight, quad.bottomRight, quad.bottomLeft]
  // 依次检查两组对边是否相交。
  const seg = (p: LocalWarpPoint, q: LocalWarpPoint, r: LocalWarpPoint, s: LocalWarpPoint): boolean => {
    const cross = (o: LocalWarpPoint, a: LocalWarpPoint, b: LocalWarpPoint): number =>
      (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x)
    const d1 = cross(r, s, p)
    const d2 = cross(r, s, q)
    const d3 = cross(p, q, r)
    const d4 = cross(p, q, s)
    return ((d1 > 0) !== (d2 > 0)) && ((d3 > 0) !== (d4 > 0))
  }
  return seg(points[0]!, points[1]!, points[2]!, points[3]!)
    || seg(points[1]!, points[2]!, points[3]!, points[0]!)
}

/**
 * 完整的贴图定义校验（fail closed）。
 *
 * 返回**全部**错误而不是第一个，方便 UI 一次列出所有问题。
 */
export function validateTextureDefinition(definition: TextureDraftDefinition): TextureValidationResult {
  const errors: TextureValidationError[] = []
  const push = (code: TextureErrorCode, path: string, message: string): void => {
    errors.push({ code, path, message })
  }

  if (!definition.layerId) push('missing-layer', 'layerId', '贴图必须绑定一个目标图层。')
  if (!definition.sourceAssetId) push('missing-source-asset', 'sourceAssetId', '缺少主体源资产。')
  if (!definition.textureAssetId) push('missing-texture-asset', 'textureAssetId', '缺少纹理资产。')

  const { width, height } = definition.textureSize
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    push('invalid-texture-size', 'textureSize', '纹理尺寸必须是正有限数。')
  }

  const bounds = definition.bounds
  if (!Number.isFinite(bounds.width) || !Number.isFinite(bounds.height) || bounds.width <= 0 || bounds.height <= 0) {
    push('invalid-bounds', 'bounds', '目标区域必须是非零矩形。')
  }

  if (!Number.isFinite(definition.opacity) || definition.opacity < 0 || definition.opacity > 1) {
    push('invalid-opacity', 'opacity', '不透明度必须在 0–1 之间。')
  }

  if (!TEXTURE_BLEND_MODES.includes(definition.blendMode)) {
    push('invalid-blend-mode', 'blendMode', '不支持的混合模式。')
  }

  if (!Number.isSafeInteger(definition.baseRevision === '' ? Number.NaN : Number(definition.baseRevision))) {
    push('invalid-revision', 'baseRevision', 'baseRevision 必须是安全整数。')
  }

  if (!TEXTURE_PROJECTION_MODES.includes(definition.projection)) {
    push('invalid-projection', 'projection', '不支持的投影模式。')
  }

  if (definition.projection === 'plane') {
    if (!definition.plane) {
      push('missing-plane', 'plane', '平面贴图缺少平面参数。')
    } else {
      if (!Number.isFinite(definition.plane.rotation)) {
        push('invalid-rotation', 'plane.rotation', '旋转角必须是有限数。')
      }
      if (!Number.isFinite(definition.plane.scale.x) || !Number.isFinite(definition.plane.scale.y)) {
        push('invalid-scale', 'plane.scale', '缩放必须是有限数。')
      }
    }
  }

  if (definition.projection === 'quad') {
    if (!definition.quad) {
      push('missing-quad', 'quad', '四角透视缺少四角坐标。')
    } else {
      const points = [definition.quad.topLeft, definition.quad.topRight, definition.quad.bottomRight, definition.quad.bottomLeft]
      const allFinite = points.every((point) => Number.isFinite(point.x) && Number.isFinite(point.y))
      if (!allFinite) {
        push('invalid-bounds', 'quad', '四角坐标必须是有限数。')
      } else {
        if (Math.abs(quadSignedArea(definition.quad)) < 1) {
          push('degenerate-quad', 'quad', '四边形面积过小，无法做透视映射。')
        }
        if (isQuadSelfIntersecting(definition.quad)) {
          push('non-convex-quad', 'quad', '四边形自交，透视映射会产生翻转。')
        }
        if (!createQuadMatrix(definition.quad)) {
          push('degenerate-quad', 'quad', '四边形退化，无法构造单应矩阵。')
        }
      }
    }
  }

  if (definition.projection === 'mesh') {
    const mesh = definition.mesh
    if (!mesh) {
      push('missing-mesh', 'mesh', '网格贴图缺少网格数据。')
    } else if (!Number.isSafeInteger(mesh.columns) || !Number.isSafeInteger(mesh.rows)
      || mesh.columns < TEXTURE_MESH_MIN_COLUMNS || mesh.rows < TEXTURE_MESH_MIN_ROWS
      || mesh.columns > TEXTURE_MESH_MAX_COLUMNS || mesh.rows > TEXTURE_MESH_MAX_ROWS) {
      push('invalid-grid', 'mesh', `网格行列必须在 ${TEXTURE_MESH_MIN_COLUMNS}–${TEXTURE_MESH_MAX_COLUMNS} 之间。`)
    } else if (mesh.points.length !== mesh.columns * mesh.rows) {
      // 顶点数不符会让采样越界或静默缺角，必须在这里拒绝。
      push('invalid-grid', 'mesh.points', '网格顶点数与行列声明不一致。')
    } else if (!mesh.points.every((point) => Number.isFinite(point.x) && Number.isFinite(point.y))) {
      push('invalid-bounds', 'mesh.points', '网格顶点坐标必须是有限数。')
    } else if (meshArea(mesh) < 1) {
      push('degenerate-mesh', 'mesh', '网格面积过小，无法采样。')
    }
  }

  return { ok: errors.length === 0, errors }
}

/** 网格四边形的有向面积之和（绝对值），用于判退化。 */
export function meshArea(mesh: TextureMeshTransform): number {
  let total = 0
  for (let row = 0; row < mesh.rows - 1; row += 1) {
    for (let column = 0; column < mesh.columns - 1; column += 1) {
      const a = mesh.points[row * mesh.columns + column]!
      const b = mesh.points[row * mesh.columns + column + 1]!
      const c = mesh.points[(row + 1) * mesh.columns + column + 1]!
      const d = mesh.points[(row + 1) * mesh.columns + column]!
      total += Math.abs((a.x * b.y - b.x * a.y) + (b.x * c.y - c.x * b.y)
        + (c.x * d.y - d.x * c.y) + (d.x * a.y - a.x * d.y)) / 2
    }
  }
  return total
}

/** 便捷谓词。 */
export function isValidTextureDefinition(definition: TextureDraftDefinition): boolean {
  return validateTextureDefinition(definition).ok
}