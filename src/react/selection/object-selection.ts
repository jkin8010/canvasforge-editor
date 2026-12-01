import {
  createSelectionRaster,
  type SelectionRaster,
} from '../../core/selection/index.js'
import type { EditorDocument, LayerMask } from '../../core/index.js'
import {
  createDocumentSelectionSpace,
  createEmptyDocumentSelectionBase,
  documentSelectionAssetId,
} from './selection-document-space.js'
import {
  DOCUMENT_SCOPE_LAYER_ID,
  createEmptySelectionBase,
} from './selection-marquee.js'
import type { SelectionEditTarget } from './selection-edit-target.js'
import type { RgbaImage } from './selection-wand.js'


/**
 * CUT-05 Object Selection：**插件能力**契约（app 层，不绑定任何 Core/模型实现）。
 *
 * Host（编辑器）只负责：按 scope 合成文档空间图像、把用户提示（点/框）与 revision 交给
 * Provider、把返回的候选灰度 Mask 放进既有 Selection Draft 预览管线。Provider 可以是
 * 本地 Mock、Rust/WASM 模型或远端服务；缺失/失败时手工选区工具不受影响。
 */
export type ObjectSelectionPrompt =
  | { kind: 'point'; point: { x: number; y: number } }
  /**
   * 多个前景点。
   *
   * 折痕、遮挡这类强边界会把目标切成几块，单点只能表达"这一块"。
   * 多点可以表达"这几块是同一个东西"，模型会把它们合成一个掩膜。
   */
  | { kind: 'points'; points: readonly { x: number; y: number }[] }
  | { kind: 'box'; box: { x: number; y: number; width: number; height: number } }

export interface ObjectSelectionScope {
  readonly kind: 'this-layer' | 'all-layers'
  readonly layerIds: readonly string[]
}

export interface ObjectSelectionRequest {
  readonly documentId: string
  /** 供过期检测（文档 revision 或选中层 revision 的字符串快照）。 */
  readonly revision: string
  readonly scope: ObjectSelectionScope
  /** 宿主按 scope 合成的**文档空间**图像（复用 `composeDocumentImage`）。 */
  readonly image: RgbaImage
  readonly prompt: ObjectSelectionPrompt
}

export interface ObjectSelectionCandidate {
  /** 文档空间覆盖率（0–255）。 */
  readonly coverage: SelectionRaster
  /** 0–1 置信度；低于 {@link OBJECT_SELECTION_CONFIDENCE_THRESHOLD} 走低置信度路径。 */
  readonly confidence: number
  readonly source: {
    readonly providerId: string
    readonly model: string
    readonly revision: string
    readonly metadata?: Readonly<Record<string, string>>
  }
}

export type ObjectSelectionFailureKind = 'unavailable' | 'failed' | 'cancelled' | 'expired' | 'low-confidence'

export interface ObjectSelectionFailure {
  readonly kind: ObjectSelectionFailureKind
  readonly message: string
}

export type ObjectSelectionResult =
  | { readonly ok: true; readonly candidate: ObjectSelectionCandidate }
  | { readonly ok: false; readonly failure: ObjectSelectionFailure }

export interface ObjectSelectionProvider {
  readonly id: string
  readonly label: string
  supports(request: Omit<ObjectSelectionRequest, 'image' | 'prompt'>): boolean
  select(request: ObjectSelectionRequest, signal: AbortSignal): Promise<ObjectSelectionResult>
}

/** 置信度阈值（低于它 = 低置信度：仍可预览/Confirm，但必须显式警告）。 */
export const OBJECT_SELECTION_CONFIDENCE_THRESHOLD = 0.5

