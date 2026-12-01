/**
 * 引擎契约测试工具（`@jkin8010/canvasforge-editor/testing`）。
 *
 * ## 使用前提
 *
 * 这个子路径**依赖 `vitest`**，而 `vitest` 刻意**不**声明为 package 的
 * peerDependency：把它列为 peer 会让 npm 自动安装整套 vitest（实测多出
 * 344 个包、约 2 分钟安装时间），对不使用该子路径的使用方是纯负担。
 *
 * 因此：只有当你需要 `import { defineEngineContractTests } from '@jkin8010/canvasforge-editor/testing'`
 * 时，才在自己的项目里安装 `vitest`（`npm i -D vitest`）。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createEmptyDocument } from '../core/index.js'
import type { EditorEngine, EngineFactory } from '../engine/index.js'
import { EDITOR_CONTRACT_VERSION } from '../version.js'

export interface EngineContractTestHarness {
  factory: EngineFactory
  createContainer?: () => HTMLElement
}

function normalizeHarness(
  value: EngineFactory | EngineContractTestHarness,
): Required<EngineContractTestHarness> {
  if ('factory' in value) {
    return {
      factory: value.factory,
      createContainer: value.createContainer ?? (() => ({} as HTMLElement)),
    }
  }
  return {
    factory: value,
    createContainer: () => ({} as HTMLElement),
  }
}

export function defineEngineContractTests(
  name: string,
  factoryOrHarness: EngineFactory | EngineContractTestHarness,
): void {
  const harness = normalizeHarness(factoryOrHarness)

  describe(`${name} engine contract`, () => {
    let engine: EditorEngine
    let container: HTMLElement

    beforeEach(() => {
      engine = harness.factory.create()
      container = harness.createContainer()
    })

    afterEach(async () => {
      await engine.unmount()
    })

    it('uses the current editor contract version', () => {
      expect(engine.contractVersion).toBe(EDITOR_CONTRACT_VERSION)
      expect(typeof engine.id).toBe('string')
      expect(engine.id.length).toBeGreaterThan(0)
    })

    it('mounts and unmounts idempotently', async () => {
      await expect(engine.mount(container)).resolves.toBeUndefined()
      await expect(engine.mount(container)).resolves.toBeUndefined()
      await expect(engine.unmount()).resolves.toBeUndefined()
      await expect(engine.unmount()).resolves.toBeUndefined()
    })

    it('projects a canonical document and ordered patches', async () => {
      const document = createEmptyDocument({
        id: 'contract-document',
        name: 'Contract',
        width: 1280,
        height: 720,
      })
      const patches = Object.freeze([
        { op: 'add' as const, path: ['rootLayerIds', 0], value: 'layer-1' },
        { op: 'replace' as const, path: ['metadata', 'name'], value: 'Updated' },
      ])

      await expect(engine.setDocument(document)).resolves.toBeUndefined()
      await expect(engine.applyPatches(patches)).resolves.toBeUndefined()
      expect(patches.map(({ op }) => op)).toEqual(['add', 'replace'])
    })

    it('emits normalized selection IDs and supports unsubscription', () => {
      const listener = vi.fn()
      const unsubscribe = engine.subscribe('selectionChanged', listener)

      engine.setSelection(['layer-1', 'layer-2'])
      expect(listener).toHaveBeenLastCalledWith({
        layerIds: ['layer-1', 'layer-2'],
      })

      unsubscribe()
      engine.setSelection([])
      expect(listener).toHaveBeenCalledTimes(1)
    })

    it('emits engine-neutral viewport values', () => {
      const listener = vi.fn()
      engine.subscribe('viewportChanged', listener)
      const viewport = { zoom: 1.5, pan: { x: 20, y: -10 } }

      engine.setViewport(viewport)

      expect(listener).toHaveBeenCalledWith(viewport)
    })

    it('returns engine-neutral hit-test results', () => {
      const results = engine.hitTest({ x: 10, y: 20 })

      expect(Array.isArray(results)).toBe(true)
      for (const result of results) {
        expect(typeof result.layerId).toBe('string')
        expect(result.point).toEqual({
          x: expect.any(Number),
          y: expect.any(Number),
        })
      }
    })

    it('exports a browser Blob with the requested media type', async () => {
      const result = await engine.export({ format: 'image/png' })

      expect(result).toBeInstanceOf(Blob)
      expect(result.type).toBe('image/png')
    })

    it('keeps capability declarations and lookup consistent', () => {
      for (const capability of engine.capabilities) {
        expect(engine.getCapability(capability)).not.toBeUndefined()
      }
      expect(engine.getCapability('__unsupported_contract_capability__'))
        .toBeUndefined()
    })

    it('does not expose native engine escape hatches', () => {
      expect(engine).not.toHaveProperty('getNativeEngine')
      expect(engine).not.toHaveProperty('nativeObject')
      expect(engine).not.toHaveProperty('engineOptions')
      expect(engine).not.toHaveProperty('toJSON')
      expect(engine).not.toHaveProperty('loadFromJSON')
    })

    it('releases subscriptions when unmounted', async () => {
      const listener = vi.fn()
      engine.subscribe('selectionChanged', listener)

      await engine.unmount()
      engine.setSelection(['layer-after-unmount'])

      expect(listener).not.toHaveBeenCalled()
    })
  })
}
