/**
 * OCR 选区鼠标、键盘与文字输入交互。
 * @author zhenghq
 */
import { createScreenshotWindowSelectionState, reduceScreenshotWindowSelectionState } from '../../../../../shared/contexts/screenshot/domain/screenshotWindowSelection'
import type { OcrSelectionBeginPayload } from '../../../../../shared/types'
import type { DragHandle } from '../domain/selectionModel'
import { MIN_SELECTION_SIZE, OCR_DRAW_THRESHOLD } from '../domain/selectionModel'
import { ocrOverlay, ocrPanel, ocrPanelPinButton, ocrReselectConfirmation, ocrReselectNo, ocrReselectYes, ocrSelectionBox, ocrTextInput, ocrToolbar, ocrWindowCandidate, ocrWindowLabel, translateButton } from '../infrastructure/selectionDom'
import { resetSelectionGlyphEgg } from '../infrastructure/selectionGlyph'
import { t } from '../infrastructure/selectionRuntime'
import { redrawAnnotationPreview, redrawAnnotations, resetAnnotationSession, updateAnnotationUi, updateTextInput } from './annotationEditor'
import { discardOcrPanelForNewSelection, hideOcrTooltip, renderOcrPanel, renderOcrToolbar } from './ocrPanel'
import { translateCurrentOcrSelection } from './screenshotActions'
import { clearOcrSnapshotCanvas } from './screenshotSnapshot'
import { buildSelectionRect, getEventPoint, isNearSelectionEdge, moveSelectionRect, resizeSelectionRect } from './selectionGeometry'
import { cancelOcrReselect, renderOcrSelectionSize, renderSelectionRect, updateWindowSelection } from './selectionSession'
import { annotationController, selectionState } from './selectionState'
import { renderOcrTip, updateOcrImageActionAvailability } from './selectionStatus'

/**
 * 进入 OCR 框选模式：立即显示半透明遮罩，此时屏幕快照尚未到达。
 * 隐藏普通划词按钮前复位其字形彩蛋。
 * 用户可以马上拖动选区或按 Esc 取消；依赖图像的动作保持禁用，等 snapshot 到达后启用。
 * @param payload 框选开始负载（仅含覆盖窗口对应的屏幕区域）。
 * @returns 无返回值。
 * @author zhenghq
 */
