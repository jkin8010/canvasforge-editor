import { describe, expect, it } from 'vitest'

import { combineSelection, validateSelectionDefinition } from '../../../src/core/index.js'
import type { SelectionState } from '../../../src/core/index.js'

const vector = (x: number): SelectionState => ({
  sourceLayerId: 'image',
  sourceRevision: 'source-v1',
  definition: {
    kind: 'vector',
    path: [{ x, y: 0 }, { x: x + 10, y: 0 }, { x: x + 10, y: 10 }],
    fillRule: 'nonzero',
  },
})

describe('selection operations', () => {
  it('replaces the current selection and keeps the incoming revision', () => {
    const result = combineSelection(vector(0), { ...vector(20), sourceRevision: 'source-v2' }, 'replace')
    expect(result.sourceRevision).toBe('source-v2')
    expect(result.definition?.kind).toBe('vector')
    expect(result.definition?.kind === 'vector' ? result.definition.path[0]?.x : undefined).toBe(20)
  })

  it.each(['add', 'subtract', 'intersect'] as const)('represents %s as a serializable expression', (operation) => {
    const result = combineSelection(vector(0), vector(20), operation)
    expect(result.definition).toEqual({
      kind: 'composite',
      operation,
      left: vector(0).definition,
      right: vector(20).definition,
    })
  })

  it('validates raster dimensions and vector geometry before processing', () => {
    expect(validateSelectionDefinition({ kind: 'raster', assetId: '', width: 0, height: 10 })).toEqual([
      'Raster selection asset is required',
      'Raster selection width must be positive',
    ])
    expect(validateSelectionDefinition({ kind: 'vector', path: [{ x: 0, y: 0 }], fillRule: 'nonzero' })).toEqual([
      'Vector selection requires at least three points',
    ])
  })
})
