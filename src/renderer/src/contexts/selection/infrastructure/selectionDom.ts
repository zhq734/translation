/**
 * 截图选区页面 DOM 元素引用。
 * @author zhenghq
 */
export const translateButton = document.getElementById('translate') as HTMLButtonElement

export const tripleSpaceLanguagePicker = document.getElementById('triple-space-language-picker') as HTMLElement

export const tripleSpaceTargetLanguage = document.getElementById('triple-space-target-language') as HTMLSelectElement

export const tripleSpaceModel = document.getElementById('triple-space-model') as HTMLButtonElement

export const tripleSpaceModelName = document.getElementById('triple-space-model-name') as HTMLElement

export const tripleSpaceTranslationStatus = document.getElementById('triple-space-translation-status') as HTMLElement

export const ocrOverlay = document.getElementById('ocr-overlay') as HTMLElement

export const ocrSnapshot = document.getElementById('ocr-snapshot') as HTMLCanvasElement

export const ocrAnnotationCanvas = document.getElementById('ocr-annotation-canvas') as HTMLCanvasElement

export const ocrAnnotationPreview = document.getElementById('ocr-annotation-preview') as HTMLCanvasElement

export const ocrAnnotationSelection = document.getElementById('ocr-annotation-selection') as HTMLElement

export const ocrAnnotationResizeHandles = Array.from(
  document.querySelectorAll<HTMLElement>('[data-annotation-handle]')
)

export const ocrSelectionBox = document.getElementById('ocr-selection-box') as HTMLElement

export const ocrSelectionSize = document.getElementById('ocr-selection-size') as HTMLElement | null

export const ocrSpotlightMask = document.getElementById('ocr-spotlight-mask') as HTMLElement

export const ocrWindowCandidate = document.getElementById('ocr-window-candidate') as HTMLElement

export const ocrWindowLabel = document.getElementById('ocr-window-label') as HTMLElement

export const ocrReselectButton = document.getElementById('ocr-reselect') as HTMLButtonElement

export const ocrReselectConfirmation = document.getElementById('ocr-reselect-confirmation') as HTMLElement

export const ocrReselectYes = document.getElementById('ocr-reselect-yes') as HTMLButtonElement

export const ocrReselectNo = document.getElementById('ocr-reselect-no') as HTMLButtonElement

export const ocrToolbar = document.getElementById('ocr-toolbar') as HTMLElement

export const ocrAnnotationStyle = document.querySelector('[data-group="annotation-style"]') as HTMLElement

export const ocrRecognizeButton = document.getElementById('ocr-recognize') as HTMLButtonElement

export const ocrTranslateButton = document.getElementById('ocr-translate') as HTMLButtonElement

export const ocrCopyImageButton = document.getElementById('ocr-copy-image') as HTMLButtonElement

export const ocrSaveImageButton = document.getElementById('ocr-save-image') as HTMLButtonElement

export const ocrPinImageButton = document.getElementById('ocr-pin-image') as HTMLButtonElement

export const ocrCancelButton = document.getElementById('ocr-cancel') as HTMLButtonElement

export const ocrAnnotationToolButtons = Array.from(
  document.querySelectorAll<HTMLButtonElement>('[data-annotation-tool]')
)

export const ocrColorToggle = document.getElementById('ocr-color-toggle') as HTMLButtonElement

export const ocrColorPanel = document.getElementById('ocr-color-panel') as HTMLElement

export const ocrColorCustom = document.getElementById('ocr-color-custom') as HTMLInputElement

export const ocrColorIndicator = document.getElementById('ocr-color-indicator') as HTMLElement

export const ocrStrokeWidth = document.getElementById('ocr-stroke-width') as HTMLInputElement

export const ocrFillToggle = document.getElementById('ocr-fill-toggle') as HTMLButtonElement

export const ocrFillOpacity = document.getElementById('ocr-fill-opacity') as HTMLInputElement

export const ocrCornerRadius = document.getElementById('ocr-corner-radius') as HTMLInputElement

export const ocrFontSize = document.getElementById('ocr-font-size') as HTMLInputElement

export const ocrTextBold = document.getElementById('ocr-text-bold') as HTMLButtonElement

export const ocrMosaicBrush = document.getElementById('ocr-mosaic-brush') as HTMLInputElement

export const ocrMosaicIntensity = document.getElementById('ocr-mosaic-intensity') as HTMLInputElement

export const ocrBlurRadius = document.getElementById('ocr-blur-radius') as HTMLInputElement

export const ocrUndoButton = document.getElementById('ocr-undo') as HTMLButtonElement

export const ocrRedoButton = document.getElementById('ocr-redo') as HTMLButtonElement

export const ocrClearAnnotationsButton = document.getElementById(
  'ocr-clear-annotations'
) as HTMLButtonElement

export const ocrTextInput = document.getElementById('ocr-text-input') as HTMLTextAreaElement

export const ocrPanel = document.getElementById('ocr-panel') as HTMLElement

export const ocrPanelStatus = document.getElementById('ocr-panel-status') as HTMLElement

export const ocrPanelText = document.getElementById('ocr-panel-text') as HTMLTextAreaElement

export const ocrPanelTranslation = document.getElementById('ocr-panel-translation') as HTMLTextAreaElement

export const ocrPanelDragHandle = document.getElementById('ocr-panel-drag-handle') as HTMLElement

export const ocrPanelPinButton = document.getElementById('ocr-panel-pin') as HTMLButtonElement

export const ocrPanelTranslateButton = document.getElementById('ocr-panel-translate') as HTMLButtonElement

export const ocrPanelCopyButton = document.getElementById('ocr-panel-copy') as HTMLButtonElement

export const ocrTip = document.getElementById('ocr-tip') as HTMLElement

export const ocrTooltip = document.getElementById('ocr-tooltip') as HTMLElement

export const ocrPanelResizeHandle = document.getElementById('ocr-panel-resize') as HTMLElement

export const ocrResizeHandles = Array.from(
  document.querySelectorAll<HTMLElement>('.ocr-resize-handle')
)