export function enterOcrSelectionMode(payload: OcrSelectionBeginPayload): void {
  resetOcrSessionUi()
  selectionState.currentOcrSessionId = payload.sessionId
  selectionState.quickOcrAutoTranslate = payload.autoTranslate === true
  selectionState.windowSelectionState = createScreenshotWindowSelectionState(payload)
  selectionState.ocrMode = true
  document.documentElement.setAttribute('data-ocr-mode', 'true')
  document.documentElement.setAttribute('data-ocr-quick-mode', String(selectionState.quickOcrAutoTranslate))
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
export function leaveOcrSelectionMode(): void {
  resetOcrSessionUi()
  selectionState.ocrMode = false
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
export function resetOcrSessionUi(): void {
  selectionState.windowSelectionState = null
  ocrReselectConfirmation.hidden = true
  ocrWindowCandidate.hidden = true
  ocrWindowLabel.hidden = true
  document.documentElement.removeAttribute('data-ocr-quick-mode')
  if (selectionState.screenshotAutoCloseTimer !== null) window.clearTimeout(selectionState.screenshotAutoCloseTimer)
  selectionState.screenshotAutoCloseTimer = null
  selectionState.ocrSnapshotLoadToken += 1
  selectionState.dragState = null
  selectionState.currentRect = null
  selectionState.ocrSnapshotBounds = null
  renderOcrSelectionSize()
  selectionState.quickOcrAutoTranslate = false
  selectionState.pendingQuickOcrSubmit = false
  selectionState.screenshotRecognizePending = false
  selectionState.pendingScreenshotRequestId = null
  selectionState.screenshotActionPending = null
  selectionState.snapshotSampler = null
  // 回到 loading 态：画布已被清空，若仍停留在 ready，动作按钮会短暂可用并读取空白像素。
  selectionState.ocrSnapshotState = 'loading'
  selectionState.ocrSnapshotAvailable = false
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
  selectionState.ocrPanelUserSize = null
  selectionState.ocrPanelResizeState = null
  selectionState.ocrPanelPinned = false
  ocrPanelPinButton.setAttribute('aria-pressed', 'false')
  ocrPanelPinButton.title = t('popup.pin')
  ocrPanelPinButton.setAttribute('aria-label', ocrPanelPinButton.title)
  selectionState.ocrPanelDragState = null
  selectionState.ocrToolbarUserPosition = false
  selectionState.ocrToolbarDragState = null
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
export function cancelOcrSelection(): void {
  // 不能因本地 selectionState.ocrMode 已复位而提前返回：主进程收不到取消通知时，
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
export function afterOverlayCleared(callback: () => void): void {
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
export function submitCurrentOcrSelection(): void {
  if (!selectionState.ocrMode || !selectionState.currentRect) return
  if (selectionState.currentRect.width < MIN_SELECTION_SIZE || selectionState.currentRect.height < MIN_SELECTION_SIZE) return
  // Enter/空格快捷键沿用既有翻译语义：提交当前选区进入现有 OCR 翻译流程。
  translateCurrentOcrSelection()
}

/**
 * 响应 OCR 覆盖层鼠标按下，启动新建、移动或缩放选区。
 * @param event 鼠标事件。
 * @returns 无返回值。
 * @author zhenghq
 */
export function handleOcrMouseDown(event: MouseEvent): void {
  if (!selectionState.ocrMode || event.button !== 0) return
  if (!ocrReselectConfirmation.hidden) return
  if (selectionState.quickOcrAutoTranslate) {
    // 快捷模式始终从空白处开始新框选，不复用移动、缩放或标注交互。
    const point = getEventPoint(event)
    selectionState.dragState = {
      type: 'draw',
      start: point,
      initial: { x: point.x, y: point.y, width: 0, height: 0 },
      activated: false
    }
    event.preventDefault()
    return
  }
  if (selectionState.textMoveState) return
  const target = event.target as HTMLElement
  if (target.closest('#ocr-toolbar')) return
  if (target.closest('#ocr-text-input')) return
  // 点击 OCR 结果侧栏时不得触发重新框选，
  // 否则用户选取/复制 OCR 原文会导致当前选区被清空。
  if (target.closest('#ocr-panel')) return
  if (selectionState.windowSelectionState && selectionState.windowSelectionState.phase !== 'locked') {
    updateWindowSelection({ type: 'pointer-down', sessionId: selectionState.currentOcrSessionId, point: getEventPoint(event) })
    event.preventDefault()
    return
  }
  const point = getEventPoint(event)
  if (annotationController.isAnnotating()) {
    if (isNearSelectionEdge(point)) {
      const left = Math.abs(point.x - selectionState.currentRect!.x)
      const right = Math.abs(point.x - (selectionState.currentRect!.x + selectionState.currentRect!.width))
      const top = Math.abs(point.y - selectionState.currentRect!.y)
      const bottom = Math.abs(point.y - (selectionState.currentRect!.y + selectionState.currentRect!.height))
      const handle: DragHandle = top <= bottom
        ? left <= right ? 'nw' : 'ne'
        : left <= right ? 'sw' : 'se'
      selectionState.dragState = { type: 'resize', start: point, initial: selectionState.currentRect!, handle }
      event.preventDefault()
    }
    return
  }
  const handle = target.dataset['handle'] as DragHandle | undefined
  if (handle && selectionState.currentRect) {
    selectionState.dragState = { type: 'resize', start: point, initial: selectionState.currentRect, handle }
    event.preventDefault()
    return
  }
  if (selectionState.currentRect && ocrSelectionBox.contains(target)) {
    selectionState.dragState = { type: 'move', start: point, initial: selectionState.currentRect }
    event.preventDefault()
    return
  }
  // 空白处按下时先不渲染新选区：单击（无拖动）应保留旧选区与识别结果框，
  // 只有拖出超过阈值的距离才真正开始绘制新选区。
  selectionState.dragState = { type: 'draw', start: point, initial: { x: point.x, y: point.y, width: 0, height: 0 }, activated: false }
  event.preventDefault()
}

/**
 * 响应 OCR 覆盖层鼠标移动，更新选区预览。
 * @param event 鼠标事件。
 * @returns 无返回值。
 * @author zhenghq
 */
export function handleOcrMouseMove(event: MouseEvent): void {
  if (!ocrReselectConfirmation.hidden) return
  if (selectionState.ocrMode && !selectionState.quickOcrAutoTranslate && selectionState.windowSelectionState) {
    if (selectionState.windowSelectionState.phase !== 'locked') {
      updateWindowSelection({ type: 'pointer-move', sessionId: selectionState.currentOcrSessionId, point: getEventPoint(event) })
      return
    }
    // 只记录重选时的光标，不能把模型内锁定时的旧矩形写回已移动/缩放的选区。
    selectionState.windowSelectionState = reduceScreenshotWindowSelectionState(selectionState.windowSelectionState, {
      type: 'pointer-move', sessionId: selectionState.currentOcrSessionId, point: getEventPoint(event)
    })
  }
  if (!selectionState.ocrMode || !selectionState.dragState) return
  const point = getEventPoint(event)
  if (selectionState.dragState.type === 'draw') {
    // 单击（未越过拖动阈值）不开始新框选，避免误清旧选区；
    // 一旦越过阈值真正开始绘制新选区，同步丢弃旧识别结果框。
    if (!selectionState.dragState.activated) {
      const moved = Math.max(
        Math.abs(point.x - selectionState.dragState.start.x),
        Math.abs(point.y - selectionState.dragState.start.y)
      )
    if (moved < OCR_DRAW_THRESHOLD) return
      selectionState.dragState.activated = true
      discardOcrPanelForNewSelection()
      annotationController.resetForNewSelection(null)
    }
    renderSelectionRect(buildSelectionRect(selectionState.dragState.start, point))
  } else if (selectionState.dragState.type === 'move') {
    renderSelectionRect(moveSelectionRect(selectionState.dragState, point))
  } else {
    renderSelectionRect(resizeSelectionRect(selectionState.dragState, point))
  }
  event.preventDefault()
}

/**
 * 响应 OCR 覆盖层鼠标抬起，结束当前调整动作但不自动提交识别。
 * @returns 无返回值。
 * @author zhenghq
 */
export function handleOcrMouseUp(event: MouseEvent): void {
  if (!ocrReselectConfirmation.hidden || event.button !== 0) return
  if (selectionState.ocrMode && !selectionState.quickOcrAutoTranslate && selectionState.windowSelectionState && selectionState.windowSelectionState.phase !== 'locked') {
    updateWindowSelection({ type: 'pointer-up', sessionId: selectionState.currentOcrSessionId, point: getEventPoint(event) })
    renderOcrToolbar()
    return
  }
  if (!selectionState.ocrMode || !selectionState.dragState) return
  const shouldQuickSubmit = selectionState.quickOcrAutoTranslate &&
    selectionState.dragState.type === 'draw' &&
    selectionState.dragState.activated === true
  selectionState.dragState = null
  renderOcrToolbar()
  if (shouldQuickSubmit) {
    selectionState.pendingQuickOcrSubmit = true
    flushPendingQuickOcrSelection()
  }
}

/**
 * 快照就绪后提交等待中的快捷 OCR 框选，确保截图采集与用户拖拽可以并发。
 * @returns 无返回值。
 * @author zhenghq
 */
export function flushPendingQuickOcrSelection(): void {
  if (!(selectionState.quickOcrAutoTranslate && selectionState.pendingQuickOcrSubmit && selectionState.ocrMode &&
      selectionState.ocrSnapshotAvailable && selectionState.currentRect &&
      selectionState.currentRect.width >= MIN_SELECTION_SIZE && selectionState.currentRect.height >= MIN_SELECTION_SIZE)) return
  selectionState.pendingQuickOcrSubmit = false
  translateCurrentOcrSelection()
}

/**
 * 处理键盘取消操作。
 * @param event 键盘事件。
 * @returns 无返回值。
 * @author zhenghq
 */
export function handleKeyDown(event: KeyboardEvent): void {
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
  if (selectionState.quickOcrAutoTranslate) {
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
  if ((event.key === 'Enter' || event.key === ' ') && selectionState.ocrMode && !(event.target instanceof HTMLButtonElement)) {
    submitCurrentOcrSelection()
  }
}

/**
 * 响应文字输入键盘事件：Enter 提交，Esc 取消。
 * @param event 键盘事件。
 * @returns 无返回值。
 * @author zhenghq
 */
export function handleTextInputKeyDown(event: KeyboardEvent): void {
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
export function handleTextInputBlur(): void {
  // 失焦通常表示用户点击了工具栏，需要先保存已有文字；空白输入仍由模型层过滤。
  const wasEditing = annotationController.textEditorPoint !== null
  if (annotationController.commitText(ocrTextInput.value)) updateAnnotationUi()
  if (wasEditing) redrawAnnotations()
  updateTextInput()
}
