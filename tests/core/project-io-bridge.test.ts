import { describe, expect, it, vi } from 'vitest'

import {
  CANVASFORGE_CONTAINER_VERSION,
  CANVASFORGE_DOCUMENT_SCHEMA_VERSION,
  type CanvasforgeUnpackError,
  type CanvasforgeUnpackSuccess,
} from '../../src/core/project-io/index.js'
import {
  ProjectIoBridgeError,
  createProjectIoBridge,
  createWasmProjectIoHost,
  type CanvasforgeProjectIoHost,
} from '../../experiments/rust-wasm-image-processor/src/project-io.js'

/** E4-CANVASFORGE-01：project-io 宿主桥（fake host，不跑 wasm）。 */

function successResponse(): CanvasforgeUnpackSuccess {
  return {
    ok: true,
    manifest: { format: 'canvasforge', containerVersion: 1, documentSchemaVersion: 1 },
    document: { documentSchemaVersion: 1, id: 'doc' },
    documentSchemaVersion: 1,
    assets: [],
    pluginData: {},
    metadata: {},
    diagnostics: [],
    migrations: [],
    recovery: { mode: 'normal', opened: true, editable: true, writable: true, usableAssets: [], blockedAssets: [] },
  }
}

function errorResponse(): CanvasforgeUnpackError {
  return {
    ok: false,
    error: {
      code: 'FUTURE_CONTAINER_VERSION',
      category: 'version',
      severity: 'fatal',
      recoverable: false,
      message: 'containerVersion 99 is newer',
    },
    recovery: { mode: 'preview-only', opened: false, editable: false, writable: false, usableAssets: [], blockedAssets: [] },
    diagnostics: [],
  }
}

describe('project-io bridge', () => {
  it('serializes pack requests and returns host bytes', async () => {
    const packProject = vi.fn((_requestJson: string) => new Uint8Array([1, 2, 3]))
    const host: CanvasforgeProjectIoHost = { packProject, unpackProject: () => '{}' }
    const bridge = createProjectIoBridge(host)
    const bytes = await bridge.pack({
      document: { documentSchemaVersion: 1, id: 'doc' },
      documentSchemaVersion: 1,
      assets: [{
        id: 'a',
        kind: 'original',
        mimeType: 'image/png',
        width: 1,
        height: 1,
        sampleType: 'u8',
        alphaMode: 'straight',
        bytesBase64: 'AA==',
      }],
    })
    expect(bytes).toEqual(new Uint8Array([1, 2, 3]))
    const sent = JSON.parse(packProject.mock.calls[0]![0]) as Record<string, unknown>
    expect(sent).toMatchObject({
      documentSchemaVersion: 1,
      assets: [{ id: 'a', kind: 'original', mimeType: 'image/png', bytesBase64: 'AA==' }],
    })
  })

  it('parses structured success and error unpack responses without throwing', async () => {
    const success = createProjectIoBridge({
      packProject: () => new Uint8Array(),
      unpackProject: () => JSON.stringify(successResponse()),
    })
    await expect(success.unpack(new Uint8Array([1]))).resolves.toMatchObject({ ok: true, documentSchemaVersion: 1 })

    const failure = createProjectIoBridge({
      packProject: () => new Uint8Array(),
      unpackProject: () => JSON.stringify(errorResponse()),
    })
    const result = await failure.unpack(new Uint8Array([1]))
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.error.code).toBe('FUTURE_CONTAINER_VERSION')
      expect(result.recovery.mode).toBe('preview-only')
    }
    expect(CANVASFORGE_CONTAINER_VERSION).toBe(1)
    expect(CANVASFORGE_DOCUMENT_SCHEMA_VERSION).toBe(1)
  })

  it('rejects malformed host responses with a stable bridge error', async () => {
    const bridge = createProjectIoBridge({
      packProject: () => new Uint8Array(),
      unpackProject: () => 'not-json',
    })
    await expect(bridge.unpack(new Uint8Array())).rejects.toMatchObject({
      name: 'ProjectIoBridgeError',
      code: 'INVALID_RESPONSE',
    })
    const missingOk = createProjectIoBridge({
      packProject: () => new Uint8Array(),
      unpackProject: () => JSON.stringify({ manifest: {} }),
    })
    await expect(missingOk.unpack(new Uint8Array())).rejects.toMatchObject({ code: 'INVALID_RESPONSE' })
  })

  it('normalizes structured host failures (JSON string or Error message)', async () => {
    const packedError = JSON.stringify({ ok: false, error: errorResponse().error, recovery: errorResponse().recovery })
    const bridge = createProjectIoBridge({
      packProject: () => { throw packedError },
      unpackProject: () => '',
    })
    await expect(bridge.pack({ document: {} })).rejects.toMatchObject({
      name: 'ProjectIoBridgeError',
      code: 'FUTURE_CONTAINER_VERSION',
    })
    const fromError = createProjectIoBridge({
      packProject: () => new Uint8Array(),
      unpackProject: () => { throw new Error(packedError) },
    })
    await expect(fromError.unpack(new Uint8Array())).rejects.toBeInstanceOf(ProjectIoBridgeError)
    await expect(fromError.unpack(new Uint8Array())).rejects.toMatchObject({ code: 'FUTURE_CONTAINER_VERSION' })
  })

  it('adapts generated wasm free functions and reports a missing ABI explicitly', async () => {
    const host = createWasmProjectIoHost({
      pack_project: (request) => new TextEncoder().encode(request),
      unpack_project: (bytes) => new TextDecoder().decode(bytes),
    })
    const bridge = createProjectIoBridge(host)
    await expect(bridge.pack({ document: { id: 'doc' } })).resolves.toBeInstanceOf(Uint8Array)
    await expect(bridge.unpack(new TextEncoder().encode(JSON.stringify(successResponse())))).resolves.toMatchObject({ ok: true })
    expect(() => createWasmProjectIoHost({})).toThrowError(/project-io ABI is unavailable/)
  })
})
