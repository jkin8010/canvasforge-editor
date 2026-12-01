/**
 * 对象贴图（Texture Draft）契约 barrel（TEX-01）。
 *
 * 只导出类型与纯函数，不依赖 React / 引擎 / Processor / Rust。
 */
export type {
  TextureBlendMode,
  TextureDraftDefinition,
  TextureErrorCode,
  TextureMeshTransform,
  TexturePlaneTransform,
  TextureProjectionMode,
  TextureQuad,
  TextureValidationError,
  TextureValidationResult,
} from './types.js'
export {
  TEXTURE_ALGORITHM_VERSION,
  TEXTURE_MESH_MAX_COLUMNS,
  TEXTURE_MESH_MAX_ROWS,
  TEXTURE_MESH_MIN_COLUMNS,
  TEXTURE_MESH_MIN_ROWS,
  TEXTURE_BLEND_MODES,
  TEXTURE_PROJECTION_MODES,
} from './types.js'
export type { TextureMatrix } from './geometry.js'
export {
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
} from './geometry.js'
export type {
  DepthKind,
  DepthUnit,
  SpatialDataErrorCode,
  SpatialDataValidation,
  TextureSpatialData,
} from './spatial.js'
export {
  applyDepthDistortion,
  depthScaleAt,
  hasSpatialEffect,
  isConfidenceSufficient,
  validateSpatialData,
} from './spatial.js'
