import type { ActionDescriptor } from './types.js'
import { createActionRegistry } from './registry.js'
import type { EditorContextValue } from '../editor/editor-context.js'
import { resolveSelectionScope } from '../editor/selection-scope.js'
import { normalizeCropRect } from '../crop/crop-document.js'
import { canApplyWarp, type WarpSessionStatus } from '../warp/warp-session.js'
import { hasTextureChange, type TextureSessionStatus } from '../texture/texture-session.js'
import { warpEntryGate, textureEntryGate, type LayerEntryFailure } from './layer-entry.js'

const NO_UNDO_HISTORY = 'editor.menu.reason.noUndoHistory'
const NO_REDO_HISTORY = 'editor.menu.reason.noRedoHistory'
const NO_SELECTION_TARGET = 'editor.menu.reason.noSelectionTarget'
const NO_CROP_FRAME = 'editor.menu.reason.noCropFrame'
const NO_WARP_CHANGE = 'editor.menu.reason.noWarpChange'
const NO_TEXTURE_CHANGE = 'editor.menu.reason.noTextureChange'
const NO_IMAGE_LAYER = 'editor.menu.reason.noImageLayer'
const LAYER_LOCKED = 'editor.menu.reason.layerLocked'
const LAYER_NO_SOURCE = 'editor.menu.reason.noSourceAsset'
const LAYER_SVG_SOURCE = 'editor.menu.reason.svgSource'
const LAYER_NO_DIMENSION = 'editor.menu.reason.noDimension'
const ACTION_FAILED = 'editor.menu.reason.actionFailed'
const CROP_IN_PLACE = 'tool.canvasforge.builtin.crop.inPlace'
const CROP_INVALID = 'tool.canvasforge.builtin.crop.invalid'
const WARP_UNAVAILABLE = 'editor.menu.reason.warpUnavailable'
const TEXTURE_UNAVAILABLE = 'editor.menu.reason.textureUnavailable'
const WARP_ACTIVE = 'editor.menu.reason.warpActive'
const NO_WARP_DRAFT = 'editor.menu.reason.noWarpDraft'
const TEXTURE_ACTIVE = 'editor.menu.reason.textureActive'
const NO_TEXTURE_DRAFT = 'editor.menu.reason.noTextureDraft'
const TRIM_EDITING = 'editor.menu.reason.trimEditing'

/**
 * 选区动作是否真的能跑。
 *
 * 判定只有一份：resolveSelectionScope（与 selectionCommands 内部用的是同一个函数）。
 * 这里不再自己写一份更弱的拷贝——那样「菜单亮着、命令却返回 false」的分叉迟早会回来。
 */
function selectionAvailable(context: EditorContextValue): boolean {
  return resolveSelectionScope(context.document, context.editTarget) !== undefined
}

/**
 * 入口失败原因 → 禁用理由 key。
 *
 * 「先选中图层」与「图层锁了」「源是 SVG」是三种不同的处境，用一句话糊过去会让用户
 * 反复点同一项。只有确实没有图片图层时才说"选图层"。
 */
function entryReasonKey(failure: LayerEntryFailure | undefined, unsupportedKey: string): string {
  /*
   * 只有 'unsupported' 才该把责任推给构建（processor 缺能力/方法）。SVG 源、缺尺寸、
   * 缺源资产都是"这个图层不行"，说成"当前构建不支持"会让用户反复点同一个灰项。
   */
  if (failure === 'noImageLayer') return NO_IMAGE_LAYER
  if (failure === 'layerLocked') return LAYER_LOCKED
  if (failure === 'noSourceAsset') return LAYER_NO_SOURCE
  if (failure === 'svgSource') return LAYER_SVG_SOURCE
  if (failure === 'noDimension') return LAYER_NO_DIMENSION
  return unsupportedKey
}

