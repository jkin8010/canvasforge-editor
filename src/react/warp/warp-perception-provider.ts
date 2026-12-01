/**
 * 真实感知驱动的 Warp 候选 provider（WARP-04 / E7.4）。
 *
 * ## 为什么用 `segment` 而不是 falcon
 *
 * `falcon-perception-v1` 虽然在 ai-inference 的模型目录里，但 `/v1/jobs`
 * 的类型枚举（`JobType`）并不包含 `perception`，调用会被 422 拒绝。
 * `sam3.1` 的 `segment` 在合法枚举内，且同样能给出掩码与包围盒，
 * 因此这一版基于 `segment`。
 *
 * ## 关键限制：编辑器**不能**直连 ai-inference
 *
 * ai-inference 的 `ImageInput.imageUrl` 是 `HttpUrl`——必须是**可访问的 HTTP URL**，
 * 不接受 data URL / blob。编辑器持有的是本地像素，没有公网可达地址。
 * 另外 job 还需要 `output.bucket`（对象存储）与 `callback.url`（回调）。
 *
 * 因此本 provider **不直接发请求**：它通过注入的 `transport` 交给宿主
 * （宿主应用或图像处理网关）去完成"上传 → 提交 → 轮询 → 下载掩码"。
 * 编辑器只负责**从掩码推导网格**这一段纯几何逻辑，这部分可以完整单测。
 *
 * ## 诚实边界
 *
 * 这是"模型分割后建议几何"，不是模型理解了三维表面。掩码只能告诉我们在图像里
 * 主体的**位置和轮廓**，不能告诉曲率。因此推导出的网格只做一个合理起点，
 * 用户仍需手动调整——这与 E7「不把模型补全伪装成纯几何变形」的约束一致。
 */

import type { LocalWarpPoint } from '../../core/index.js'
import type { WarpCandidateProvider, WarpCandidateRequest } from './warp-candidate-provider.js'
import type { WarpGridCandidate } from './warp-candidate.js'

/** 一个分割掩码的几何摘要（宿主从 ai-inference 结果里提取）。 */
export interface SegmentMaskSummary {
  /** 掩码包围盒，**归一化**到 [0,1]（相对源图尺寸）。 */
  readonly box: { readonly x: number; readonly y: number; readonly width: number; readonly height: number }
  /** 该掩码的置信度 0–1。 */
  readonly score: number
  /** 可选标签（用于调试与 UI 展示）。 */
  readonly label?: string
}

/** `segment` 调用的结果摘要。 */
export interface SegmentationResult {
  readonly masks: readonly SegmentMaskSummary[]
  /**
   * 掩码轮廓上提取的特征点（归一化）。网格控制点会吸附到这些位置。
   *
   * 缺省时退化为"只按包围盒缩放"——那几乎没有可见效果，因此真实实现
   * （见 playground 的 transport）应当提供它。
   */
  readonly features?: readonly ContourFeature[]
  /**
   * 逐行轮廓（归一化）：`y` 处主体的左右边界。网格据此贴合主体形状。
   *
   * 这是"网格贴合 mask"的关键数据——只有包围盒或少数特征点都无法还原
   * T 形/梯形这类真实轮廓。
   */
  readonly contour?: readonly { readonly y: number; readonly left: number; readonly right: number }[]
  /** 源图尺寸（像素），用于把归一化坐标换算回图层空间。 */
  readonly sourceSize: { readonly width: number; readonly height: number }
}

/**
 * 宿主注入的传输层。
 *
 * 编辑器不知道 URL、bucket、回调，这些由宿主负责；编辑器只给出**源资产引用**与
 * **分割提示词**，并拿回掩码摘要。
 */
