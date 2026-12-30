/**
 * OCR 侧栏布局、拖动、缩放与内容渲染。
 * @author zhenghq
 */
import { resolveScreenshotOcrPanelAutoSize } from '../../screenshot/domain/screenshotOcrPanelSize'
import { clampScreenshotFloatingPosition, resolveScreenshotToolbarPosition } from '../../screenshot/domain/screenshotToolbarLayout'
import { MIN_SELECTION_SIZE, OCR_PANEL_GAP, OCR_PANEL_MIN_HEIGHT, OCR_PANEL_MIN_WIDTH, clamp } from '../domain/selectionModel'
import { ocrPanel, ocrPanelCopyButton, ocrPanelPinButton, ocrPanelStatus, ocrPanelText, ocrPanelTranslateButton, ocrPanelTranslation, ocrToolbar, ocrTooltip } from '../infrastructure/selectionDom'
import { t } from '../infrastructure/selectionRuntime'
import { getOverlaySize } from './selectionGeometry'
import { selectionState } from './selectionState'
import { updateOcrImageActionAvailability } from './selectionStatus'

/**
 * 根据当前选区位置更新确认工具条。
 * @returns 无返回值。
 * @author zhenghq
 */
export function renderOcrToolbar(): void {
  if (selectionState.quickOcrAutoTranslate) {
    ocrToolbar.hidden = true
    return
  }
  if (selectionState.windowSelectionState?.phase === 'drawing' || !selectionState.currentRect || selectionState.currentRect.width < MIN_SELECTION_SIZE || selectionState.currentRect.height < MIN_SELECTION_SIZE) {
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
export function syncOcrToolbarLayout(): void {
  if (selectionState.quickOcrAutoTranslate || !selectionState.currentRect || ocrToolbar.hidden) return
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
    selection: selectionState.currentRect,
    toolbar: toolbarRect,
    viewport: size,
    manualPosition: selectionState.ocrToolbarUserPosition ? {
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
export function avoidOcrToolbarPanelOverlap(): void {
  if (selectionState.quickOcrAutoTranslate || selectionState.ocrToolbarUserPosition || ocrToolbar.hidden || ocrPanel.hidden) return
  syncOcrToolbarLayout()
}

/** 开始拖动截图标注工具栏，按钮本身仍保留点击行为。@param event 鼠标事件。@returns 无返回值。@author zhenghq */
export function handleOcrToolbarDragStart(event: MouseEvent): void {
  if (!selectionState.ocrMode || event.button !== 0 || (event.target as HTMLElement).closest('button, input, textarea')) return
  const rect = ocrToolbar.getBoundingClientRect()
  selectionState.ocrToolbarDragState = { start: { x: event.clientX, y: event.clientY }, initial: { x: rect.left, y: rect.top } }
  selectionState.ocrToolbarUserPosition = true
  event.preventDefault()
  event.stopPropagation()
}

/** 更新拖动中的截图工具栏位置。@param event 鼠标事件。@returns 无返回值。@author zhenghq */
export function handleOcrToolbarDragMove(event: MouseEvent): void {
  if (!selectionState.ocrToolbarDragState) return
  const size = getOverlaySize()
  const rect = ocrToolbar.getBoundingClientRect()
  const position = clampScreenshotFloatingPosition({
    x: selectionState.ocrToolbarDragState.initial.x + event.clientX - selectionState.ocrToolbarDragState.start.x,
    y: selectionState.ocrToolbarDragState.initial.y + event.clientY - selectionState.ocrToolbarDragState.start.y
  }, rect, size)
  ocrToolbar.style.left = `${position.x}px`
  ocrToolbar.style.top = `${position.y}px`
}

/** 结束截图工具栏拖动。@returns 无返回值。@author zhenghq */
export function handleOcrToolbarDragEnd(): void { selectionState.ocrToolbarDragState = null }

/**
 * 解析元素计算样式中的像素数值，无法解析时返回回退值。
 * @param value CSS 数值文本。
 * @param fallback 解析失败时的回退值。
 * @returns 可用于尺寸计算的像素值。
 * @author zhenghq
 */
export function parseCssPixelValue(value: string, fallback = 0): number {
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
export function measureOcrPanelNaturalTextWidth(text: string, style: CSSStyleDeclaration): number {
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
export function syncOcrPanelAutoSize(): void {
  if (selectionState.ocrPanelState === 'hidden' || selectionState.ocrPanelUserSize) return

  const viewport = getOverlaySize()
  const panelStyle = getComputedStyle(ocrPanel)
  const textStyle = getComputedStyle(ocrPanelText)
  const statusStyle = getComputedStyle(ocrPanelStatus)
  const textVisible = selectionState.ocrPanelState === 'ready'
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
  if (selectionState.ocrPanelState === 'ready' && ocrPanelText.value) {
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
export function layoutOcrPanel(): void {
  if (selectionState.ocrPanelState === 'hidden' || !selectionState.currentRect) return
  syncOcrPanelAutoSize()
  const size = getOverlaySize()
  // 自动尺寸可能已在 syncOcrPanelAutoSize 中写入；offsetWidth 会受当前定位后的 CSS
  // 收缩结果影响，必须读取实际矩形，否则短文本会被误判为放不下并再次缩宽。
  const panelRect = ocrPanel.getBoundingClientRect()
  const panelWidth = selectionState.ocrPanelUserSize?.width ?? (panelRect.width || 260)
  const panelHeight = selectionState.ocrPanelUserSize?.height ?? (panelRect.height || 200)
  // 用户手动调整过尺寸时优先使用该尺寸，并限制在覆盖层可视范围内。
  if (selectionState.ocrPanelUserSize) {
    ocrPanel.style.width = `${Math.round(panelWidth)}px`
    ocrPanel.style.height = `${Math.round(panelHeight)}px`
  }
  if (selectionState.ocrPanelPinned) return
  const margin = 8
  const rightSpace = size.width - (selectionState.currentRect.x + selectionState.currentRect.width) - OCR_PANEL_GAP - margin
  const leftSpace = selectionState.currentRect.x - OCR_PANEL_GAP - margin
  let x: number
  if (rightSpace >= panelWidth) {
    x = selectionState.currentRect.x + selectionState.currentRect.width + OCR_PANEL_GAP
  } else if (leftSpace >= panelWidth) {
    x = selectionState.currentRect.x - OCR_PANEL_GAP - panelWidth
  } else {
    // 两侧均放不下时收缩面板宽度并放入覆盖层内部可用区域（不覆盖用户手动尺寸的高度）
    const innerWidth = Math.max(OCR_PANEL_MIN_WIDTH, Math.max(rightSpace, leftSpace, size.width - margin * 2))
    ocrPanel.style.width = `${Math.round(Math.min(panelWidth, innerWidth))}px`
    x = clamp(
      rightSpace >= leftSpace
        ? selectionState.currentRect.x + selectionState.currentRect.width + OCR_PANEL_GAP
        : selectionState.currentRect.x - OCR_PANEL_GAP - panelWidth,
      margin,
      Math.max(margin, size.width - panelWidth - margin)
    )
  }
  const y = clamp(
    selectionState.currentRect.y,
    margin,
    Math.max(margin, size.height - panelHeight - margin)
  )
  ocrPanel.style.left = `${Math.round(clamp(x, margin, Math.max(margin, size.width - panelWidth - margin)))}px`
  ocrPanel.style.top = `${Math.round(y)}px`
  avoidOcrToolbarPanelOverlap()
}

/** 开始拖动 OCR 结果面板。@param event 鼠标事件。@returns 无返回值。@author zhenghq */
export function handleOcrPanelDragStart(event: MouseEvent): void {
  if (event.button !== 0 || (event.target as HTMLElement).closest('button')) return
  const rect = ocrPanel.getBoundingClientRect()
  selectionState.ocrPanelDragState = { start: { x: event.clientX, y: event.clientY }, initial: { x: rect.left, y: rect.top } }
  event.preventDefault()
}

/** 更新拖动中的 OCR 结果面板位置。@param event 鼠标事件。@returns 无返回值。@author zhenghq */
export function handleOcrPanelDragMove(event: MouseEvent): void {
  if (!selectionState.ocrPanelDragState) return
  const size = getOverlaySize()
  const rect = ocrPanel.getBoundingClientRect()
  ocrPanel.style.left = `${Math.round(clamp(selectionState.ocrPanelDragState.initial.x + event.clientX - selectionState.ocrPanelDragState.start.x, 8, Math.max(8, size.width - rect.width - 8)))}px`
  ocrPanel.style.top = `${Math.round(clamp(selectionState.ocrPanelDragState.initial.y + event.clientY - selectionState.ocrPanelDragState.start.y, 8, Math.max(8, size.height - rect.height - 8)))}px`
}

/** 结束 OCR 结果面板拖动。@returns 无返回值。@author zhenghq */
export function handleOcrPanelDragEnd(): void { selectionState.ocrPanelDragState = null }

/** 将当前结果转为独立置顶窗口，关闭截图不影响结果；返回创建完成状态。@author zhenghq */
export async function toggleOcrPanelPin(): Promise<void> {
  if (ocrPanelPinButton.disabled || !ocrPanelText.value.trim()) return
  ocrPanelPinButton.disabled = true
  const sessionId = selectionState.currentOcrSessionId
  const rect = ocrPanel.getBoundingClientRect()
  try {
    await window.api.pinOcrPanel({
      sessionId, text: ocrPanelText.value, translation: ocrPanelTranslation.value,
      status: ocrPanelStatus.textContent ?? '',
      bounds: { x: window.screenX + rect.left, y: window.screenY + rect.top, width: rect.width, height: rect.height }
    })
    if (sessionId === selectionState.currentOcrSessionId) renderOcrPanel('hidden')
  } catch (error) {
    if (sessionId === selectionState.currentOcrSessionId) {
      ocrPanelStatus.textContent = error instanceof Error ? error.message : t('selection.recognizeFailed')
    }
  } finally {
    if (sessionId === selectionState.currentOcrSessionId) ocrPanelPinButton.disabled = !ocrPanelText.value.trim()
  }
}

/** 复制完整 OCR 原文并等待系统确认；无参数，返回完成状态。@author zhenghq */
export async function copyOcrPanelText(): Promise<void> {
  if (!ocrPanelText.value.trim()) return
  try {
    await window.api.copy(ocrPanelText.value)
    ocrPanelStatus.textContent = t('popup.copied')
  } catch {
    ocrPanelStatus.textContent = t('popup.copyFailed')
  }
}

/** 增量翻译 OCR 原文并显示译文，再次点击切回原文；无参数，返回完成状态。@author zhenghq */
export async function translateOcrPanelText(): Promise<void> {
  if (selectionState.ocrPanelTranslationPending) return
  if (selectionState.ocrPanelShowingTranslation) {
    selectionState.ocrPanelShowingTranslation = false
    ocrPanelText.hidden = false
    ocrPanelTranslation.hidden = true
    layoutOcrPanel()
    return
  }
  const text = ocrPanelText.value.trim()
  if (!text) return
  const version = ++selectionState.ocrPanelTranslationVersion
  selectionState.ocrPanelTranslationPending = true
  ocrPanelTranslation.value = ''
  ocrPanelTranslateButton.disabled = true
  ocrPanelPinButton.disabled = true
  ocrPanelStatus.textContent = t('selection.loadingTranslating')
  try {
    const translation = await window.api.translateOcrPanelText(text, selectionState.currentOcrSessionId, (delta) => {
      if (version !== selectionState.ocrPanelTranslationVersion) return
      ocrPanelTranslation.value += delta
      selectionState.ocrPanelShowingTranslation = true
      ocrPanelTranslation.hidden = false
      layoutOcrPanel()
    })
    if (version !== selectionState.ocrPanelTranslationVersion) return
    ocrPanelTranslation.value = translation
    selectionState.ocrPanelShowingTranslation = true
    ocrPanelText.hidden = false
    ocrPanelTranslation.hidden = false
    ocrPanelStatus.textContent = t('selection.translate')
  } catch (error) {
    if (version !== selectionState.ocrPanelTranslationVersion) return
    ocrPanelTranslation.value = ''
    ocrPanelTranslation.hidden = true
    selectionState.ocrPanelShowingTranslation = false
    ocrPanelStatus.textContent = error instanceof Error ? error.message : t('selection.recognizeFailed')
  } finally {
    if (version === selectionState.ocrPanelTranslationVersion) {
      selectionState.ocrPanelTranslationPending = false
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
export function handleOcrPanelResizeStart(event: MouseEvent): void {
  if (!selectionState.ocrMode || event.button !== 0 || selectionState.ocrPanelState === 'hidden') return
  const rect = ocrPanel.getBoundingClientRect()
  selectionState.ocrPanelResizeState = {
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
export function handleOcrPanelResizeMove(event: MouseEvent): void {
  if (!selectionState.ocrPanelResizeState) return
  const size = getOverlaySize()
  const width = clamp(
    selectionState.ocrPanelResizeState.initial.width + event.clientX - selectionState.ocrPanelResizeState.start.x,
    OCR_PANEL_MIN_WIDTH,
    Math.max(OCR_PANEL_MIN_WIDTH, size.width - 16)
  )
  const height = clamp(
    selectionState.ocrPanelResizeState.initial.height + event.clientY - selectionState.ocrPanelResizeState.start.y,
    OCR_PANEL_MIN_HEIGHT,
    Math.max(OCR_PANEL_MIN_HEIGHT, size.height - 16)
  )
  selectionState.ocrPanelUserSize = { width, height }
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
export function handleOcrPanelResizeEnd(): void {
  selectionState.ocrPanelResizeState = null
}

/**
 * 用户开始绘制新选区时丢弃当前 OCR 识别结果框：
 * 旧识别针对旧选区，继续展示会造成"选区消失但识别框残留"的不一致；
 * 同时复位识别请求状态，防止旧请求晚到结果写入新一轮识别面板。
 * @returns 无返回值。
 * @author zhenghq
 */
export function discardOcrPanelForNewSelection(): void {
  if (selectionState.ocrPanelState === 'hidden') return
  renderOcrPanel('hidden')
  selectionState.screenshotRecognizePending = false
  selectionState.pendingScreenshotRequestId = null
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
export function renderOcrPanel(state: 'hidden' | 'pending' | 'ready', text = '', status = ''): void {
  selectionState.ocrPanelTranslationVersion += 1
  selectionState.ocrPanelTranslationPending = false
  selectionState.ocrPanelState = state
  const hasText = state === 'ready' && Boolean(text.trim())
  ocrPanelCopyButton.disabled = !hasText
  ocrPanelPinButton.disabled = !hasText || selectionState.ocrPanelTranslationPending
  ocrPanelTranslateButton.disabled = !hasText || selectionState.ocrPanelTranslationPending
  if (state === 'hidden') {
    ocrPanel.hidden = true
    ocrPanelStatus.textContent = ''
    ocrPanelText.value = ''
    ocrPanelTranslation.value = ''
    selectionState.ocrPanelShowingTranslation = false
    ocrPanelTranslation.hidden = true
    ocrPanelText.hidden = false
    return
  }
  ocrPanel.hidden = false
  ocrPanelStatus.textContent = status
  ocrPanelText.value = text
  if (state === 'ready' && text !== ocrPanelTranslation.value) {
    ocrPanelTranslation.value = ''
    selectionState.ocrPanelShowingTranslation = false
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
export function showOcrTooltip(button: HTMLButtonElement): void {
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
export function hideOcrTooltip(): void {
  ocrTooltip.hidden = true
}

/**
 * 响应工具条按钮悬停或聚焦，展示对应按钮提示。
 * @param event 鼠标或焦点事件。
 * @returns 无返回值。
 * @author zhenghq
 */
export function handleOcrTooltipHover(event: Event): void {
  const button = (event.target as HTMLElement).closest('#ocr-toolbar button') as HTMLButtonElement | null
  if (button) showOcrTooltip(button)
}

/**
 * 响应鼠标移出工具条按钮，隐藏按钮提示。
 * @param event 鼠标事件。
 * @returns 无返回值。
 * @author zhenghq
 */
export function handleOcrTooltipLeave(event: MouseEvent): void {
  const from = (event.target as HTMLElement).closest('#ocr-toolbar button')
  const to = (event.relatedTarget as HTMLElement | null)?.closest?.('#ocr-toolbar button')
  if (from && from !== to) hideOcrTooltip()
}
