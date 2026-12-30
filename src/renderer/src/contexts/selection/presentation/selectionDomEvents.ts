/**
 * 截图选区 DOM 事件绑定。
 * @author zhenghq
 */
import { handleAnnotationColorSelect, handleAnnotationDoubleClick, handleAnnotationPointerDown, handleAnnotationPointerMove, handleAnnotationPointerUp, handleAnnotationToolClick, redrawAnnotations, resizeTextInput, toggleColorPanel, updateAnnotationUi, updateTextInput } from '../application/annotationEditor'
import { copyOcrPanelText, handleOcrPanelDragEnd, handleOcrPanelDragMove, handleOcrPanelDragStart, handleOcrPanelResizeEnd, handleOcrPanelResizeMove, handleOcrPanelResizeStart, handleOcrToolbarDragEnd, handleOcrToolbarDragMove, handleOcrToolbarDragStart, handleOcrTooltipHover, handleOcrTooltipLeave, hideOcrTooltip, layoutOcrPanel, syncOcrToolbarLayout, toggleOcrPanelPin, translateOcrPanelText } from '../application/ocrPanel'
import { copyCurrentOcrSelectionImage, pinCurrentOcrSelectionImage, recognizeCurrentOcrSelection, saveCurrentOcrSelectionImage, translateCurrentOcrSelection } from '../application/screenshotActions'
import { clampRectToOverlay } from '../application/selectionGeometry'
import { cancelOcrSelection, handleKeyDown, handleOcrMouseDown, handleOcrMouseMove, handleOcrMouseUp, handleTextInputBlur, handleTextInputKeyDown } from '../application/selectionInteraction'
import { cancelOcrReselect, confirmOcrReselect, renderSelectionRect, renderWindowSpotlight, requestOcrReselect } from '../application/selectionSession'
import { annotationController, selectionState } from '../application/selectionState'
import { ocrAnnotationToolButtons, ocrBlurRadius, ocrCancelButton, ocrClearAnnotationsButton, ocrColorCustom, ocrColorPanel, ocrColorToggle, ocrCopyImageButton, ocrCornerRadius, ocrFillOpacity, ocrFillToggle, ocrFontSize, ocrMosaicBrush, ocrMosaicIntensity, ocrOverlay, ocrPanelCopyButton, ocrPanelDragHandle, ocrPanelPinButton, ocrPanelResizeHandle, ocrPanelTranslateButton, ocrPinImageButton, ocrRecognizeButton, ocrRedoButton, ocrReselectButton, ocrReselectNo, ocrReselectYes, ocrSaveImageButton, ocrStrokeWidth, ocrTextBold, ocrTextInput, ocrToolbar, ocrTranslateButton, ocrUndoButton, translateButton } from '../infrastructure/selectionDom'

/**
 * 响应选区旁“译”按钮点击，并请求主进程捕获当前选中文字。
 * @returns 无返回值。
 * @author zhenghq
 */
export function translateSelection(): void {
  window.api.translateSelection()
}

/**
 * 绑定截图覆盖层与工具栏的 DOM 事件。
 * @returns 无返回值。
 * @author zhenghq
 */
export function bindSelectionDomEvents(): void {
  translateButton.addEventListener('click', translateSelection)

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
    selectionState.ocrToolbarResizeObserver = new ResizeObserver(() => {
      syncOcrToolbarLayout()
    })
    selectionState.ocrToolbarResizeObserver.observe(ocrToolbar)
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
    if (selectionState.currentRect) renderSelectionRect(clampRectToOverlay(selectionState.currentRect))
    hideOcrTooltip()
    layoutOcrPanel()
    renderWindowSpotlight()
  })
}
