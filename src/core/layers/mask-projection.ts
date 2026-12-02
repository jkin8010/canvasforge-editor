import type { EditorDocument, EditorLayer } from '../document/types.js'

/**
 * 组蒙版 → 叶层资产像素空间的**唯一投影数学**（FIX-MASK-GEOMETRY）。
 *
 * 约定（渲染器与采样器都只允许调用本模块，禁止各写一套）：
 * - 组栅格蒙版位于**组本地空间**：蒙版资产像素 `(mx, my)` 覆盖在组 `size` 的本地坐标上
 *   （`groupLocal = maskPixel / maskSize * groupSize`）；
 * - 叶层像素空间：图层自身尺寸 `layer.size`（图像/形状/文本的资产或投影尺寸与之一致时
 *   即"资产像素空间"；资产尺寸与图层尺寸不同是既有的 P3 近似，不在本卡扩大处理）；
 * - 文档空间：`layerLocalMatrix`（与 `composeDocumentImage` / Leafer 桥的图层变换完全一致，
 *   含 translate / scale / flip / rotation / skew；pivot 目前**不参与**，见 FIX-PIVOT-PARITY）。
 *
 * 因此投影矩阵对旋转/斜切也是**精确**的（纯仿射），渲染侧用 canvas `setTransform`
 * 与采样侧用同一矩阵求逆，两侧只在重采样（浏览器双线性 vs 采样最近邻）上不同。
 */
export interface Affine2D {
  readonly a: number
  readonly b: number
  readonly c: number
  readonly d: number
  readonly e: number
  readonly f: number
}

export interface PillowImage {
  readonly width: number
  readonly height: number
  readonly data: Uint8ClampedArray
}

/** x' = a·x + c·y + e；y' = b·x + d·y + f（与 canvas `setTransform` 参数顺序一致）。 */
export function applyAffine2D(matrix: Affine2D, x: number, y: number): { x: number; y: number } {
  return { x: matrix.a * x + matrix.c * y + matrix.e, y: matrix.b * x + matrix.d * y + matrix.f }
}

export function multiplyAffine2D(left: Affine2D, right: Affine2D): Affine2D {
  return {
    a: left.a * right.a + left.c * right.b,
    b: left.b * right.a + left.d * right.b,
    c: left.a * right.c + left.c * right.d,
    d: left.b * right.c + left.d * right.d,
    e: left.a * right.e + left.c * right.f + left.e,
    f: left.b * right.e + left.d * right.f + left.f,
  }
}

export function invertAffine2D(matrix: Affine2D): Affine2D {
  const determinant = matrix.a * matrix.d - matrix.b * matrix.c
  // 保留符号：把负的近似零行列式一律夹到 +1e-12 会翻转方向，得到巨大且反号的逆矩阵，
  // 下游会把每个像素都映射到蒙版外，静默变成全透明蒙版。
  const clamped = determinant < 0 ? -1e-12 : 1e-12
  const safe = Math.abs(determinant) < 1e-12 ? clamped : determinant
  return {
    a: matrix.d / safe,
    b: -matrix.b / safe,
    c: -matrix.c / safe,
    d: matrix.a / safe,
    e: (matrix.c * matrix.f - matrix.d * matrix.e) / safe,
    f: (matrix.b * matrix.e - matrix.a * matrix.f) / safe,
  }
}

function translation(x: number, y: number): Affine2D {
  return { a: 1, b: 0, c: 0, d: 1, e: x, f: y }
}

function scaling(sx: number, sy: number): Affine2D {
  return { a: sx, b: 0, c: 0, d: sy, e: 0, f: 0 }
}

function rotation(degrees: number): Affine2D {
  const radians = (degrees * Math.PI) / 180
  const cos = Math.cos(radians)
  const sin = Math.sin(radians)
  return { a: cos, b: sin, c: -sin, d: cos, e: 0, f: 0 }
}

function skewing(kx: number, ky: number): Affine2D {
  return { a: 1, b: Math.tan((ky * Math.PI) / 180), c: Math.tan((kx * Math.PI) / 180), d: 1, e: 0, f: 0 }
}

export const IDENTITY_AFFINE: Affine2D = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }

