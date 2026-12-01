import { describe, expect, it } from 'vitest'
import { isBlendMode, toCanvasBlendMode, validateBlendMode } from '../../../src/core/index.js'

describe('blend modes', () => {
  it('accepts canonical Canvas modes and the legacy normal alias', () => {
    expect(isBlendMode('multiply')).toBe(true)
    expect(isBlendMode('normal')).toBe(true)
    expect(toCanvasBlendMode('normal')).toBe('source-over')
    expect(toCanvasBlendMode('screen')).toBe('screen')
  })

  it('rejects arbitrary compositor values', () => {
    expect(validateBlendMode('not-a-mode')).toEqual(['Unsupported blend mode: not-a-mode'])
  })
})
