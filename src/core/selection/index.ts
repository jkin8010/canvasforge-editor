/**
 * Selection 契约 barrel（CUT-01A）。
 *
 * 这里集中导出「选区语义」的纯函数/类型，供 UI、处理器边界与测试共用；
 * 不依赖 React、引擎、处理器或 Rust。注意：仓库顶层 `src/core/index.ts` 的再导出
 * 属于协调人所有权（本卡写入范围仅 `src/core/selection/**`），折叠文档时需补一行：
 * `export * from './selection/index.js'`（与既有 `selection-types` / `selection-operations`
 * 的具名导出会重复导出同名符号，折叠时建议改为整目录 re-export）。
 */
export type {
  SelectionBounds,
  SelectionDefinition,
  SelectionOperation,
  SelectionState,
} from './selection-types.js'
export { combineSelection, validateSelectionDefinition } from './selection-operations.js'
export {
  SELECTION_COVERAGE_MIN,
  SELECTION_COVERAGE_MAX,
  assertSelectionRasterSize,
  clampSelectionCoverage,
  combineSelectionCoverage,
  combineSelectionRasters,
  createSelectionRaster,
  selectionOperationToMaskCombine,
  type MaskCombineOperation,
  type SelectionRaster,
} from './selection-coverage.js'
export {
  DEFAULT_SELECTION_REFINEMENT,
  SELECTION_REFINEMENT_MAX_RADIUS_PX,
  applySelectionRefinement,
  contractSelectionCoverage,
  expandSelectionCoverage,
  featherSelectionCoverage,
  normalizeSelectionRefinement,
  selectionCoverageToDebugRows,
  type SelectionRefinementParams,
} from './selection-refinement.js'
export {
  checkSelectionResultFreshness,
  isSelectionResultCurrent,
  type SelectionComputeTarget,
  type SelectionFreshnessVerdict,
  type SelectionStaleReason,
} from './selection-freshness.js'
export {
  createSelectionPixelSpace,
  documentLengthToSelectionPixels,
  documentPointToSelectionPixel,
  documentRectToSelectionPixelRect,
  selectionPixelToDocumentPoint,
  selectionPixelToDocumentRect,
  selectionPixelUnitSize,
  type SelectionDocumentRect,
  type SelectionLayerBox,
  type SelectionPixelPoint,
  type SelectionPixelRect,
  type SelectionPixelSpace,
} from './selection-coordinates.js'