export function classifyObjectSelectionConfidence(
  confidence: number,
  threshold: number = OBJECT_SELECTION_CONFIDENCE_THRESHOLD,
): 'ready' | 'low-confidence' {
  const finite = Number.isFinite(confidence) ? confidence : 0
  // 阈值统一**夹紧到 [0,1]**（与参数栏 0–100% 输入一致）；NaN 回退默认阈值。
  // 例：confidence=0.9、threshold=2 ⇒ 夹到 1 ⇒ low-confidence。
  const limit = Number.isFinite(threshold)
    ? Math.min(1, Math.max(0, threshold))
    : OBJECT_SELECTION_CONFIDENCE_THRESHOLD
  return finite < limit ? 'low-confidence' : 'ready'
}

/** 注册表：按注册顺序列出 Provider；`register` 返回幂等注销函数。 */
export class ObjectSelectionProviderRegistry {
  private readonly providers = new Map<string, ObjectSelectionProvider>()
  private readonly listeners = new Set<() => void>()
  private snapshot: readonly ObjectSelectionProvider[] = []

  register(provider: ObjectSelectionProvider): () => void {
    if (!provider.id) throw new Error('Object selection provider requires a non-empty id')
    if (this.providers.has(provider.id)) {
      throw new Error(`Duplicate object selection provider: ${provider.id}`)
    }
    this.providers.set(provider.id, provider)
    this.publish()
    let active = true
    return () => {
      if (!active) return
      active = false
      if (this.providers.get(provider.id) === provider) this.unregister(provider.id)
    }
  }

  unregister(id: string): void {
    if (this.providers.delete(id)) this.publish()
  }

  get(id: string | null | undefined): ObjectSelectionProvider | undefined {
    return id ? this.providers.get(id) : undefined
  }

  list(): readonly ObjectSelectionProvider[] {
    return this.snapshot
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  getSnapshot(): readonly ObjectSelectionProvider[] {
    return this.snapshot
  }

  private publish(): void {
    this.snapshot = [...this.providers.values()]
    for (const listener of this.listeners) listener()
  }
}

/** 请求/结果归属：旧请求、abort、revision 变化都必须被丢弃。 */
export type ObjectSelectionDiscardReason = 'cancelled' | 'expired' | null

export function objectSelectionDiscardReason(input: {
  readonly aborted: boolean
  readonly requestSeq: number
  readonly currentSeq: number
  readonly requestRevision: string
  readonly currentRevision: string
}): ObjectSelectionDiscardReason {
  if (input.aborted || input.requestSeq !== input.currentSeq) return 'cancelled'
  if (input.requestRevision !== input.currentRevision) return 'expired'
  return null
}

/** 文档 revision 的字符串快照（文档未提供 revision 时用空串，仍可做同/异判断）。 */
export function objectSelectionRevision(document: EditorDocument): string {
  return document.metadata.revision === undefined ? '' : String(document.metadata.revision)
}

export interface ObjectSelectionDraftPreview {
  readonly target: {
    readonly documentId: string
    readonly layerId: string
    readonly sourceAssetId: string
    readonly sourceRevision: string
  }
  readonly base: SelectionRaster
  readonly coverage: SelectionRaster
}

/** 把文档空间候选覆盖度重采样到图层蒙版资产像素空间（用于 mask 编辑目标）。 */
export function resampleDocumentCoverageToMaskSpace(input: {
  readonly document: EditorDocument
  readonly layerId: string
  readonly mask: LayerMask
  readonly coverage: SelectionRaster
}): SelectionRaster {
  const { document, layerId, mask, coverage } = input
  const layer = document.layers[layerId]
  const maskAsset = mask.assetId ? document.assets[mask.assetId] : undefined
  if (!layer || layer.type !== 'image' || !maskAsset) return coverage
  const width = Math.max(1, Math.round(maskAsset.width ?? layer.size.width))
  const height = Math.max(1, Math.round(maskAsset.height ?? layer.size.height))
  // 图层局部归一化坐标 → 文档坐标（与合成器/Leafer 桥一致的仿射公式）。
  const transform = layer.transform
  const spanX = layer.size.width * Math.abs(transform.scaleX)
  const spanY = layer.size.height * Math.abs(transform.scaleY)
  const centerX = transform.x + spanX / 2
  const centerY = transform.y + spanY / 2
  const angle = (transform.rotation * Math.PI) / 180
  const cos = Math.cos(angle)
  const sin = Math.sin(angle)
  const skewX = Math.tan((transform.skewX * Math.PI) / 180)
  const skewY = Math.tan((transform.skewY * Math.PI) / 180)
  const output = createSelectionRaster(width, height)
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      // 蒙版像素 → 图层局部归一化 → span 缩放 → skew → 旋转 → 文档坐标
      // （与合成器/Leafer 桥的仿射公式一致；蒙版拉伸到源图像素尺寸）。
      const u = (x + 0.5) / width - 0.5
      const v = (y + 0.5) / height - 0.5
      const sx = (transform.flipX ? -u : u) * spanX
      const sy = (transform.flipY ? -v : v) * spanY
      const rx = sx + skewX * sy
      const ry = skewY * sx + sy
      const docX = centerX + rx * cos - ry * sin
      const docY = centerY + rx * sin + ry * cos
      const sampleX = Math.max(0, Math.min(coverage.width - 1, Math.floor(docX)))
      const sampleY = Math.max(0, Math.min(coverage.height - 1, Math.floor(docY)))
      output.coverage[y * width + x] = coverage.coverage[sampleY * coverage.width + sampleX]!
    }
  }
  return output
}

