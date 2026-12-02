export type { DocumentPatch, DocumentPathSegment } from './patch.js'
export { createEmptyDocument } from './create-empty-document.js'
export { createImageDocument, type CreateImageDocumentInput } from './create-image-document.js'
export type {
  BackgroundLayer,
  BaseLayer,
  CanvasDefinition,
  CreateEmptyDocumentInput,
  DataAssetSource,
  DocumentAsset,
  DocumentMetadata,
  EditorDocument,
  EditorLayer,
  EditorLayerType,
  ExternalAssetSource,
  GroupLayer,
  GuideDefinition,
  HostAssetSource,
  ImageLayer,
  LayerSize,
  LinearGradientPaint,
  NormalizedPoint,
  Paint,
  PaintStop,
  PatternPaint,
  RadialGradientPaint,
  ShapeLayer,
  SolidPaint,
  TextLayer,
  Transform,
} from './types.js'
export { BLEND_MODES, isBlendMode, toCanvasBlendMode, validateBlendMode } from './blend-modes.js'
export type { BlendMode } from './blend-modes.js'
export {
  addLayerToTree,
  createDeleteLayerPatches,
  createDuplicateLayerPatches,
  createGroupLayerPatches,
  createMaskGroupFromLayerPatches,
  createMoveLayerPatches,
  createMoveLayerIntoGroupPatches,
  createRenameLayerPatches,
  createReorderLayerPatches,
  createUngroupLayerPatches,
  isLayerEffectivelyLocked,
  isLayerEffectivelyVisible,
  moveLayerInTree,
  removeLayerFromTree,
  validateLayerTree,
} from './layer-tree.js'
export {
  createAttachRasterMaskPatches,
  createAddRasterMaskPatches,
  createSelectionMaskPatches,
  createSelectionFromMask,
  createUpdateMaskPatches,
  createVectorMaskPatches,
  createRasterMaskFromLayerPatches,
  createRemoveRasterMaskPatches,
  validateAdjustment,
  validateMask,
} from './mask-types.js'
export { ADJUSTMENT_KINDS, validateAdjustmentDefinition } from './adjustment-types.js'
export {
  calculateAlignmentGuides,
  unionAlignmentBounds,
} from './alignment-guides.js'
export type {
  AlignmentBounds,
  AlignmentGuide,
} from './alignment-guides.js'
export {
  clampSkew,
  clampScale,
  constrainTransform,
  DEFAULT_GRID_SIZE,
  DEFAULT_SNAP_DISTANCE,
  finiteAngle,
  MAX_LAYER_SCALE,
  MAX_SKEW_DEGREES,
  MIN_LAYER_SCALE,
} from './transform-constraints.js'
export type {
  AdjustmentDefinition,
  AdjustmentKind,
  ClippingMask,
  LayerMask,
  MaskOrigin,
  MaskRevision,
  RasterMaskAttachment,
  SelectionMaskOptions,
  MaskStateUpdate,
} from './mask-types.js'