export interface SegmentationTransport {
  /**
   * 请求一次分割。
   *
   * @param input.assetId 源资产 id（宿主据此找到像素并上传）
   * @param input.prompt 文本提示（例如 "bed"、"stair"）；为空表示"整个主体"
   * @returns 掩码摘要；无法分割时返回 `undefined`（调用方应回退到本地网格）
   */
  segment(input: {
    readonly assetId: string
    readonly revision: string
    /** 源图尺寸：掩码包围盒需要它换算回图层坐标。 */
    readonly sourceSize: { readonly width: number; readonly height: number }
    readonly prompt?: string
  }): Promise<SegmentationResult | undefined>
}

export interface PerceptionWarpProviderOptions {
  readonly id?: string
  readonly transport: SegmentationTransport
  /** 传给分割模型的中文/英文提示词；缺省不传（由模型自行判断主体）。 */
  readonly prompt?: string
  /** 单次候选请求的置信度；缺省取掩码平均分。 */
  readonly confidenceOverride?: number
  // ## 为什么不提供 `fit`（部分贴合）
  //
  // `fit < 1` 会把**任意输入控制点**与目标网格混合，即使每个单元单独合法，
  // 整张网格仍可能交叠（`isValidWarpGrid` 只做逐单元检查，不证明全局拓扑）。
  // 既然没有调用方需要部分贴合，收窄这个参数比保留一个未验证的输入空间更安全。
  // 将来若确需部分贴合，应同时补全跨单元重叠检查与对应反例测试。
}

/**
 * 掩码轮廓上提取出的特征点（归一化坐标）。
 *
 * 网格控制点会被吸附到这些位置。相比"整体缩放"，这些点是**轮廓真实转折处**，
 * 因此网格线会落在床头、床身、床尾等结构边界上——用户拖动它们才有意义。
 */
export interface ContourFeature {
  readonly x: number
  readonly y: number
  /** 该点所在轮廓行的宽度（归一化），用于判断是"窄处"还是"宽处"。 */
  readonly width: number
  /** 与相邻行的宽度变化幅度；转折点较大。 */
  readonly curvature: number
}

/**
 * 从掩码的亮度/alpha 轮廓提取特征点。
 *
 * ## 为什么需要真实轮廓
 *
 * 分割掩码只给"主体在哪"，但如果只看包围盒，网格只能整体缩放——对几乎占满画面的
 * 主体（实测床占 73.6%×53.8%）几乎没有可见效果，等于没用。
 *
 * 而掩码的**逐行宽度变化**是真实信息：床的轮廓在 y≈300 处（床头，宽约 536px）
 * 与 y≈780 处（床身，宽约 1192px）差异显著。抓住这些转折，网格线就能落在
 * 结构边界上。
 *
 * ## 采样策略
 *
 * 按固定行数均匀取样，再按 `curvature` 排序取前若干个，最后按 y 排序返回。
 * 只取转折点而不是全部行，避免控制点密集扎堆。
 */
