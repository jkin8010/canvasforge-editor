import type { EditorDocument } from '../src/core/index.js'

/**
 * 验收实验室的保真守卫。
 *
 * playground 是**验收实验室**：它构造的文档必须与真实创建流程产出的文档同形，否则实验室会
 * 比产品更“宽容”，把真实缺陷掩盖掉。本模块把「结构上不可能出现」的形状固化成可判定的规则，
 * 供 `tests/playground/fixture-contract.test.ts` 对每个 fixture 场景校验。
 *
 * 规则来自真实创建路径的实际行为：
 *  - `createAddRasterMaskPatches` / `createAttachRasterMaskPatches` 总是给 pristine original
 *    分配**独立**的 `<maskId>-original` 资产 id ⇒ `mask.originalAssetId === mask.assetId`
 *    是实验室专属形状。历史上它让 Masks 面板的 Remove 抛 `Cannot remove missing path`，
 *    并让 restore 画笔退化成恒等变换。
 *  - 补丁应用会在引用不存在的资产时报错（或让渲染层静默丢图层）⇒ 悬空引用同样是“不可能”。
 */
export type FixtureContractCode =
  | 'missing-layer-asset'
  | 'missing-mask-asset'
  | 'missing-mask-original-asset'
  | 'mask-original-shares-asset'
  | 'unresolved-root-layer'
  | 'unlisted-root-layer'
  | 'unresolved-parent-layer'

export interface FixtureContractViolation {
  readonly code: FixtureContractCode
  readonly message: string
}

export function findFixtureContractViolations(document: EditorDocument): readonly FixtureContractViolation[] {
  const violations: FixtureContractViolation[] = []
  const report = (code: FixtureContractCode, message: string) => { violations.push({ code, message }) }

  for (const layer of Object.values(document.layers)) {
    if (layer.type === 'image' && !document.assets[layer.assetId]) {
      report('missing-layer-asset', `image layer "${layer.id}" references missing asset "${layer.assetId}"`)
    }

    const mask = layer.mask
    if (mask?.assetId && !document.assets[mask.assetId]) {
      report('missing-mask-asset', `layer "${layer.id}" mask references missing asset "${mask.assetId}"`)
    }
    if (mask?.originalAssetId) {
      if (!document.assets[mask.originalAssetId]) {
        report(
          'missing-mask-original-asset',
          `layer "${layer.id}" mask references missing original asset "${mask.originalAssetId}"`,
        )
      }
      if (mask.assetId === mask.originalAssetId) {
        report(
          'mask-original-shares-asset',
          `layer "${layer.id}" mask uses "${mask.assetId}" as both assetId and originalAssetId; `
          + 'real creation flows allocate a distinct pristine original, so restore would be an identity transform',
        )
      }
    }

    if (layer.parentId !== null && !document.layers[layer.parentId]) {
      report('unresolved-parent-layer', `layer "${layer.id}" references missing parent "${layer.parentId}"`)
    }
    if (layer.parentId === null && !document.rootLayerIds.includes(layer.id)) {
      report('unlisted-root-layer', `layer "${layer.id}" has no parent but is missing from rootLayerIds`)
    }
  }

  for (const rootId of document.rootLayerIds) {
    if (!document.layers[rootId]) {
      report('unresolved-root-layer', `rootLayerIds references missing layer "${rootId}"`)
    }
  }

  return violations
}
