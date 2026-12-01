import type { CreateEmptyDocumentInput, EditorDocument } from './types.js'

export function createEmptyDocument(input: CreateEmptyDocumentInput): EditorDocument {
  if (input.width <= 0 || input.height <= 0) {
    throw new Error('Canvas dimensions must be positive')
  }

  const now = input.now ?? new Date().toISOString()

  return {
    schemaVersion: 1,
    id: input.id,
    metadata: {
      name: input.name,
      createdAt: now,
      updatedAt: now,
      revision: 0,
    },
    canvas: {
      width: input.width,
      height: input.height,
      background: {
        kind: 'solid',
        color: input.background ?? 'transparent',
      },
    },
    rootLayerIds: [],
    layers: {},
    assets: {},
    guides: [],
  }
}
