import { createContext, useContext } from 'react'

import type { EditorEngine } from '../../engine/index.js'
import type { EngineFactory } from '../../engine/index.js'
import type { DocumentAsset, EditorDocument, InteractionMode, InteractionSession, LayerMask } from '../../core/index.js'
import type { SelectionState } from '../../core/index.js'
import type { SelectionDefinition, SelectionOperation, SelectionRaster } from '../../core/selection/index.js'
import type { SelectionDraftState, SelectionDraftTarget } from '../selection/selection-draft-reducer.js'
import type { MarqueeShape } from '../selection/selection-marquee.js'
import type { SelectionEditTarget } from '../selection/selection-edit-target.js'
import type { CropRect } from '../crop/crop-document.js'
import type { BackgroundPreviewMode } from '../../engine/types.js'
import type { SelectionMode } from '../selection/selection-lasso.js'
import type {
  ObjectSelectionActions,
  ObjectSelectionProvider,
  ObjectSelectionState,
} from '../selection/object-selection.js'
import type { WandOptions } from '../selection/selection-wand.js'
import type { SelectionCommands } from '../editor/editor-provider.js'
import type { CommandManager } from '../../core/commands/command-manager.js'
import type { HistoryState } from '../../core/commands/types.js'
import type { DocumentPatch } from '../../engine/types.js'
import type { ResizeMode } from '../../engine/types.js'
import type { AssetResult } from '../../processor/index.js'
import type { ImageProcessor } from '../../processor/index.js'
import type { ProcessorResultPatchOptions } from '../../processor/index.js'
import type { ImageChannel } from '../../processor/index.js'

export interface MaskBrushSettings {
  radius: number
  hardness: number
  opacity: number
  /** 普通笔刷画图层像素；蒙版笔刷画蒙版。 */
  target: 'normal' | 'mask'
  mode: 'paint' | 'erase' | 'restore' | 'refine'
}

export interface DrawingStyleSettings {
  fill: string
  stroke: string
  strokeWidth: number
  fontSize: number
}

export interface ProcessorResultTarget {
  readonly documentId: string
  readonly sourceAsset: DocumentAsset
  readonly maskAsset?: DocumentAsset
  readonly maskState?: LayerMask
  readonly expectMaskAbsent?: boolean
}

