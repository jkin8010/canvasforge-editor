import { describe, expect, it } from 'vitest'
import { ExtensionRegistry } from '../../src/core/index.js'

interface ToolContribution {
  id: string
  label: string
}

describe('ExtensionRegistry', () => {
  it('preserves registration order and unregisters by ownership', () => {
    const registry = new ExtensionRegistry<ToolContribution>('tool')
    const unregisterMove = registry.register({ id: 'move', label: 'Move' })
    registry.register({ id: 'text', label: 'Text' })

    expect(registry.list().map(({ id }) => id)).toEqual(['move', 'text'])

    unregisterMove()
    unregisterMove()
    expect(registry.list().map(({ id }) => id)).toEqual(['text'])
  })

  it('rejects duplicate contribution ids', () => {
    const registry = new ExtensionRegistry<ToolContribution>('tool')
    registry.register({ id: 'move', label: 'Move' })

    expect(() => registry.register({ id: 'move', label: 'Other' }))
      .toThrow('Duplicate tool id: move')
  })

  it('returns a frozen list snapshot', () => {
    const registry = new ExtensionRegistry<ToolContribution>('tool')
    registry.register({ id: 'move', label: 'Move' })

    const snapshot = registry.list()
    expect(Object.isFrozen(snapshot)).toBe(true)

    registry.register({ id: 'text', label: 'Text' })
    expect(snapshot.map(({ id }) => id)).toEqual(['move'])
  })
})
