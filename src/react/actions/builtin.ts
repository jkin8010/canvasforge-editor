import type { ActionDescriptor } from './types.js'
import { createActionRegistry } from './registry.js'

const NO_HISTORY = 'editor.menu.reason.noHistory'
const NO_SELECTION_TARGET = 'editor.menu.reason.noSelectionTarget'
const NO_CROP_FRAME = 'editor.menu.reason.noCropFrame'
const WARP_ACTIVE = 'editor.menu.reason.warpActive'
const NO_WARP_DRAFT = 'editor.menu.reason.noWarpDraft'
const TEXTURE_ACTIVE = 'editor.menu.reason.textureActive'
const NO_TEXTURE_DRAFT = 'editor.menu.reason.noTextureDraft'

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
      isEnabled: (context) => context.editTarget !== null,
      run: async (context) => {
        await context.selectionCommands.selectAll()
      },
    },
    {
      id: 'select.invert',
      labelKey: 'editor.action.invertSelection',
      group: 'select',
      shortcut: { key: 'i', mod: true, shift: true },
      disabledReasonKey: NO_SELECTION_TARGET,
      isEnabled: (context) => context.editTarget !== null,
      run: async (context) => {
        await context.selectionCommands.invertSelection()
      },
    },
    {
      id: 'select.deselect',
      labelKey: 'editor.action.deselect',
      group: 'select',
      shortcut: { key: 'd', mod: true },
      disabledReasonKey: NO_SELECTION_TARGET,
      isEnabled: (context) => context.editTarget !== null,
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
      isEnabled: (context) => context.cropFrame !== null,
      run: async (context) => {
        await context.applyCrop()
      },
    },
    {
      id: 'image.crop.cancel',
      labelKey: 'editor.action.cancelCrop',
      group: 'image',
      disabledReasonKey: NO_CROP_FRAME,
      isEnabled: (context) => context.cropFrame !== null,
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
      isEnabled: (context) => context.warpSession.status !== 'idle',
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
      isEnabled: (context) => context.textureSession.status !== 'idle',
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
 */
export const builtinActionRegistry = createActionRegistry(createBuiltinActions())
