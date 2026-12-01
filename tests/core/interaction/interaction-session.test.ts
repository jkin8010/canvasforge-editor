import { describe, expect, it } from 'vitest'

import { InteractionSessionStore } from '../../../src/core/interaction/interaction-session.js'

describe('InteractionSessionStore', () => {
  it('keeps only runtime interaction state and latest patches', () => {
    const store = new InteractionSessionStore()
    const session = store.begin({ id: 'interaction-1', label: 'Move', mode: 'move', nodeIds: ['a'] })

    expect(session.id).toBe('interaction-1')
    expect(store.current?.nodeIds).toEqual(['a'])

    const patches = [{ op: 'replace' as const, path: ['layers', 'a', 'transform', 'x'], value: 42 }]
    store.update(patches)
    patches[0]!.value = 84

    expect(store.current?.latestPatches[0]).toMatchObject({ value: 42 })
    expect(store.commit()?.latestPatches[0]).toMatchObject({ value: 42 })
    expect(store.current).toBeNull()
  })

  it('clears a cancelled session and rejects overlapping sessions', () => {
    const store = new InteractionSessionStore()
    store.begin({ id: 'interaction-1', label: 'Resize' })

    expect(() => store.begin({ id: 'interaction-2', label: 'Rotate' })).toThrow(
      'An interaction session is already active',
    )
    expect(store.cancel()?.id).toBe('interaction-1')
    expect(store.cancel()).toBeUndefined()
  })
})
