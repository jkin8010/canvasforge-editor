export type EditorCommand =
  | {
      kind: 'createShape'
      layerId: string
      shape: 'rectangle' | 'ellipse' | 'polygon' | 'path'
      properties: Record<string, unknown>
    }
  | {
      kind: 'moveLayer'
      layerId: string
      x: number
      y: number
    }
  | {
      kind: 'setStyle'
      layerId: string
      changes: Record<string, unknown>
    }
  | {
      kind: 'createMask'
      targetLayerId: string
      mask: {
        kind: 'raster' | 'vector'
        assetId?: string
        sourceLayerId?: string
        inverted?: boolean
        enabled?: boolean
      }
    }
  | {
      kind: 'groupLayers'
      layerIds: readonly string[]
    }
  | { kind: 'undo' }
  | { kind: 'redo' }

export interface PhotoCraftCommandDescriptor {
  readonly id: string
  readonly params: Readonly<Record<string, unknown>>
}

export class PhotoCraftCommandMapError extends Error {
  constructor(readonly code: 'UNKNOWN_COMMAND' | 'INVALID_PARAMETERS', message: string) {
    super(message)
    this.name = 'PhotoCraftCommandMapError'
  }
}

/**
 * Maps canvasforge semantic commands to an internal PhotoCraft command descriptor.
 * This function is intentionally not exported from the package root: callers
 * should submit EditorCommand values and never depend on PhotoCraft ids.
 */
export function mapEditorCommandToPhotoCraft(
  command: EditorCommand,
): PhotoCraftCommandDescriptor {
  switch (command.kind) {
    case 'createShape':
      requireLayerId(command.layerId)
      return {
        id: 'document.create_shape',
        params: {
          layer_id: command.layerId,
          shape: command.shape,
          properties: cloneRecord(command.properties),
        },
      }
    case 'moveLayer':
      requireLayerId(command.layerId)
      requireFinite(command.x, 'x')
      requireFinite(command.y, 'y')
      return {
        id: 'document.move_layer',
        params: { layer_id: command.layerId, position: { x: command.x, y: command.y } },
      }
    case 'setStyle':
      requireLayerId(command.layerId)
      for (const key of Object.keys(command.changes)) {
        if (!['fill', 'stroke', 'strokeWidth', 'radius', 'opacity', 'blendMode'].includes(key)) {
          throw new PhotoCraftCommandMapError('INVALID_PARAMETERS', `Unsupported style field: ${key}`)
        }
      }
      return {
        id: 'document.set_style',
        params: { layer_id: command.layerId, changes: cloneRecord(command.changes) },
      }
    case 'createMask':
      requireLayerId(command.targetLayerId)
      if (command.mask.kind === 'raster' && !command.mask.assetId) {
        throw new PhotoCraftCommandMapError('INVALID_PARAMETERS', 'Raster mask requires assetId')
      }
      if (command.mask.kind === 'vector' && !command.mask.sourceLayerId) {
        throw new PhotoCraftCommandMapError('INVALID_PARAMETERS', 'Vector mask requires sourceLayerId')
      }
      return {
        id: 'document.create_mask',
        params: {
          target_layer_id: command.targetLayerId,
          mask: { ...command.mask },
        },
      }
    case 'groupLayers': {
      const layerIds = [...new Set(command.layerIds)]
      if (layerIds.length === 0 || layerIds.some((id) => !id)) {
        throw new PhotoCraftCommandMapError('INVALID_PARAMETERS', 'groupLayers requires layerIds')
      }
      return { id: 'document.group_layers', params: { layer_ids: layerIds } }
    }
    case 'undo':
      return { id: 'history.undo', params: {} }
    case 'redo':
      return { id: 'history.redo', params: {} }
    default:
      throw new PhotoCraftCommandMapError('UNKNOWN_COMMAND', 'Unsupported editor command')
  }
}

function requireLayerId(value: string): void {
  if (!value.trim()) throw new PhotoCraftCommandMapError('INVALID_PARAMETERS', 'layerId is required')
}

function requireFinite(value: number, name: string): void {
  if (!Number.isFinite(value)) {
    throw new PhotoCraftCommandMapError('INVALID_PARAMETERS', `${name} must be finite`)
  }
}

function cloneRecord(value: Record<string, unknown>): Record<string, unknown> {
  return structuredClone(value)
}

