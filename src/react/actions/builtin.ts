import type { ActionDescriptor } from './types.js'
import { createActionRegistry } from './registry.js'
import type { EditorContextValue } from '../editor/editor-context.js'

const NO_HISTORY = 'editor.menu.reason.noHistory'
const NO_SELECTION_TARGET = 'editor.menu.reason.noSelectionTarget'
const NO_CROP_FRAME = 'editor.menu.reason.noCropFrame'
const WARP_ACTIVE = 'editor.menu.reason.warpActive'
const NO_WARP_DRAFT = 'editor.menu.reason.noWarpDraft'
const TEXTURE_ACTIVE = 'editor.menu.reason.textureActive'
const NO_TEXTURE_DRAFT = 'editor.menu.reason.noTextureDraft'
const TRIM_EDITING = 'editor.menu.reason.trimEditing'

/**
 * 选区动作是否真的能跑。
 *
 * 早先这里用 `editTarget !== null` 做门禁，可 `null` 恰恰表示**文档级作用域**（选区照样可用），
 * 结果是"必须恰好选中一个图层菜单才亮"，而同一批快捷键一直能按。真正的不可用只有一种：
 * mask 作用域，且该图层还没有蒙版资产。
 */
function selectTargetAvailable(context: EditorContextValue): boolean {
  const target = context.editTarget
  if (target === null || target.kind === 'content') return true
  return context.document.layers[target.layerId]?.mask !== undefined
}

/**
 * 内置动作集。
 *
 * 只包已经存在的编辑器能力：这里不允许"为了菜单好看"新增半成品命令。
 * 每个动作都直连 EditorContextValue 上的方法，菜单因此不可能与画布/面板行为分叉。
 */
export function createBuiltinActions(): readonly ActionDescriptor[] {
  return [
    {
      id: 'edit.undo',
      labelKey: 'editor.action.undo',
      group: 'edit',
      shortcut: { key: 'z', mod: true },
      disabledReasonKey: NO_HISTORY,
      isEnabled: (context) => context.history.canUndo,
      run: (context) => context.undo(),
    },
    {
      id: 'edit.redo',
      labelKey: 'editor.action.redo',
      group: 'edit',
      shortcut: { key: 'z', mod: true, shift: true },
      disabledReasonKey: NO_HISTORY,
      isEnabled: (context) => context.history.canRedo,
      run: (context) => context.redo(),
    },
    {
      id: 'select.all',
      labelKey: 'editor.action.selectAll',
      group: 'select',
      shortcut: { key: 'a', mod: true },
      disabledReasonKey: NO_SELECTION_TARGET,
      isEnabled: selectTargetAvailable,
      run: async (context) => {
        const applied = await context.selectionCommands.selectAll()
        if (!applied) throw new Error('select.all found no selection target')
      },
    },
    {
      id: 'select.invert',
      labelKey: 'editor.action.invertSelection',
      group: 'select',
      shortcut: { key: 'i', mod: true, shift: true },
      disabledReasonKey: NO_SELECTION_TARGET,
      isEnabled: selectTargetAvailable,
      run: async (context) => {
        const applied = await context.selectionCommands.invertSelection()
        if (!applied) throw new Error('select.invert found no selection target')
      },
    },
    {
      id: 'select.deselect',
      labelKey: 'editor.action.deselect',
      group: 'select',
      shortcut: { key: 'd', mod: true },
      disabledReasonKey: NO_SELECTION_TARGET,
      isEnabled: selectTargetAvailable,
      run: (context) => {
        context.selectionCommands.deselect()
      },
    },
    {
      id: 'image.crop.apply',
      labelKey: 'editor.action.applyCrop',
      group: 'image',
      shortcut: { key: 'Enter' },
      disabledReasonKey: NO_CROP_FRAME,
      /*
       * Trim 模式下的 `cropFrame` 是 **Trim 草稿**（只写元数据），不是裁切框。
       * 那时点「应用裁切」会执行破坏性画布裁切——和参数栏的 Enter 语义直接相反。
       */
      isEnabled: (context) => context.cropFrame !== null && !context.trimEditing,
      disabledReason: (context) => (context.trimEditing ? TRIM_EDITING : undefined),
      run: async (context) => {
        await context.applyCrop()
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
      isEnabled: (context) => context.warpSession.status === 'idle',
      run: (context) => {
        context.beginWarp()
      },
    },
    {
      id: 'layer.warp.apply',
      labelKey: 'editor.action.applyWarp',
      group: 'layer',
      disabledReasonKey: NO_WARP_DRAFT,
      isEnabled: (context) => context.warpSession.status === 'editing',
      run: async (context) => {
        await context.applyWarp()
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
      isEnabled: (context) => context.textureSession.status === 'idle',
      run: (context) => context.openTexturePicker(),
    },
    {
      id: 'layer.texture.apply',
      labelKey: 'editor.action.applyTexture',
      group: 'layer',
      disabledReasonKey: NO_TEXTURE_DRAFT,
      isEnabled: (context) => context.textureSession.status === 'editing',
      run: async (context) => {
        await context.applyTexture()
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
 * 缺省注册表：内置动作已就绪，Host 可继续 `register` 自己的动作或整体替换。
 *
 * 用模块级单例而不是每次渲染新建：菜单的开关不应因为父组件重渲染而丢失注册状态。
 *
 * **这是全进程共享的可变单例**：任何一处 `register`/`unregister` 都会改变所有工作台
 * （含 mask 弹窗里内嵌的 EditorWorkspace）看到的菜单。需要"每个工作台自己的动作集"时，
 * 用 `createActionRegistry(createBuiltinActions())` 造独立实例，再通过
 * `<EditorWorkspace actionRegistry={...} />` 注入。
 */
export const builtinActionRegistry = createActionRegistry(createBuiltinActions())
