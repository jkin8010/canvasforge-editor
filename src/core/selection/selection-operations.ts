import type {
  SelectionDefinition,
  SelectionOperation,
  SelectionState,
} from './selection-types.js'

/**
 * Combines pixel-selection intent without doing image processing in Editor
 * Core. Raster boolean operations are represented as a serializable expression
 * and are materialized by the Image Processor when a Mask asset is requested.
 */
export function combineSelection(
  current: SelectionState | undefined,
  incoming: SelectionState,
  operation: SelectionOperation,
): SelectionState {
  if (operation === 'replace' || !current?.definition) return incoming
  if (!incoming.definition) return current

  return {
    definition: {
      kind: 'composite',
      operation,
      left: current.definition,
      right: incoming.definition,
    },
    sourceLayerId: incoming.sourceLayerId ?? current.sourceLayerId,
    sourceRevision: incoming.sourceRevision ?? current.sourceRevision,
  }
}

export function validateSelectionDefinition(definition: SelectionDefinition): string[] {
  if (definition.kind === 'raster') {
    const errors: string[] = []
    if (!definition.assetId) errors.push('Raster selection asset is required')
    if (!Number.isInteger(definition.width) || definition.width <= 0) errors.push('Raster selection width must be positive')
    if (!Number.isInteger(definition.height) || definition.height <= 0) errors.push('Raster selection height must be positive')
    return errors
  }
  if (definition.kind === 'vector') {
    if (definition.path.length < 3) return ['Vector selection requires at least three points']
    return definition.path.flatMap((point, index) => (
      Number.isFinite(point.x) && Number.isFinite(point.y) ? [] : [`Vector selection point ${index} is invalid`]
    ))
  }
  return [
    ...validateSelectionDefinition(definition.left),
    ...validateSelectionDefinition(definition.right),
  ]
}

