import type { NormalizedPoint } from '../document/types.js'

export interface SelectionBounds {
  x: number
  y: number
  width: number
  height: number
}

export type SelectionDefinition =
  | {
      kind: 'raster'
      assetId: string
      width: number
      height: number
      bounds?: SelectionBounds
    }
  | {
      kind: 'vector'
      path: readonly NormalizedPoint[]
      fillRule: 'nonzero' | 'evenodd'
      bounds?: SelectionBounds
    }
  | {
      kind: 'composite'
      operation: Exclude<SelectionOperation, 'replace'>
      left: SelectionDefinition
      right: SelectionDefinition
    }

export type SelectionOperation = 'replace' | 'add' | 'subtract' | 'intersect'

export interface SelectionState {
  definition?: SelectionDefinition
  sourceLayerId?: string
  sourceRevision?: string
}
