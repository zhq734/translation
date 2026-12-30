/**
 * 截图标注绘制、文字编辑与工具栏样式。
 * @author zhenghq
 */
import type { ScreenshotAnnotation } from '../../../../../shared/types'
import type { ScreenshotAnnotationResizeHandle } from '../../../screenshotAnnotation'
import { SCREENSHOT_ANNOTATION_LIMITS, computeExportScale, drawAnnotations, isScreenshotAnnotationTool } from '../../../screenshotAnnotation'
import { ocrAnnotationCanvas, ocrAnnotationPreview, ocrAnnotationResizeHandles, ocrAnnotationSelection, ocrAnnotationStyle, ocrAnnotationToolButtons, ocrBlurRadius, ocrClearAnnotationsButton, ocrColorCustom, ocrColorIndicator, ocrColorPanel, ocrColorToggle, ocrCornerRadius, ocrFillOpacity, ocrFillToggle, ocrFontSize, ocrMosaicBrush, ocrMosaicIntensity, ocrRedoButton, ocrReselectConfirmation, ocrSelectionBox, ocrSnapshot, ocrStrokeWidth, ocrTextBold, ocrTextInput, ocrUndoButton } from '../infrastructure/selectionDom'
import { syncOcrToolbarLayout } from './ocrPanel'
import { drawBlurredSourceRegion, getCommittedAnnotationContext, releaseAnnotationCanvas, sampleSnapshotColor, syncAnnotationCanvas } from './screenshotSnapshot'
import { getEventPoint, getOverlaySize } from './selectionGeometry'
import { annotationController, selectionState } from './selectionState'

/**
 * 重绘正式标注层。
 * @returns 无返回值。
 * @author zhenghq
 */