/**
 * 图层本地像素空间（`0..size`）→ **直接父层本地空间**（父层坐标仍按文档空间平移书写）。
 *
 * 与采样合成器 `selection-wand.ts` 的 `layerLocalMatrix`、Leafer 桥 `projectLayer` 的
 * `x = layer.transform.x - parentOrigin.x` 完全一致：**左上原点**（Leafer 实际语义；
 * 文档 `transform.pivot` 目前不参与，跨引擎 pivot 统一见 HANDOVER 后续卡），
 * 顺序 `T(x−parentOrigin) · R(rotation) · K(skew) · S(scale/flip)`，
 * `parentOrigin` 缺省为 (0,0)（文档根）。
 */
export function layerLocalMatrix(
  layer: EditorLayer,
  parentOrigin: { readonly x: number; readonly y: number } = { x: 0, y: 0 },
): Affine2D {
  const transform = layer.transform
  const scaleX = transform.flipX ? -Math.abs(transform.scaleX) : Math.abs(transform.scaleX)
  const scaleY = transform.flipY ? -Math.abs(transform.scaleY) : Math.abs(transform.scaleY)
  // FIX-PIVOT-PARITY：Leafer 的实际变换口径是**左上原点**
  // （`common` 只传 x/y/scale/rotation/skew，未传 origin；实测 `origin: 'center'`
  // 与 `origin: [pivot.x, pivot.y]` 都不改变结果）。因此这里与渲染器保持同一口径：
  //   doc = T(x - parentOrigin) · R(rotation) · K(skew) · S(scale/flip) · local
  // `transform.pivot` 被忽略（渲染器同样忽略）。
  // 引擎差异，另立卡统一；本函数的唯一职责是让”所见即采样“在 Leafer 下成立。
  return multiplyAffine2D(
    multiplyAffine2D(
      translation(transform.x - parentOrigin.x, transform.y - parentOrigin.y),
      multiplyAffine2D(rotation(transform.rotation), skewing(transform.skewX, transform.skewY)),
    ),
    scaling(scaleX, scaleY),
  )
}

/**
 * 图层本地像素空间 → **文档坐标**的完整变换链：沿 `parentId` 从根到该层累积
 * `layerLocalMatrix(layer, parentOrigin = 直接父层 transform.x/y)`。
 *
 * 与 `layerAncestry`（采样合成）和 Leafer 桥的逐级 parentOrigin 完全一致；这是所有
 * 投影/合成唯一的链式矩阵来源（禁止再各自沿 parentId 手写）。
 */
export function layerDocumentMatrix(document: EditorDocument, layerId: string): Affine2D {
  const chain: EditorLayer[] = []
  // 记的是**查找键**而不是 `layer.id`：外部补丁写出的文档可以让 id 与 layers 的键不一致，
  // 只按 id 去重会漏掉键级环，loop 照样无限增长。
  const seen = new Set<string>()
  let key: string | undefined = layerId
  while (key !== undefined) {
    // parentId 成环（外部补丁可以直接写出这种文档）会让这个 loop 无限增长：
    // 返回 identity 是「无有效变换」的保守取值，优先保证不挂死；矩阵本身无法承载
    // 「文档非法」这个信息，诊断交给 `tests/meta` 的文档校验与宿主自己的补丁校验。
    if (seen.has(key)) return IDENTITY_AFFINE
    seen.add(key)
    const current: EditorLayer | undefined = document.layers[key]
    // 悬空 parentId（父层已删）沿用旧语义：链到此为止，用已收集到的祖先矩阵。
    if (!current) break
    chain.unshift(current)
    key = current.parentId ?? undefined
  }
  let matrix = IDENTITY_AFFINE
  let parentOrigin = { x: 0, y: 0 }
  for (const layer of chain) {
    matrix = multiplyAffine2D(matrix, layerLocalMatrix(layer, parentOrigin))
    parentOrigin = { x: layer.transform.x, y: layer.transform.y }
  }
  return matrix
}

export interface MaskProjection {
  /** 叶层像素（0..leafWidth/leafHeight）→ 组蒙版资产像素。 */
  readonly leafToMask: Affine2D
  /** 组蒙版资产像素 → 叶层像素（渲染侧 canvas 变换用这个）。 */
  readonly maskToLeaf: Affine2D
  readonly leafWidth: number
  readonly leafHeight: number
  readonly maskWidth: number
  readonly maskHeight: number
}