export function extractContourFeatures(
  mask: { readonly data: Uint8ClampedArray; readonly width: number; readonly height: number },
  options: {
    readonly threshold?: number
    readonly maxFeatures?: number
    /** 已选特征点之间的最小归一化距离，默认 0.18。 */
    readonly minSpacing?: number
  } = {},
): ContourFeature[] {
  const threshold = options.threshold ?? 128
  const maxFeatures = options.maxFeatures ?? 12
  const { data, width, height } = mask
  if (!(width > 0) || !(height > 0)) return []
  // 判断 alpha 是否有区分度（透明 PNG vs 黑白蒙版），与测包围盒同一套判断。
  let transparent = 0
  let sampled = 0
  for (let index = 3; index < data.length; index += 4 * 97) {
    sampled += 1
    if ((data[index] ?? 255) <= 8) transparent += 1
  }
  const useAlpha = sampled > 0 && transparent > 0

  const rows: { y: number; left: number; right: number; width: number }[] = []
  const step = Math.max(1, Math.floor(height / 64))
  for (let y = 0; y < height; y += step) {
    let left = -1
    let right = -1
    for (let x = 0; x < width; x += 1) {
      const base = (y * width + x) * 4
      const passes = useAlpha
        ? (data[base + 3] ?? 0) > threshold
        : (((data[base] ?? 0) * 299 + (data[base + 1] ?? 0) * 587 + (data[base + 2] ?? 0) * 114) / 1000) > threshold
      if (!passes) continue
      if (left < 0) left = x
      right = x
    }
    if (left >= 0 && right > left) {
      rows.push({ y, left, right, width: right - left })
    }
  }
  if (rows.length === 0) return []

  const features: ContourFeature[] = []
  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index]!
    const prev = rows[index - 1]
    const next = rows[index + 1]
    // 转折度量：与前后行宽度差的绝对值之和。
    const curvature = (prev ? Math.abs(row.width - prev.width) : 0)
      + (next ? Math.abs(row.width - next.width) : 0)
    features.push({
      x: ((row.left + row.right) / 2) / width,
      y: row.y / height,
      width: row.width / width,
      curvature: curvature / width,
    })
  }

  // ## 去重与分散：转折度排序后的原始结果会扎堆
  //
  // 实测床的掩码在 y=0.56~0.62 的窄带里挤了 7 个高转折点（床垫纹理造成），
  // x 几乎相同。直接把控制点吸到这些点上必然交叉，画面被撕成尖三角。
  //
  // 因此：按转折度从高到低挑选，但**要求与已选点的归一化距离不小于 `minSpacing`**。
  // 这样选出的点在画面上是分散的，吸附后仍是一次近似单调的映射。
  // 只在**纵向**去做重：床这类主体在 x 方向本就集中（实测 x 都在 0.48 附近），
  // 用二维距离会把几乎全部特征点筛掉，最后只剩 3 个，网格吸不动。
  const minSpacing = options.minSpacing ?? 0.12
  const ranked = [...features].sort((a, b) => b.curvature - a.curvature)
  const selected: ContourFeature[] = []
  for (const candidate of ranked) {
    if (selected.length >= maxFeatures) break
    const tooClose = selected.some((chosen) => Math.abs(chosen.y - candidate.y) < minSpacing)
    if (tooClose) continue
    selected.push(candidate)
  }
  // 网格行列按 y 排列，返回顺序必须与之一致。
  return selected.sort((a, b) => a.y - b.y)
}

/**
 * 把网格控制点**吸附到轮廓特征点**上。
 *
 * ## 语义
 *
 * 每个控制点向最近的、尚未被占用的特征点靠拢，位移按 `snap` 比例插值
 * （1 = 完全吸附，0 = 不动）。这样：
 * - 网格线落在床的轮廓转折处（床头/床身/床尾），用户拖动才有实际意义；
 * - 未被吸附的控制点保持原位，不会把网格压扁。
 *
 * ## 为什么不是"按行对齐"
 *
 * 网格是 `columns × rows` 的规则数组，强行让第 i 行对应第 i 个特征点会要求
 * 特征点数量恰好匹配；实际提取到的数量是变长的。用"最近邻吸附"对任意数量
 * 都成立，且天然保持拓扑（相邻控制点吸附到相邻特征点）。
 */
/**
 * 按掩码轮廓生成贴合的控制点位置。
 *
 * ## 这是"网格贴合主体"的正确做法
 *
 * `bounds` 决定每个单元**采样哪块图**（固定矩形），控制点 `position` 决定
 * **画到哪里**。因此要让网格贴着轮廓走，只需让控制点的位置跟随轮廓，
 * 不必也不该改动 `bounds`——改动 bounds 会把图像压缩进新矩形（早前的错误）。
 *
 * ## 算法
 *
 * 1. 把掩码按行扫成 `[{ y, left, right }]` 轮廓；
 * 2. 网格每一行对应轮廓上的一个采样点（行数与网格 `rows` 一致）；
 * 3. 该行第 0 列贴在轮廓左边界，最后一列贴在右边界，中间列按比例插值。
 *
 * 结果是**梯形/T 形网格**：床头行窄、床身行宽，与主体严格贴合。
 * 每行左右边界单调外扩或内收时天然保持行列单调，不会自交。
 */
