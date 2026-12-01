import type { ActionDescriptor } from './types.js'
import { createActionRegistry } from './registry.js'
import type { EditorContextValue } from '../editor/editor-context.js'
import { resolveSelectionScope } from '../editor/selection-scope.js'
import { createCropPatches } from '../crop/crop-document.js'
import { canApplyWarp } from '../warp/warp-session.js'
import { hasTextureChange } from '../texture/texture-session.js'

const NO_UNDO_HISTORY = 'editor.menu.reason.noUndoHistory'
const NO_REDO_HISTORY = 'editor.menu.reason.noRedoHistory'
const NO_SELECTION_TARGET = 'editor.menu.reason.noSelectionTarget'
const NO_CROP_FRAME = 'editor.menu.reason.noCropFrame'
const NO_WARP_CHANGE = 'editor.menu.reason.noWarpChange'
const NO_TEXTURE_CHANGE = 'editor.menu.reason.noTextureChange'
const NO_IMAGE_LAYER = 'editor.menu.reason.noImageLayer'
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
 * 变形/贴图的入口目标：编辑目标图层或选区里必须有一个图片图层。
 *
 * 与 beginWarp() / beginTexture() 的解析顺序一致（编辑目标优先，再看选区），
 * 否则菜单会亮着、点了却只弹一句「请先选中图层」。
 */
function hasImageTarget(context: EditorContextValue): boolean {
  const candidateIds = [context.editTarget?.layerId, ...context.selection]
  return candidateIds.some((id) => typeof id === 'string' && context.document.layers[id]?.type === 'image')
}

/** 会话里是否已有进行中的草稿（editing/applying）；applied 允许重新进入。 */
function draftOpen(status: string): boolean {
  return status === 'editing' || status === 'applying'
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
      isEnabled: (context) => {
        if (context.cropFrame === null || context.trimEditing) return false
        return createCropPatches(context.document, context.cropFrame).applied
      },
      disabledReason: (context) => {
        if (context.trimEditing) return TRIM_EDITING
        if (context.cropFrame === null) return undefined
        return context.cropNoticeKey ?? NO_CROP_FRAME
      },
      run: async (context) => {
        const applied = await context.applyCrop()
        if (!applied) throw new Error(context.cropNoticeKey ?? NO_CROP_FRAME)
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
       * 与图层右键菜单同一套前置条件：图片图层 + processor 具备 local-warp + 没有进行中的草稿。
       * applied 允许重新进入——成功应用后没有别的动作会把会话拉回 idle。
       */
      isEnabled: (context) => (
        hasImageTarget(context)
        && context.processor?.capabilities.has('local-warp') === true
        && !draftOpen(context.warpSession.status)
      ),
      disabledReason: (context) => {
        if (!hasImageTarget(context)) return NO_IMAGE_LAYER
        if (context.processor?.capabilities.has('local-warp') !== true) return WARP_UNAVAILABLE
        if (draftOpen(context.warpSession.status)) return WARP_ACTIVE
        return undefined
      },
      run: (context) => {
        if (!context.beginWarp()) {
          throw new Error(context.warpSession.noticeKey ?? WARP_UNAVAILABLE)
        }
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
        if (!applied) throw new Error(context.warpSession.noticeKey ?? NO_WARP_DRAFT)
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
      isEnabled: (context) => (
        hasImageTarget(context)
        && context.processor?.capabilities.has('texture-composite') === true
        && !draftOpen(context.textureSession.status)
      ),
      disabledReason: (context) => {
        if (!hasImageTarget(context)) return NO_IMAGE_LAYER
        if (context.processor?.capabilities.has('texture-composite') !== true) return TEXTURE_UNAVAILABLE
        if (draftOpen(context.textureSession.status)) return TEXTURE_ACTIVE
        return undefined
      },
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
        if (!applied) throw new Error(context.textureSession.noticeKey ?? NO_TEXTURE_DRAFT)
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
