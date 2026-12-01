// 0.3.0-alpha：Action Registry 的注册语义（唯一 ID、原子批量、订阅、执行）。
import { describe, expect, it, vi } from 'vitest'

import {
  ActionRegistry,
  createActionRegistry,
  isActionChecked,
  isActionEnabled,
  runAction,
} from '../../src/react/actions/registry.js'
import type { ActionDescriptor } from '../../src/react/actions/types.js'
import type { EditorContextValue } from '../../src/react/editor/editor-context.js'
import { createBuiltinActions } from '../../src/react/actions/builtin.js'

function action(id: string, overrides: Partial<ActionDescriptor> = {}): ActionDescriptor {
  return { id, labelKey: 'editor.action.' + id, group: 'edit', run: () => {}, ...overrides }
}

const context = {} as EditorContextValue

describe('ActionRegistry', () => {
  it('keeps list() identity stable and bumps revision only on mutation', () => {
    const registry = createActionRegistry([action('edit.undo')])
    const before = registry.list()
    // useSyncExternalStore 要求「没变更时同一个引用」，否则订阅方会无限重渲染。
    expect(registry.list()).toBe(before)

    const revision = registry.revision
    registry.register(action('edit.redo'))
    expect(registry.revision).toBe(revision + 1)
    expect(registry.list()).not.toBe(before)

    // 删除同样要失效缓存，否则订阅方读到的还是含旧动作的列表。
    expect(registry.unregister('edit.redo')).toBe(true)
    expect(registry.revision).toBe(revision + 2)
    expect(registry.list().some((entry) => entry.id === 'edit.redo')).toBe(false)
  })

  it('rejects duplicate ids instead of silently overwriting', () => {
    const registry = createActionRegistry([action('edit.undo')])
    expect(() => registry.register(action('edit.undo'))).toThrow('Action "edit.undo" is already registered')
    // 批量注册是原子的：整批校验失败时一条都不写进去。
    expect(() => registry.registerAll([action('edit.redo'), action('edit.undo')])).toThrow()
    expect(registry.has('edit.redo')).toBe(false)
  })

  it('throws on an unknown id rather than returning undefined', () => {
    const registry = new ActionRegistry()
    expect(() => registry.get('missing.action')).toThrow('Unknown action "missing.action"')
    expect(registry.has('missing.action')).toBe(false)
  })

  it('lists by group in registration order and supports unregister', () => {
    const registry = createActionRegistry([
      action('edit.undo'),
      action('select.all', { group: 'select' }),
      action('edit.redo'),
    ])

    expect(registry.listByGroup('edit').map((entry) => entry.id)).toEqual(['edit.undo', 'edit.redo'])
    expect(registry.listByGroup('view')).toEqual([])

    expect(registry.unregister('edit.undo')).toBe(true)
    expect(registry.unregister('edit.undo')).toBe(false)
    expect(registry.list().map((entry) => entry.id)).toEqual(['select.all', 'edit.redo'])
  })

  it('isolates a throwing listener so the others still see the change', () => {
    const registry = new ActionRegistry()
    const seen: number[] = []
    registry.subscribe(() => {
      throw new Error('listener exploded')
    })
    registry.subscribe((next) => seen.push(next.revision))
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})

    // 写入已经生效：某个订阅方抛错不该让 register() 失败，也不该吞掉其余订阅方的通知。
    expect(() => registry.register(action('edit.undo'))).not.toThrow()
    expect(seen).toHaveLength(1)
    expect(registry.has('edit.undo')).toBe(true)
    consoleError.mockRestore()
  })

  it('notifies subscribers on change and stops after unsubscribe', () => {
    const registry = new ActionRegistry()
    const listener = vi.fn()
    const unsubscribe = registry.subscribe(listener)

    registry.register(action('edit.undo'))
    expect(listener).toHaveBeenCalledTimes(1)

    unsubscribe()
    registry.register(action('edit.redo'))
    expect(listener).toHaveBeenCalledTimes(1)
  })

  it('treats missing predicates as enabled and unchecked', () => {
    expect(isActionEnabled(action('edit.undo'), context)).toBe(true)
    expect(isActionChecked(action('edit.undo'), context)).toBe(false)

    const guarded = action('edit.undo', {
      isEnabled: () => false,
      isChecked: () => true,
    })
    expect(isActionEnabled(guarded, context)).toBe(false)
    expect(isActionChecked(guarded, context)).toBe(true)
  })

  it('runs sync and async actions uniformly and propagates failures', async () => {
    const sync = action('edit.undo', { run: vi.fn() })
    await expect(runAction(sync, context)).resolves.toBeUndefined()

    const failing = action('edit.redo', {
      run: () => {
        throw new Error('boom')
      },
    })
    await expect(runAction(failing, context)).rejects.toThrow('boom')
  })

  it('refuses to run a disabled action through the public helper', async () => {
    // runAction 是公开 API：绕过 isEnabled 就等于绕过菜单/参数栏的全部门禁，
    // 其中 image.crop.apply 是破坏性的。禁用时必须 reject，且不能碰 run。
    const run = vi.fn()
    const guarded = action('image.crop.apply', {
      isEnabled: () => false,
      disabledReasonKey: 'editor.menu.reason.cropUnavailable',
      run,
    })
    await expect(runAction(guarded, context)).rejects.toThrow('editor.menu.reason.cropUnavailable')
    expect(run).not.toHaveBeenCalled()

    // disabledReason 是状态相关的，优先于静态 key（菜单标题用的就是这个理由）。
    const dynamic = action('layer.warp.begin', {
      isEnabled: () => false,
      disabledReasonKey: 'editor.menu.reason.warpActive',
      disabledReason: () => 'editor.menu.reason.layerLocked',
    })
    await expect(runAction(dynamic, context)).rejects.toThrow('editor.menu.reason.layerLocked')

    // 没有理由可说时给一句可读的兜底，而不是空 message。
    await expect(runAction(action('edit.undo', { isEnabled: () => false }), context))
      .rejects.toThrow('Action "edit.undo" is disabled')
  })

  it('caches listByGroup so it can be used as a store snapshot', () => {
    const registry = createActionRegistry(createBuiltinActions())
    // 调用方常把 () => registry.listByGroup(g) 直接交给 useSyncExternalStore：
    // 每次返回新数组会让 React 认为永远有更新，从而无限重渲染。
    expect(registry.listByGroup('edit')).toBe(registry.listByGroup('edit'))
    const before = registry.listByGroup('edit')
    registry.unregister('edit.undo')
    const after = registry.listByGroup('edit')
    expect(after).not.toBe(before)
    expect(after).toHaveLength(before.length - 1)
  })

  it('ships every builtin action under a unique id and a known group', () => {
    const builtins = createBuiltinActions()
    const ids = builtins.map((entry) => entry.id)
    expect(new Set(ids).size).toBe(ids.length)
    for (const entry of builtins) {
      expect(entry.id.startsWith(entry.group + '.')).toBe(true)
      expect(entry.labelKey.startsWith('editor.action.')).toBe(true)
    }
  })
})