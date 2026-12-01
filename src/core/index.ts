export * from './document/index.js'
export * from './legacy/index.js'
export * from './plugins/index.js'
export * from './registry/index.js'
export * from './services/index.js'
export * from './commands/index.js'
export * from './history/index.js'
export * from './transaction/index.js'
export * from './project/index.js'
export * from './assets/index.js'
export * from './interaction/index.js'
export * from './contracts/index.js'
export * from './color/index.js'
export * from './capabilities/operation-matrix.js'
export * from './actions/types.js'
export { registerBuiltinDesignActions } from './actions/builtin/index.js'
export type {
  SelectionBounds,
  SelectionDefinition,
  SelectionOperation,
  SelectionState,
} from './selection/selection-types.js'
export { combineSelection, validateSelectionDefinition } from './selection/selection-operations.js'
// WARP-01：局部网格变形契约（类型 + 校验/拓扑/受影响区域/revision 纯函数）
export * from './warp/index.js'
// TEX-01：对象贴图草稿契约（类型 + 几何/校验纯函数）
export type {
  DepthKind,
  DepthUnit,
  SpatialDataErrorCode,
  SpatialDataValidation,
  TextureSpatialData,
} from './texture/index.js'
export {
  applyDepthDistortion,
  depthScaleAt,
  hasSpatialEffect,
  isConfidenceSufficient,
  validateSpatialData,
} from './texture/index.js'
export type {
  TextureBlendMode,
  TextureDraftDefinition,
  TextureErrorCode,
  TextureMatrix,
  TexturePlaneTransform,
  TextureProjectionMode,
  TextureMeshTransform,
  TextureQuad,
  TextureValidationError,
  TextureValidationResult,
} from './texture/index.js'
export {
  TEXTURE_ALGORITHM_VERSION,
  TEXTURE_BLEND_MODES,
  TEXTURE_MESH_MAX_COLUMNS,
  TEXTURE_MESH_MAX_ROWS,
  TEXTURE_MESH_MIN_COLUMNS,
  TEXTURE_MESH_MIN_ROWS,
  TEXTURE_PROJECTION_MODES,
  applyTextureMatrix,
  createPlaneMatrix,
  createQuadMatrix,
  createTextureMatrix,
  meshArea,
  sampleTextureMesh,
  isQuadSelfIntersecting,
  isValidTextureDefinition,
  quadSignedArea,
  validateTextureDefinition,
} from './texture/index.js'
