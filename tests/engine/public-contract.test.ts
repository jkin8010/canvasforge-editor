import { describe, expect, it } from 'vitest'
import { createEngineFactory } from '../../src/engine/index.js'
import { createTestEngine } from '../helpers/test-engine.js'

describe('EditorEngine public contract', () => {
  it('contains no native escape hatches', () => {
    const engine = createTestEngine()

    expect(engine).not.toHaveProperty('getNativeEngine')
    expect(engine).not.toHaveProperty('nativeObject')
    expect(engine).not.toHaveProperty('engineOptions')
  })

  it('returns only declared optional capabilities', () => {
    const textEditing = { begin: () => undefined }
    const engine = createTestEngine({
      capabilities: new Map([['text-editing', textEditing]]),
    })

    expect(engine.capabilities.has('text-editing')).toBe(true)
    expect(engine.getCapability('text-editing')).toBe(textEditing)
    expect(engine.getCapability('brush')).toBeUndefined()
  })

  it('creates a fresh startup-selected engine for each session', () => {
    const factory = createEngineFactory(() => createTestEngine({ id: 'test-v2' }))

    const first = factory.create()
    const second = factory.create()

    expect(first.id).toBe('test-v2')
    expect(second).not.toBe(first)
  })
})
