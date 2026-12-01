import { describe, expect, it } from 'vitest'
import { createEmptyDocument } from '../../src/core/index.js'
import { acceptProposedPatch, type ProposedPatch } from '../../src/core/commands/ai-result-command.js'
import { CommandManager } from '../../src/core/commands/command-manager.js'
import type { CommandContext } from '../../src/core/commands/types.js'
import { applyDocumentPatches } from '../../src/core/document/apply-document-patches.js'

function createFixture() {
  let document = createEmptyDocument({ id: 'doc-1', name: 'Test', width: 64, height: 64 })
  document.layers.subject = {
    id: 'subject', type: 'image', name: 'Subject', parentId: null, visible: true, locked: false,
    opacity: 1, blendMode: 'source-over', size: { width: 64, height: 64 },
    transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, flipX: false, flipY: false, pivot: { x: 0.5, y: 0.5 } },
    assetId: 'source',
  }
  document.rootLayerIds = ['subject']
  const context: CommandContext = {
    getDocument: () => document,
    applyPatches: async (patches) => { document = applyDocumentPatches(document, patches) },
  }
  const manager = new CommandManager(context)
  const asset = {
    id: 'ai-mask', kind: 'image', mimeType: 'image/png',
    source: { kind: 'data', data: 'data:image/png;base64,AA==' }, width: 64, height: 64,
  }
  const patch: ProposedPatch = {
    patchId: 'patch-1', documentId: document.id, baseRevision: 0,
    operations: [{ operation: 'add', path: ['layers', 'subject', 'mask'], layerId: 'subject', value: { assetId: asset.id } }],
    resultAssets: [asset], provenance: { runId: 'run-1' }, runStatus: 'completed',
  }
  return { context, manager, patch, asset, getDocument: () => document }
}

describe('acceptProposedPatch', () => {
  it('materializes result assets referenced by accepted operations in the same transaction', async () => {
    const fixture = createFixture()

    await acceptProposedPatch(fixture.manager, fixture.context, fixture.patch)

    expect(fixture.getDocument().assets['ai-mask']).toEqual(fixture.asset)
    expect(fixture.getDocument().layers.subject?.mask).toEqual({ assetId: 'ai-mask' })
    expect(fixture.manager.getHistoryState().entries).toHaveLength(1)
  })

  it('rejects operations that reference an undeclared result asset', async () => {
    const fixture = createFixture()
    const invalid = { ...fixture.patch, resultAssets: [] }

    await expect(acceptProposedPatch(fixture.manager, fixture.context, invalid)).rejects.toMatchObject({
      code: 'MISSING_RESULT_ASSET',
    })
    expect(fixture.getDocument().layers.subject?.mask).toBeUndefined()
  })

  it('resolves a result asset referenced by a granular assetId operation path', async () => {
    const fixture = createFixture()
    fixture.getDocument().layers.subject!.mask = { id: 'mask-1', assetId: 'previous-mask', inverted: false }
    const patch: ProposedPatch = {
      ...fixture.patch,
      operations: [{
        operation: 'replace', path: ['layers', 'subject', 'mask', 'assetId'],
        layerId: 'subject', value: fixture.asset.id,
      }],
    }

    await acceptProposedPatch(fixture.manager, fixture.context, patch)

    expect(fixture.getDocument().assets['ai-mask']).toEqual(fixture.asset)
    expect(fixture.getDocument().layers.subject?.mask?.assetId).toBe('ai-mask')
  })

})