export interface MaskProjectionInput {
  readonly document: EditorDocument
  /** 拥有蒙版的祖先 id（自身 mask 时 = 叶层自身）。 */
  readonly maskOwnerId: string
  readonly leafId: string
  readonly maskWidth: number
  readonly maskHeight: number
  readonly leafWidth: number
  readonly leafHeight: number
}

/**
 * 计算"组蒙版像素 ↔ 叶层像素"投影。
 *
 * 叶层像素 → 叶层本地（按 `layer.size / leafWidth` 缩放）→ 文档 → 组本地（对
 * `groupLocalToDocument` 求逆）→ 组蒙版像素（按 `maskSize / group.size` 缩放）。
 */
export function createLayerMaskProjection(input: MaskProjectionInput): MaskProjection {
  const { document, maskOwnerId, leafId, maskWidth, maskHeight, leafWidth, leafHeight } = input
  const maskOwner = document.layers[maskOwnerId]
  const leaf = document.layers[leafId]
  if (!maskOwner || !leaf) {
    return { leafToMask: IDENTITY_AFFINE, maskToLeaf: IDENTITY_AFFINE, leafWidth: Math.max(1, leafWidth), leafHeight: Math.max(1, leafHeight), maskWidth, maskHeight }
  }
  const maskScaleX = leaf.size.width / Math.max(1, leafWidth)
  const maskScaleY = leaf.size.height / Math.max(1, leafHeight)
  const groupScaleX = maskWidth / Math.max(1, maskOwner.size.width)
  const groupScaleY = maskHeight / Math.max(1, maskOwner.size.height)
  const leafPixelToDocument = multiplyAffine2D(layerDocumentMatrix(document, leafId), scaling(maskScaleX, maskScaleY))
  const documentToMaskPixel = multiplyAffine2D(
    scaling(groupScaleX, groupScaleY),
    invertAffine2D(layerDocumentMatrix(document, maskOwnerId)),
  )
  const leafToMask = multiplyAffine2D(documentToMaskPixel, leafPixelToDocument)
  const maskToLeaf = invertAffine2D(leafToMask)
  return { leafToMask, maskToLeaf, leafWidth: Math.max(1, leafWidth), leafHeight: Math.max(1, leafHeight), maskWidth, maskHeight }
}

/**
 * 把组蒙版像素重采样到叶层像素空间（最近邻，纯函数；渲染侧用 canvas 双线性并从同一矩阵）。
 * 返回的位图与 `maskImages[layerId]` 的口径一致：8-bit 非预乘 RGBA，越界采样保持全透明。
 */
export function projectMaskIntoLeafSpace(projection: MaskProjection, mask: PillowImage): PillowImage {
  const { leafWidth, leafHeight } = projection
  const data = new Uint8ClampedArray(leafWidth * leafHeight * 4)
  for (let y = 0; y < leafHeight; y += 1) {
    for (let x = 0; x < leafWidth; x += 1) {
      const point = applyAffine2D(projection.leafToMask, x + 0.5, y + 0.5)
      // FIX-MASK-CHAIN：越界（映射到蒙版范围外）必须保持**透明**，绝不能夹取边缘像素——
      // 边缘白会让被裁掉的区域被误判为可见。渲染侧画布范围外同样是透明。
      const mx = Math.floor(point.x)
      const my = Math.floor(point.y)
      if (mx < 0 || my < 0 || mx >= mask.width || my >= mask.height) continue
      const source = (my * mask.width + mx) * 4
      const target = (y * leafWidth + x) * 4
      data[target] = mask.data[source] ?? 0
      data[target + 1] = mask.data[source + 1] ?? 0
      data[target + 2] = mask.data[source + 2] ?? 0
      // 截断缓冲区时 alpha 必须往「透明」退，不能往不透明退：否则被裁掉的区域会被判为可见。
      data[target + 3] = mask.data[source + 3] ?? 0
    }
  }
  return { width: leafWidth, height: leafHeight, data }
}