export interface EditorContextValue {
  document: EditorDocument
  getCurrentDocument(): EditorDocument
  engine: EditorEngine | null
  /**
   * 当前 resize 模式（引擎 `resizeModeChanged` 事件的镜像）：`size` 以宽高驱动，
   * `scale` 施加非破坏性 transform scale，由 Shift+Z 在活动键盘作用域内切换。
   */
  resizeMode: ResizeMode
  engineFactory: EngineFactory
  processor: ImageProcessor | null
  commandManager: CommandManager | null
  history: HistoryState
  interactionSession: InteractionSession | null
  selection: readonly string[]
  setSelection(ids: readonly string[]): void
  pixelSelection: SelectionState | undefined
  setPixelSelection(selection: SelectionState | undefined): void
  /** Selection Draft（CUT-01C-2）：预览只改这里，Confirm 才写主 History。 */
  selectionDraft: SelectionDraftState
  selectionDraftActions: SelectionDraftActions
  /**
   * 编辑目标（SEL-DOC-01 rev3）：元素缩略图 = `content`（文档级选区），
   * 蒙版缩略图 = `mask`（蒙版级选区）。默认取当前选中图层的 `content`。
   */
  editTarget: SelectionEditTarget | null
  setEditTarget(target: SelectionEditTarget | null): void
  /** 选区交互模式（CUT-03）：marquee / freehand / polygonal，工具选项与画布交互共享。 */
  selectionMode: SelectionMode
  setSelectionMode(mode: SelectionMode): void
  /** CUT-05：已注册的 Object Selection Provider（插件能力；只读列表）。 */
  objectSelectionProviders: readonly ObjectSelectionProvider[]
  /** CUT-05：对象选择状态机（参数栏与画布共享）。 */
  objectSelection: ObjectSelectionState
  objectSelectionActions: ObjectSelectionActions
  /** Magic Wand 参数（CUT-04）：Tolerance/Sample/Source/Contiguous/Anti-alias。 */
  wandOptions: WandOptions
  setWandOptions(options: WandOptions): void
  /** CUT-07-BACKDROP-01：仅视图的背景检查模式（不写文档/History）。 */
  backgroundPreview: BackgroundPreviewMode
  backgroundPreviewOptions: import('../../engine/types.js').BackgroundPreviewOptions | undefined
  setBackgroundPreview(mode: BackgroundPreviewMode, options?: import('../../engine/types.js').BackgroundPreviewOptions): void
  /** CUT-07：破坏式裁切草稿框（文档坐标；null = 无草稿）。 */
  cropFrame: CropRect | null
  setCropFrame(frame: CropRect | null): void
  /** 裁切比例锁定（null = 自由）。 */
  cropAspectRatio: number | null
  setCropAspectRatio(ratio: number | null): void
  /** 裁切提示 key（inPlace/invalid 等）。 */
  cropNoticeKey: string | null
  /** 应用裁切草稿（一笔 History；原地/越界返回 false 且不写历史）。 */
  applyCrop(): Promise<boolean>
  cancelCrop(): void
  /** CUT-07-TRIM-01：Trim 编辑模式（true 时 cropFrame 作为 Trim 草稿）。 */
  trimEditing: boolean
  setTrimEditing(editing: boolean): void
  trimNoticeKey: string | null
  /** 写入/更新 Trim 元数据（一笔 History；原地/无效不写入）。 */
  applyTrim(): Promise<boolean>
  /** 清除 Trim 元数据（恢复未裁剪，一笔 History）。 */
  clearTrim(): Promise<boolean>
  /** 把当前 Trim（草稿或已保存）转为破坏式裁切（一笔 History）。 */
  convertTrim(): Promise<boolean>
  /** CUT-06：选区 ↔ 蒙版命令（反选/全选/取消、黑白填充、转蒙版/加载选区）。 */
  selectionCommands: SelectionCommands
  /** Marquee 形状（CUT-02）：矩形 / 椭圆，工具选项与画布拖拽共享。 */
  marqueeShape: MarqueeShape
  setMarqueeShape(shape: MarqueeShape): void
  /**
   * Selection 的显式提示（i18n key；CUT-02-FIX P2-2）：不支持的图层（旋转/斜切）等
   * 情况下必须给可感知提示，不得静默。
   */
  selectionNoticeKey: string | null
  setSelectionNoticeKey(key: string | null): void
  /**
   * 最近一次**确认**的选区覆盖度缓存（同图层/同资产，资产仍在文档里才有效）。
   * 供下一次 Marquee 同步取 base：避免"确认后立即拖拽"时异步解码空窗。
   */
  confirmedSelection: {
    readonly layerId: string
    readonly scope: 'document' | 'mask'
    readonly assetId: string
    readonly coverage: SelectionRaster
  } | null
  /** SELECTION-REFINE-01：临时 Selection-scope Refine Edge 会话（不写 Mask/主文档）。 */
  selectionRefineSession: import('../selection/selection-refine-session.js').SelectionRefineSession | null
  beginSelectionRefine(): boolean
  closeSelectionRefine(): void
  /** Confirm 精修后的文档空间 coverage → 文档级选区资产（一笔主 History）。 */
  applySelectionCoverage(coverage: SelectionRaster, label?: string): Promise<boolean>
  /** 选区内容移动后同步平移会话选区覆盖度（不写 History）。 */
  translateSelection(offset: { x: number; y: number }): Promise<boolean>
  /**
   * WARP-02：局部网格变形的草稿会话。
   *
   * 会话中拖拽控制点**只改草稿**（不写主 History、不写图层 transform）；
   * `applyWarp` 才产生一笔不可再分的 History。切文档/换图层会让草稿自动作废。
   */
  warpSession: import('../warp/warp-session.js').WarpSessionState
  /** 当前选中的控制点 ID（属性栏精确坐标输入用）。 */
  warpControlId: string | null
  setWarpControlId(id: string | null): void
  /** 推进草稿状态机（拖动控制点、改行列、改质量等）。 */
  dispatchWarp(action: import('../warp/warp-session.js').WarpSessionAction): void
  /** 进入 Warp（无可用位图图层时返回 false 并给出提示）。 */
  beginWarp(): boolean
  /** 放弃草稿，不写文档。 */
  cancelWarp(): void
  /** 应用草稿：一笔 History；失败保留草稿。 */
  applyWarp(): Promise<boolean>
  /** WARP-04：请求一个 AI 候选（当前为确定性 Mock，不代表图像质量）。 */
  proposeWarpCandidate(): Promise<void>
  /**
   * 注入候选 provider（宿主用真实感知实现替换默认 Mock）。
   *
   * 传 `null` 恢复 Mock。编辑器不持有网络凭据：真实 provider 通过注入的
   * transport 由宿主完成上传与轮询。
   */
  setWarpCandidateProvider(provider: import('../warp/warp-candidate-provider.js').WarpCandidateProvider | null): void
  readonly warpCandidateBusy: boolean
  /**
   * TEX-01：对象贴图草稿会话。
   *
   * 与 Warp 同一纪律：调整参数只改草稿；`applyTexture` 才产生一笔 History；
   * 切目标会让草稿作废。
   */
  textureSession: import('../texture/texture-session.js').TextureSessionState
  /** 贴图预览用的已解码纹理（无草稿时为 null）。 */
  texturePreviewImage: HTMLImageElement | null
  /** 局部网格变形预览用的已解码源图（无草稿时为 null）。 */
  warpSourceImage: HTMLImageElement | null
  /** 贴图可选的遮挡 Mask（取自目标图层已有蒙版）。 */
  textureMaskOptions: readonly { readonly assetId: string; readonly label: string }[]
  /** 纹理选择器是否打开（图层右键与画布右键共用同一状态）。 */
  readonly texturePickerOpen: boolean
  openTexturePicker(): void
  closeTexturePicker(): void
  /** 选定纹理后：注册资产（如需要）并开启贴图会话。 */
  applyTexturePickerSelection(selection: { assetId: string; revision: string; dataUrl?: string }): Promise<void>
  dispatchTexture(action: import('../texture/texture-session.js').TextureSessionAction): void
  /** 进入贴图（需要先选定纹理资产）。 */
  beginTexture(texture: { assetId: string; revision: string }): boolean
  cancelTexture(): void
  applyTexture(): Promise<boolean>
  activeToolId: string | null
  setActiveTool(toolId: string | null): void
  drawingStyle: DrawingStyleSettings
  setDrawingStyle(settings: Partial<DrawingStyleSettings>): void
  maskBrushSettings: MaskBrushSettings
  setMaskBrushSettings(settings: Partial<MaskBrushSettings>): void
  applyPatches(patches: readonly DocumentPatch[], label?: string): Promise<void>
  applyProcessorResult(layerId: string, result: AssetResult, label?: string, options?: ProcessorResultPatchOptions, target?: ProcessorResultTarget): Promise<void>
  channelPreview: { layerId: string; channels: readonly ImageChannel[]; source: string; result: AssetResult; target: ProcessorResultTarget } | null
  setChannelPreview(layerId: string, channels: readonly ImageChannel[], result: AssetResult, target: ProcessorResultTarget): void
  clearChannelPreview(): void
  beginInteraction(label?: string, options?: { mode?: InteractionMode; nodeIds?: readonly string[] }): string | undefined
  appendInteractionPatches(patches: readonly DocumentPatch[]): Promise<void>
  commitInteraction(): Promise<void>
  cancelInteraction(): Promise<void>
  /**
   * 是否有交互事务正开着（只读；FIX-P2-1）。
   *
   * 用于在"需要自己开一笔事务"的操作前**显式判断状态**，代替
   * `try { commitInteraction() } catch {}` 这类靠抛错猜状态、且可能顺手提交别人事务的写法。
   */
  hasOpenInteraction(): boolean
  undo(): void
  redo(): void
  /**
   * 跳到 History 里的任意 entry（`-1` = 初始状态）。
   *
   * 逐条倒带/重放，与 Photoshop 的 History 面板一致：中间每一步都真实应用补丁。
   * 越界、非整数、或有交互事务开着时 reject——面板只发合法下标，静默失败会让
   * 用户以为"点了没反应"。
   */
  jumpToHistory(index: number): Promise<void>
}

