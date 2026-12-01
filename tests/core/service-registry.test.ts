import { describe, expect, it, vi } from 'vitest'
import { ServiceRegistry, createServiceToken } from '../../src/core/index.js'

interface Saver {
  save(): Promise<void>
}

const SaverToken = createServiceToken<Saver>('document.repository')

describe('ServiceRegistry', () => {
  it('provides and unregisters a typed service', () => {
    const registry = new ServiceRegistry()
    const saver = { save: vi.fn(async () => undefined) }
    const unregister = registry.provide(SaverToken, saver)

    expect(registry.get(SaverToken)).toBe(saver)
    expect(registry.require(SaverToken)).toBe(saver)

    unregister()
    unregister()
    expect(registry.get(SaverToken)).toBeUndefined()
  })

  it('rejects duplicate providers', () => {
    const registry = new ServiceRegistry()
    registry.provide(SaverToken, { save: async () => undefined })

    expect(() => registry.provide(SaverToken, {
      save: async () => undefined,
    })).toThrow('Service already provided: document.repository')
  })

  it('reports a missing required service', () => {
    const registry = new ServiceRegistry()

    expect(() => registry.require(SaverToken))
      .toThrow('Service not provided: document.repository')
  })

  it('clears every provider', () => {
    const registry = new ServiceRegistry()
    const OtherToken = createServiceToken<{ value: number }>('other')
    registry.provide(SaverToken, { save: async () => undefined })
    registry.provide(OtherToken, { value: 1 })

    registry.clear()

    expect(registry.get(SaverToken)).toBeUndefined()
    expect(registry.get(OtherToken)).toBeUndefined()
  })
})