/** 会话里是否已有进行中的草稿（editing/applying）；applied 允许重新进入。 */
function draftOpen(status: WarpSessionStatus | TextureSessionStatus): boolean {
  return status === 'editing' || status === 'applying'
}

/**
 * 「为什么现在不能应用裁切」——参数栏与菜单共用这一个判定。
 *
 * 注意不能用 `cropNoticeKey` 当理由：它只在 applyCrop() 失败时才写，草稿还没尝试过应用
 * 的时候是 null，于是禁用提示会说「没有裁切草稿」——可草稿明明在，只是原地裁切/矩形非法。
 * 这里直接从 createCropPatches 的 reason 派生，和参数栏的 notice 用的是同一批 key。
 */
function cropRejectionReason(context: EditorContextValue): string | undefined {
  if (context.trimEditing) return TRIM_EDITING
  const frame = context.cropFrame
  if (frame === null) return NO_CROP_FRAME
  /*
   * 只做判定，不建补丁集：createCropPatches 会为每个图层建 transform 补丁并重建 guides，
   * 而这里一个 render 内会被问两三次（isEnabled + disabledReason + runAction）。
   * 判定口径与它一致：先规范化，再看是否与整幅画布重合。
   */
  try {
    const canvas = context.document.canvas
    const rect = normalizeCropRect(frame, { width: canvas.width, height: canvas.height })
    if (rect === undefined) return CROP_INVALID
    const inPlace = rect.x === 0 && rect.y === 0 && rect.width === canvas.width && rect.height === canvas.height
    return inPlace ? CROP_IN_PLACE : undefined
  } catch {
    /* 文档缺字段不能让整条菜单栏在 render 期白屏。 */
    return CROP_INVALID
  }
}

/** 变形入口不可用的理由；与 beginWarp() 的实际判定同源。 */
function warpRejectionReason(context: EditorContextValue): string | undefined {
  if (draftOpen(context.warpSession.status)) return WARP_ACTIVE
  const gate = warpEntryGate(context)
  return gate.enabled ? undefined : entryReasonKey(gate.failure, WARP_UNAVAILABLE)
}

/** 贴图入口不可用的理由；与 beginTexture() 的实际判定同源。 */
function textureRejectionReason(context: EditorContextValue): string | undefined {
  if (draftOpen(context.textureSession.status)) return TEXTURE_ACTIVE
  const gate = textureEntryGate(context)
  return gate.enabled ? undefined : entryReasonKey(gate.failure, TEXTURE_UNAVAILABLE)
}

/**
 * 内置动作集。
 *
 * 只包已经存在的编辑器能力：这里不允许「为了菜单好看」新增半成品命令。
 * 每个动作都直连 EditorContextValue 上的方法，菜单因此不可能与画布/面板行为分叉。
 *
 * 失败一律抛错（onActionError 会拿到），不做「点了没反应」的静默 no-op。
 */
