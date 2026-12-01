import { describe, expect, expectTypeOf, it } from 'vitest'
import type { EditorDiagnostic } from '../../src/react/index.js'
import '../../src/react/index.js'

describe('@jkin8010/canvasforge-editor/react public API', () => {
  it('keeps diagnostics engine-neutral', () => {
    expectTypeOf<EditorDiagnostic>().toHaveProperty('category')
    expectTypeOf<EditorDiagnostic>().toHaveProperty('code')
    const diagnostic: EditorDiagnostic = {
      category: 'engine',
      code: 'engine-test',
      message: 'Engine test',
    }
    expect(diagnostic).toEqual({
      category: 'engine',
      code: 'engine-test',
      message: 'Engine test',
    })
  })
})
