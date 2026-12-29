import type {
  ScreenshotAnnotation,
  ScreenshotAnnotationRect,
  OcrSelectionBeginPayload,
  OcrSelectionBounds,
  OcrSelectionFailedPayload,
  OcrSelectionSnapshotPayload,
  ScreenshotAnnotatedExportRequest,
  ScreenshotOcrActionRequest,
  ScreenshotOcrActionResult,
  ScreenshotOcrRecognizeResult
} from '../../shared/types'
import {
  ScreenshotAnnotationController,
  SCREENSHOT_ANNOTATION_LIMITS,
  computeAnnotationPreviewSize,
  computeExportCanvasSize,
  computeExportScale,
  drawAnnotations,
  isScreenshotAnnotationTool,
  type ScreenshotAnnotationResizeHandle
} from './screenshotAnnotation'
import { startThemeRuntime } from './theme'
import { startLocaleRuntime } from './locale'
import { LANGUAGES, langLabel } from '../../shared/langs'
import { applyWin7CompatibilityAttribute } from './runtimeCompatibility'
import { bindSelectionGlyphEgg } from './selectionGlyphEgg'
import { resolveScreenshotOcrPanelAutoSize } from './screenshotOcrPanelSize'
import {
  clampScreenshotFloatingPosition,
  resolveScreenshotSelectionSizePosition,
  resolveScreenshotToolbarPosition
} from './screenshotToolbarLayout'
import {
  createScreenshotWindowSelectionState,
  reduceScreenshotWindowSelectionState,
  type ScreenshotWindowSelectionState,
  type ScreenshotWindowSelectionEvent
} from '../../shared/screenshotWindowSelection'

applyWin7CompatibilityAttribute()
startThemeRuntime(window.api)
const localeRuntime = startLocaleRuntime(window.api)

/**
 * 使用当前界面语言翻译词条。
 * @param key 语义化词条 key。
 * @param params 可选插值参数。
 * @returns 当前语言下的词条文本。
 * @author zhenghq
 */
function t(key: string, params?: Record<string, string | number>): string {
  return localeRuntime.translator.t(key, params)
}

const translateButton = document.getElementById('translate') as HTMLButtonElement
const tripleSpaceLanguagePicker = document.getElementById('triple-space-language-picker') as HTMLElement
const tripleSpaceTargetLanguage = document.getElementById('triple-space-target-language') as HTMLSelectElement
const tripleSpaceModel = document.getElementById('triple-space-model') as HTMLButtonElement
const tripleSpaceModelName = document.getElementById('triple-space-model-name') as HTMLElement
const tripleSpaceTranslationStatus = document.getElementById('triple-space-translation-status') as HTMLElement
const ocrOverlay = document.getElementById('ocr-overlay') as HTMLElement
const ocrSnapshot = document.getElementById('ocr-snapshot') as HTMLCanvasElement
const ocrAnnotationCanvas = document.getElementById('ocr-annotation-canvas') as HTMLCanvasElement
const ocrAnnotationPreview = document.getElementById('ocr-annotation-preview') as HTMLCanvasElement
const ocrAnnotationSelection = document.getElementById('ocr-annotation-selection') as HTMLElement
const ocrAnnotationResizeHandles = Array.from(
  document.querySelectorAll<HTMLElement>('[data-annotation-handle]')
)
const ocrSelectionBox = document.getElementById('ocr-selection-box') as HTMLElement
const ocrSelectionSize = document.getElementById('ocr-selection-size') as HTMLElement | null
const ocrSpotlightMask = document.getElementById('ocr-spotlight-mask') as HTMLElement
const ocrWindowCandidate = document.getElementById('ocr-window-candidate') as HTMLElement
const ocrWindowLabel = document.getElementById('ocr-window-label') as HTMLElement
const ocrReselectButton = document.getElementById('ocr-reselect') as HTMLButtonElement
const ocrReselectConfirmation = document.getElementById('ocr-reselect-confirmation') as HTMLElement
const ocrReselectYes = document.getElementById('ocr-reselect-yes') as HTMLButtonElement
const ocrReselectNo = document.getElementById('ocr-reselect-no') as HTMLButtonElement
const ocrToolbar = document.getElementById('ocr-toolbar') as HTMLElement
const ocrAnnotationStyle = document.querySelector('[data-group="annotation-style"]') as HTMLElement
const ocrRecognizeButton = document.getElementById('ocr-recognize') as HTMLButtonElement
const ocrTranslateButton = document.getElementById('ocr-translate') as HTMLButtonElement
const ocrCopyImageButton = document.getElementById('ocr-copy-image') as HTMLButtonElement
const ocrSaveImageButton = document.getElementById('ocr-save-image') as HTMLButtonElement
const ocrPinImageButton = document.getElementById('ocr-pin-image') as HTMLButtonElement
const ocrCancelButton = document.getElementById('ocr-cancel') as HTMLButtonElement
const ocrAnnotationToolButtons = Array.from(
  document.querySelectorAll<HTMLButtonElement>('[data-annotation-tool]')
)
const ocrColorToggle = document.getElementById('ocr-color-toggle') as HTMLButtonElement
const ocrColorPanel = document.getElementById('ocr-color-panel') as HTMLElement
const ocrColorCustom = document.getElementById('ocr-color-custom') as HTMLInputElement
const ocrColorIndicator = document.getElementById('ocr-color-indicator') as HTMLElement
const ocrStrokeWidth = document.getElementById('ocr-stroke-width') as HTMLInputElement
const ocrFillToggle = document.getElementById('ocr-fill-toggle') as HTMLButtonElement
const ocrFillOpacity = document.getElementById('ocr-fill-opacity') as HTMLInputElement
const ocrCornerRadius = document.getElementById('ocr-corner-radius') as HTMLInputElement
const ocrFontSize = document.getElementById('ocr-font-size') as HTMLInputElement
const ocrTextBold = document.getElementById('ocr-text-bold') as HTMLButtonElement
const ocrMosaicBrush = document.getElementById('ocr-mosaic-brush') as HTMLInputElement
const ocrMosaicIntensity = document.getElementById('ocr-mosaic-intensity') as HTMLInputElement
const ocrBlurRadius = document.getElementById('ocr-blur-radius') as HTMLInputElement
const ocrUndoButton = document.getElementById('ocr-undo') as HTMLButtonElement
const ocrRedoButton = document.getElementById('ocr-redo') as HTMLButtonElement
const ocrClearAnnotationsButton = document.getElementById(
  'ocr-clear-annotations'
) as HTMLButtonElement
const ocrTextInput = document.getElementById('ocr-text-input') as HTMLTextAreaElement
const ocrPanel = document.getElementById('ocr-panel') as HTMLElement
const ocrPanelStatus = document.getElementById('ocr-panel-status') as HTMLElement
const ocrPanelText = document.getElementById('ocr-panel-text') as HTMLTextAreaElement
const ocrPanelTranslation = document.getElementById('ocr-panel-translation') as HTMLTextAreaElement
const ocrPanelDragHandle = document.getElementById('ocr-panel-drag-handle') as HTMLElement
const ocrPanelPinButton = document.getElementById('ocr-panel-pin') as HTMLButtonElement
const ocrPanelTranslateButton = document.getElementById('ocr-panel-translate') as HTMLButtonElement
const ocrPanelCopyButton = document.getElementById('ocr-panel-copy') as HTMLButtonElement
const ocrTip = document.getElementById('ocr-tip') as HTMLElement
const ocrTooltip = document.getElementById('ocr-tooltip') as HTMLElement
const ocrPanelResizeHandle = document.getElementById('ocr-panel-resize') as HTMLElement
const ocrResizeHandles = Array.from(
  document.querySelectorAll<HTMLElement>('.ocr-resize-handle')
)

const MIN_SELECTION_SIZE = 8
/** 马赛克取色最多使用 1 MiB 的 RGBA 采样数据，不影响原图或标注导出分辨率。 */
const SNAPSHOT_SAMPLER_MAX_SIDE = 512
const OCR_PANEL_GAP = 12
/** 空白处按下后判定为新一次框选的最小拖动距离，避免单击误清旧选区。 */
const OCR_DRAW_THRESHOLD = 3
/** OCR 侧栏手动调整时的最小尺寸。 */
const OCR_PANEL_MIN_WIDTH = 160
const OCR_PANEL_MIN_HEIGHT = 120
/** 标注工具激活时仍可响应选区边缘缩放的热区宽度。 */
const ANNOTATION_SELECTION_EDGE_SIZE = 6
type DragHandle = 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w' | 'nw'
type DragState = {
  type: 'draw' | 'move' | 'resize'
  start: { x: number; y: number }
  initial: OcrSelectionBounds
  handle?: DragHandle
  /** draw 类型是否已越过拖动阈值并真正开始绘制新选区。 */
  activated?: boolean
}

let ocrMode = false
let dragState: DragState | null = null
let currentRect: OcrSelectionBounds | null = null
let windowSelectionState: ScreenshotWindowSelectionState | null = null
/** 当前快捷 OCR 会话是否应在首次有效框选松开后自动识别并翻译。 */
let quickOcrAutoTranslate = false
/** 快捷 OCR 已完成有效框选但仍在等待快照就绪的自动提交标记。 */
let pendingQuickOcrSubmit = false
// 当前 OCR 框选会话序号：与主进程 begin/snapshot 负载一致，用于丢弃跨会话残留事件。
let currentOcrSessionId = 0
/** 当前背景图加载令牌，防止被替换的图片回调污染新会话。 */
let ocrSnapshotLoadToken = 0
/** 当前截图完成动画定时器及其所属会话。 */
let screenshotAutoCloseTimer: number | null = null
/** 当前图片动作的局部处理中状态，避免导出期间的普通提示覆盖即时反馈。 */
let screenshotActionPending: 'copy-image' | 'save-image' | 'pin-image' | null = null
// 截图“文字识别”进行中标记：防止同一识别请求重复提交。
let screenshotRecognizePending = false
// 当前截图动作请求 ID：仅响应当前请求的结果事件，丢弃旧回调。
let pendingScreenshotRequestId: string | null = null
// 截图动作请求自增序号，用于生成唯一请求 ID。
let screenshotRequestSeq = 0
// OCR 侧栏状态：pending 处理中 / ready 展示文本（成功或失败描述）。
let ocrPanelState: 'hidden' | 'pending' | 'ready' = 'hidden'
// OCR 侧栏状态对应的语义信息，供界面语言切换后重新生成本地化描述。
let ocrPanelStatusMode: 'recognizing' | 'complete' | 'completeWithEngine' | 'empty' | 'failed' | null = null
let ocrPanelStatusEngine = ''
/** 当前截图资源状态：只有完成解码后才允许合成带标注图片。 */
let ocrSnapshotState: 'loading' | 'ready' | 'error' = 'loading'
/**
 * 主进程是否已持有当前会话的屏幕快照。
 * 快捷 OCR 只需主进程内存中的原图即可裁剪识别，不必等待 Renderer 完成整屏预览解码。
 */
let ocrSnapshotAvailable = false
/** 原始快照对应的逻辑区域；与主进程导出裁剪使用同一个比例来源。 */
let ocrSnapshotBounds: Pick<OcrSelectionBounds, 'width' | 'height'> | null = null
// OCR 侧栏用户手动调整的尺寸；为 null 时按默认自适应尺寸布局。
let ocrPanelUserSize: { width: number; height: number } | null = null
let ocrPanelPinned = false
let ocrPanelShowingTranslation = false
let ocrPanelTranslationPending = false
/** OCR 面板内容版本，用于隔离重选、关闭或新会话后的旧翻译回调。@author zhenghq */
let ocrPanelTranslationVersion = 0
let ocrPanelDragState: { start: { x: number; y: number }; initial: { x: number; y: number } } | null = null
// OCR 侧栏尺寸拖拽状态：记录起点与初始尺寸。
let ocrPanelResizeState: {
  start: { x: number; y: number }
  initial: { width: number; height: number }
} | null = null
/** 工具栏手动拖动位置及当前拖动状态。 */
let ocrToolbarUserPosition = false
let ocrToolbarDragState: { start: { x: number; y: number }; initial: { x: number; y: number } } | null = null
/** 工具栏内容尺寸观察器：样式控件显隐或换行后重新校正浮动位置。 */
let ocrToolbarResizeObserver: ResizeObserver | null = null
/** 截图标注控制器：管理工具、绘制草稿、样式与历史。 */
const annotationController = new ScreenshotAnnotationController()
/** 当前标注指针捕获目标。 */
let annotationPointerTarget: HTMLElement | null = null
/** 当前文字标注拖动状态。 */
let textMoveState: { annotation: ScreenshotAnnotation } | null = null
/** 当前标注对象是否正在通过控制柄或对象内部拖动。 */
let annotationTransformActive = false
/** 当前选区原图采样器，用于预览与导出共享马赛克颜色。 */
let snapshotSampler: ((x: number, y: number, size?: number) => string) | null = null

/**
 * 响应选区旁“译”按钮点击，并请求主进程捕获当前选中文字。
 * @returns 无返回值。
 * @author zhenghq
 */
function translateSelection(): void {
  window.api.translateSelection()
}

/** 构建外部输入框目标语言下拉框；无参数，无返回值。@author zhenghq */
function populateTripleSpaceLanguages(): void {
  tripleSpaceTargetLanguage.replaceChildren(new Option(t('popup.autoBilingual'), 'auto'))
  for (const language of LANGUAGES) {
    tripleSpaceTargetLanguage.add(new Option(langLabel(language.code, localeRuntime.locale), language.code))
  }
}

populateTripleSpaceLanguages()
window.api.onSelectionButtonShow(() => {
  tripleSpaceLanguagePicker.hidden = true
  translateButton.hidden = false
})
window.api.onTripleSpaceLanguagePickerShow((targetLang) => {
  tripleSpaceLanguagePicker.hidden = false
  translateButton.hidden = true
  tripleSpaceTargetLanguage.value = targetLang
  tripleSpaceModelName.textContent = t('popup.autoSelect')
  tripleSpaceModel.title = t('popup.autoSelect')
  tripleSpaceTranslationStatus.textContent = ''
  tripleSpaceTranslationStatus.classList.remove('loading')
  tripleSpaceTranslationStatus.title = ''
})
window.api.onTripleSpaceLanguagePickerUpdate((payload) => {
  tripleSpaceTargetLanguage.value = payload.targetLang
  if (payload.providerLabel) {
    tripleSpaceModelName.textContent = payload.providerLabel
    tripleSpaceModel.title = payload.providerLabel
  }
  tripleSpaceTranslationStatus.textContent = payload.loading ? '…' : payload.error ? '!' : ''
  tripleSpaceTranslationStatus.classList.toggle('loading', Boolean(payload.loading))
  tripleSpaceTranslationStatus.title = payload.error || ''
})
// nonactivating panel 内的 HTML select 无法可靠打开；保留同款控件外观，选项交给系统菜单。
tripleSpaceTargetLanguage.addEventListener('pointerdown', (event) => {
  event.preventDefault()
  window.api.openTripleSpaceLanguageMenu()
})
tripleSpaceTargetLanguage.addEventListener('keydown', (event) => {
  if (!['Enter', ' ', 'ArrowDown', 'ArrowUp'].includes(event.key)) return
  event.preventDefault()
  window.api.openTripleSpaceLanguageMenu()
})
tripleSpaceTargetLanguage.addEventListener('change', () => {
  window.api.changeTripleSpaceTargetLanguage(tripleSpaceTargetLanguage.value)
})
// 与语言菜单共用非激活窗口入口，避免原生控件将设置页带到前台。@author zhenghq
tripleSpaceModel.addEventListener('pointerdown', (event) => {
  event.preventDefault()
  window.api.openTripleSpaceLanguageMenu('model')
})
tripleSpaceModel.addEventListener('keydown', (event) => {
  if (!['Enter', ' ', 'ArrowDown', 'ArrowUp'].includes(event.key)) return
  event.preventDefault()
  window.api.openTripleSpaceLanguageMenu('model')
})