export function fitGridToContour(input: {
  readonly controlPoints: readonly { readonly id: string; readonly position: LocalWarpPoint }[]
  readonly columns: number
  readonly rows: number
  readonly sourceSize: { readonly width: number; readonly height: number }
  readonly contour: readonly { readonly y: number; readonly left: number; readonly right: number }[]
}): { readonly id: string; readonly position: LocalWarpPoint }[] {
  const { controlPoints, columns, rows, sourceSize, contour } = input
  const unchanged = controlPoints.map((point) => ({ id: point.id, position: { ...point.position } }))
  if (contour.length === 0 || columns < 2 || rows < 2) return unchanged

  const sorted = [...contour].sort((a, b) => a.y - b.y)

  /** 在轮廓上按纵向比例插值出该高度的左右边界。 */
  const boundsAt = (ratio: number): { left: number; right: number } => {
    const target = sorted[0]!.y + (sorted[sorted.length - 1]!.y - sorted[0]!.y) * ratio
    if (target <= sorted[0]!.y) return { left: sorted[0]!.left, right: sorted[0]!.right }
    const last = sorted[sorted.length - 1]!
    if (target >= last.y) return { left: last.left, right: last.right }
    for (let index = 1; index < sorted.length; index += 1) {
      const previous = sorted[index - 1]!
      const current = sorted[index]!
      if (target > current.y) continue
      const span = current.y - previous.y
      const t = span <= 1e-9 ? 0 : (target - previous.y) / span
      return {
        left: previous.left + (current.left - previous.left) * t,
        right: previous.right + (current.right - previous.right) * t,
      }
    }
    return { left: last.left, right: last.right }
  }

  // 纵向也对齐轮廓范围：只改 x 不动 y 会让最后一行落到轮廓末端
  // （实测 y=0.784 处主体宽度只剩 0.031），网格塌成一条线。
  const contourTop = sorted[0]!.y
  const contourBottom = sorted[sorted.length - 1]!.y
  // 轮廓末端常是**尖角**（实测床脚最后一行宽度从 0.717 掉到 0.368），
  // 直接用它会让最后一行网格塌成一条缝。用中位宽度设下限，保证每行
  // 至少有主体典型宽度的一半。
  const widths = sorted.map((row) => row.right - row.left).sort((a, b) => a - b)
  const median = widths[Math.floor(widths.length / 2)] ?? 0
  const minWidth = median * 0.5
  const centers = sorted.map((row) => (row.left + row.right) / 2).sort((a, b) => a - b)
  const medianCenter = centers[Math.floor(centers.length / 2)] ?? 0.5
  const expandToMinWidth = (row: { left: number; right: number }): { left: number; right: number } => {
    const width = row.right - row.left
    if (width >= minWidth) return row
    // 宽度不足时用**中位中心**而不是该行自身中心：尖角行的中心会偏到一侧，
    // 直接用它会让最后一行整体漂移（实测偏到 0.72~0.94）。
    return { left: medianCenter - minWidth / 2, right: medianCenter + minWidth / 2 }
  }

  const fitted = controlPoints.map((point, index) => {
    const row = Math.floor(index / columns)
    const column = index % columns
    const ratio = rows > 1 ? row / (rows - 1) : 0
    const bounds = expandToMinWidth(boundsAt(ratio))
    const u = columns > 1 ? column / (columns - 1) : 0
    const targetX = (bounds.left + (bounds.right - bounds.left) * u) * sourceSize.width
    const targetY = (contourTop + (contourBottom - contourTop) * ratio) * sourceSize.height
    return {
      id: point.id,
      position: {
        // 完全贴合（原 `fit = 1`）：不做部分插值，见上方关于收窄 `fit` 的说明。
        x: targetX,
        y: targetY,
      },
    }
  })
  // 运行时拓扑护栏：轮廓极端（如 L 形、自相交的掩码）时这里可能产出交叉网格。
  // 校验失败就退回原网格——不做事好过交付一个撕裂的画面。
  return isValidWarpGrid(fitted, columns, rows) ? fitted : unchanged
}

