import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { importLegacyDocument } from '../../src/core/index.js'

const fixture = JSON.parse(readFileSync(
  new URL('../fixtures/legacy-groups-backgrounds.json', import.meta.url),
  'utf8',
)) as Record<string, unknown>

const options = {
  documentId: 'legacy-complex',
  name: 'Legacy Complex',
  now: '2026-07-14T09:00:00.000Z',
}

describe('complex legacy document import', () => {
  it('imports nested groups and preserves recoverable Fabric fragments', () => {
    const result = importLegacyDocument(fixture.grouped, options)
    expect(result.ok).toBe(true)
    if (!result.ok) return

    expect(result.document.rootLayerIds).toEqual(['group-1', 'outside-text'])
    expect(result.document.layers['group-1']).toMatchObject({
      type: 'group',
      name: 'Composition',
      childIds: ['nested-rect'],
      parentId: null,
      transform: { pivot: { x: 0.5, y: 0.5 } },
    })
    expect(result.document.layers['nested-rect']).toMatchObject({
      type: 'shape',
      shape: 'rectangle',
      parentId: 'group-1',
    })
    expect(result.warnings).toEqual([
      expect.objectContaining({
        code: 'unsupported-object',
        path: '$.main.objects[0].objects[1]',
        objectId: 'future-widget',
      }),
    ])

    expect(result.document.canvas.background).toEqual({
      kind: 'linear-gradient',
      angle: 0,
      stops: [
        { offset: 0, color: '#ff0000' },
        { offset: 1, color: '#0000ff' },
      ],
    })
    expect(result.document.extensionData?.['canvasforge.legacy.fabric']).toMatchObject({
      background: fixture.grouped && (fixture.grouped as Record<string, unknown>).background,
      objects: expect.arrayContaining([
        expect.objectContaining({
          path: '$.main.objects[0].objects[1]',
          raw: expect.objectContaining({
            type: 'FutureWidget',
            futureOption: { strength: 4 },
          }),
        }),
      ]),
    })
  })

  it('imports a background pattern as an external asset', () => {
    const result = importLegacyDocument(fixture.pattern, options)
    expect(result.ok).toBe(true)
    if (!result.ok) return

    expect(result.warnings).toEqual([])
    expect(result.document.canvas.background).toEqual({
      kind: 'pattern',
      assetId: 'asset:legacy-background-pattern',
      repeat: 'repeat-x',
      offset: { x: 12, y: 8 },
      transform: [1, 0, 0, 1, 4, 6],
    })
    expect(result.document.assets['asset:legacy-background-pattern']).toEqual({
      id: 'asset:legacy-background-pattern',
      kind: 'image',
      mimeType: 'image/png',
      source: { kind: 'external', url: 'https://assets.example.com/grid.png' },
    })
  })

  it('falls back to backgroundColor when a complex background is invalid', () => {
    const result = importLegacyDocument(fixture.invalidBackground, options)
    expect(result.ok).toBe(true)
    if (!result.ok) return

    expect(result.document.canvas.background).toEqual({
      kind: 'solid',
      color: '#abcdef',
    })
    expect(result.warnings).toEqual([
      expect.objectContaining({
        code: 'invalid-background',
        path: '$.background',
      }),
    ])
    expect(result.document.extensionData?.['canvasforge.legacy.fabric']).toMatchObject({
      background: { type: 'linear', colorStops: 'invalid' },
    })
  })
})