/**
 * 将数值限制在给定区间内。
 * @param value 待限制的数值。
 * @param min 最小值。
 * @param max 最大值。
 * @returns 限制后的数值。
 * @author zhenghq
 */
function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(value, max))
}

/**
 * 获取当前 OCR 覆盖层可用尺寸。
 * @returns 覆盖层宽高。
 * @author zhenghq
 */
function getOverlaySize(): { width: number; height: number } {
  return {
    width: Math.max(1, ocrOverlay.clientWidth || window.innerWidth),
    height: Math.max(1, ocrOverlay.clientHeight || window.innerHeight)
  }
}

/**
 * 判断快照画面是否已经可用。
 * @returns 快照画布是否已写入有效像素。
 * @author zhenghq
 */
function hasOcrSnapshotImage(): boolean {
  return ocrSnapshotState === 'ready' && ocrSnapshot.width > 0 && ocrSnapshot.height > 0
}

/**
 * 将矩形限制在当前覆盖层内部。
 * @param rect 待限制的选区矩形。
 * @returns 限制后的选区矩形。
 * @author zhenghq
 */
function clampRectToOverlay(rect: OcrSelectionBounds): OcrSelectionBounds {
  const size = getOverlaySize()
  const width = Math.max(0, Math.min(rect.width, size.width))
  const height = Math.max(0, Math.min(rect.height, size.height))
  return {
    x: clamp(rect.x, 0, Math.max(0, size.width - width)),
    y: clamp(rect.y, 0, Math.max(0, size.height - height)),
    width,
    height
  }
}

/**
 * 根据拖拽起点和当前点计算规范化选区。
 * @param start 拖拽起点。
 * @param end 当前鼠标位置。
 * @returns 规范化后的选区。
 * @author zhenghq
 */
function buildSelectionRect(
  start: { x: number; y: number },
  end: { x: number; y: number }
): OcrSelectionBounds {
  const x = Math.min(start.x, end.x)
  const y = Math.min(start.y, end.y)
  return clampRectToOverlay({
    x,
    y,
    width: Math.abs(end.x - start.x),
    height: Math.abs(end.y - start.y)
  })
}

/**
 * 根据拖拽状态移动当前选区。
 * @param state 拖拽状态。
 * @param point 当前指针坐标。
 * @returns 移动后的选区。
 * @author zhenghq
 */
function moveSelectionRect(state: DragState, point: { x: number; y: number }): OcrSelectionBounds {
  const dx = point.x - state.start.x
  const dy = point.y - state.start.y
  return clampRectToOverlay({
    ...state.initial,
    x: state.initial.x + dx,
    y: state.initial.y + dy
  })
}

/**
 * 根据拖拽控制点缩放当前选区。
 * @param state 拖拽状态。
 * @param point 当前指针坐标。
 * @returns 缩放后的选区。
 * @author zhenghq
 */
function resizeSelectionRect(state: DragState, point: { x: number; y: number }): OcrSelectionBounds {
  const dx = point.x - state.start.x
  const dy = point.y - state.start.y
  const handle = state.handle ?? 'se'
  let left = state.initial.x
  let top = state.initial.y
  let right = state.initial.x + state.initial.width
  let bottom = state.initial.y + state.initial.height

  if (handle.includes('w')) left += dx
  if (handle.includes('e')) right += dx
  if (handle.includes('n')) top += dy
  if (handle.includes('s')) bottom += dy

  return buildSelectionRect({ x: left, y: top }, { x: right, y: bottom })
}

/**
 * 更新选区调整点显示状态。
 * @returns 无返回值。
 * @author zhenghq
 */
function updateResizeHandlePositions(): void {
  // 快捷 OCR 只展示选区边框，不提供移动或缩放控制点。
  const hidden = !currentRect || quickOcrAutoTranslate
  for (const handle of ocrResizeHandles) {
    handle.hidden = hidden
  }
}

/**
 * 根据当前选区位置更新确认工具条。
 * @returns 无返回值。
 * @author zhenghq
 */
function renderOcrToolbar(): void {
  if (quickOcrAutoTranslate) {
    ocrToolbar.hidden = true
    return
  }
  if (windowSelectionState?.phase === 'drawing' || !currentRect || currentRect.width < MIN_SELECTION_SIZE || currentRect.height < MIN_SELECTION_SIZE) {
    ocrToolbar.hidden = true
    return
  }
  // hidden 元素没有布局尺寸，必须先参与布局再实测；同一帧内定位不会显示中间坐标。
  ocrToolbar.hidden = false
  layoutOcrPanel()
  syncOcrToolbarLayout()
}

/**
 * 根据工具栏当前实际尺寸重新校正浮动位置。
 * 样式控件显隐或窄屏换行会改变宽高，重测后重新锚定、翻转并避让面板。
 * @returns 无返回值。
 * @author zhenghq
 */
function syncOcrToolbarLayout(): void {
  if (quickOcrAutoTranslate || !currentRect || ocrToolbar.hidden) return
  const size = getOverlaySize()
  // 只在工具栏本体高于屏幕时提供滚动，正常屏幕保持弹层可溢出显示。
  ocrToolbar.style.maxHeight = ''
  ocrToolbar.style.overflowY = ''
  let toolbarRect = ocrToolbar.getBoundingClientRect()
  const availableHeight = Math.max(1, size.height - 16)
  if (toolbarRect.height > availableHeight) {
    ocrToolbar.style.maxHeight = `${availableHeight}px`
    ocrToolbar.style.overflowY = 'auto'
    toolbarRect = ocrToolbar.getBoundingClientRect()
  }
  const panelRect = ocrPanel.hidden ? null : ocrPanel.getBoundingClientRect()
  const position = resolveScreenshotToolbarPosition({
    selection: currentRect,
    toolbar: toolbarRect,
    viewport: size,
    manualPosition: ocrToolbarUserPosition ? {
      x: Number.parseFloat(ocrToolbar.style.left) || 0,
      y: Number.parseFloat(ocrToolbar.style.top) || 0
    } : undefined,
    panel: panelRect ? { x: panelRect.left, y: panelRect.top, width: panelRect.width, height: panelRect.height } : undefined
  })
  ocrToolbar.style.left = `${position.x}px`
  ocrToolbar.style.top = `${position.y}px`
}

/**
 * 调整工具栏位置，确保其不覆盖 OCR 识别内容区域。
 * @returns 无返回值。
 * @author zhenghq
 */
function avoidOcrToolbarPanelOverlap(): void {
  if (quickOcrAutoTranslate || ocrToolbarUserPosition || ocrToolbar.hidden || ocrPanel.hidden) return
  syncOcrToolbarLayout()
}

/** 开始拖动截图标注工具栏，按钮本身仍保留点击行为。@param event 鼠标事件。@returns 无返回值。@author zhenghq */
function handleOcrToolbarDragStart(event: MouseEvent): void {
  if (!ocrMode || event.button !== 0 || (event.target as HTMLElement).closest('button, input, textarea')) return
  const rect = ocrToolbar.getBoundingClientRect()
  ocrToolbarDragState = { start: { x: event.clientX, y: event.clientY }, initial: { x: rect.left, y: rect.top } }
  ocrToolbarUserPosition = true
  event.preventDefault()
  event.stopPropagation()
}

/** 更新拖动中的截图工具栏位置。@param event 鼠标事件。@returns 无返回值。@author zhenghq */
function handleOcrToolbarDragMove(event: MouseEvent): void {
  if (!ocrToolbarDragState) return
  const size = getOverlaySize()
  const rect = ocrToolbar.getBoundingClientRect()
  const position = clampScreenshotFloatingPosition({
    x: ocrToolbarDragState.initial.x + event.clientX - ocrToolbarDragState.start.x,
    y: ocrToolbarDragState.initial.y + event.clientY - ocrToolbarDragState.start.y
  }, rect, size)
  ocrToolbar.style.left = `${position.x}px`
  ocrToolbar.style.top = `${position.y}px`
}

/** 结束截图工具栏拖动。@returns 无返回值。@author zhenghq */
function handleOcrToolbarDragEnd(): void { ocrToolbarDragState = null }

/**
 * 解析元素计算样式中的像素数值，无法解析时返回回退值。
 * @param value CSS 数值文本。
 * @param fallback 解析失败时的回退值。
 * @returns 可用于尺寸计算的像素值。
 * @author zhenghq
 */
function parseCssPixelValue(value: string, fallback = 0): number {
  const parsed = Number.parseFloat(value)
  return Number.isFinite(parsed) ? parsed : fallback
}

/**
 * 测量 OCR 文本在指定字体下不换行时的最大行宽。
 * @param text OCR 原始文本。
 * @param style 文本区的计算样式。
 * @returns 最长一行对应的像素宽度。
 * @author zhenghq
 */