/**
 * 候选 → 既有 Selection Draft 的预览载荷（不新增历史/确认逻辑）：
 * - `mask` 编辑目标 ⇒ 蒙版资产像素空间；否则文档级 1:1 文档像素；
 * - `base` 总是**空栅格**：候选只进 draft 预览，绝不覆盖已确认选区，也不在旧结果上累积。
 */
export function createObjectSelectionDraftPreview(input: {
  readonly document: EditorDocument
  readonly editTarget: SelectionEditTarget | null
  readonly coverage: SelectionRaster
}): ObjectSelectionDraftPreview {
  const { document, editTarget, coverage } = input
  const target = editTarget?.kind === 'mask' ? editTarget : null
  const layer = target ? document.layers[target.layerId] : undefined
  if (target && layer && layer.type === 'image' && layer.mask?.assetId && document.assets[layer.mask.assetId]) {
    const mask = layer.mask
    const resampled = resampleDocumentCoverageToMaskSpace({ document, layerId: target.layerId, mask, coverage })
    return {
      target: {
        documentId: document.id,
        layerId: target.layerId,
        sourceAssetId: mask.assetId!,
        sourceRevision: mask.revision?.sourceRevision ?? '',
      },
      base: createEmptySelectionBase(resampled.width, resampled.height),
      coverage: resampled,
    }
  }
  return {
    target: {
      documentId: document.id,
      layerId: DOCUMENT_SCOPE_LAYER_ID,
      sourceAssetId: documentSelectionAssetId(document.id),
      sourceRevision: '',
    },
    base: createEmptyDocumentSelectionBase(createDocumentSelectionSpace(document)),
    coverage,
  }
}

/** UI 状态机（参数栏与画布共享）。 */
export type ObjectSelectionStatus =
  | 'idle' | 'running' | 'ready' | 'failed' | 'cancelled' | 'expired' | 'low-confidence' | 'unavailable'

export interface ObjectSelectionState {
  readonly providerId: string | null
  readonly prompt: 'point' | 'box'
  /** 置信度阈值（0–1，参数栏以百分比展示）：低于该值的候选标为 low-confidence。 */
  readonly confidenceThreshold: number
  readonly status: ObjectSelectionStatus
  readonly confidence?: number
  readonly model?: string
  readonly message?: string
}

export interface ObjectSelectionActions {
  setProviderId(providerId: string): void
  setPrompt(prompt: 'point' | 'box'): void
  setConfidenceThreshold(threshold: number): void
  run(prompt: ObjectSelectionPrompt): void
  cancel(): void
}