export function createBuiltinActions(): readonly ActionDescriptor[] {
  return [
    {
      id: 'edit.undo',
      labelKey: 'editor.action.undo',
      group: 'edit',
      shortcut: { key: 'z', mod: true },
      disabledReasonKey: NO_UNDO_HISTORY,
      isEnabled: (context) => context.history.canUndo,
      run: (context) => context.undo(),
    },
    {
      id: 'edit.redo',
      labelKey: 'editor.action.redo',
      group: 'edit',
      shortcut: { key: 'z', mod: true, shift: true },
      /* Ctrl+Y 是 Windows 侧的肌肉记忆：菜单只显示主键位，但分发器也要认得它。 */
      aliases: [{ key: 'y', mod: true }],
      disabledReasonKey: NO_REDO_HISTORY,
      isEnabled: (context) => context.history.canRedo,
      run: (context) => context.redo(),
    },
    {
      id: 'select.all',
      labelKey: 'editor.action.selectAll',
      group: 'select',
      shortcut: { key: 'a', mod: true },
      disabledReasonKey: NO_SELECTION_TARGET,
      isEnabled: selectionAvailable,
      run: async (context) => {
        const applied = await context.selectionCommands.selectAll()
        if (!applied) throw new Error(NO_SELECTION_TARGET)
      },
    },
    {
      id: 'select.invert',
      labelKey: 'editor.action.invertSelection',
      group: 'select',
      shortcut: { key: 'i', mod: true, shift: true },
      disabledReasonKey: NO_SELECTION_TARGET,
      isEnabled: selectionAvailable,
      run: async (context) => {
        const applied = await context.selectionCommands.invertSelection()
        if (!applied) throw new Error(NO_SELECTION_TARGET)
      },
    },
    {
      id: 'select.deselect',
      labelKey: 'editor.action.deselect',
      group: 'select',
      shortcut: { key: 'd', mod: true },
      /*
       * 不设门禁：取消选择是幂等的，provider 的 Cmd/Ctrl+D 与 Masks 面板都从不置灰。
       * 早先这里复用「有选区目标」门禁，结果蒙版作用域无资产时菜单灰着、快捷键却照样生效。
       */
      run: (context) => {
        context.selectionCommands.deselect()
      },
    },
    {
      id: 'image.crop.apply',
      labelKey: 'editor.action.applyCrop',
      group: 'image',
      /*
       * 没有 shortcut：Enter 属于裁切/Trim 参数栏的上下文快捷键（crop-options 在捕获阶段接管它，
       * Trim 时是「应用 Trim」）。写进共享描述符会让未来的快捷键分发器在输入框里抢走 Enter。
       */
      disabledReasonKey: NO_CROP_FRAME,
      /*
       * Trim 模式下的 cropFrame 是 Trim 草稿（只写元数据），不是裁切框；
       * 那时点「应用裁切」会执行破坏性画布裁切，和参数栏的 Enter 语义直接相反。
       * 原地裁切（矩形 == 整幅画布）与非法矩形都返回 applied: false，
       * 这里必须与参数栏的 canApply 用同一个判定，否则菜单亮着、点了只写一条提示。
       */
      isEnabled: (context) => cropRejectionReason(context) === undefined,
      disabledReason: cropRejectionReason,
      run: async (context) => {
        const applied = await context.applyCrop()
        /*
         * 不能读 context.cropNoticeKey：它是 run 之前那次 render 的快照，applyCrop() 通过
         * setState 写失败原因，快照里永远是旧值。真实原因由参数栏显示，这里只报"没成功"。
         */
        if (!applied) throw new Error(ACTION_FAILED)
      },
    },
    {
      id: 'image.crop.cancel',
      labelKey: 'editor.action.cancelCrop',
      group: 'image',
      disabledReasonKey: NO_CROP_FRAME,
      isEnabled: (context) => context.cropFrame !== null || context.trimEditing,
      run: (context) => context.cancelCrop(),
    },
    {
      id: 'layer.warp.begin',
      labelKey: 'editor.action.beginWarp',
      group: 'layer',
      disabledReasonKey: WARP_ACTIVE,
      /*
       * 与 beginWarp() 和图层右键菜单同一套前置条件：可重采样的目标图层 + 后端实现并声明
       * local-warp + 没有进行中的草稿。applied 允许重新进入——成功应用后没有别的动作会
       * 把会话拉回 idle。
       */
      isEnabled: (context) => warpRejectionReason(context) === undefined,
      disabledReason: warpRejectionReason,
      run: (context) => {
        /* beginWarp() 用 setState 写失败原因，读不到；参数栏会把它显示出来。 */
        if (!context.beginWarp()) throw new Error(ACTION_FAILED)
      },
    },
    {
      id: 'layer.warp.apply',
      labelKey: 'editor.action.applyWarp',
      group: 'layer',
      disabledReasonKey: NO_WARP_DRAFT,
      /* 与 WarpOptionsBar 的 canApply 同一个判定：没有净位移就没有可确认的东西。 */
      isEnabled: (context) => canApplyWarp(context.warpSession),
      disabledReason: (context) => (
        context.warpSession.status === 'editing' ? NO_WARP_CHANGE : NO_WARP_DRAFT
      ),
      run: async (context) => {
        const applied = await context.applyWarp()
        if (!applied) throw new Error(ACTION_FAILED)
      },
    },
    {
      id: 'layer.warp.cancel',
      labelKey: 'editor.action.cancelWarp',
      group: 'layer',
      disabledReasonKey: NO_WARP_DRAFT,
      // applying 期间也禁用：落盘在途时取消会留下半提交文档（与 WarpOptionsBar 一致）。
      isEnabled: (context) => context.warpSession.status === 'editing',
      run: (context) => context.cancelWarp(),
    },
    {
      id: 'layer.texture.begin',
      labelKey: 'editor.action.beginTexture',
      group: 'layer',
      disabledReasonKey: TEXTURE_ACTIVE,
      isEnabled: (context) => textureRejectionReason(context) === undefined,
      disabledReason: textureRejectionReason,
      run: (context) => context.openTexturePicker(),
    },
    {
      id: 'layer.texture.apply',
      labelKey: 'editor.action.applyTexture',
      group: 'layer',
      disabledReasonKey: NO_TEXTURE_DRAFT,
      isEnabled: (context) => hasTextureChange(context.textureSession),
      disabledReason: (context) => (
        context.textureSession.status === 'editing' ? NO_TEXTURE_CHANGE : NO_TEXTURE_DRAFT
      ),
      run: async (context) => {
        const applied = await context.applyTexture()
        if (!applied) throw new Error(ACTION_FAILED)
      },
    },
    {
      id: 'layer.texture.cancel',
      labelKey: 'editor.action.cancelTexture',
      group: 'layer',
      disabledReasonKey: NO_TEXTURE_DRAFT,
      // 同 warp：applying 期间取消会产生半提交（TextureOptionsBar 用 disabled={!editing || busy}）。
      isEnabled: (context) => context.textureSession.status === 'editing',
      run: (context) => context.cancelTexture(),
    },
    {
      id: 'view.background.document',
      labelKey: 'editor.action.backgroundDocument',
      group: 'view',
      isChecked: (context) => context.backgroundPreview === 'document',
      run: (context) => context.setBackgroundPreview('document'),
    },
    {
      id: 'view.background.transparent',
      labelKey: 'editor.action.backgroundTransparent',
      group: 'view',
      isChecked: (context) => context.backgroundPreview === 'transparent',
      run: (context) => context.setBackgroundPreview('transparent'),
    },
    {
      id: 'view.background.black',
      labelKey: 'editor.action.backgroundBlack',
      group: 'view',
      isChecked: (context) => context.backgroundPreview === 'black',
      run: (context) => context.setBackgroundPreview('black'),
    },
    {
      id: 'view.background.white',
      labelKey: 'editor.action.backgroundWhite',
      group: 'view',
      isChecked: (context) => context.backgroundPreview === 'white',
      run: (context) => context.setBackgroundPreview('white'),
    },
  ]
}

/**
 * 缺省注册表：内置动作已就绪，Host 可继续 register 自己的动作或整体替换。
 *
 * 这是全进程共享的可变单例：任何一处 register/unregister 都会改变所有工作台
 * （含 mask 弹窗里内嵌的 EditorWorkspace）看到的菜单，而 registerAll 对重复 ID 抛错——
 * Host 在 effect 里注册动作时，StrictMode/HMR 的第二次调用会直接失败。
 * 需要「每个工作台自己的动作集」时，用 createActionRegistry(createBuiltinActions()) 造独立实例，
 * 再通过 <EditorWorkspace actionRegistry={...} /> 注入（MenuBar 默认就是这么做的）。
 */
export const builtinActionRegistry = createActionRegistry(createBuiltinActions())
