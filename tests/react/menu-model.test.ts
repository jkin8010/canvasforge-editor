// 0.3.0-alpha：Application Menu 的信息架构约束（动作只出现在一个菜单、没有孤儿动作）。
import { describe, expect, it } from 'vitest'

import { APPLICATION_MENUS, collectMenuActionIds } from '../../src/react/workspace/menu-model.js'
import { builtinActionRegistry, createBuiltinActions } from '../../src/react/actions/builtin.js'

describe('application menu model', () => {
  it('lists every menu exactly once in a stable order', () => {
    expect(APPLICATION_MENUS.map((menu) => menu.id)).toEqual(['edit', 'select', 'image', 'layer', 'view'])
  })

  it('references only registered actions and never repeats one', () => {
    const ids = collectMenuActionIds()
    expect(new Set(ids).size).toBe(ids.length)
    for (const id of ids) expect(builtinActionRegistry.has(id)).toBe(true)
  })

  it('puts each action in the menu that matches its group and leaves none orphaned', () => {
    for (const menu of APPLICATION_MENUS) {
      for (const item of menu.items) {
        if (item.kind !== 'action') continue
        expect(builtinActionRegistry.get(item.id).group).toBe(menu.id)
      }
    }

    const listed = new Set(collectMenuActionIds())
    const unlisted = createBuiltinActions()
      .map((entry) => entry.id)
      .filter((id) => !listed.has(id))
    expect(unlisted).toEqual([])
  })

  it('keeps separators out of the action id list', () => {
    const separators = APPLICATION_MENUS.flatMap((menu) =>
      menu.items.filter((item) => item.kind === 'separator').map((item) => item.id),
    )
    expect(separators.length).toBeGreaterThan(0)
    for (const id of separators) expect(collectMenuActionIds()).not.toContain(id)
  })
})