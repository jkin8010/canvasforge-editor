/**
 * Local Warp 契约 barrel（WARP-01 冻结）。
 *
 * 这里集中导出「局部网格变形」的类型与纯函数，供 Canvas 交互（WARP-02）、
 * Rust/WASM Processor（WARP-03）、AI 候选（WARP-04）与测试共用；
 * 不依赖 React、引擎、Processor 或 Rust，也不读写文档。
 *
 * 上层 `src/core/index.ts` 只追加一个最小 warp 导出块（保持既有导出顺序不变）。
 */
export type {
  CreateLocalWarpDefinitionInput,
  LocalWarpControlPointInput,
} from './definition.js'
export {
  collectLocalWarpErrorCodes,
  createLocalWarpDefinition,
  isValidLocalWarpDefinition,
  validateLocalWarpDefinition,
} from './definition.js'
export type {
  LocalWarpAffectedArea,
  LocalWarpCapabilities,
  LocalWarpControlPoint,
  LocalWarpCoordinateSpace,
  LocalWarpDefinition,
  LocalWarpEdgeMode,
  LocalWarpError,
  LocalWarpErrorCode,
  LocalWarpGridNode,
  LocalWarpGridTopology,
  LocalWarpInfluence,
  LocalWarpInterpolation,
  LocalWarpPoint,
  LocalWarpQuality,
  LocalWarpRect,
  LocalWarpRevisionRef,
  LocalWarpSpace,
  LocalWarpValidationResult,
} from './types.js'
export {
  LOCAL_WARP_INTERPOLATION,
  LOCAL_WARP_QUALITIES,
  WARP_ALGORITHM_VERSION,
  WARP_CAPABILITY_CONTROL_WEIGHT,
  WARP_CAPABILITY_RULE_GRID,
  WARP_CAPABILITY_SELECTION_MASK,
  WARP_CAPABILITY_TRANSFORM_COMPOSE,
  WARP_GRID_MAX_COLUMNS,
  WARP_GRID_MAX_ROWS,
  WARP_GRID_MIN_DIVISIONS,
  WARP_REQUIRED_CAPABILITIES,
} from './types.js'
export type {
  LocalWarpCellCorners,
  LocalWarpControlPointIndex,
  LocalWarpGridIndexLayout,
  LocalWarpGridResult,
  LocalWarpIndexRange,
} from './grid.js'
export {
  computeLocalWarpAffectedArea,
  computeLocalWarpTargetBounds,
  createLocalWarpControlPointIndex,
  createLocalWarpGrid,
  createLocalWarpGridFromDefinition,
  createLocalWarpIndexLayout,
  findLocalWarpControlPoint,
  findLocalWarpControlPointAt,
  isLocalWarpPointAffected,
  isLocalWarpPointInRect,
  isLocalWarpRectAffected,
  listLocalWarpCellCorners,
  localWarpCellCoordinate,
  localWarpCellCorners,
  localWarpNodeIndex,
  unionRect,
} from './grid.js'
export type {
  LocalWarpFreshnessVerdict,
  LocalWarpStaleReason,
} from './revision.js'
export {
  checkLocalWarpResultFreshness,
  computeLocalWarpGeometryKey,
  isLocalWarpResultCurrent,
  toLocalWarpRevisionRef,
  withLocalWarpControlPosition,
  withLocalWarpQuality,
} from './revision.js'