/**
 * 判断控制点阵列是否构成**不自交、不折叠**的网格。
 *
 * ## 为什么不是"行列单调"
 *
 * 早期版本只检查每行 x 递增、每列 y 递增，并声称这是不自交的充分条件——
 * **这是错的**。反例（Codex review 给出）：
 *
 * ```
 * 2x2 控制点 (0,0) (1,10) / (100,100) (101,11)
 * 每行 x 递增 ✓  每列 y 递增 ✓  但左边斜率 1.0、右边 0.01，两条边大幅交叉
 * ```
 *
 * 行列单调只约束**相邻节点在单一轴上的顺序**，不约束单元四条的边关系。
 *
 * ## 现在的判据
 *
 * 逐个单元检查：
 * 1. 四条边都不退化为零长；
 * 2. 四边形**不自交**（对边相交测试）；
 * 3. 有向面积为正（与网格朝向一致），排除折叠/翻转。
 *
 * ## 能力边界（不要把它当作通用拓扑证明）
 *
 * 这是**逐单元**检查，**不检测相邻单元之间的重叠**：两个单元各自合法、
 * 整体仍可能互相覆盖。因此：
 *
 * - 在默认路径上是充分的：控制点来自规则行网格，`fitGridToContour` 完全贴合轮廓时
 *   各行纵坐标递增、行内横坐标按列顺序插值，各单元构成互不重叠的条带；
 * - 对**任意**输入控制点是不充分的。这也是 `fit`（部分贴合）参数被移除、
 *   `fitGridToContour` 只接受完全贴合的原因——部分贴合会把任意控制点与目标网格混合。
 *
 * 若将来重新引入可调混合，必须同时补全跨单元重叠检查与反例测试。
 */
export function isValidWarpGrid(
  points: readonly { readonly position: LocalWarpPoint }[],
  columns: number,
  rows: number,
): boolean {
  const at = (column: number, row: number) => points[row * columns + column]?.position
  if (columns < 2 || rows < 2) return false

  for (let row = 0; row + 1 < rows; row += 1) {
    for (let column = 0; column + 1 < columns; column += 1) {
      const tl = at(column, row)
      const tr = at(column + 1, row)
      const br = at(column + 1, row + 1)
      const bl = at(column, row + 1)
      if (!tl || !tr || !br || !bl) return false
      if (!isValidCell([tl, tr, br, bl])) return false
    }
  }
  return true
}

/** 单个四边形单元是否非退化、不自交、未翻转。 */
function isValidCell(quad: readonly [LocalWarpPoint, LocalWarpPoint, LocalWarpPoint, LocalWarpPoint]): boolean {
  const [a, b, c, d] = quad
  const edges: [LocalWarpPoint, LocalWarpPoint][] = [[a, b], [b, c], [c, d], [d, a]]
  // 1. 零长边 ⇒ 单元塌陷。
  for (const [from, to] of edges) {
    if (Math.hypot(to.x - from.x, to.y - from.y) < 1e-6) return false
  }
  // 2. 对边不得相交（凸/凹单元都适用）。
  const cross = (o: LocalWarpPoint, p: LocalWarpPoint, q: LocalWarpPoint): number =>
    (p.x - o.x) * (q.y - o.y) - (p.y - o.y) * (q.x - o.x)
  const segmentsIntersect = (
    p1: LocalWarpPoint, p2: LocalWarpPoint, p3: LocalWarpPoint, p4: LocalWarpPoint,
  ): boolean => {
    const d1 = cross(p3, p4, p1)
    const d2 = cross(p3, p4, p2)
    const d3 = cross(p1, p2, p3)
    const d4 = cross(p1, p2, p4)
    return ((d1 > 0) !== (d2 > 0)) && ((d3 > 0) !== (d4 > 0))
  }
  if (segmentsIntersect(a, b, c, d)) return false
  if (segmentsIntersect(b, c, d, a)) return false
  // 3. 有向面积必须为正（与行列导出的朝向一致）。
  let area = 0
  for (let index = 0; index < 4; index += 1) {
    const current = quad[index]!
    const next = quad[(index + 1) % 4]!
    area += current.x * next.y - next.x * current.y
  }
  return area > 1e-9
}