export const EditorContext = createContext<EditorContextValue | null>(null)

export function useEditor(): EditorContextValue {
  const value = useContext(EditorContext)
  if (value === null) {
    throw new Error('useEditor must be used within an EditorProvider')
  }
  return value
}

/**
 * Selection Draft 操作面（CUT-01C-2）。
 *
 * - `begin(target)` 开启一次 draft 并返回该次计算的**目标快照**（含单调 requestId）；
 * - `incoming(...)` 接收异步计算结果：目标过期则**整条丢弃**（冻结契约的 freshness 判定）；
 * - `confirm()` 把当前预览作为**一笔**主 History 写入（选区 → 图层遮罩），并同步 `pixelSelection`；
 * - `cancel()` / `invalidate()` 直接丢弃，不产生任何历史条目。
 */
export interface SelectionDraftActions {
  begin(target: Omit<SelectionDraftTarget, 'requestId'>, base?: SelectionRaster): SelectionDraftTarget
  incoming(payload: {
    target: SelectionDraftTarget
    coverage: SelectionRaster
    definition?: SelectionDefinition
    operation?: SelectionOperation
  }): void
  /** processor（Rust/WASM）计算完成；token 不匹配时 reducer 会当作迟到结果丢弃。 */
  computed(token: number, coverage: SelectionRaster): void
  /** processor 计算失败：只结束 pending，保留上一次可用预览。 */
  computeFailed(token: number): void
  /**
   * Marquee 工具的原始输入（CUT-02）：抗锯齿栅格化后的覆盖度。
   * `base` 只在第一次输入时采用（既有选区），此后每次刷新都替换 incoming、从 base 重算。
   */
  previewMarquee(payload: { coverage: SelectionRaster; base: SelectionRaster }): void
  /** base 解码完成（已确认选区或空栅格）：解除 baseReady 门控并触发首次计算。 */
  base(coverage: SelectionRaster): void
  setOperation(operation: SelectionOperation): void
  setRefinement(refinement: { expandPx?: number; featherPx?: number }): void
  confirm(): Promise<void>
  cancel(): void
  invalidate(): void
}
