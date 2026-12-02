// 0.4.0-alpha：键位由 ActionDescriptor 派生，分发器与注册表共用同一份描述。
import { describe, expect, it } from 'vitest'

import type { ActionDescriptor } from '../../src/react/actions/types.js'
import { findShortcutAction } from '../../src/react/actions/dispatch.js'
import { getDefaultActionRegistry } from '../../src/react/actions/default-registry.js'
import { builtinActionRegistry } from '../../src/react/actions/builtin.js'

/** 只给分发读的字段，其余按"没按"处理。 */
function key(overrides: Partial<{ key: string; metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean }> = {}) {
  return { key: 'z', metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, ...overrides }
}

function action(id: string, extra: Partial<ActionDescriptor> = {}): ActionDescriptor {
  return { id, labelKey: 'editor.action.' + id, group: 'edit', run: () => {}, ...extra }
}

describe('findShortcutAction', () => {
  it('finds the action whose primary shortcut matches', () => {
    const undo = action('edit.undo', { shortcut: { key: 'z', mod: true } })
    expect(findShortcutAction([undo, action('other')], key({ metaKey: true }), 'mac')).toBe(undo)
  })

  it('finds the action through its alias', () => {
    const redo = action('edit.redo', {
      shortcut: { key: 'z', mod: true, shift: true },
      aliases: [{ key: 'y', mod: true }],
    })
    expect(findShortcutAction([redo], key({ key: 'y', ctrlKey: true }), 'other')).toBe(redo)
  })

  it('keeps registration order as priority when two actions claim a key', () => {
    const first = action('host.first', { shortcut: { key: 'k', mod: true } })
    const second = action('host.second', { shortcut: { key: 'k', mod: true } })
    expect(findShortcutAction([first, second], key({ key: 'k', metaKey: true }), 'mac')).toBe(first)
  })

  it('skips a disabled claimant instead of shadowing an enabled one', () => {
    /*
     * 禁用的动作先注册、先命中：没有门禁时它会把按键整个吞掉，后面那条可用的同键位动作
     * 永远轮不到——按键变成"什么都不做"。传 isEnabled 后命中即保证能跑。
     */
    const disabled = action('host.disabled', { shortcut: { key: 'k', mod: true } })
    const enabled = action('host.enabled', { shortcut: { key: 'k', mod: true } })
    const isEnabled = (candidate: ActionDescriptor) => candidate.id === 'host.enabled'
    expect(findShortcutAction([disabled, enabled], key({ key: 'k', metaKey: true }), 'mac', isEnabled)).toBe(enabled)
    expect(findShortcutAction([disabled], key({ key: 'k', metaKey: true }), 'mac', isEnabled)).toBeUndefined()
  })

  it('returns undefined when nothing claims the key', () => {
    const undo = action('edit.undo', { shortcut: { key: 'z', mod: true } })
    // 没有修饰键、或者修饰键不对，都不算命中。
    expect(findShortcutAction([undo], key({}), 'mac')).toBeUndefined()
    expect(findShortcutAction([undo], key({ key: 'z', ctrlKey: true }), 'mac')).toBeUndefined()
    expect(findShortcutAction([], key({ metaKey: true }), 'mac')).toBeUndefined()
  })
})

describe('getDefaultActionRegistry', () => {
  it('hands out the same registry instance', () => {
    // 菜单栏与 provider 的分发器必须看到同一份动作，否则 Host 追加的动作只有一边认得。
    expect(getDefaultActionRegistry()).toBe(getDefaultActionRegistry())
  })

  it('is the builtin registry itself, not a second copy of it', () => {
    // 两份"内置动作"并存时，按旧文档 register 到 builtinActionRegistry 的动作
    // 对两个分发器都不可见——分叉只是换了个位置。
    expect(getDefaultActionRegistry()).toBe(builtinActionRegistry)
  })

  it('carries the builtin shortcuts and the redo alias', () => {
    const registry = getDefaultActionRegistry()
    expect(registry.get('edit.undo').shortcut).toEqual({ key: 'z', mod: true })
    expect(registry.get('edit.redo').aliases).toEqual([{ key: 'y', mod: true }])
    expect(registry.get('select.all').shortcut).toEqual({ key: 'a', mod: true })
  })
})
