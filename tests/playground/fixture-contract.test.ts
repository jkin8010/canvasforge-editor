import { describe, expect, it } from 'vitest'

import type { EditorDocument } from '../../src/core/index.js'
import { createPlaygroundDocuments, type PlaygroundScenarioId } from '../../playground/fixture-documents.js'
import { findFixtureContractViolations } from '../../playground/fixture-contract.js'

/**
 * LAB-01 保真守卫：playground fixture 不得出现真实创建流程不可能产生的形状。
 *
 * 本卡的动机是实测出来的：`playground/editor-fixtures.ts` 曾经让
 * `mask.originalAssetId === mask.assetId`，于是
 *  - Masks 面板「Remove」抛过 `pageerror: Cannot remove missing path: assets.<id>`；
 *  - restore 画笔退化成恒等变换（“原图”被 erase 原地改写），实验室因此看不到 restore 的真实行为。
 * 这条守卫让 fixture 不能悄悄漂移回“实验室专属形状”。
 */

const SCENARIOS: readonly PlaygroundScenarioId[] = ['cutout', 'channels', 'texture']

function withMutatedFirstMask(
  document: EditorDocument,
  mutate: (mask: NonNullable<EditorDocument['layers'][string]['mask']>) => void,
): EditorDocument {
  const next = structuredClone(document) as EditorDocument
  const layer = Object.values(next.layers).find((item) => item.mask)
  if (!layer?.mask) throw new Error('fixture has no mask to mutate')
  mutate(layer.mask)
  return next
}

describe('playground fixture fidelity', () => {
  it('keeps every fixture document free of structurally impossible shapes', () => {
    for (const scenario of SCENARIOS) {
      for (const document of createPlaygroundDocuments(scenario)) {
        expect(
          findFixtureContractViolations(document),
          `scenario "${scenario}" / document "${document.id}" must satisfy the fixture contract`,
        ).toEqual([])
      }
    }
  })

  it('gives the fixture mask a pristine original that is a distinct asset', () => {
    const [document] = createPlaygroundDocuments('cutout')
    const layer = Object.values(document.layers).find((item) => item.type === 'image' && item.mask)
    expect(layer?.mask?.assetId).toBeTruthy()
    expect(layer?.mask?.originalAssetId).toBeTruthy()
    // 真实创建流程（`createAddRasterMaskPatches` / `createAttachRasterMaskPatches`）总是分配独立 id。
    expect(layer?.mask?.originalAssetId).not.toBe(layer?.mask?.assetId)
    const live = document.assets[layer!.mask!.assetId!]
    const pristine = document.assets[layer!.mask!.originalAssetId!]
    expect(live).toBeDefined()
    expect(pristine).toBeDefined()
    // 进入实验室时 pristine original 与当前遮罩内容一致（尚未被任何编辑改写）。
    expect(pristine!.source).toEqual(live!.source)
  })

  it('detects a mask whose original asset is its own asset', () => {
    const [document] = createPlaygroundDocuments('cutout')
    const broken = withMutatedFirstMask(document, (mask) => { mask.originalAssetId = mask.assetId })

    expect(findFixtureContractViolations(broken).map((violation) => violation.code))
      .toContain('mask-original-shares-asset')
    expect(findFixtureContractViolations(document).map((violation) => violation.code))
      .not.toContain('mask-original-shares-asset')
  })

  it('detects dangling asset and layer references', () => {
    const [document] = createPlaygroundDocuments('cutout')
    const missingMaskAsset = withMutatedFirstMask(document, (mask) => { mask.assetId = 'does-not-exist' })
    expect(findFixtureContractViolations(missingMaskAsset).map((violation) => violation.code))
      .toContain('missing-mask-asset')

    const missingLayerAsset = structuredClone(document) as EditorDocument
    const imageLayer = Object.values(missingLayerAsset.layers).find((item) => item.type === 'image')!
    imageLayer.assetId = 'does-not-exist'
    expect(findFixtureContractViolations(missingLayerAsset).map((violation) => violation.code))
      .toContain('missing-layer-asset')

    const unresolvedRoot = structuredClone(document) as EditorDocument
    unresolvedRoot.rootLayerIds = [...unresolvedRoot.rootLayerIds, 'ghost-layer']
    expect(findFixtureContractViolations(unresolvedRoot).map((violation) => violation.code))
      .toContain('unresolved-root-layer')
  })
})
