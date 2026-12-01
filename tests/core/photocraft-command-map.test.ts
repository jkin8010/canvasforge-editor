import { describe, expect, it, vi } from 'vitest'
import {
  mapEditorCommandToPhotoCraft,
  PhotoCraftCommandMapError,
} from '../../src/core/commands/photocraft-command-map.js'
import { PhotoCraftCommandAdapter } from '../../src/engine/photocraft/photocraft-command-adapter.js'

describe('PhotoCraft command boundary', () => {
  it('maps canvasforge semantic commands without exposing runtime command details to callers', async () => {
    const execute = vi.fn(async () => undefined)
    const adapter = new PhotoCraftCommandAdapter({ execute })

    await adapter.execute({
      kind: 'moveLayer',
      layerId: 'layer-1',
      x: 12.5,
      y: -8,
    })

    expect(execute).toHaveBeenCalledWith({
      id: 'document.move_layer',
      params: {
        layer_id: 'layer-1',
        position: { x: 12.5, y: -8 },
      },
    })
  })

  it.each([
    [{ kind: 'createShape', layerId: 'shape-1', shape: 'rectangle', properties: { x: 1 } }],
    [{ kind: 'setStyle', layerId: 'shape-1', changes: { fill: '#fff', opacity: 0.5 } }],
    [{ kind: 'createMask', targetLayerId: 'image-1', mask: { kind: 'raster', assetId: 'mask-1' } }],
    [{ kind: 'createMask', targetLayerId: 'shape-1', mask: { kind: 'vector', sourceLayerId: 'shape-2' } }],
    [{ kind: 'groupLayers', layerIds: ['a', 'b'] }],
    [{ kind: 'undo' }],
    [{ kind: 'redo' }],
  ] as const)('maps supported command kind %j', (command) => {
    expect(() => mapEditorCommandToPhotoCraft(command)).not.toThrow()
  })

  it('rejects unknown commands and invalid parameters with structured errors', () => {
    expect(() => mapEditorCommandToPhotoCraft({ kind: 'unknown' } as never))
      .toThrowError(new PhotoCraftCommandMapError('UNKNOWN_COMMAND', 'Unsupported editor command'))
    expect(() => mapEditorCommandToPhotoCraft({
      kind: 'createMask',
      targetLayerId: 'image-1',
      mask: { kind: 'raster' },
    })).toThrowError('Raster mask requires assetId')
    expect(() => mapEditorCommandToPhotoCraft({
      kind: 'setStyle',
      layerId: 'shape-1',
      changes: { shadow: true },
    })).toThrowError('Unsupported style field: shadow')
  })

  it('maps every required command family to an internal descriptor', () => {
    expect(mapEditorCommandToPhotoCraft({
      kind: 'createShape', layerId: 'shape-1', shape: 'ellipse', properties: {},
    }).id).toBe('document.create_shape')
    expect(mapEditorCommandToPhotoCraft({
      kind: 'setStyle', layerId: 'shape-1', changes: { radius: 4 },
    }).id).toBe('document.set_style')
    expect(mapEditorCommandToPhotoCraft({ kind: 'groupLayers', layerIds: ['a', 'b'] }).id)
      .toBe('document.group_layers')
    expect(mapEditorCommandToPhotoCraft({ kind: 'undo' }).id).toBe('history.undo')
    expect(mapEditorCommandToPhotoCraft({ kind: 'redo' }).id).toBe('history.redo')
  })
})

