/**
 * 图层右键菜单的裁剪与条件隐藏。
 *
 * 背景：菜单原有 16 项且条件不满足时只置灰，满屏灰项是普通用户的主要困惑来源。
 * Host 需要能按白名单裁剪，并让不适用的项**从菜单消失**（而非置灰）。
 */

import { describe, expect, it } from 'vitest'

import { applyMenuConfig, type LayerActionsMenuContext } from '../../src/react/plugins/builtin/layer-actions-menu.js'
import type { ContextMenuItem } from '../../src/react/components/context-menu.js'

const ITEMS: ContextMenuItem[] = [
  { id: 'delete', label: '删除', onSelect: () => {} },
  { id: 'duplicate', label: '复制', onSelect: () => {} },
  { id: 'group', label: '编组', onSelect: () => {} },
  { id: 'apply-texture', label: '应用贴图', onSelect: () => {} },
  { id: 'raster-mask-from-layer', label: '从选区建立蒙版', onSelect: () => {} },
  { id: 'trim-transparent', label: '透明边界裁剪', onSelect: () => {} },
]

function context(overrides: Partial<LayerActionsMenuContext> = {}): LayerActionsMenuContext {
  return {
    layer: undefined,
    hasSelection: false,
    isImageLayer: false,
    isPngAsset: false,
    hasMask: false,
    ...overrides,
  }
}

const ids = (items: ContextMenuItem[]): string[] => items.map((item) => item.id)

describe('applyMenuConfig', () => {
  it('returns every item when no config is given', () => {
    // 向后兼容：既有使用方不传 config，行为不变。
    expect(ids(applyMenuConfig(ITEMS, undefined, context()))).toEqual(ids(ITEMS))
  })

  it('keeps only the whitelisted actions', () => {
    const result = applyMenuConfig(ITEMS, { actions: ['delete', 'duplicate'] }, context())
    expect(ids(result)).toEqual(['delete', 'duplicate'])
  })

  it('uses the whitelist order', () => {
    const result = applyMenuConfig(ITEMS, { actions: ['trim-transparent', 'delete'] }, context())
    expect(ids(result)).toEqual(['trim-transparent', 'delete'])
  })

  it('ignores unknown action ids instead of throwing', () => {
    const result = applyMenuConfig(ITEMS, { actions: ['delete', 'not-a-real-action'] }, context())
    expect(ids(result)).toEqual(['delete'])
  })

  it('returns an empty menu for an empty whitelist', () => {
    expect(applyMenuConfig(ITEMS, { actions: [] }, context())).toEqual([])
  })
})

describe('visible predicate', () => {
  const config = {
    actions: ids(ITEMS),
    visible: (id: string, ctx: LayerActionsMenuContext): boolean => {
      if (id === 'raster-mask-from-layer') return ctx.hasSelection
      if (id === 'trim-transparent') return (ctx.isPngAsset || ctx.hasMask) && ctx.isImageLayer
      return true
    },
  }

  it('hides the mask action when there is no selection', () => {
    const result = applyMenuConfig(ITEMS, config, context({ isImageLayer: true }))
    expect(ids(result)).not.toContain('raster-mask-from-layer')
  })

  it('shows the mask action once a selection exists', () => {
    const result = applyMenuConfig(ITEMS, config, context({ hasSelection: true }))
    expect(ids(result)).toContain('raster-mask-from-layer')
  })

  it('hides the trim action for a non-image layer', () => {
    const result = applyMenuConfig(ITEMS, config, context({ isPngAsset: true }))
    expect(ids(result)).not.toContain('trim-transparent')
  })

  it('shows the trim action for a PNG image layer', () => {
    const result = applyMenuConfig(ITEMS, config, context({ isImageLayer: true, isPngAsset: true }))
    expect(ids(result)).toContain('trim-transparent')
  })

  it('shows the trim action for an image layer carrying a mask', () => {
    const result = applyMenuConfig(ITEMS, config, context({ isImageLayer: true, hasMask: true }))
    expect(ids(result)).toContain('trim-transparent')
  })

  it('hides the trim action for a non-PNG image without a mask', () => {
    const result = applyMenuConfig(ITEMS, config, context({ isImageLayer: true }))
    expect(ids(result)).not.toContain('trim-transparent')
  })

  it('applies the whitelist before the predicate', () => {
    // 不在白名单里的项即使谓词返回 true 也不渲染。
    const result = applyMenuConfig(ITEMS, {
      actions: ['delete'],
      visible: () => true,
    }, context({ hasSelection: true }))
    expect(ids(result)).toEqual(['delete'])
  })
})
