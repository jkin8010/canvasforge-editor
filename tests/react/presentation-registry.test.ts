import { describe, expect, it, vi } from 'vitest'

import { PresentationRegistry } from '../../src/react/plugins/presentation-registry.js'
import type { ToolPresentationDefinition } from '../../src/react/index.js'

const icon = () => null

function createRegistry(): PresentationRegistry<ToolPresentationDefinition> {
  return new PresentationRegistry(
    'tool presentation',
    (definition) => definition.toolId,
  )
}

describe('PresentationRegistry', () => {
  it('orders definitions by order and then registration sequence', () => {
    const registry = createRegistry()

    registry.register({ toolId: 'later-default', label: 'Later', icon })
    registry.register({ toolId: 'last', label: 'Last', icon, order: 20 })
    registry.register({ toolId: 'first', label: 'First', icon, order: -10 })
    registry.register({ toolId: 'earlier-default', label: 'Earlier', icon })

    expect(registry.getSnapshot().map(({ toolId }) => toolId)).toEqual([
      'first',
      'later-default',
      'earlier-default',
      'last',
    ])
  })

  it('rejects duplicate ids without changing the registry', () => {
    const registry = createRegistry()
    const changed = vi.fn()
    registry.subscribe(changed)
    registry.register({ toolId: 'a', label: 'A', icon })

    expect(() => (
      registry.register({ toolId: 'a', label: 'Again', icon })
    )).toThrow('Duplicate tool presentation id: a')
    expect(registry.get('a')?.label).toBe('A')
    expect(changed).toHaveBeenCalledTimes(1)
  })

  it('caches a frozen snapshot until a registration changes', () => {
    const registry = createRegistry()
    registry.register({ toolId: 'a', label: 'A', icon })

    const first = registry.getSnapshot()
    expect(registry.getSnapshot()).toBe(first)
    expect(Object.isFrozen(first)).toBe(true)

    registry.register({ toolId: 'b', label: 'B', icon })
    const second = registry.getSnapshot()
    expect(second).not.toBe(first)
    expect(registry.getSnapshot()).toBe(second)
  })

  it('emits once per mutation and unregisters idempotently', () => {
    const registry = createRegistry()
    const changed = vi.fn()
    const unsubscribe = registry.subscribe(changed)
    const unregisterB = registry.register({
      toolId: 'b',
      label: 'B',
      icon,
      order: 20,
    })
    registry.register({ toolId: 'a', label: 'A', icon, order: 10 })

    unregisterB()
    unregisterB()
    expect(changed).toHaveBeenCalledTimes(3)

    registry.clear()
    registry.clear()
    expect(changed).toHaveBeenCalledTimes(4)

    unsubscribe()
    unsubscribe()
    registry.register({ toolId: 'c', label: 'C', icon })
    expect(changed).toHaveBeenCalledTimes(4)
  })

  it('does not emit when an old disposer runs after clear', () => {
    const registry = createRegistry()
    const changed = vi.fn()
    registry.subscribe(changed)
    const unregister = registry.register({ toolId: 'a', label: 'A', icon })
    registry.clear()

    unregister()

    expect(changed).toHaveBeenCalledTimes(2)
    expect(registry.getSnapshot()).toEqual([])
  })

  it('does not let an old disposer remove a new registration with the same id', () => {
    const registry = createRegistry()
    const changed = vi.fn()
    registry.subscribe(changed)
    const unregisterOld = registry.register({
      toolId: 'same',
      label: 'Old',
      icon,
    })
    registry.clear()
    registry.register({ toolId: 'same', label: 'New', icon })

    unregisterOld()

    expect(changed).toHaveBeenCalledTimes(3)
    expect(registry.get('same')?.label).toBe('New')
  })
})