export function redrawAnnotations(): void {
  const rect = selectionState.currentRect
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
export function redrawAnnotationPreview(): void {
  const rect = selectionState.currentRect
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
export function updateAnnotationUi(): void {
  if (selectionState.quickOcrAutoTranslate) {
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
export function updateAnnotationSelectionBox(): void {
  const bounds = annotationController.selectedAnnotationBounds
  if (!selectionState.ocrMode || !selectionState.currentRect || !bounds) {
    ocrAnnotationSelection.hidden = true
    for (const handle of ocrAnnotationResizeHandles) handle.hidden = true
    return
  }
  ocrAnnotationSelection.hidden = false
  ocrAnnotationSelection.style.left = `${selectionState.currentRect.x + bounds.x}px`
  ocrAnnotationSelection.style.top = `${selectionState.currentRect.y + bounds.y}px`
  ocrAnnotationSelection.style.width = `${bounds.width}px`
  ocrAnnotationSelection.style.height = `${bounds.height}px`
  for (const handle of ocrAnnotationResizeHandles) handle.hidden = false
}

/**
 * 更新文字内联编辑框的位置与样式。
 * @returns 无返回值。
 * @author zhenghq
 */
export function updateTextInput(): void {
  const point = annotationController.textEditorPoint
  if (selectionState.quickOcrAutoTranslate || !selectionState.ocrMode || !selectionState.currentRect || !point) {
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
  ocrTextInput.style.left = `${selectionState.currentRect.x + point.x}px`
  ocrTextInput.style.top = `${selectionState.currentRect.y + point.y}px`
  resizeTextInput()
  ocrTextInput.focus()
}

/**
 * 根据文字内容自动调整输入框高度，确保回车换行展示为完整高度而非滚动条。
 * @returns 无返回值。
 * @author zhenghq
 */
export function resizeTextInput(): void {
  ocrTextInput.style.height = 'auto'
  ocrTextInput.style.height = `${Math.max(28, ocrTextInput.scrollHeight)}px`
}

/**
 * 提交当前文字输入并刷新标注画布。
 * @returns 无返回值。
 * @author zhenghq
 */
export function commitTextInput(): void {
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
export function beginTextAnnotationEdit(annotation: ScreenshotAnnotation): void {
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
export function toAnnotationPoint(point: { x: number; y: number }): { x: number; y: number } {
  return selectionState.currentRect
    ? { x: point.x - selectionState.currentRect.x, y: point.y - selectionState.currentRect.y }
    : point
}

/**
 * 响应标注工具按钮选择。
 * @param event 按钮点击事件。
 * @returns 无返回值。
 * @author zhenghq
 */
export function handleAnnotationToolClick(event: Event): void {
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
export function toggleColorPanel(): void {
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
export function handleAnnotationColorSelect(event: Event): void {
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
export function getPointerEventPoint(event: PointerEvent): { x: number; y: number } {
  return { x: event.clientX, y: event.clientY }
}

/**
 * 响应标注层指针按下，开始绘制或文字编辑。
 * @param event 指针事件。
 * @returns 无返回值。
 * @author zhenghq
 */
export function handleAnnotationPointerDown(event: PointerEvent): void {
  if (!ocrReselectConfirmation.hidden) return
  if (selectionState.quickOcrAutoTranslate || !selectionState.ocrMode || !annotationController.isAnnotating() || event.button !== 0) return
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
      if (selectionState.textMoveState) {
        annotationController.endTextMove()
        selectionState.textMoveState = null
        selectionState.annotationPointerTarget = null
      }
      beginTextAnnotationEdit(hit)
      return
    }
    if (hit && annotationController.beginTextMove(hit)) {
      selectionState.textMoveState = { annotation: hit }
      selectionState.annotationPointerTarget = event.currentTarget as HTMLElement
      selectionState.annotationPointerTarget.setPointerCapture(event.pointerId)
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
    selectionState.annotationTransformActive = true
    selectionState.annotationPointerTarget = event.currentTarget as HTMLElement
    selectionState.annotationPointerTarget.setPointerCapture(event.pointerId)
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
    selectionState.annotationTransformActive = true
    selectionState.annotationPointerTarget = event.currentTarget as HTMLElement
    selectionState.annotationPointerTarget.setPointerCapture(event.pointerId)
    annotationController.updateAnnotationTransform(annotationPoint, event.shiftKey)
    redrawAnnotations()
    event.preventDefault()
    event.stopPropagation()
    return
  }
  const hit = annotationController.findAnnotationAt(annotationPoint)
  if (hit && annotationController.selectAnnotation(hit)) {
    if (annotationController.beginAnnotationTransform('move')) {
      selectionState.annotationTransformActive = true
      selectionState.annotationPointerTarget = event.currentTarget as HTMLElement
      selectionState.annotationPointerTarget.setPointerCapture(event.pointerId)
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
  selectionState.annotationPointerTarget = event.currentTarget as HTMLElement
  selectionState.annotationPointerTarget.setPointerCapture(event.pointerId)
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
export function handleAnnotationPointerMove(event: PointerEvent): void {
  if (selectionState.textMoveState) {
    annotationController.updateTextPosition(getPointerEventPoint(event))
    redrawAnnotations()
    event.preventDefault()
    return
  }
  if (selectionState.annotationTransformActive) {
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
export function handleAnnotationPointerUp(event: PointerEvent): void {
  if (selectionState.textMoveState) {
    if (selectionState.annotationPointerTarget?.hasPointerCapture(event.pointerId)) {
      selectionState.annotationPointerTarget.releasePointerCapture(event.pointerId)
    }
    selectionState.textMoveState = null
    selectionState.annotationPointerTarget = null
    if (annotationController.endTextMove()) updateAnnotationUi()
    redrawAnnotations()
    event.preventDefault()
    return
  }
  if (selectionState.annotationTransformActive) {
    if (selectionState.annotationPointerTarget?.hasPointerCapture(event.pointerId)) {
      selectionState.annotationPointerTarget.releasePointerCapture(event.pointerId)
    }
    selectionState.annotationPointerTarget = null
    selectionState.annotationTransformActive = false
    annotationController.endAnnotationTransform()
    redrawAnnotations()
    updateAnnotationUi()
    event.preventDefault()
    return
  }
  if (selectionState.annotationPointerTarget?.hasPointerCapture(event.pointerId)) {
    selectionState.annotationPointerTarget.releasePointerCapture(event.pointerId)
  }
  selectionState.annotationPointerTarget = null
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
export function handleAnnotationDoubleClick(event: MouseEvent): void {
  if (selectionState.quickOcrAutoTranslate || !selectionState.ocrMode || annotationController.tool !== 'text') return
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
export function resetAnnotationSession(): void {
  annotationController.resetForNewSession()
  selectionState.annotationPointerTarget = null
  selectionState.textMoveState = null
  selectionState.annotationTransformActive = false
  ocrColorPanel.hidden = true
  ocrColorToggle.setAttribute('aria-expanded', 'false')
  ocrTextInput.hidden = true
  selectionState.snapshotSampler = null
  releaseAnnotationCanvas(ocrAnnotationCanvas)
  releaseAnnotationCanvas(ocrAnnotationPreview)
  updateAnnotationUi()
}