/**
 * 根据掩码轮廓**推荐网格密度**（WARP-04 方案 B）。
 *
 * ## 为什么不是"拟合曲面"
 *
 * 分割掩码能回答"主体在哪、轮廓怎么走"，但**不能回答曲面曲率**。
 * 早前试图用掩码驱动控制点位置，无论怎么调都只有几像素效果或把图撕开——
 * 那是把"有轮廓信息"误当成"有曲面信息"。
 *
 * 掩码**真正**能帮上忙的是：告诉用户"这块主体的轮廓有多复杂，网格该多密"。
 * 轮廓转折越多，越需要更多控制点才能贴合；轮廓平缓时密网格只是噪声。
 *
 * ## 算法
 *
 * 1. 用特征点的 `curvature` 总和衡量轮廓复杂度（转折强烈处多）；
 * 2. 用主体占画面的比例修正——主体越小，同样的转折密度在屏幕上越不明显，
 *    不需要那么多控制点；
 * 3. 输出落在 2–8 的区间（`TEXTURE_MESH`/`WARP` 的上限之内），
 *    且宽高比与主体包围盒大致一致（长条形主体不该用正方形网格）。
 */
export function recommendGridDensity(input: {
  readonly features: readonly ContourFeature[]
  readonly sourceSize: { readonly width: number; readonly height: number }
  /** 当前网格，用于避免推荐值剧烈跳变。 */
  readonly current?: { readonly columns: number; readonly rows: number }
}): { readonly columns: number; readonly rows: number } {
  const { features, sourceSize } = input
  const fallback = input.current ?? { columns: 3, rows: 3 }
  if (features.length === 0 || !(sourceSize.width > 0) || !(sourceSize.height > 0)) return fallback

  // 轮廓复杂度：转折度之和（已归一化到宽度比例）。
  const complexity = features.reduce((sum, feature) => sum + feature.curvature, 0)

  // 主体包围盒占比。
  let minX = Number.POSITIVE_INFINITY
  let minY = Number.POSITIVE_INFINITY
  let maxX = Number.NEGATIVE_INFINITY
  let maxY = Number.NEGATIVE_INFINITY
  for (const feature of features) {
    minX = Math.min(minX, feature.x - feature.width / 2)
    maxX = Math.max(maxX, feature.x + feature.width / 2)
    minY = Math.min(minY, feature.y)
    maxY = Math.max(maxY, feature.y)
  }
  const boxWidth = Math.max(1e-6, maxX - minX)
  const boxHeight = Math.max(1e-6, maxY - minY)
  const coverage = Math.min(1, boxWidth * boxHeight)

  // 基础密度：复杂度高 → 更密。校准到实测床图（complexity ≈ 0.5）得到 3–4。
  const base = 2 + Math.min(3, complexity * 4) * (0.5 + coverage)
  const clamp = (value: number): number => Math.max(2, Math.min(8, Math.round(value)))

  // 按包围盒宽高比分配，长边给更多分段。
  const ratio = boxWidth / boxHeight
  let columns: number
  let rows: number
  if (ratio >= 1) {
    columns = clamp(base * Math.min(2, ratio))
    rows = clamp(base / Math.min(2, ratio))
  } else {
    rows = clamp(base * Math.min(2, 1 / ratio))
    columns = clamp(base / Math.min(2, 1 / ratio))
  }
  // 至少保证 2x2（单格无法变形）。
  return { columns: Math.max(2, columns), rows: Math.max(2, rows) }
}

