import { describe, expect, it } from 'vitest'

import { createEmptyDocument } from '../../../src/core/index.js'
import { DocumentManager } from '../../../src/react/workspace/document-manager.js'

const documentA = createEmptyDocument({ id: 'a', name: 'A', width: 100, height: 100 })
const documentB = createEmptyDocument({ id: 'b', name: 'B', width: 100, height: 100 })

describe('DocumentManager', () => {
  it('tracks active documents and dirty state independently', () => {
    const manager = new DocumentManager([documentA, documentB])
    manager.setActive('b')
    manager.update({ ...documentB, metadata: { ...documentB.metadata, name: 'B changed' } })

    expect(manager.getActive()?.document.metadata.name).toBe('B changed')
    expect(manager.getActive()?.dirty).toBe(true)
    expect(manager.getAll()).toHaveLength(2)
  })

  it('selects a remaining document when the active document closes', () => {
    const manager = new DocumentManager([documentA, documentB])
    manager.close('a')

    expect(manager.getActive()?.document.id).toBe('b')
  })
})