function measureOcrPanelNaturalTextWidth(text: string, style: CSSStyleDeclaration): number {
  if (!text) return 0
  const context = document.createElement('canvas').getContext('2d')
  if (!context) return 0
  context.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`
  return text
    .split(/\r?\n/u)
    .reduce((widest, line) => Math.max(widest, context.measureText(line.replace(/\t/gu, '    ')).width), 0)
}

/**
 * 在未手动调整尺寸时，根据识别结果内容自动计算 OCR 侧栏宽高。
 * @returns 无返回值。
 * @author zhenghq
 */
function syncOcrPanelAutoSize(): void {
  if (ocrPanelState === 'hidden' || ocrPanelUserSize) return

  const viewport = getOverlaySize()
  const panelStyle = getComputedStyle(ocrPanel)
  const textStyle = getComputedStyle(ocrPanelText)
  const statusStyle = getComputedStyle(ocrPanelStatus)
  const textVisible = ocrPanelState === 'ready'
  const panelHorizontalChrome = parseCssPixelValue(panelStyle.paddingLeft) +
    parseCssPixelValue(panelStyle.paddingRight) +
    parseCssPixelValue(panelStyle.borderLeftWidth) +
    parseCssPixelValue(panelStyle.borderRightWidth)
  const panelVerticalChrome = parseCssPixelValue(panelStyle.paddingTop) +
    parseCssPixelValue(panelStyle.paddingBottom) +
    parseCssPixelValue(panelStyle.borderTopWidth) +
    parseCssPixelValue(panelStyle.borderBottomWidth)
  const textHorizontalChrome = parseCssPixelValue(textStyle.paddingLeft) +
    parseCssPixelValue(textStyle.paddingRight) +
    parseCssPixelValue(textStyle.borderLeftWidth) +
    parseCssPixelValue(textStyle.borderRightWidth)
  const textVerticalChrome = parseCssPixelValue(textStyle.paddingTop) +
    parseCssPixelValue(textStyle.paddingBottom) +
    parseCssPixelValue(textStyle.borderTopWidth) +
    parseCssPixelValue(textStyle.borderBottomWidth)
  const rowGap = textVisible ? parseCssPixelValue(panelStyle.rowGap) : 0
  const contentWidth = Math.max(
    measureOcrPanelNaturalTextWidth(ocrPanelText.value, textStyle),
    measureOcrPanelNaturalTextWidth(ocrPanelStatus.textContent ?? '', statusStyle)
  )

  // 先确定宽度，再让 textarea 以该宽度换行测量自然高度。
  const initialSize = resolveScreenshotOcrPanelAutoSize({
    contentWidth,
    contentHeight: 0,
    chromeWidth: panelHorizontalChrome + (textVisible ? textHorizontalChrome : 0),
    chromeHeight: panelVerticalChrome + (textVisible ? textVerticalChrome : 0) + rowGap,
    viewportWidth: viewport.width,
    viewportHeight: viewport.height
  })
  ocrPanel.style.width = `${initialSize.width}px`

  const statusHeight = ocrPanelStatus.getBoundingClientRect().height ||
    (ocrPanelStatus.textContent ? parseCssPixelValue(statusStyle.lineHeight) : 0)
  const previousTextHeight = ocrPanelText.style.height
  let contentHeight = 0
  if (ocrPanelState === 'ready' && ocrPanelText.value) {
    ocrPanelText.style.height = '0px'
    contentHeight = Math.max(
      0,
      ocrPanelText.scrollHeight - parseCssPixelValue(textStyle.paddingTop) -
        parseCssPixelValue(textStyle.paddingBottom)
    )
    ocrPanelText.style.height = previousTextHeight
  }

  const autoSize = resolveScreenshotOcrPanelAutoSize({
    contentWidth,
    contentHeight,
    chromeWidth: panelHorizontalChrome + (textVisible ? textHorizontalChrome : 0),
    chromeHeight: panelVerticalChrome + (textVisible ? textVerticalChrome : 0) + rowGap + statusHeight,
    viewportWidth: viewport.width,
    viewportHeight: viewport.height
  })
  ocrPanel.style.width = `${autoSize.width}px`
  ocrPanel.style.height = `${autoSize.height}px`
}

/**
 * 计算 OCR 侧栏位置：优先位于当前选区右侧，空间不足时回退左侧，
 * 仍不足时放置在覆盖层内部可用区域，并限制在可视范围内。
 * @returns 无返回值。
 * @author zhenghq
 */
function layoutOcrPanel(): void {
  if (ocrPanelState === 'hidden' || !currentRect) return
  syncOcrPanelAutoSize()
  const size = getOverlaySize()
  // 自动尺寸可能已在 syncOcrPanelAutoSize 中写入；offsetWidth 会受当前定位后的 CSS
  // 收缩结果影响，必须读取实际矩形，否则短文本会被误判为放不下并再次缩宽。
  const panelRect = ocrPanel.getBoundingClientRect()
  const panelWidth = ocrPanelUserSize?.width ?? (panelRect.width || 260)
  const panelHeight = ocrPanelUserSize?.height ?? (panelRect.height || 200)
  // 用户手动调整过尺寸时优先使用该尺寸，并限制在覆盖层可视范围内。
  if (ocrPanelUserSize) {
    ocrPanel.style.width = `${Math.round(panelWidth)}px`
    ocrPanel.style.height = `${Math.round(panelHeight)}px`
  }
  if (ocrPanelPinned) return
  const margin = 8
  const rightSpace = size.width - (currentRect.x + currentRect.width) - OCR_PANEL_GAP - margin
  const leftSpace = currentRect.x - OCR_PANEL_GAP - margin
  let x: number
  if (rightSpace >= panelWidth) {
    x = currentRect.x + currentRect.width + OCR_PANEL_GAP
  } else if (leftSpace >= panelWidth) {
    x = currentRect.x - OCR_PANEL_GAP - panelWidth
  } else {
    // 两侧均放不下时收缩面板宽度并放入覆盖层内部可用区域（不覆盖用户手动尺寸的高度）
    const innerWidth = Math.max(OCR_PANEL_MIN_WIDTH, Math.max(rightSpace, leftSpace, size.width - margin * 2))
    ocrPanel.style.width = `${Math.round(Math.min(panelWidth, innerWidth))}px`
    x = clamp(
      rightSpace >= leftSpace
        ? currentRect.x + currentRect.width + OCR_PANEL_GAP
        : currentRect.x - OCR_PANEL_GAP - panelWidth,
      margin,
      Math.max(margin, size.width - panelWidth - margin)
    )
  }
  const y = clamp(
    currentRect.y,
    margin,
    Math.max(margin, size.height - panelHeight - margin)
  )
  ocrPanel.style.left = `${Math.round(clamp(x, margin, Math.max(margin, size.width - panelWidth - margin)))}px`
  ocrPanel.style.top = `${Math.round(y)}px`
  avoidOcrToolbarPanelOverlap()
}

/** 开始拖动 OCR 结果面板。@param event 鼠标事件。@returns 无返回值。@author zhenghq */
function handleOcrPanelDragStart(event: MouseEvent): void {
  if (event.button !== 0 || (event.target as HTMLElement).closest('button')) return
  const rect = ocrPanel.getBoundingClientRect()
  ocrPanelDragState = { start: { x: event.clientX, y: event.clientY }, initial: { x: rect.left, y: rect.top } }
  event.preventDefault()
}

/** 更新拖动中的 OCR 结果面板位置。@param event 鼠标事件。@returns 无返回值。@author zhenghq */
function handleOcrPanelDragMove(event: MouseEvent): void {
  if (!ocrPanelDragState) return
  const size = getOverlaySize()
  const rect = ocrPanel.getBoundingClientRect()
  ocrPanel.style.left = `${Math.round(clamp(ocrPanelDragState.initial.x + event.clientX - ocrPanelDragState.start.x, 8, Math.max(8, size.width - rect.width - 8)))}px`
  ocrPanel.style.top = `${Math.round(clamp(ocrPanelDragState.initial.y + event.clientY - ocrPanelDragState.start.y, 8, Math.max(8, size.height - rect.height - 8)))}px`
}

/** 结束 OCR 结果面板拖动。@returns 无返回值。@author zhenghq */
function handleOcrPanelDragEnd(): void { ocrPanelDragState = null }

/** 将当前结果转为独立置顶窗口，关闭截图不影响结果；返回创建完成状态。@author zhenghq */
async function toggleOcrPanelPin(): Promise<void> {
  if (ocrPanelPinButton.disabled || !ocrPanelText.value.trim()) return
  ocrPanelPinButton.disabled = true
  const sessionId = currentOcrSessionId
  const rect = ocrPanel.getBoundingClientRect()
  try {
    await window.api.pinOcrPanel({
      sessionId, text: ocrPanelText.value, translation: ocrPanelTranslation.value,
      status: ocrPanelStatus.textContent ?? '',
      bounds: { x: window.screenX + rect.left, y: window.screenY + rect.top, width: rect.width, height: rect.height }
    })
    if (sessionId === currentOcrSessionId) renderOcrPanel('hidden')
  } catch (error) {
    if (sessionId === currentOcrSessionId) {
      ocrPanelStatus.textContent = error instanceof Error ? error.message : t('selection.recognizeFailed')
    }
  } finally {
    if (sessionId === currentOcrSessionId) ocrPanelPinButton.disabled = !ocrPanelText.value.trim()
  }
}

/** 复制完整 OCR 原文并等待系统确认；无参数，返回完成状态。@author zhenghq */
async function copyOcrPanelText(): Promise<void> {
  if (!ocrPanelText.value.trim()) return
  try {
    await window.api.copy(ocrPanelText.value)
    ocrPanelStatus.textContent = t('popup.copied')
  } catch {
    ocrPanelStatus.textContent = t('popup.copyFailed')
  }
}

/** 增量翻译 OCR 原文并显示译文，再次点击切回原文；无参数，返回完成状态。@author zhenghq */
async function translateOcrPanelText(): Promise<void> {
  if (ocrPanelTranslationPending) return
  if (ocrPanelShowingTranslation) {
    ocrPanelShowingTranslation = false
    ocrPanelText.hidden = false
    ocrPanelTranslation.hidden = true
    layoutOcrPanel()
    return
  }
  const text = ocrPanelText.value.trim()
  if (!text) return
  const version = ++ocrPanelTranslationVersion
  ocrPanelTranslationPending = true
  ocrPanelTranslation.value = ''
  ocrPanelTranslateButton.disabled = true
  ocrPanelPinButton.disabled = true
  ocrPanelStatus.textContent = t('selection.loadingTranslating')
  try {
    const translation = await window.api.translateOcrPanelText(text, currentOcrSessionId, (delta) => {
      if (version !== ocrPanelTranslationVersion) return
      ocrPanelTranslation.value += delta
      ocrPanelShowingTranslation = true
      ocrPanelTranslation.hidden = false
      layoutOcrPanel()
    })
    if (version !== ocrPanelTranslationVersion) return
    ocrPanelTranslation.value = translation
    ocrPanelShowingTranslation = true
    ocrPanelText.hidden = false
    ocrPanelTranslation.hidden = false
    ocrPanelStatus.textContent = t('selection.translate')
  } catch (error) {
    if (version !== ocrPanelTranslationVersion) return
    ocrPanelTranslation.value = ''
    ocrPanelTranslation.hidden = true
    ocrPanelShowingTranslation = false
    ocrPanelStatus.textContent = error instanceof Error ? error.message : t('selection.recognizeFailed')
  } finally {
    if (version === ocrPanelTranslationVersion) {
      ocrPanelTranslationPending = false
      ocrPanelTranslateButton.disabled = false
      ocrPanelPinButton.disabled = !ocrPanelText.value.trim()
      layoutOcrPanel()
    }
  }
}

/**
 * 响应 OCR 侧栏调整手柄按下，开始手动调整识别结果区域大小。
 * @param event 鼠标事件。
 * @returns 无返回值。
 * @author zhenghq
 */
function handleOcrPanelResizeStart(event: MouseEvent): void {
  if (!ocrMode || event.button !== 0 || ocrPanelState === 'hidden') return
  const rect = ocrPanel.getBoundingClientRect()
  ocrPanelResizeState = {
    start: { x: event.clientX, y: event.clientY },
    initial: { width: rect.width, height: rect.height }
  }
  event.preventDefault()
  event.stopPropagation()
}

/**
 * 响应 OCR 侧栏调整手柄拖拽，实时更新用户自定义尺寸并重新布局。
 * @param event 鼠标事件。
 * @returns 无返回值。
 * @author zhenghq
 */
function handleOcrPanelResizeMove(event: MouseEvent): void {
  if (!ocrPanelResizeState) return
  const size = getOverlaySize()
  const width = clamp(
    ocrPanelResizeState.initial.width + event.clientX - ocrPanelResizeState.start.x,
    OCR_PANEL_MIN_WIDTH,
    Math.max(OCR_PANEL_MIN_WIDTH, size.width - 16)
  )
  const height = clamp(
    ocrPanelResizeState.initial.height + event.clientY - ocrPanelResizeState.start.y,
    OCR_PANEL_MIN_HEIGHT,
    Math.max(OCR_PANEL_MIN_HEIGHT, size.height - 16)
  )
  ocrPanelUserSize = { width, height }
  // 尺寸变化不应重新按选区锚点定位；直接更新尺寸并保持拖拽手柄按下时的位置。
  ocrPanel.style.width = `${Math.round(width)}px`
  ocrPanel.style.height = `${Math.round(height)}px`
  event.preventDefault()
}

/**
 * 响应 OCR 侧栏调整手柄抬起，结束本次手动调整。
 * @returns 无返回值。
 * @author zhenghq
 */
function handleOcrPanelResizeEnd(): void {
  ocrPanelResizeState = null
}

/**
 * 用户开始绘制新选区时丢弃当前 OCR 识别结果框：
 * 旧识别针对旧选区，继续展示会造成"选区消失但识别框残留"的不一致；
 * 同时复位识别请求状态，防止旧请求晚到结果写入新一轮识别面板。
 * @returns 无返回值。
 * @author zhenghq
 */
function discardOcrPanelForNewSelection(): void {
  if (ocrPanelState === 'hidden') return
  renderOcrPanel('hidden')
  screenshotRecognizePending = false
  pendingScreenshotRequestId = null
  updateOcrImageActionAvailability()
}

/**
 * 渲染 OCR 结果侧栏：处理中、成功、空结果与错误状态。
 * @param state 侧栏状态。
 * @param text 展示的文本内容。
 * @param status 状态描述。
 * @returns 无返回值。
 * @author zhenghq
 */
function renderOcrPanel(state: 'hidden' | 'pending' | 'ready', text = '', status = ''): void {
  ocrPanelTranslationVersion += 1
  ocrPanelTranslationPending = false
  ocrPanelState = state
  const hasText = state === 'ready' && Boolean(text.trim())
  ocrPanelCopyButton.disabled = !hasText
  ocrPanelPinButton.disabled = !hasText || ocrPanelTranslationPending
  ocrPanelTranslateButton.disabled = !hasText || ocrPanelTranslationPending
  if (state === 'hidden') {
    ocrPanel.hidden = true
    ocrPanelStatus.textContent = ''
    ocrPanelText.value = ''
    ocrPanelTranslation.value = ''
    ocrPanelShowingTranslation = false
    ocrPanelTranslation.hidden = true
    ocrPanelText.hidden = false
    return
  }
  ocrPanel.hidden = false
  ocrPanelStatus.textContent = status
  ocrPanelText.value = text
  if (state === 'ready' && text !== ocrPanelTranslation.value) {
    ocrPanelTranslation.value = ''
    ocrPanelShowingTranslation = false
    ocrPanelTranslation.hidden = true
    ocrPanelText.hidden = false
  }
  ocrPanelText.hidden = state === 'pending'
  layoutOcrPanel()
}

/**
 * 在截图窗口内展示工具条按钮的自定义悬停提示。
 * 截图窗口为透明无边框窗口，系统原生 title 提示绘制在窗口透明区域外会被裁剪，
 * 因此改为窗口内 tooltip 元素，跟随按钮位置并限制在可视范围内。
 * @param button 当前悬停或聚焦的工具条按钮。
 * @returns 无返回值。
 * @author zhenghq
 */
function showOcrTooltip(button: HTMLButtonElement): void {
  if (button.disabled) return
  const label = button.getAttribute('aria-label') || button.title
  if (!label) return
  ocrTooltip.textContent = label
  ocrTooltip.hidden = false
  const size = getOverlaySize()
  const rect = button.getBoundingClientRect()
  const tipWidth = ocrTooltip.offsetWidth || 64
  const tipHeight = ocrTooltip.offsetHeight || 26
  const x = clamp(rect.left + rect.width / 2 - tipWidth / 2, 4, Math.max(4, size.width - tipWidth - 4))
  const aboveY = rect.top - tipHeight - 6
  const belowY = rect.bottom + 6
  const y = aboveY >= 4 ? aboveY : clamp(belowY, 4, Math.max(4, size.height - tipHeight - 4))
  ocrTooltip.style.left = `${Math.round(x)}px`
  ocrTooltip.style.top = `${Math.round(y)}px`
}

/**
 * 隐藏工具条按钮的自定义悬停提示。
 * @returns 无返回值。
 * @author zhenghq
 */
function hideOcrTooltip(): void {
  ocrTooltip.hidden = true
}

/**
 * 响应工具条按钮悬停或聚焦，展示对应按钮提示。
 * @param event 鼠标或焦点事件。
 * @returns 无返回值。
 * @author zhenghq
 */
function handleOcrTooltipHover(event: Event): void {
  const button = (event.target as HTMLElement).closest('#ocr-toolbar button') as HTMLButtonElement | null
  if (button) showOcrTooltip(button)
}

/**
 * 响应鼠标移出工具条按钮，隐藏按钮提示。
 * @param event 鼠标事件。
 * @returns 无返回值。
 * @author zhenghq
 */
function handleOcrTooltipLeave(event: MouseEvent): void {
  const from = (event.target as HTMLElement).closest('#ocr-toolbar button')
  const to = (event.relatedTarget as HTMLElement | null)?.closest?.('#ocr-toolbar button')
  if (from && from !== to) hideOcrTooltip()
}

/**
 * 生成截图动作请求负载，绑定当前选区矩形与唯一请求 ID。
 * @param action 动作类型。
 * @returns 请求负载；当前选区无效时返回 null。
 * @author zhenghq
 */
function buildScreenshotActionRequest(
  action: ScreenshotOcrActionRequest['action']
): ScreenshotOcrActionRequest | null {
  if (!ocrMode || !currentRect) return null
  if (currentRect.width < MIN_SELECTION_SIZE || currentRect.height < MIN_SELECTION_SIZE) return null
  screenshotRequestSeq += 1
  return {
    action,
    sessionId: currentOcrSessionId,
    requestId: `screenshot-${Date.now()}-${screenshotRequestSeq}`,
    bounds: { ...currentRect }
  }
}

/**
 * 解码主进程 IPC 传来的 PNG，调用方绘制完成后应关闭位图。
 * @param png 结构化克隆产生的 Uint8Array。
 * @returns 解码后的位图，解码失败时拒绝。
 * @author zhenghq
 */
function decodeScreenshotPng(png: Uint8Array): Promise<ImageBitmap> {
  // IPC 传输的是 ArrayBuffer 上的视图，不需要另切一份字节数组。
  return createImageBitmap(new Blob([png as Uint8Array<ArrayBuffer>], { type: 'image/png' }))
}

/**
 * 从源画布复制指定区域，应用高斯模糊后绘回目标画布。
 * @param target 目标画布上下文。
 * @param source 原始底图画布。
 * @param bounds 待模糊区域（目标画布逻辑坐标）。
 * @param radius 高斯模糊半径（逻辑像素）。
 * @param scaleX 源图到目标画布的水平缩放比例。
 * @param scaleY 源图到目标画布的垂直缩放比例。
 * @param offsetX 源图中选区左上角的水平像素偏移。
 * @param offsetY 源图中选区左上角的垂直像素偏移。
 * @returns 无返回值。
 * @author zhenghq
 */
function drawBlurredSourceRegion(
  target: CanvasRenderingContext2D,
  source: CanvasImageSource,
  bounds: ScreenshotAnnotationRect,
  radius: number,
  scaleX: number,
  scaleY: number,
  offsetX = 0,
  offsetY = 0
): void {
  if (!bounds || bounds.width <= 0 || bounds.height <= 0) return
  const sourceX = offsetX + bounds.x * scaleX
  const sourceY = offsetY + bounds.y * scaleY
  const sourceWidth = bounds.width * scaleX
  const sourceHeight = bounds.height * scaleY
  if (sourceWidth <= 0 || sourceHeight <= 0) return
  const patch = document.createElement('canvas')
  patch.width = Math.max(1, Math.ceil(sourceWidth))
  patch.height = Math.max(1, Math.ceil(sourceHeight))
  try {
    const patchContext = patch.getContext('2d')
    if (!patchContext) return
    patchContext.filter = `blur(${Math.max(0, radius) * Math.max(scaleX, scaleY)}px)`
    patchContext.drawImage(source, sourceX, sourceY, sourceWidth, sourceHeight, 0, 0, patch.width, patch.height)
    target.drawImage(patch, bounds.x, bounds.y, bounds.width, bounds.height)
  } finally {
    patch.width = patch.height = 0
  }
}

/**
 * 按需读取选区原图并合成 PNG；无标注且不需要图片时只返回裁剪请求。
 * @param action 复制或保存动作。
 * @param includePng 贴图时即使没有标注也需要生成 PNG。
 * @returns 原图或带标注请求；无效或已过期时返回 null。
 * @author zhenghq
 */
async function buildAnnotatedExportPayload(
  action: ScreenshotAnnotatedExportRequest['action'],
  includePng = false
): Promise<ScreenshotOcrActionRequest | ScreenshotAnnotatedExportRequest | null> {
  const request = buildScreenshotActionRequest(action)
  if (!request || !hasOcrSnapshotImage()) return null
  const annotations = annotationController.annotations
  if (!includePng && annotations.length === 0) return request
  const rect = currentRect
  const token = ocrSnapshotLoadToken
  const canvas = document.createElement('canvas')
  let exportImage: ImageBitmap | undefined
  try {
    const result = await window.api.requestOcrSelectionExportImage({
      sessionId: request.sessionId,
      bounds: request.bounds
    })
    if (token !== ocrSnapshotLoadToken || rect !== currentRect) return null
    const image = exportImage = await decodeScreenshotPng(result.png)
    if (token !== ocrSnapshotLoadToken || rect !== currentRect) return null
    const { bounds } = request
    const exportScale = computeExportScale(bounds, image)
    const canvasSize = computeExportCanvasSize(bounds, exportScale)
    canvas.width = canvasSize.width
    canvas.height = canvasSize.height
    const ctx = canvas.getContext('2d')
    if (!ctx) return null
    ctx.drawImage(image, 0, 0, canvasSize.width, canvasSize.height)
    ctx.setTransform(canvasSize.scaleX, 0, 0, canvasSize.scaleY, 0, 0)
    drawAnnotations(ctx, annotations, {
      sampleColor: sampleSnapshotColor,
      drawSourceRegion: (target, region, radius) => {
        drawBlurredSourceRegion(target, image, region, radius, exportScale.scaleX, exportScale.scaleY)
      },
      viewport: { width: bounds.width, height: bounds.height }
    })
    image.close()
    exportImage = undefined
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
    canvas.width = canvas.height = 0
    if (!blob || blob.size === 0 || blob.size > SCREENSHOT_ANNOTATION_LIMITS.maxExportBytes ||
        token !== ocrSnapshotLoadToken || rect !== currentRect) return null
    const png = new Uint8Array(await blob.arrayBuffer())
    return { ...request, action, width: canvasSize.width, height: canvasSize.height, png }
  } finally {
    exportImage?.close()
    canvas.width = canvas.height = 0
  }
}

/**
 * 同步标注预览画布，限制 backing store 大小并将画布移动到当前选区位置。
 * @param canvas 当前确实需要绘制的图层。
 * @param rect 图层对应的选区。
 * @returns 无返回值。
 * @author zhenghq
 */
function syncAnnotationCanvas(canvas: HTMLCanvasElement, rect: OcrSelectionBounds): void {
  const dpr = Math.max(1, window.devicePixelRatio || 1)
  canvas.style.left = `${rect.x}px`
  canvas.style.top = `${rect.y}px`
  canvas.style.width = `${rect.width}px`
  canvas.style.height = `${rect.height}px`
  const { width, height } = computeAnnotationPreviewSize(rect, dpr)
  if (canvas.width !== width) canvas.width = width
  if (canvas.height !== height) canvas.height = height
  canvas.hidden = false
}

/**
 * 隐藏空图层并释放它的像素缓冲。
 * @param canvas 不再需要绘制的标注画布。
 * @returns 无返回值。
 * @author zhenghq
 */
function releaseAnnotationCanvas(canvas: HTMLCanvasElement): void {
  canvas.hidden = true
  if (canvas.width !== 0) canvas.width = 0
  if (canvas.height !== 0) canvas.height = 0
}

/**
 * 获取正式标注画布上下文，用实际像素比例绘制逻辑坐标。
 * @returns 画布上下文。
 * @author zhenghq
 */
function getCommittedAnnotationContext(): CanvasRenderingContext2D | null {
  const ctx = ocrAnnotationCanvas.getContext('2d')
  if (!ctx || !currentRect) return null
  const { scaleX, scaleY } = computeExportScale(currentRect, ocrAnnotationCanvas)
  ctx.setTransform(scaleX, 0, 0, scaleY, 0, 0)
  return ctx
}

/**
 * 从预览截图指定位置采样颜色，用于马赛克块显示。
 * @param x 选区相对 x 坐标。
 * @param y 选区相对 y 坐标。
 * @param size 马赛克块的逻辑像素边长。
 * @returns 采样颜色。
 * @author zhenghq
 */
function sampleSnapshotColor(x: number, y: number, size?: number): string {
  snapshotSampler ??= createSnapshotSampler()
  return snapshotSampler?.(x, y, size) ?? 'rgba(128, 128, 128, 0.9)'
}

/**
 * 清空快照画布，释放上一轮会话的整屏位图。
 *
 * 4K 原始像素约 33MB，若不主动缩到 0，复用窗口会一直持有上一轮内存。
 * @returns 无返回值。
 * @author zhenghq
 */
function clearOcrSnapshotCanvas(): void {
  // 隐藏画布本身：`alpha: false` 的 2D 画布即使一帧都没绘制，合成结果也是不透明纯黑。
  // 仅把 width/height 归零时，CSS 的 100% 宽高仍会把 0×0 画布拉伸成整屏黑块上屏。
  ocrSnapshot.hidden = true
  ocrSnapshot.width = 0
  ocrSnapshot.height = 0
}

/**
 * 把 Windows GDI 直采的原始 BGRA 像素同步贴到快照画布。
 *
 * 这是微信式截图的显示路径：抓屏位图不做任何编码、不降采样、不经过 base64，
 * 因此既没有编码耗时也没有重编码画质损失。Win32 GetDIBits 返回 BGRA 顺序，
 * 而 ImageData 要求 RGBA，这里按 32 位整体交换红蓝通道（比逐字节快约 30%）。
 * @param payload 快照负载，需携带原始像素。
 * @param sessionId 该负载所属会话序号。
 * @param loadToken 该负载的加载令牌。
 * @returns 像素是否成功写入画布。
 * @author zhenghq
 */
function applyRawOcrSnapshot(
  payload: OcrSelectionSnapshotPayload,
  sessionId: number,
  loadToken: number
): boolean {
  const raw = payload.pixels
  if (!raw || raw.width <= 0 || raw.height <= 0) return false
  const expectedBytes = raw.width * raw.height * 4
  if (raw.data.byteLength < expectedBytes) return false
  // 结构化克隆通常给出 4 字节对齐的缓冲；万一未对齐则复制一份，保证 Uint32Array 可用。
  // 结构化克隆产生的是 ArrayBuffer；显式收窄以兼容 TypeScript 的 ArrayBufferLike 类型。
  // 若字节偏移不是 4 的倍数，Uint32Array 无法直接建立在原缓冲上，必须复制到新缓冲再交换通道。
  const rgba = raw.data.byteOffset % 4 === 0
    ? new Uint8ClampedArray(raw.data.buffer as ArrayBuffer, raw.data.byteOffset, expectedBytes)
    : new Uint8ClampedArray(raw.data.slice(0, expectedBytes))
  const words = new Uint32Array(rgba.buffer, rgba.byteOffset, expectedBytes / 4)
  for (let index = 0; index < words.length; index += 1) {
    const value = words[index]!
    // BGRA -> RGBA：保留 G 与 A，交换 R 与 B。
    words[index] = ((value & 0xff00ff00) | ((value & 0xff) << 16) | ((value >>> 16) & 0xff)) >>> 0
  }
  // 写入前再次确认会话与令牌未被新会话取代，避免迟到像素覆盖当前画面。
  if (!ocrMode || sessionId !== currentOcrSessionId || loadToken !== ocrSnapshotLoadToken) return false
  ocrSnapshot.width = raw.width
  ocrSnapshot.height = raw.height
  const ctx = ocrSnapshot.getContext('2d', { alpha: false })
  if (!ctx) return false
  ctx.putImageData(new ImageData(rgba, raw.width, raw.height), 0, 0)
  // 像素写入完成后才让画布参与合成，避免空画布的黑底在窗口上屏瞬间闪出。
  ocrSnapshot.hidden = false
  return true
}

/**
 * 根据当前截图预览创建选区原图采样器。
 * @returns 基于选区相对坐标的采样函数；图片未加载或画布不可用时返回 null。
 * @author zhenghq
 */
function createSnapshotSampler(): typeof snapshotSampler {
  if (!currentRect || !hasOcrSnapshotImage()) {
    return null
  }
  const canvas = document.createElement('canvas')
  const ratio = Math.min(1, SNAPSHOT_SAMPLER_MAX_SIDE / Math.max(currentRect.width, currentRect.height))
  const width = canvas.width = Math.max(1, Math.round(currentRect.width * ratio))
  const height = canvas.height = Math.max(1, Math.round(currentRect.height * ratio))
  const ratioX = width / currentRect.width
  const ratioY = height / currentRect.height
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) return null
  const scale = computeExportScale(getOverlaySize(), {
    width: ocrSnapshot.width,
    height: ocrSnapshot.height
  })
  ctx.drawImage(
    ocrSnapshot,
    currentRect.x * scale.scaleX,
    currentRect.y * scale.scaleY,
    currentRect.width * scale.scaleX,
    currentRect.height * scale.scaleY,
    0,
    0,
    canvas.width,
    canvas.height
  )
  const data = ctx.getImageData(0, 0, width, height).data
  canvas.width = canvas.height = 0
  return (x: number, y: number, size = 1): string => {
    const left = Math.max(0, Math.min(width - 1, Math.floor((x - size / 2) * ratioX)))
    const top = Math.max(0, Math.min(height - 1, Math.floor((y - size / 2) * ratioY)))
    const right = Math.min(width, Math.max(left + 1, Math.ceil((x + size / 2) * ratioX)))
    const bottom = Math.min(height, Math.max(top + 1, Math.ceil((y + size / 2) * ratioY)))
    let red = 0
    let green = 0
    let blue = 0
    let alpha = 0
    const pixelCount = (right - left) * (bottom - top)
    for (let row = top; row < bottom; row += 1) {
      for (let index = (row * width + left) * 4; index < (row * width + right) * 4; index += 4) {
        red += data[index] ?? 0
        green += data[index + 1] ?? 0
        blue += data[index + 2] ?? 0
        alpha += data[index + 3] ?? 255
      }
    }
    return `rgba(${Math.round(red / pixelCount)}, ${Math.round(green / pixelCount)}, ${Math.round(blue / pixelCount)}, ${(alpha / pixelCount / 255).toFixed(3)})`
  }
}

/**
 * 重绘正式标注层。
 * @returns 无返回值。
 * @author zhenghq
 */
function redrawAnnotations(): void {
  const rect = currentRect
  const visibleAnnotations = annotationController.visibleAnnotations
  if (!rect || visibleAnnotations.length === 0) {
    releaseAnnotationCanvas(ocrAnnotationCanvas)
    updateAnnotationSelectionBox()
    return
  }
  syncAnnotationCanvas(ocrAnnotationCanvas, rect)
  const ctx = getCommittedAnnotationContext()
  if (!ctx) return
  ctx.clearRect(0, 0, rect.width, rect.height)
  const snapshotScale = computeExportScale(getOverlaySize(), {
    width: ocrSnapshot.width,
    height: ocrSnapshot.height
  })
  drawAnnotations(ctx, visibleAnnotations, {
    sampleColor: sampleSnapshotColor,
    drawSourceRegion: (target, bounds, radius) => {
      drawBlurredSourceRegion(
        target,
        ocrSnapshot,
        bounds,
        radius,
        snapshotScale.scaleX,
        snapshotScale.scaleY,
        rect.x * snapshotScale.scaleX,
        rect.y * snapshotScale.scaleY
      )
    },
    viewport: { width: rect.width, height: rect.height }
  })
  updateAnnotationSelectionBox()
}

/**
 * 按实际画布像素比例重绘临时标注预览层。
 * @returns 无返回值。
 * @author zhenghq
 */
function redrawAnnotationPreview(): void {
  const rect = currentRect
  const preview = annotationController.preview
  if (!rect || !preview) {
    releaseAnnotationCanvas(ocrAnnotationPreview)
    return
  }
  syncAnnotationCanvas(ocrAnnotationPreview, rect)
  const ctx = ocrAnnotationPreview.getContext('2d')
  if (!ctx) return
  const { scaleX, scaleY } = computeExportScale(rect, ocrAnnotationPreview)
  ctx.setTransform(scaleX, 0, 0, scaleY, 0, 0)
  ctx.clearRect(0, 0, rect.width, rect.height)
  const snapshotScale = computeExportScale(getOverlaySize(), ocrSnapshot)
  drawAnnotations(ctx, [preview], {
    sampleColor: sampleSnapshotColor,
    drawSourceRegion: (target, bounds, radius) => {
      drawBlurredSourceRegion(
        target,
        ocrSnapshot,
        bounds,
        radius,
        snapshotScale.scaleX,
        snapshotScale.scaleY,
        rect.x * snapshotScale.scaleX,
        rect.y * snapshotScale.scaleY
      )
    },
    viewport: { width: rect.width, height: rect.height }
  })
}

/**
 * 更新标注工具按钮、样式控件与历史按钮状态，无可见控件时隐藏整个二级栏。
 * @returns 无返回值。
 * @author zhenghq
 */
function updateAnnotationUi(): void {
  if (quickOcrAutoTranslate) {
    ocrSelectionBox.style.pointerEvents = 'none'
    ocrAnnotationSelection.hidden = true
    for (const handle of ocrAnnotationResizeHandles) handle.hidden = true
    return
  }
  const tool = annotationController.tool
  for (const button of ocrAnnotationToolButtons) {
    button.setAttribute('aria-pressed', String(button.dataset['annotationTool'] === tool))
  }
  ocrStrokeWidth.hidden = tool !== 'rect' && tool !== 'ellipse' && tool !== 'arrow' && tool !== 'brush'
  const rectangleStyleVisible = tool === 'rect' || annotationController.selectedAnnotation?.type === 'rect'
  ocrFillToggle.hidden = !rectangleStyleVisible
  ocrFillOpacity.hidden = !rectangleStyleVisible
  ocrCornerRadius.hidden = !rectangleStyleVisible
  ocrColorToggle.hidden = tool === 'mosaic' || tool === 'blur' || tool === 'spotlight'
  if (!tool || ocrColorToggle.hidden) ocrColorPanel.hidden = true
  ocrColorToggle.setAttribute('aria-expanded', String(!ocrColorPanel.hidden))
  ocrFontSize.hidden = tool !== 'text'
  ocrTextBold.hidden = tool !== 'text'
  ocrMosaicBrush.hidden = tool !== 'mosaic'
  ocrMosaicIntensity.hidden = tool !== 'mosaic'
  ocrBlurRadius.hidden = tool !== 'blur'
  // 只检查控件行，避免隐藏色板里的色块或 datalist 让空容器仍保留底板。
  ocrAnnotationStyle.hidden = !tool || !ocrAnnotationStyle.querySelector(
    '.ocr-style-panel > button:not([hidden]), .ocr-style-panel > input:not([hidden])'
  )
  ocrUndoButton.disabled = !annotationController.canUndo
  ocrRedoButton.disabled = !annotationController.canRedo
  ocrClearAnnotationsButton.disabled = annotationController.annotations.length === 0
  ocrSelectionBox.style.pointerEvents = tool ? 'none' : 'auto'
  ocrColorIndicator.style.color = annotationController.style.color
  ocrColorIndicator.style.background = annotationController.style.color
  ocrFillToggle.setAttribute('aria-pressed', String(annotationController.style.filled))
  ocrFillOpacity.value = String(annotationController.style.fillOpacity)
  ocrCornerRadius.value = String(annotationController.style.cornerRadius)
  updateAnnotationSelectionBox()
  syncOcrToolbarLayout()
}

/**
 * 将当前选中标注的包围盒同步到覆盖层选择框。
 * 选择框只负责显示边界与控制柄，实际命中与变换仍由标注控制器完成。
 * @returns 无返回值。
 * @author zhenghq
 */
function updateAnnotationSelectionBox(): void {
  const bounds = annotationController.selectedAnnotationBounds
  if (!ocrMode || !currentRect || !bounds) {
    ocrAnnotationSelection.hidden = true
    for (const handle of ocrAnnotationResizeHandles) handle.hidden = true
    return
  }
  ocrAnnotationSelection.hidden = false
  ocrAnnotationSelection.style.left = `${currentRect.x + bounds.x}px`
  ocrAnnotationSelection.style.top = `${currentRect.y + bounds.y}px`
  ocrAnnotationSelection.style.width = `${bounds.width}px`
  ocrAnnotationSelection.style.height = `${bounds.height}px`
  for (const handle of ocrAnnotationResizeHandles) handle.hidden = false
}

/**
 * 更新文字内联编辑框的位置与样式。
 * @returns 无返回值。
 * @author zhenghq
 */
function updateTextInput(): void {
  const point = annotationController.textEditorPoint
  if (quickOcrAutoTranslate || !ocrMode || !currentRect || !point) {
    ocrTextInput.hidden = true
    return
  }
  const wasVisible = !ocrTextInput.hidden
  ocrTextInput.hidden = false
  // 更新颜色/字号时保留用户已经输入的内容，只有新建编辑框才清空文本。
  if (!wasVisible) ocrTextInput.value = annotationController.textEditorValue
  ocrTextInput.maxLength = SCREENSHOT_ANNOTATION_LIMITS.maxTextLength
  ocrTextInput.style.color = annotationController.style.color
  ocrTextInput.style.fontSize = `${annotationController.style.fontSize}px`
  ocrTextInput.style.fontWeight = annotationController.style.bold ? '700' : '400'
  ocrTextInput.style.left = `${currentRect.x + point.x}px`
  ocrTextInput.style.top = `${currentRect.y + point.y}px`
  resizeTextInput()
  ocrTextInput.focus()
}

/**
 * 根据文字内容自动调整输入框高度，确保回车换行展示为完整高度而非滚动条。
 * @returns 无返回值。
 * @author zhenghq
 */
function resizeTextInput(): void {
  ocrTextInput.style.height = 'auto'
  ocrTextInput.style.height = `${Math.max(28, ocrTextInput.scrollHeight)}px`
}

/**
 * 提交当前文字输入并刷新标注画布。
 * @returns 无返回值。
 * @author zhenghq
 */
function commitTextInput(): void {
  const wasEditing = annotationController.textEditorPoint !== null
  if (annotationController.commitText(ocrTextInput.value)) updateAnnotationUi()
  if (wasEditing) redrawAnnotations()
  updateTextInput()
}

/**
 * 进入已有文字标注编辑状态。
 * @param annotation 待编辑的文字标注。
 * @returns 无返回值。
 * @author zhenghq
 */
function beginTextAnnotationEdit(annotation: ScreenshotAnnotation): void {
  if (annotation.type !== 'text' || !annotationController.beginTextEdit(annotation)) return
  redrawAnnotations()
  updateTextInput()
}

/**
 * 将覆盖层坐标转换为当前选区内坐标。
 * @param point 覆盖层坐标。
 * @returns 选区内相对坐标。
 * @author zhenghq
 */
function toAnnotationPoint(point: { x: number; y: number }): { x: number; y: number } {
  return currentRect
    ? { x: point.x - currentRect.x, y: point.y - currentRect.y }
    : point
}

/**
 * 响应标注工具按钮选择。
 * @param event 按钮点击事件。
 * @returns 无返回值。
 * @author zhenghq
 */
function handleAnnotationToolClick(event: Event): void {
  const button = event.currentTarget as HTMLButtonElement
  const tool = button.dataset['annotationTool']
  if (!isScreenshotAnnotationTool(tool)) return
  annotationController.setTool(tool)
  updateTextInput()
  updateAnnotationUi()
  redrawAnnotations()
  redrawAnnotationPreview()
}

/**
 * 切换颜色面板显示并重新测量工具栏，保持展开后的位置处于屏内。
 * @returns 无返回值。
 * @author zhenghq
 */
function toggleColorPanel(): void {
  ocrColorPanel.hidden = !ocrColorPanel.hidden
  ocrColorToggle.setAttribute('aria-expanded', String(!ocrColorPanel.hidden))
  syncOcrToolbarLayout()
}

/**
 * 处理预置或自定义颜色选择。
 * @param event 输入或点击事件。
 * @returns 无返回值。
 * @author zhenghq
 */
function handleAnnotationColorSelect(event: Event): void {
  const target = event.target as HTMLElement
  const color = target instanceof HTMLInputElement ? target.value : target.dataset['color']
  annotationController.setColor(color)
  annotationController.commitStyleChange()
  ocrColorCustom.value = annotationController.style.color
  ocrColorPanel.hidden = true
  updateTextInput()
  updateAnnotationUi()
  redrawAnnotations()
}

/**
 * 获取 Pointer Events 在覆盖层内的坐标。
 * @param event 指针事件。
 * @returns 覆盖层坐标。
 * @author zhenghq
 */
function getPointerEventPoint(event: PointerEvent): { x: number; y: number } {
  return { x: event.clientX, y: event.clientY }
}

/**
 * 响应标注层指针按下，开始绘制或文字编辑。
 * @param event 指针事件。
 * @returns 无返回值。
 * @author zhenghq
 */
function handleAnnotationPointerDown(event: PointerEvent): void {
  if (!ocrReselectConfirmation.hidden) return
  if (quickOcrAutoTranslate || !ocrMode || !annotationController.isAnnotating() || event.button !== 0) return
  if ((event.target as HTMLElement).closest('#ocr-text-input')) return
  // 点击其它控件或画布时先确认当前文字，避免失焦时丢失输入内容。
  if (annotationController.textEditorPoint) commitTextInput()
  if ((event.target as HTMLElement).closest('#ocr-toolbar')) return
  const point = getPointerEventPoint(event)
  const annotationPoint = toAnnotationPoint(point)
  if (annotationController.tool === 'text') {
    // 文字输入需要立即独占本次指针事件，避免后续 mousedown 选区处理抢走焦点。
    event.preventDefault()
    event.stopPropagation()
    const hit = annotationController.findTextAt(annotationPoint)
    if (hit && event.detail >= 2) {
      // 双击的第二次按下可能紧接在第一次拖动结束之前，先结束旧拖动再进入编辑。
      if (textMoveState) {
        annotationController.endTextMove()
        textMoveState = null
        annotationPointerTarget = null
      }
      beginTextAnnotationEdit(hit)
      return
    }
    if (hit && annotationController.beginTextMove(hit)) {
      textMoveState = { annotation: hit }
      annotationPointerTarget = event.currentTarget as HTMLElement
      annotationPointerTarget.setPointerCapture(event.pointerId)
      return
    }
    if (annotationController.beginText(point)) updateTextInput()
    return
  }
  const handleElement = (event.target as HTMLElement).closest<HTMLElement>('[data-annotation-handle]')
  const handle = handleElement?.dataset['annotationHandle'] as ScreenshotAnnotationResizeHandle | undefined
  const selected = annotationController.selectedAnnotation
  if (handle && selected) {
    if (!annotationController.beginAnnotationTransform(handle)) return
    annotationTransformActive = true
    annotationPointerTarget = event.currentTarget as HTMLElement
    annotationPointerTarget.setPointerCapture(event.pointerId)
    annotationController.updateAnnotationTransform(annotationPoint, event.shiftKey)
    redrawAnnotations()
    event.preventDefault()
    event.stopPropagation()
    return
  }
  const selectedBounds = annotationController.selectedAnnotationBounds
  const insideSelected = selected && selectedBounds &&
    annotationPoint.x >= selectedBounds.x && annotationPoint.x <= selectedBounds.x + selectedBounds.width &&
    annotationPoint.y >= selectedBounds.y && annotationPoint.y <= selectedBounds.y + selectedBounds.height
  if (insideSelected && annotationController.beginAnnotationTransform('move')) {
    annotationTransformActive = true
    annotationPointerTarget = event.currentTarget as HTMLElement
    annotationPointerTarget.setPointerCapture(event.pointerId)
    annotationController.updateAnnotationTransform(annotationPoint, event.shiftKey)
    redrawAnnotations()
    event.preventDefault()
    event.stopPropagation()
    return
  }
  const hit = annotationController.findAnnotationAt(annotationPoint)
  if (hit && annotationController.selectAnnotation(hit)) {
    if (annotationController.beginAnnotationTransform('move')) {
      annotationTransformActive = true
      annotationPointerTarget = event.currentTarget as HTMLElement
      annotationPointerTarget.setPointerCapture(event.pointerId)
      annotationController.updateAnnotationTransform(annotationPoint, event.shiftKey)
    }
    redrawAnnotations()
    updateAnnotationUi()
    event.preventDefault()
    event.stopPropagation()
    return
  }
  annotationController.clearSelection()
  updateAnnotationUi()
  if (!annotationController.beginStroke(point)) return
  annotationPointerTarget = event.currentTarget as HTMLElement
  annotationPointerTarget.setPointerCapture(event.pointerId)
  redrawAnnotationPreview()
  event.preventDefault()
  event.stopPropagation()
}

/**
 * 响应标注层指针移动，更新实时预览。
 * @param event 指针事件。
 * @returns 无返回值。
 * @author zhenghq
 */
function handleAnnotationPointerMove(event: PointerEvent): void {
  if (textMoveState) {
    annotationController.updateTextPosition(getPointerEventPoint(event))
    redrawAnnotations()
    event.preventDefault()
    return
  }
  if (annotationTransformActive) {
    annotationController.updateAnnotationTransform(
      toAnnotationPoint(getPointerEventPoint(event)),
      event.shiftKey
    )
    redrawAnnotations()
    event.preventDefault()
    return
  }
  if (!annotationController.isDrawing()) return
  annotationController.updateStroke(getPointerEventPoint(event))
  redrawAnnotationPreview()
  event.preventDefault()
}

/**
 * 响应标注层指针抬起，提交正式标注。
 * @param event 指针事件。
 * @returns 无返回值。
 * @author zhenghq
 */
function handleAnnotationPointerUp(event: PointerEvent): void {
  if (textMoveState) {
    if (annotationPointerTarget?.hasPointerCapture(event.pointerId)) {
      annotationPointerTarget.releasePointerCapture(event.pointerId)
    }
    textMoveState = null
    annotationPointerTarget = null
    if (annotationController.endTextMove()) updateAnnotationUi()
    redrawAnnotations()
    event.preventDefault()
    return
  }
  if (annotationTransformActive) {
    if (annotationPointerTarget?.hasPointerCapture(event.pointerId)) {
      annotationPointerTarget.releasePointerCapture(event.pointerId)
    }
    annotationPointerTarget = null
    annotationTransformActive = false
    annotationController.endAnnotationTransform()
    redrawAnnotations()
    updateAnnotationUi()
    event.preventDefault()
    return
  }
  if (annotationPointerTarget?.hasPointerCapture(event.pointerId)) {
    annotationPointerTarget.releasePointerCapture(event.pointerId)
  }
  annotationPointerTarget = null
  if (annotationController.endStroke()) {
    redrawAnnotations()
    updateAnnotationUi()
  }
  redrawAnnotationPreview()
}

/**
 * 响应已有文字标注双击，打开可编辑的多行文字输入框。
 * @param event 鼠标双击事件。
 * @returns 无返回值。
 * @author zhenghq
 */
function handleAnnotationDoubleClick(event: MouseEvent): void {
  if (quickOcrAutoTranslate || !ocrMode || annotationController.tool !== 'text') return
  const hit = annotationController.findTextAt(toAnnotationPoint(getEventPoint(event)))
  if (!hit) return
  event.preventDefault()
  event.stopPropagation()
  beginTextAnnotationEdit(hit)
}

/**
 * 重置截图标注会话，清空画布、编辑框与历史。
 * @returns 无返回值。
 * @author zhenghq
 */
function resetAnnotationSession(): void {
  annotationController.resetForNewSession()
  annotationPointerTarget = null
  textMoveState = null
  annotationTransformActive = false
  ocrColorPanel.hidden = true
  ocrColorToggle.setAttribute('aria-expanded', 'false')
  ocrTextInput.hidden = true
  snapshotSampler = null
  releaseAnnotationCanvas(ocrAnnotationCanvas)
  releaseAnnotationCanvas(ocrAnnotationPreview)
  updateAnnotationUi()
}

/**
 * 触发截图“文字识别”：保持截图窗口打开，在侧栏展示识别结果。
 * @returns 无返回值。
 * @author zhenghq
 */
function recognizeCurrentOcrSelection(): void {
  if (screenshotRecognizePending) return
  // 快照未就绪时（含键盘快捷键路径）不得提交，避免识别到过期或空白画面。
  if (ocrSnapshotState !== 'ready') return
  const request = buildScreenshotActionRequest('recognize')
  if (!request) return
  screenshotRecognizePending = true
  pendingScreenshotRequestId = request.requestId
  updateOcrImageActionAvailability()
  ocrPanelStatusMode = 'recognizing'
  ocrPanelStatusEngine = ''
  renderOcrPanel('pending', '', t('selection.recognizing'))
  window.api.recognizeOcrSelection(request)
}

/**
 * 处理主进程回传的截图文字识别结果，仅响应当前请求。
 * @param result 识别结果事件负载。
 * @returns 无返回值。
 * @author zhenghq
 */
function handleOcrRecognizeResult(result: ScreenshotOcrRecognizeResult): void {
  if (result.sessionId !== currentOcrSessionId || result.requestId !== pendingScreenshotRequestId) return
  screenshotRecognizePending = false
  pendingScreenshotRequestId = null
  updateOcrImageActionAvailability()
  if (result.ok && result.text) {
    ocrPanelStatusMode = result.engine ? 'completeWithEngine' : 'complete'
    ocrPanelStatusEngine = result.engine ?? ''
    renderOcrPanel(
      'ready',
      result.text,
      result.engine
        ? t('selection.recognizeCompleteWithEngine', { engine: result.engine })
        : t('selection.recognizeComplete')
    )
  } else if (result.code === 'empty') {
    ocrPanelStatusMode = 'empty'
    ocrPanelStatusEngine = ''
    renderOcrPanel('ready', '', t('selection.noTextRecognized'))
  } else {
    ocrPanelStatusMode = 'failed'
    ocrPanelStatusEngine = ''
    renderOcrPanel('ready', '', result.error || t('selection.recognizeFailed'))
  }
}

/**
 * 根据记录的语义状态重新生成 OCR 侧栏描述。
 * @returns 当前语言下的侧栏描述；没有记录时返回空串。
 * @author zhenghq
 */
function localizedOcrPanelStatus(): string {
  switch (ocrPanelStatusMode) {
    case 'recognizing':
      return t('selection.recognizing')
    case 'complete':
      return t('selection.recognizeComplete')
    case 'completeWithEngine':
      return t('selection.recognizeCompleteWithEngine', { engine: ocrPanelStatusEngine })
    case 'empty':
      return t('selection.noTextRecognized')
    case 'failed':
      return t('selection.recognizeFailed')
    default:
      return ''
  }
}

/**
 * 触发截图“翻译”：沿用现有截图 OCR 翻译流程并关闭截图窗口。
 * @returns 无返回值。
 * @author zhenghq
 */
function translateCurrentOcrSelection(): void {
  // 快捷模式在主进程持有快照后即可提交；完整截图工作台仍等待预览解码，保持原有交互。
  if (quickOcrAutoTranslate ? !ocrSnapshotAvailable : ocrSnapshotState !== 'ready') return
  const request = buildScreenshotActionRequest('translate')
  if (!request) return
  leaveOcrSelectionMode()
  window.api.translateOcrSelection(request)
}

/**
 * 触发截图“复制图片”：将当前选区图片写入系统剪贴板，成功后由主进程退出截图。
 * @returns 无返回值。
 * @author zhenghq
 */
function copyCurrentOcrSelectionImage(): void {
  if (pendingScreenshotRequestId || screenshotActionPending) return
  const token = ocrSnapshotLoadToken
  screenshotActionPending = 'copy-image'
  renderOcrTip(t('selection.copyingImage'))
  updateOcrImageActionAvailability()
  void (async () => {
    try {
      const request = await buildAnnotatedExportPayload('copy-image')
      if (token !== ocrSnapshotLoadToken) return
      if (!request) throw new Error(t('selection.screenshotNotReady'))
      pendingScreenshotRequestId = request.requestId
      if ('png' in request) window.api.copyAnnotatedOcrSelectionImage(request)
      else window.api.copyOcrSelectionImage(request)
    } catch (error) {
      if (token !== ocrSnapshotLoadToken) return
      pendingScreenshotRequestId = null
      screenshotActionPending = null
      updateOcrImageActionAvailability()
      renderOcrTip()
      window.api.showScreenshotToast({
        message: error instanceof Error ? error.message : t('selection.copyImageFailed'),
        kind: 'error',
        displayTimeMs: 3000
      })
    }
  })()
}

/**
 * 触发截图“保存到本地”：弹出保存对话框，确认后写入 PNG，成功后由主进程退出截图。
 * @returns 无返回值。
 * @author zhenghq
 */
function saveCurrentOcrSelectionImage(): void {
  if (pendingScreenshotRequestId || screenshotActionPending) return
  const token = ocrSnapshotLoadToken
  screenshotActionPending = 'save-image'
  renderOcrTip(t('selection.preparingSave'))
  updateOcrImageActionAvailability()
  void (async () => {
    try {
      const request = await buildAnnotatedExportPayload('save-image')
      if (token !== ocrSnapshotLoadToken) return
      if (!request) throw new Error(t('selection.screenshotNotReady'))
      pendingScreenshotRequestId = request.requestId
      if ('png' in request) window.api.saveAnnotatedOcrSelectionImage(request)
      else window.api.saveOcrSelectionImage(request)
    } catch (error) {
      if (token !== ocrSnapshotLoadToken) return
      pendingScreenshotRequestId = null
      screenshotActionPending = null
      updateOcrImageActionAvailability()
      renderOcrTip()
      window.api.showScreenshotToast({
        message: error instanceof Error ? error.message : t('selection.saveImageFailed'),
        kind: 'error',
        displayTimeMs: 3000
      })
    }
  })()
}

/** 将选区及标注钉到屏幕，成功后结束截图；无参数，返回完成状态。@author zhenghq */
async function pinCurrentOcrSelectionImage(): Promise<void> {
  if (pendingScreenshotRequestId || screenshotActionPending) return
  const token = ocrSnapshotLoadToken
  screenshotActionPending = 'pin-image'
  updateOcrImageActionAvailability()
  renderOcrTip()
  try {
    const exportPayload = await buildAnnotatedExportPayload('copy-image', true)
    if (token !== ocrSnapshotLoadToken) return
    if (!exportPayload || !('png' in exportPayload)) throw new Error(t('selection.screenshotNotReady'))
    const result = await window.api.createScreenshotPin({
      sessionId: exportPayload.sessionId,
      requestId: exportPayload.requestId,
      width: exportPayload.width,
      height: exportPayload.height,
      displayWidth: exportPayload.bounds.width,
      displayHeight: exportPayload.bounds.height,
      png: exportPayload.png
    })
    if (token !== ocrSnapshotLoadToken) return
    if (!result.ok) throw new Error(result.error || t('selection.pinImageFailed'))
    leaveOcrSelectionMode()
  } catch (error) {
    if (token !== ocrSnapshotLoadToken) return
    screenshotActionPending = null
    updateOcrImageActionAvailability()
    renderOcrTip()
    window.api.showScreenshotToast({
      message: error instanceof Error ? error.message : t('selection.pinImageFailed'),
      kind: 'error',
      displayTimeMs: 3000
    })
  }
}

/**
 * 处理主进程回传的图片复制/保存动作反馈：
 * 恢复按钮状态、给出非阻塞提示，并在成功后延迟退出截图。
 * @param result 动作反馈事件负载。
 * @returns 无返回值。
 * @author zhenghq
 */
function handleOcrActionResult(result: ScreenshotOcrActionResult): void {
  if (result.sessionId !== currentOcrSessionId || result.requestId !== pendingScreenshotRequestId) return
  pendingScreenshotRequestId = null
  screenshotActionPending = null
  if (result.action === 'copy-image') {
    updateOcrImageActionAvailability()
    if (result.ok) {
      // 提示由主进程独立 toast 窗口展示，截图窗口仅负责自身淡出关闭。
      scheduleScreenshotAutoClose()
      return
    }
    // 复制失败：通过独立提示窗口展示错误，截图窗口保持打开。
    window.api.showScreenshotToast({
      message: result.error || t('selection.copyImageFailed'),
      kind: 'error',
      displayTimeMs: 3000
    })
    return
  }
  updateOcrImageActionAvailability()
  if (result.canceled) {
    renderOcrTip()
    return
  }
  if (result.ok) {
    // 保存成功提示由主进程独立 toast 窗口展示。
    scheduleScreenshotAutoClose()
    return
  } else {
    window.api.showScreenshotToast({
      message: result.error || t('selection.saveImageFailed'),
      kind: 'error',
      displayTimeMs: 3000
    })
  }
}

/**
 * 复制/保存成功后延迟退出截图：先给覆盖窗口加淡出动画，
 * 动画结束后通过取消 IPC 让主进程隐藏窗口；toast 独立停留不受影响。
 * @returns 无返回值。
 * @author zhenghq
 */
function scheduleScreenshotAutoClose(): void {
  if (screenshotAutoCloseTimer !== null) window.clearTimeout(screenshotAutoCloseTimer)
  const sessionId = currentOcrSessionId
  ocrOverlay.classList.add('closing')
  screenshotAutoCloseTimer = window.setTimeout(() => {
    screenshotAutoCloseTimer = null
    if (!ocrMode || currentOcrSessionId !== sessionId) return
    cancelOcrSelection()
  }, 260)
}

/**
 * 将当前选区渲染为覆盖层中的可视矩形。
 * @param rect 待渲染的选区。
 * @returns 无返回值。
 * @author zhenghq
 */
function renderSelectionRect(rect: OcrSelectionBounds | null): void {
  snapshotSampler = null
  if (!rect || rect.width <= 0 || rect.height <= 0) {
    releaseAnnotationCanvas(ocrAnnotationCanvas)
    releaseAnnotationCanvas(ocrAnnotationPreview)
    ocrSelectionBox.hidden = true
    ocrSelectionBox.style.pointerEvents = quickOcrAutoTranslate ? 'none' : 'auto'
    currentRect = null
    renderOcrSelectionSize()
    renderWindowSpotlight()
    updateResizeHandlePositions()
    updateAnnotationSelectionBox()
    renderOcrToolbar()
    return
  }
  currentRect = rect
  renderOcrSelectionSize()
  renderWindowSpotlight()
  ocrSelectionBox.hidden = false
  ocrSelectionBox.style.pointerEvents = quickOcrAutoTranslate ? 'none' : 'auto'
  ocrSelectionBox.style.left = `${rect.x}px`
  ocrSelectionBox.style.top = `${rect.y}px`
  ocrSelectionBox.style.width = `${rect.width}px`
  ocrSelectionBox.style.height = `${rect.height}px`
  updateResizeHandlePositions()
  renderOcrToolbar()
  if (quickOcrAutoTranslate) return
  annotationController.setSelection(rect)
  redrawAnnotations()
  redrawAnnotationPreview()
}

/**
 * 按原始快照与导出裁剪相同的比例刷新实际像素尺寸，并将提示定位到选区左上。
 * 无选区、快捷 OCR、快照未就绪或会话退出时清空提示，避免复用窗口残留。
 * @returns 无返回值。
 * @author zhenghq
 */
function renderOcrSelectionSize(): void {
  if (!ocrSelectionSize) return
  if (!ocrMode || quickOcrAutoTranslate || !currentRect || !hasOcrSnapshotImage()) {
    ocrSelectionSize.hidden = true
    ocrSelectionSize.textContent = ''
    return
  }
  const viewport = getOverlaySize()
  const snapshotBounds = ocrSnapshotBounds ?? viewport
  const scale = computeExportScale(snapshotBounds, {
    width: ocrSnapshot.width,
    height: ocrSnapshot.height
  })
  // 导出 IPC 先取整 DIP 坐标并裁到快照逻辑边界，再按实际像素比例换算。
  const x = Math.round(currentRect.x)
  const y = Math.round(currentRect.y)
  const width = Math.min(Math.round(currentRect.width), snapshotBounds.width - x)
  const height = Math.min(Math.round(currentRect.height), snapshotBounds.height - y)
  const croppedSize = {
    width: Math.min(Math.max(1, Math.round(width * scale.scaleX)), ocrSnapshot.width - Math.round(x * scale.scaleX)),
    height: Math.min(Math.max(1, Math.round(height * scale.scaleY)), ocrSnapshot.height - Math.round(y * scale.scaleY))
  }
  if (croppedSize.width <= 0 || croppedSize.height <= 0) {
    ocrSelectionSize.hidden = true
    ocrSelectionSize.textContent = ''
    return
  }
  // 复制与保存均走合成画布，提示尺寸也遵循相同的导出像素上限。
  const canvasSize = computeExportCanvasSize(currentRect, computeExportScale(currentRect, croppedSize))
  ocrSelectionSize.textContent = `${canvasSize.width} × ${canvasSize.height}`
  ocrSelectionSize.hidden = false
  const position = resolveScreenshotSelectionSizePosition(currentRect, ocrSelectionSize.getBoundingClientRect(), viewport)
  ocrSelectionSize.style.left = `${position.x}px`
  ocrSelectionSize.style.top = `${position.y}px`
}

/**
 * 渲染系统窗口候选及单层暗幕，不写入正式选区、不触发识别或源窗口激活。
 * @returns 无返回值；暗幕只在当前候选或正式选区处挖空。
 * @author zhenghq
 */
function renderWindowSpotlight(): void {
  const candidate = !quickOcrAutoTranslate && !currentRect ? windowSelectionState?.hoverCandidate : null
  const rect = currentRect ?? candidate?.bounds
  ocrWindowCandidate.hidden = !candidate
  ocrWindowLabel.hidden = !candidate
  if (candidate) {
    const bounds = candidate.bounds
    Object.assign(ocrWindowCandidate.style, {
      left: `${bounds.x}px`, top: `${bounds.y}px`, width: `${bounds.width}px`, height: `${bounds.height}px`
    })
    ocrWindowLabel.textContent = t('selection.windowLabel', {
      app: candidate.appName || t('selection.windowGeneric'), width: Math.round(bounds.width), height: Math.round(bounds.height)
    })
    const size = getOverlaySize()
    const labelWidth = ocrWindowLabel.offsetWidth
    const labelHeight = ocrWindowLabel.offsetHeight
    const left = clamp(bounds.x + 8, 8, Math.max(8, size.width - labelWidth - 8))
    const above = bounds.y - labelHeight - 8
    const top = above >= 8 ? above : clamp(bounds.y + 8, 8, Math.max(8, size.height - labelHeight - 8))
    ocrWindowLabel.style.left = `${left}px`
    ocrWindowLabel.style.top = `${top}px`
  }
  if (!rect) {
    ocrSpotlightMask.style.clipPath = ''
    return
  }
  const { x, y, width, height } = rect
  // evenodd 内环挖空；无需复制/重绘整屏画布，且不会把预览 UI 带入导出。
  ocrSpotlightMask.style.clipPath = `polygon(evenodd, 0 0, 100% 0, 100% 100%, 0 100%, 0 0, ${x}px ${y}px, ${x + width}px ${y}px, ${x + width}px ${y + height}px, ${x}px ${y + height}px, ${x}px ${y}px)`
}

/**
 * 消费未锁定选区的鼠标事件，把候选预览与正式选区严格分离。
 * @param event 本会话带局部 DIP 坐标的事件。
 * @returns 无返回值；只有开始拖绘或确认时更新正式选区。
 * @author zhenghq
 */
function updateWindowSelection(event: ScreenshotWindowSelectionEvent): void {
  if (!windowSelectionState) return
  const previous = windowSelectionState.phase
  windowSelectionState = reduceScreenshotWindowSelectionState(windowSelectionState, event)
  const next = windowSelectionState.phase
  if ((next === 'drawing' || next === 'locked') && previous !== 'drawing' && previous !== 'locked') {
    discardOcrPanelForNewSelection()
    annotationController.resetForNewSelection(null)
  }
  if (next === 'drawing' || next === 'locked' || previous === 'drawing') {
    renderSelectionRect(windowSelectionState.currentRect)
  } else {
    renderWindowSpotlight()
  }
  renderOcrTip()
}

/** 请求重新选区；无参数，有标注时显示窗口内确认而不是激活系统对话框；无返回值。@author zhenghq */
function requestOcrReselect(): void {
  if (!ocrMode || quickOcrAutoTranslate || !currentRect || screenshotActionPending || pendingScreenshotRequestId) return
  if (annotationController.textEditorPoint) commitTextInput()
  if (annotationController.annotations.length > 0) {
    ocrReselectConfirmation.hidden = false
    ocrReselectNo.focus()
    return
  }
  confirmOcrReselect()
}

/** 取消重选确认；无参数，保留选区、标注和 OCR 结果并恢复按钮焦点；无返回值。@author zhenghq */
function cancelOcrReselect(): void {
  ocrReselectConfirmation.hidden = true
  ocrReselectButton.focus()
}

/** 确认重选；无参数，清空当前编辑内容后回到本会话候选预览；无返回值。@author zhenghq */
function confirmOcrReselect(): void {
  if (!ocrMode || !windowSelectionState || screenshotActionPending || pendingScreenshotRequestId) return
  ocrReselectConfirmation.hidden = true
  dragState = null
  discardOcrPanelForNewSelection()
  resetAnnotationSession()
  windowSelectionState = reduceScreenshotWindowSelectionState(windowSelectionState, {
    type: 'reselect', sessionId: currentOcrSessionId
  })
  renderSelectionRect(null)
  updateOcrImageActionAvailability()
  renderOcrTip()
}

/**
 * 按当前快照状态渲染覆盖层顶部提示文案。
 * 采集中告知用户画面正在获取，就绪后切回框选操作说明。
 * @returns 无返回值。
 * @author zhenghq
 */
function renderOcrTip(message?: string): void {
  if (quickOcrAutoTranslate) {
    ocrTip.hidden = true
    return
  }
  ocrTip.hidden = false
  const pendingMessage = screenshotActionPending && t({
    'copy-image': 'selection.copyingImage',
    'save-image': 'selection.preparingSave',
    'pin-image': 'selection.pinImageCreating'
  }[screenshotActionPending])
  ocrTip.textContent = message ?? pendingMessage ?? (ocrSnapshotState === 'ready'
    ? t(!currentRect && windowSelectionState?.candidates.length ? 'selection.windowSpotlightTip' : 'selection.tip')
    : t('selection.tipLoading'))
}

/**
 * 按当前快照状态同步依赖图像的动作可用性。
 * 采集中（loading）或加载失败（error）时禁用识别、翻译、复制、保存与贴图，
 * 避免用户对着尚未就绪的画面执行会读取像素的操作。
 * @returns 无返回值。
 * @author zhenghq
 */
function updateOcrImageActionAvailability(): void {
  const blocked = ocrSnapshotState !== 'ready'
  ocrRecognizeButton.disabled = blocked || screenshotRecognizePending
  ocrTranslateButton.disabled = blocked
  const exportPending = screenshotActionPending !== null || pendingScreenshotRequestId !== null
  ocrCopyImageButton.disabled = blocked || exportPending
  ocrSaveImageButton.disabled = blocked || exportPending
  ocrPinImageButton.disabled = blocked || exportPending
  ocrReselectButton.disabled = exportPending
}

/**
 * 应用主进程下发的屏幕快照：填充覆盖层背景图并启用依赖图像的动作。
 * 采集期间用户已经拖出的选区保持不变，不重置框选。
 * @param payload 主进程传入的快照数据。
 * @returns 无返回值。
 * @author zhenghq
 */
async function applyOcrSnapshot(payload: OcrSelectionSnapshotPayload): Promise<void> {
  if (!ocrMode || payload.sessionId !== currentOcrSessionId) return
  if (windowSelectionState) {
    windowSelectionState = reduceScreenshotWindowSelectionState(windowSelectionState, { type: 'snapshot', payload })
    renderWindowSpotlight()
  }
  const loadToken = ++ocrSnapshotLoadToken
  ocrSnapshotState = 'loading'
  ocrSnapshotBounds = { width: payload.bounds.width, height: payload.bounds.height }
  renderOcrSelectionSize()
  ocrSnapshotAvailable = true
  snapshotSampler = null
  updateOcrImageActionAvailability()
  renderOcrTip()
  // 快捷 OCR 只依赖主进程内存快照，收到负载即可提交，避免等待整屏 PNG 解码与画布拷贝。
  if (quickOcrAutoTranslate) {
    flushPendingQuickOcrSelection()
    return
  }
  try {
    if (payload.pixels) {
      if (!applyRawOcrSnapshot(payload, payload.sessionId, loadToken)) throw new Error('Invalid snapshot pixels')
    } else {
      if (!payload.png?.byteLength) throw new Error('Missing snapshot PNG')
      const bitmap = await decodeScreenshotPng(payload.png)
      try {
        if (!ocrMode || payload.sessionId !== currentOcrSessionId || loadToken !== ocrSnapshotLoadToken) return
        ocrSnapshot.width = bitmap.width
        ocrSnapshot.height = bitmap.height
        const ctx = ocrSnapshot.getContext('2d', { alpha: false })
        if (!ctx) throw new Error('Missing snapshot canvas context')
        ctx.drawImage(bitmap, 0, 0)
        ocrSnapshot.hidden = false
      } finally {
        bitmap.close()
      }
    }
    handleOcrSnapshotLoad()
  } catch {
    if (ocrMode && payload.sessionId === currentOcrSessionId && loadToken === ocrSnapshotLoadToken) {
      handleOcrSnapshotError()
    }
  }
}

/**
 * 处理主进程下发的采集失败通知：退出框选模式，错误提示由主进程弹窗承担。
 * @param payload 采集失败负载。
 * @returns 无返回值。
 * @author zhenghq
 */
function handleOcrSelectionFailed(payload: OcrSelectionFailedPayload): void {
  // 旧会话的失败通知可能在新截图开始后才到达，不能关闭当前会话。
  if (!ocrMode || payload.sessionId !== currentOcrSessionId) return
  leaveOcrSelectionMode()
}

/**
 * 截图像素写入后启用图像动作，并刷新依赖原图的标注。
 * @returns 无返回值。
 * @author zhenghq
 */
function handleOcrSnapshotLoad(): void {
  if (ocrSnapshot.width <= 0 || ocrSnapshot.height <= 0) return
  ocrSnapshotState = 'ready'
  renderOcrSelectionSize()
  updateOcrImageActionAvailability()
  renderOcrTip()
  if (ocrMode && currentRect) {
    redrawAnnotations()
    redrawAnnotationPreview()
  }
}

/**
 * 处理截图资源加载失败，保持复制/保存不可用并显示需重新截图的错误提示。
 * @returns 无返回值。
 * @author zhenghq
 */
function handleOcrSnapshotError(): void {
  clearOcrSnapshotCanvas()
  ocrSnapshotState = 'error'
  renderOcrSelectionSize()
  updateOcrImageActionAvailability()
  renderOcrTip()
  window.api.showScreenshotToast({
    message: t('selection.screenshotLoadFailed'),
    kind: 'error',
    displayTimeMs: 3000
  })
}

/**
 * 进入 OCR 框选模式：立即显示半透明遮罩，此时屏幕快照尚未到达。
 * 隐藏普通划词按钮前复位其字形彩蛋。
 * 用户可以马上拖动选区或按 Esc 取消；依赖图像的动作保持禁用，等 snapshot 到达后启用。
 * @param payload 框选开始负载（仅含覆盖窗口对应的屏幕区域）。
 * @returns 无返回值。
 * @author zhenghq
 */
function enterOcrSelectionMode(payload: OcrSelectionBeginPayload): void {
  resetOcrSessionUi()
  currentOcrSessionId = payload.sessionId
  quickOcrAutoTranslate = payload.autoTranslate === true
  windowSelectionState = createScreenshotWindowSelectionState(payload)
  ocrMode = true
  document.documentElement.setAttribute('data-ocr-mode', 'true')
  document.documentElement.setAttribute('data-ocr-quick-mode', String(quickOcrAutoTranslate))
  resetSelectionGlyphEgg()
  translateButton.hidden = true
  // 采集尚未完成：清掉上一次的背景图，避免残留旧画面误导用户。
  ocrOverlay.hidden = false
  updateOcrImageActionAvailability()
  renderOcrTip()
  renderSelectionRect(null)
  // 只有本轮会话状态已清空并初始化完成后，主进程才允许显示复用窗口。
  window.api.confirmOcrSelectionReady({ sessionId: payload.sessionId })
}

/**
 * 退出 OCR 框选模式并恢复普通选区按钮状态。
 * @returns 无返回值。
 * @author zhenghq
 */
function leaveOcrSelectionMode(): void {
  resetOcrSessionUi()
  ocrMode = false
  document.documentElement.removeAttribute('data-ocr-mode')
  document.documentElement.removeAttribute('data-ocr-quick-mode')
  // OCR 使用独立窗口，退出时窗口随后会隐藏；不要恢复共用页面中的“译”按钮，避免关闭动画期间闪现。
  renderSelectionRect(null)
}

/**
 * 幂等清理 OCR 截图会话的全部异步 UI 状态。
 * @returns 无返回值。
 * @author zhenghq
 */
function resetOcrSessionUi(): void {
  windowSelectionState = null
  ocrReselectConfirmation.hidden = true
  ocrWindowCandidate.hidden = true
  ocrWindowLabel.hidden = true
  document.documentElement.removeAttribute('data-ocr-quick-mode')
  if (screenshotAutoCloseTimer !== null) window.clearTimeout(screenshotAutoCloseTimer)
  screenshotAutoCloseTimer = null
  ocrSnapshotLoadToken += 1
  dragState = null
  currentRect = null
  ocrSnapshotBounds = null
  renderOcrSelectionSize()
  quickOcrAutoTranslate = false
  pendingQuickOcrSubmit = false
  screenshotRecognizePending = false
  pendingScreenshotRequestId = null
  screenshotActionPending = null
  snapshotSampler = null
  // 回到 loading 态：画布已被清空，若仍停留在 ready，动作按钮会短暂可用并读取空白像素。
  ocrSnapshotState = 'loading'
  ocrSnapshotAvailable = false
  // 复用窗口可能残留上一轮的关闭淡出标记：先禁用过渡再清除，避免下一轮显示时
  // 从半透明状态淡入。微信截图按下快捷键就是直接出现遮罩，没有任何过渡动画。
  ocrOverlay.style.transition = 'none'
  ocrOverlay.classList.remove('closing')
  void ocrOverlay.offsetWidth
  ocrOverlay.style.transition = ''
  ocrOverlay.hidden = true
  ocrToolbar.hidden = true
  renderOcrPanel('hidden')
  hideOcrTooltip()
  clearOcrSnapshotCanvas()
  ocrPanelUserSize = null
  ocrPanelResizeState = null
  ocrPanelPinned = false
  ocrPanelPinButton.setAttribute('aria-pressed', 'false')
  ocrPanelPinButton.title = t('popup.pin')
  ocrPanelPinButton.setAttribute('aria-label', ocrPanelPinButton.title)
  ocrPanelDragState = null
  ocrToolbarUserPosition = false
  ocrToolbarDragState = null
  ocrPanel.style.width = ''
  ocrPanel.style.height = ''
  resetAnnotationSession()
  updateOcrImageActionAvailability()
  renderSelectionRect(null)
  renderOcrTip()
}

/**
 * 取消 OCR 框选并通知主进程关闭覆盖窗口。
 * @returns 无返回值。
 * @author zhenghq
 */
function cancelOcrSelection(): void {
  // 不能因本地 ocrMode 已复位而提前返回：主进程收不到取消通知时，
  // 会把全局划词监听一直留在暂停状态，导致划词与双击都不再显示“译”按钮。
  leaveOcrSelectionMode()
  // 覆盖窗口是复用的，隐藏后不再产出新帧。若在“清空后的画面”上屏之前就让主进程隐藏窗口，
  // 系统保留的最后一帧仍是带旧选区的画面，下次显示时会先闪出上一次的框选区域。
  afterOverlayCleared(() => window.api.cancelOcrSelection())
}

/**
 * 等待清空后的覆盖层画面真正合成上屏后再执行收尾回调。
 * 连续两帧回调用于确保 DOM 变更已提交并完成合成；窗口隐藏或渲染被节流时
 * requestAnimationFrame 可能不触发，因此再加超时兜底，保证取消通知一定送达主进程。
 * @param callback 画面清空确认后执行的收尾回调。
 * @returns 无返回值。
 * @author zhenghq
 */
function afterOverlayCleared(callback: () => void): void {
  let done = false
  const run = (): void => {
    if (done) return
    done = true
    callback()
  }
  window.setTimeout(run, 120)
  window.requestAnimationFrame(() => {
    window.requestAnimationFrame(run)
  })
}

/**
 * 提交当前 OCR 选区，点击识别后才开始主进程 OCR。
 * @returns 无返回值。
 * @author zhenghq
 */
function submitCurrentOcrSelection(): void {
  if (!ocrMode || !currentRect) return
  if (currentRect.width < MIN_SELECTION_SIZE || currentRect.height < MIN_SELECTION_SIZE) return
  // Enter/空格快捷键沿用既有翻译语义：提交当前选区进入现有 OCR 翻译流程。
  translateCurrentOcrSelection()
}

/**
 * 获取鼠标事件在窗口内的坐标。
 * @param event 鼠标事件。
 * @returns 当前坐标。
 * @author zhenghq
 */
function getEventPoint(event: MouseEvent): { x: number; y: number } {
  return {
    x: clamp(event.clientX, 0, getOverlaySize().width),
    y: clamp(event.clientY, 0, getOverlaySize().height)
  }
}

/**
 * 判断坐标是否位于当前选区边缘热区内。
 * @param point 覆盖层坐标。
 * @returns 是否命中选区边缘。
 * @author zhenghq
 */
function isNearSelectionEdge(point: { x: number; y: number }): boolean {
  if (!currentRect) return false
  const { x, y, width, height } = currentRect
  const horizontal = point.x >= x - ANNOTATION_SELECTION_EDGE_SIZE && point.x <= x + width + ANNOTATION_SELECTION_EDGE_SIZE
  const vertical = point.y >= y - ANNOTATION_SELECTION_EDGE_SIZE && point.y <= y + height + ANNOTATION_SELECTION_EDGE_SIZE
  const nearLeft = Math.abs(point.x - x) <= ANNOTATION_SELECTION_EDGE_SIZE
  const nearRight = Math.abs(point.x - (x + width)) <= ANNOTATION_SELECTION_EDGE_SIZE
  const nearTop = Math.abs(point.y - y) <= ANNOTATION_SELECTION_EDGE_SIZE
  const nearBottom = Math.abs(point.y - (y + height)) <= ANNOTATION_SELECTION_EDGE_SIZE
  return horizontal && (nearTop || nearBottom) || vertical && (nearLeft || nearRight)
}

/**
 * 响应 OCR 覆盖层鼠标按下，启动新建、移动或缩放选区。
 * @param event 鼠标事件。
 * @returns 无返回值。
 * @author zhenghq
 */
function handleOcrMouseDown(event: MouseEvent): void {
  if (!ocrMode || event.button !== 0) return
  if (!ocrReselectConfirmation.hidden) return
  if (quickOcrAutoTranslate) {
    // 快捷模式始终从空白处开始新框选，不复用移动、缩放或标注交互。
    const point = getEventPoint(event)
    dragState = {
      type: 'draw',
      start: point,
      initial: { x: point.x, y: point.y, width: 0, height: 0 },
      activated: false
    }
    event.preventDefault()
    return
  }
  if (textMoveState) return
  const target = event.target as HTMLElement
  if (target.closest('#ocr-toolbar')) return
  if (target.closest('#ocr-text-input')) return
  // 点击 OCR 结果侧栏时不得触发重新框选，
  // 否则用户选取/复制 OCR 原文会导致当前选区被清空。
  if (target.closest('#ocr-panel')) return
  if (windowSelectionState && windowSelectionState.phase !== 'locked') {
    updateWindowSelection({ type: 'pointer-down', sessionId: currentOcrSessionId, point: getEventPoint(event) })
    event.preventDefault()
    return
  }
  const point = getEventPoint(event)
  if (annotationController.isAnnotating()) {
    if (isNearSelectionEdge(point)) {
      const left = Math.abs(point.x - currentRect!.x)
      const right = Math.abs(point.x - (currentRect!.x + currentRect!.width))
      const top = Math.abs(point.y - currentRect!.y)
      const bottom = Math.abs(point.y - (currentRect!.y + currentRect!.height))
      const handle: DragHandle = top <= bottom
        ? left <= right ? 'nw' : 'ne'
        : left <= right ? 'sw' : 'se'
      dragState = { type: 'resize', start: point, initial: currentRect!, handle }
      event.preventDefault()
    }
    return
  }
  const handle = target.dataset['handle'] as DragHandle | undefined
  if (handle && currentRect) {
    dragState = { type: 'resize', start: point, initial: currentRect, handle }
    event.preventDefault()
    return
  }
  if (currentRect && ocrSelectionBox.contains(target)) {
    dragState = { type: 'move', start: point, initial: currentRect }
    event.preventDefault()
    return
  }
  // 空白处按下时先不渲染新选区：单击（无拖动）应保留旧选区与识别结果框，
  // 只有拖出超过阈值的距离才真正开始绘制新选区。
  dragState = { type: 'draw', start: point, initial: { x: point.x, y: point.y, width: 0, height: 0 }, activated: false }
  event.preventDefault()
}

/**
 * 响应 OCR 覆盖层鼠标移动，更新选区预览。
 * @param event 鼠标事件。
 * @returns 无返回值。
 * @author zhenghq
 */
function handleOcrMouseMove(event: MouseEvent): void {
  if (!ocrReselectConfirmation.hidden) return
  if (ocrMode && !quickOcrAutoTranslate && windowSelectionState) {
    if (windowSelectionState.phase !== 'locked') {
      updateWindowSelection({ type: 'pointer-move', sessionId: currentOcrSessionId, point: getEventPoint(event) })
      return
    }
    // 只记录重选时的光标，不能把模型内锁定时的旧矩形写回已移动/缩放的选区。
    windowSelectionState = reduceScreenshotWindowSelectionState(windowSelectionState, {
      type: 'pointer-move', sessionId: currentOcrSessionId, point: getEventPoint(event)
    })
  }
  if (!ocrMode || !dragState) return
  const point = getEventPoint(event)
  if (dragState.type === 'draw') {
    // 单击（未越过拖动阈值）不开始新框选，避免误清旧选区；
    // 一旦越过阈值真正开始绘制新选区，同步丢弃旧识别结果框。
    if (!dragState.activated) {
      const moved = Math.max(
        Math.abs(point.x - dragState.start.x),
        Math.abs(point.y - dragState.start.y)
      )
    if (moved < OCR_DRAW_THRESHOLD) return
      dragState.activated = true
      discardOcrPanelForNewSelection()
      annotationController.resetForNewSelection(null)
    }
    renderSelectionRect(buildSelectionRect(dragState.start, point))
  } else if (dragState.type === 'move') {
    renderSelectionRect(moveSelectionRect(dragState, point))
  } else {
    renderSelectionRect(resizeSelectionRect(dragState, point))
  }
  event.preventDefault()
}

/**
 * 响应 OCR 覆盖层鼠标抬起，结束当前调整动作但不自动提交识别。
 * @returns 无返回值。
 * @author zhenghq
 */
function handleOcrMouseUp(event: MouseEvent): void {
  if (!ocrReselectConfirmation.hidden || event.button !== 0) return
  if (ocrMode && !quickOcrAutoTranslate && windowSelectionState && windowSelectionState.phase !== 'locked') {
    updateWindowSelection({ type: 'pointer-up', sessionId: currentOcrSessionId, point: getEventPoint(event) })
    renderOcrToolbar()
    return
  }
  if (!ocrMode || !dragState) return
  const shouldQuickSubmit = quickOcrAutoTranslate &&
    dragState.type === 'draw' &&
    dragState.activated === true
  dragState = null
  renderOcrToolbar()
  if (shouldQuickSubmit) {
    pendingQuickOcrSubmit = true
    flushPendingQuickOcrSelection()
  }
}

/**
 * 快照就绪后提交等待中的快捷 OCR 框选，确保截图采集与用户拖拽可以并发。
 * @returns 无返回值。
 * @author zhenghq
 */
function flushPendingQuickOcrSelection(): void {
  if (!(quickOcrAutoTranslate && pendingQuickOcrSubmit && ocrMode &&
      ocrSnapshotAvailable && currentRect &&
      currentRect.width >= MIN_SELECTION_SIZE && currentRect.height >= MIN_SELECTION_SIZE)) return
  pendingQuickOcrSubmit = false
  translateCurrentOcrSelection()
}

/**
 * 处理键盘取消操作。
 * @param event 键盘事件。
 * @returns 无返回值。
 * @author zhenghq
 */
function handleKeyDown(event: KeyboardEvent): void {
  if (!ocrReselectConfirmation.hidden) {
    // 确认框按钮保留原生键盘激活；直接返回避免 Enter 落入截图提交逻辑。
    if (event.key === 'Enter' || event.key === ' ') return
    event.preventDefault()
    if (event.key === 'Escape') cancelOcrReselect()
    if (event.key === 'Tab') (document.activeElement === ocrReselectYes ? ocrReselectNo : ocrReselectYes).focus()
    return
  }
  // 文字编辑框必须保留浏览器对空格和回车的原生输入行为，不能触发截图提交快捷键。
  if (event.target === ocrTextInput) return
  if (quickOcrAutoTranslate) {
    if (event.key === 'Escape') cancelOcrSelection()
    return
  }
  if (event.key === 'Escape' && annotationController.cancelAnnotationInput()) {
    redrawAnnotationPreview()
    redrawAnnotations()
    updateTextInput()
    return
  }
  if (event.key === 'Escape' && annotationController.deactivateTool()) {
    updateTextInput()
    updateAnnotationUi()
    return
  }
  if (event.key === 'Escape' && annotationController.selectedAnnotation) {
    annotationController.clearSelection()
    redrawAnnotations()
    updateAnnotationUi()
    return
  }
  if (event.key === 'Delete' || event.key === 'Backspace') {
    if (annotationController.deleteSelectedAnnotation()) {
      redrawAnnotations()
      updateAnnotationUi()
      event.preventDefault()
    }
    return
  }
  const nudgeX = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0
  const nudgeY = event.key === 'ArrowUp' ? -1 : event.key === 'ArrowDown' ? 1 : 0
  if ((nudgeX || nudgeY) && annotationController.nudgeSelectedAnnotation(nudgeX, nudgeY, event.shiftKey)) {
    redrawAnnotations()
    updateAnnotationUi()
    event.preventDefault()
    return
  }
  if (event.key === 'Escape') cancelOcrSelection()
  if ((event.key === 'Enter' || event.key === ' ') && ocrMode && !(event.target instanceof HTMLButtonElement)) {
    submitCurrentOcrSelection()
  }
}

/**
 * 响应文字输入键盘事件：Enter 提交，Esc 取消。
 * @param event 键盘事件。
 * @returns 无返回值。
 * @author zhenghq
 */
function handleTextInputKeyDown(event: KeyboardEvent): void {
  if (event.key === 'Escape') {
    event.preventDefault()
    if (annotationController.cancelText()) redrawAnnotations()
    updateTextInput()
  }
}

/**
 * 文字输入框失焦时提交非空文本；空文本直接取消。
 * @returns 无返回值。
 * @author zhenghq
 */
function handleTextInputBlur(): void {
  // 失焦通常表示用户点击了工具栏，需要先保存已有文字；空白输入仍由模型层过滤。
  const wasEditing = annotationController.textEditorPoint !== null
  if (annotationController.commitText(ocrTextInput.value)) updateAnnotationUi()
  if (wasEditing) redrawAnnotations()
  updateTextInput()
}

translateButton.addEventListener('click', translateSelection)
const resetSelectionGlyphEgg = bindSelectionGlyphEgg(translateButton)
ocrOverlay.addEventListener('pointerdown', handleAnnotationPointerDown)
ocrOverlay.addEventListener('pointermove', handleAnnotationPointerMove)
ocrOverlay.addEventListener('pointerup', handleAnnotationPointerUp)
ocrOverlay.addEventListener('dblclick', handleAnnotationDoubleClick)
ocrOverlay.addEventListener('mousedown', handleOcrMouseDown)
ocrOverlay.addEventListener('mousemove', handleOcrMouseMove)
ocrRecognizeButton.addEventListener('click', recognizeCurrentOcrSelection)
ocrTranslateButton.addEventListener('click', translateCurrentOcrSelection)
ocrCopyImageButton.addEventListener('click', copyCurrentOcrSelectionImage)
ocrSaveImageButton.addEventListener('click', saveCurrentOcrSelectionImage)
ocrPinImageButton.addEventListener('click', pinCurrentOcrSelectionImage)
ocrCancelButton.addEventListener('click', cancelOcrSelection)
ocrReselectButton.addEventListener('click', requestOcrReselect)
ocrReselectYes.addEventListener('click', confirmOcrReselect)
ocrReselectNo.addEventListener('click', cancelOcrReselect)
for (const button of ocrAnnotationToolButtons) {
  button.addEventListener('click', handleAnnotationToolClick)
}
ocrColorToggle.addEventListener('click', toggleColorPanel)
ocrColorPanel.addEventListener('click', (event) => {
  if ((event.target as HTMLElement).dataset['color']) handleAnnotationColorSelect(event)
})
if (typeof ResizeObserver !== 'undefined') {
  ocrToolbarResizeObserver = new ResizeObserver(() => {
    syncOcrToolbarLayout()
  })
  ocrToolbarResizeObserver.observe(ocrToolbar)
}
ocrColorCustom.addEventListener('input', handleAnnotationColorSelect)
ocrColorCustom.addEventListener('change', () => annotationController.commitStyleChange())
ocrStrokeWidth.addEventListener('input', () => {
  annotationController.setStrokeWidth(ocrStrokeWidth.value)
  updateAnnotationUi()
  redrawAnnotations()
})
ocrStrokeWidth.addEventListener('change', () => annotationController.commitStyleChange())
ocrFillToggle.addEventListener('click', () => {
  annotationController.setFilled(!annotationController.style.filled)
  annotationController.commitStyleChange()
  updateAnnotationUi()
  redrawAnnotations()
})
ocrFillOpacity.addEventListener('input', () => {
  annotationController.setFillOpacity(ocrFillOpacity.value)
  updateAnnotationUi()
  redrawAnnotations()
})
ocrFillOpacity.addEventListener('change', () => annotationController.commitStyleChange())
ocrCornerRadius.addEventListener('input', () => {
  annotationController.setCornerRadius(ocrCornerRadius.value)
  updateAnnotationUi()
  redrawAnnotations()
})
ocrCornerRadius.addEventListener('change', () => annotationController.commitStyleChange())
ocrFontSize.addEventListener('input', () => {
  annotationController.setFontSize(ocrFontSize.value)
  updateTextInput()
})
ocrFontSize.addEventListener('change', () => annotationController.commitStyleChange())
ocrTextBold.addEventListener('click', () => {
  annotationController.setBold(!annotationController.style.bold)
  annotationController.commitStyleChange()
  ocrTextBold.setAttribute('aria-pressed', String(annotationController.style.bold))
  updateTextInput()
})
ocrMosaicBrush.addEventListener('input', () => annotationController.setMosaicBrushSize(ocrMosaicBrush.value))
ocrMosaicBrush.addEventListener('change', () => annotationController.commitStyleChange())
ocrMosaicIntensity.addEventListener('input', () => annotationController.setMosaicIntensity(ocrMosaicIntensity.value))
ocrMosaicIntensity.addEventListener('change', () => annotationController.commitStyleChange())
ocrBlurRadius.addEventListener('input', () => annotationController.setBlurRadius(ocrBlurRadius.value))
ocrBlurRadius.addEventListener('change', () => annotationController.commitStyleChange())
window.addEventListener('keyup', (event) => {
  if (event.key.startsWith('Arrow')) annotationController.commitNudge()
})
ocrUndoButton.addEventListener('click', () => {
  if (annotationController.undo()) {
    redrawAnnotations()
    updateAnnotationUi()
  }
})
ocrRedoButton.addEventListener('click', () => {
  if (annotationController.redo()) {
    redrawAnnotations()
    updateAnnotationUi()
  }
})
ocrClearAnnotationsButton.addEventListener('click', () => {
  if (annotationController.clearAnnotations()) {
    redrawAnnotations()
    updateAnnotationUi()
  }
})
ocrTextInput.addEventListener('keydown', handleTextInputKeyDown)
ocrTextInput.addEventListener('input', resizeTextInput)
ocrTextInput.addEventListener('blur', handleTextInputBlur)
ocrTextInput.addEventListener('pointerdown', (event) => event.stopPropagation())
ocrTextInput.addEventListener('mousedown', (event) => event.stopPropagation())
window.addEventListener('mouseup', handleOcrMouseUp)
window.addEventListener('keydown', handleKeyDown)
ocrOverlay.addEventListener('mouseover', handleOcrTooltipHover)
ocrOverlay.addEventListener('focusin', handleOcrTooltipHover)
ocrOverlay.addEventListener('mouseout', handleOcrTooltipLeave)
ocrOverlay.addEventListener('focusout', hideOcrTooltip)
ocrOverlay.addEventListener('mousedown', hideOcrTooltip)
ocrPanelResizeHandle.addEventListener('mousedown', handleOcrPanelResizeStart)
ocrToolbar.addEventListener('mousedown', handleOcrToolbarDragStart)
ocrPanelDragHandle.addEventListener('mousedown', handleOcrPanelDragStart)
ocrPanelPinButton.addEventListener('click', () => { void toggleOcrPanelPin() })
ocrPanelCopyButton.addEventListener('click', copyOcrPanelText)
ocrPanelTranslateButton.addEventListener('click', () => { void translateOcrPanelText() })
window.addEventListener('mousemove', handleOcrPanelResizeMove)
window.addEventListener('mouseup', handleOcrPanelResizeEnd)
window.addEventListener('mousemove', handleOcrToolbarDragMove)
window.addEventListener('mouseup', handleOcrToolbarDragEnd)
window.addEventListener('mousemove', handleOcrPanelDragMove)
window.addEventListener('mouseup', handleOcrPanelDragEnd)
window.addEventListener('resize', () => {
  if (currentRect) renderSelectionRect(clampRectToOverlay(currentRect))
  hideOcrTooltip()
  layoutOcrPanel()
  renderWindowSpotlight()
})
window.api.onOcrSelectionBegin(enterOcrSelectionMode)
window.api.onOcrSelectionSnapshot(applyOcrSnapshot)
window.api.onOcrSelectionFailed(handleOcrSelectionFailed)
window.api.onOcrRecognizeResult(handleOcrRecognizeResult)
window.api.onOcrActionResult(handleOcrActionResult)
localeRuntime.onLocaleChanged(() => {
  populateTripleSpaceLanguages()
  renderOcrTip()
  renderWindowSpotlight()
  updateAnnotationUi()
  if (ocrPanelState === 'pending') {
    renderOcrPanel('pending', '', localizedOcrPanelStatus())
  } else if (ocrPanelState === 'ready') {
    renderOcrPanel('ready', ocrPanelText.value, localizedOcrPanelStatus())
  }
})