/**
 * 判断推荐密度是否与当前网格**有实质差异**。
 *
 * 相同或只差 1 时不值得打断用户——把"没变化"包装成候选择反而让人困惑。
 */
export function isDensityChangeMeaningful(
  current: { readonly columns: number; readonly rows: number },
  recommended: { readonly columns: number; readonly rows: number },
): boolean {
  return Math.abs(current.columns - recommended.columns) >= 2
    || Math.abs(current.rows - recommended.rows) >= 2
}

/**
 * 创建基于感知的候选 provider。
 *
 * 行为约定：
 * - 宿主传输层不可用 / 无掩码 ⇒ 抛出明确错误，由调用方回退到本地网格；
 *    **不**静默返回一个"看起来像模型结果"的候选。
 * - 候选绑定沿用请求里的 binding，保证接受前的 revision 校验仍然生效。
 */
export function createPerceptionWarpCandidateProvider(
  options: PerceptionWarpProviderOptions,
): WarpCandidateProvider {
  const id = options.id ?? 'perception-segment'

  return {
    id,
    kind: 'real',
    model: 'sam3.1',
    async propose(request: WarpCandidateRequest): Promise<WarpGridCandidate> {
      const result = await options.transport.segment({
        assetId: request.binding.sourceAssetId,
        revision: request.binding.sourceRevision,
        sourceSize: request.sourceSize,
        ...(options.prompt ? { prompt: options.prompt } : {}),
      })
      if (!result || result.masks.length === 0) {
        // 明确失败而不是伪造结果：让 UI 能提示"未识别到主体"。
        throw new Error('Segmentation returned no masks for this layer.')
      }

      // ## 没有可用轮廓就没有候选
      //
      // 只有包围盒（`objects[].bbox` 路径）或掩码读取失败时，transport 会返回
      // 非空 `masks` 但空 `contour` / 空 `features`。此时若照原样复制控制点、
      // 不加密度建议，产出的仍是一个"成功候选"——界面上看起来正常，
      // 实际没有任何变形。这是 Codex review 指出的缺陷：**空结果伪装成成功**。
      //
      // 因此把这两种情况都当作失败，让上层提示"未识别到可变形的主体"。
      if (!result.contour || result.contour.length < 2) {
        throw new Error('Segmentation returned no usable contour; cannot propose a grid.')
      }
      // 方案 B：用轮廓贴合主体形状，并按轮廓复杂度推荐密度。
      const controlPoints = fitGridToContour({
        controlPoints: request.grid.controlPoints,
        columns: request.grid.columns,
        rows: request.grid.rows,
        sourceSize: request.sourceSize,
        contour: result.contour,
      })
      const recommended = result.features && result.features.length > 0
        ? recommendGridDensity({
          features: result.features,
          sourceSize: request.sourceSize,
          current: { columns: request.grid.columns, rows: request.grid.rows },
        })
        : undefined

      const averageScore = result.masks.reduce((sum, mask) => sum + mask.score, 0) / result.masks.length
      return {
        kind: 'candidateWarp',
        candidateId: `perception-${request.binding.documentId}-${request.baseWarpRevision}`,
        binding: request.binding,
        provenance: {
          providerId: id,
          model: 'sam3.1',
          runId: `perception-${request.binding.documentId}-${request.baseWarpRevision}`,
          capabilityVersion: request.capabilityVersion,
        },
        baseWarpRevision: request.baseWarpRevision,
        controlPoints,
        // 密度建议放在扩展命名空间：核心契约不因单个 provider 的形态而膨胀。
        ...(recommended
          ? { pluginNamespace: { 'editor.warp.gridDensity': recommended } }
          : {}),
        confidence: options.confidenceOverride ?? Math.max(0, Math.min(1, averageScore)),
        status: 'preview',
      }
    },
  }
}