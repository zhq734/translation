export {
  SCREENSHOT_ANNOTATION_LIMITS,
  SCREENSHOT_ANNOTATION_PRESET_COLORS,
  DEFAULT_SCREENSHOT_ANNOTATION_STYLE,
  isScreenshotAnnotationTool,
  normalizeAnnotationColor,
  normalizeStrokeWidth,
  normalizeFontSize,
  normalizeMosaicBrushSize,
  normalizeMosaicBlockSize,
  normalizeBlurRadius,
  normalizeFillOpacity,
  normalizeCornerRadius,
  normalizeMosaicIntensity,
  normalizeAnnotationStyle,
  normalizeAnnotationText
} from './contexts/screenshot/domain/annotationModel'
export {
  normalizeRectFromPoints,
  computeArrowHeadPoints,
  simplifyBrushPoints,
  toSelectionRelativePoint,
  isPointInsideSelection,
  clampPointToSelection,
  computeExportScale,
  computeExportCanvasSize,
  computeAnnotationPreviewSize
} from './contexts/screenshot/domain/annotationGeometry'
export {
  createShapeAnnotation,
  createArrowAnnotation,
  createBrushAnnotation,
  createTextAnnotation,
  getTextAnnotationBounds,
  getEffectiveCornerRadius,
  getAnnotationBounds,
  createMosaicAnnotation,
  createHighlightAnnotation,
  createBlurAnnotation,
  createSpotlightAnnotation
} from './contexts/screenshot/domain/annotationFactory'
export { ScreenshotAnnotationStore } from './contexts/screenshot/domain/annotationStore'
export {
  pixelateImageData,
  drawAnnotations,
  computeMosaicBlocks
} from './contexts/screenshot/infrastructure/annotationRenderer'
export type { AnnotationRenderOptions } from './contexts/screenshot/infrastructure/annotationRenderer'
export type { ScreenshotAnnotationResizeHandle } from './contexts/screenshot/application/annotationControllerBase'
export { ScreenshotAnnotationController } from './contexts/screenshot/application/screenshotAnnotationController'
