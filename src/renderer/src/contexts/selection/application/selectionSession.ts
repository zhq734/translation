/**
 * OCR 选区会话渲染、重选与快照应用。
 * @author zhenghq
 */
import type { ScreenshotWindowSelectionEvent } from '../../../../../shared/contexts/screenshot/domain/screenshotWindowSelection'
import { reduceScreenshotWindowSelectionState } from '../../../../../shared/contexts/screenshot/domain/screenshotWindowSelection'
import type { OcrSelectionBounds, OcrSelectionFailedPayload, OcrSelectionSnapshotPayload } from '../../../../../shared/types'
import { computeExportCanvasSize, computeExportScale } from '../../../screenshotAnnotation'
import { resolveScreenshotSelectionSizePosition } from '../../screenshot/domain/screenshotToolbarLayout'
import { clamp } from '../domain/selectionModel'
import { ocrAnnotationCanvas, ocrAnnotationPreview, ocrReselectButton, ocrReselectConfirmation, ocrReselectNo, ocrSelectionBox, ocrSelectionSize, ocrSnapshot, ocrSpotlightMask, ocrWindowCandidate, ocrWindowLabel } from '../infrastructure/selectionDom'
import { t } from '../infrastructure/selectionRuntime'
import { commitTextInput, redrawAnnotationPreview, redrawAnnotations, resetAnnotationSession, updateAnnotationSelectionBox } from './annotationEditor'
import { discardOcrPanelForNewSelection, renderOcrToolbar } from './ocrPanel'
import { applyRawOcrSnapshot, clearOcrSnapshotCanvas, decodeScreenshotPng, releaseAnnotationCanvas } from './screenshotSnapshot'
import { getOverlaySize, hasOcrSnapshotImage, updateResizeHandlePositions } from './selectionGeometry'
import { flushPendingQuickOcrSelection, leaveOcrSelectionMode } from './selectionInteraction'
import { annotationController, selectionState } from './selectionState'
import { renderOcrTip, updateOcrImageActionAvailability } from './selectionStatus'

/**
 * 将当前选区渲染为覆盖层中的可视矩形。
 * @param rect 待渲染的选区。
 * @returns 无返回值。
 * @author zhenghq
 */
export function renderSelectionRect(rect: OcrSelectionBounds | null): void {
  selectionState.snapshotSampler = null
  if (!rect || rect.width <= 0 || rect.height <= 0) {
    releaseAnnotationCanvas(ocrAnnotationCanvas)
    releaseAnnotationCanvas(ocrAnnotationPreview)
    ocrSelectionBox.hidden = true
    ocrSelectionBox.style.pointerEvents = selectionState.quickOcrAutoTranslate ? 'none' : 'auto'
    selectionState.currentRect = null
    renderOcrSelectionSize()
    renderWindowSpotlight()
    updateResizeHandlePositions()
    updateAnnotationSelectionBox()
    renderOcrToolbar()
    return
  }
  selectionState.currentRect = rect
  renderOcrSelectionSize()
  renderWindowSpotlight()
  ocrSelectionBox.hidden = false
  ocrSelectionBox.style.pointerEvents = selectionState.quickOcrAutoTranslate ? 'none' : 'auto'
  ocrSelectionBox.style.left = `${rect.x}px`
  ocrSelectionBox.style.top = `${rect.y}px`
  ocrSelectionBox.style.width = `${rect.width}px`
  ocrSelectionBox.style.height = `${rect.height}px`
  updateResizeHandlePositions()
  renderOcrToolbar()
  if (selectionState.quickOcrAutoTranslate) return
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
export function renderOcrSelectionSize(): void {
  if (!ocrSelectionSize) return
  if (!selectionState.ocrMode || selectionState.quickOcrAutoTranslate || !selectionState.currentRect || !hasOcrSnapshotImage()) {
    ocrSelectionSize.hidden = true
    ocrSelectionSize.textContent = ''
    return
  }
  const viewport = getOverlaySize()
  const snapshotBounds = selectionState.ocrSnapshotBounds ?? viewport
  const scale = computeExportScale(snapshotBounds, {
    width: ocrSnapshot.width,
    height: ocrSnapshot.height
  })
  // 导出 IPC 先取整 DIP 坐标并裁到快照逻辑边界，再按实际像素比例换算。
  const x = Math.round(selectionState.currentRect.x)
  const y = Math.round(selectionState.currentRect.y)
  const width = Math.min(Math.round(selectionState.currentRect.width), snapshotBounds.width - x)
  const height = Math.min(Math.round(selectionState.currentRect.height), snapshotBounds.height - y)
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
  const canvasSize = computeExportCanvasSize(selectionState.currentRect, computeExportScale(selectionState.currentRect, croppedSize))
  ocrSelectionSize.textContent = `${canvasSize.width} × ${canvasSize.height}`
  ocrSelectionSize.hidden = false
  const position = resolveScreenshotSelectionSizePosition(selectionState.currentRect, ocrSelectionSize.getBoundingClientRect(), viewport)
  ocrSelectionSize.style.left = `${position.x}px`
  ocrSelectionSize.style.top = `${position.y}px`
}

/**
 * 渲染系统窗口候选及单层暗幕，不写入正式选区、不触发识别或源窗口激活。
 * @returns 无返回值；暗幕只在当前候选或正式选区处挖空。
 * @author zhenghq
 */
export function renderWindowSpotlight(): void {
  const candidate = !selectionState.quickOcrAutoTranslate && !selectionState.currentRect ? selectionState.windowSelectionState?.hoverCandidate : null
  const rect = selectionState.currentRect ?? candidate?.bounds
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
export function updateWindowSelection(event: ScreenshotWindowSelectionEvent): void {
  if (!selectionState.windowSelectionState) return
  const previous = selectionState.windowSelectionState.phase
  selectionState.windowSelectionState = reduceScreenshotWindowSelectionState(selectionState.windowSelectionState, event)
  const next = selectionState.windowSelectionState.phase
  if ((next === 'drawing' || next === 'locked') && previous !== 'drawing' && previous !== 'locked') {
    discardOcrPanelForNewSelection()
    annotationController.resetForNewSelection(null)
  }
  if (next === 'drawing' || next === 'locked' || previous === 'drawing') {
    renderSelectionRect(selectionState.windowSelectionState.currentRect)
  } else {
    renderWindowSpotlight()
  }
  renderOcrTip()
}

/** 请求重新选区；无参数，有标注时显示窗口内确认而不是激活系统对话框；无返回值。@author zhenghq */
export function requestOcrReselect(): void {
  if (!selectionState.ocrMode || selectionState.quickOcrAutoTranslate || !selectionState.currentRect || selectionState.screenshotActionPending || selectionState.pendingScreenshotRequestId) return
  if (annotationController.textEditorPoint) commitTextInput()
  if (annotationController.annotations.length > 0) {
    ocrReselectConfirmation.hidden = false
    ocrReselectNo.focus()
    return
  }
  confirmOcrReselect()
}

/** 取消重选确认；无参数，保留选区、标注和 OCR 结果并恢复按钮焦点；无返回值。@author zhenghq */
export function cancelOcrReselect(): void {
  ocrReselectConfirmation.hidden = true
  ocrReselectButton.focus()
}

/** 确认重选；无参数，清空当前编辑内容后回到本会话候选预览；无返回值。@author zhenghq */
export function confirmOcrReselect(): void {
  if (!selectionState.ocrMode || !selectionState.windowSelectionState || selectionState.screenshotActionPending || selectionState.pendingScreenshotRequestId) return
  ocrReselectConfirmation.hidden = true
  selectionState.dragState = null
  discardOcrPanelForNewSelection()
  resetAnnotationSession()
  selectionState.windowSelectionState = reduceScreenshotWindowSelectionState(selectionState.windowSelectionState, {
    type: 'reselect', sessionId: selectionState.currentOcrSessionId
  })
  renderSelectionRect(null)
  updateOcrImageActionAvailability()
  renderOcrTip()
}

/**
 * 应用主进程下发的屏幕快照：填充覆盖层背景图并启用依赖图像的动作。
 * 采集期间用户已经拖出的选区保持不变，不重置框选。
 * @param payload 主进程传入的快照数据。
 * @returns 无返回值。
 * @author zhenghq
 */
export async function applyOcrSnapshot(payload: OcrSelectionSnapshotPayload): Promise<void> {
  if (!selectionState.ocrMode || payload.sessionId !== selectionState.currentOcrSessionId) return
  if (selectionState.windowSelectionState) {
    selectionState.windowSelectionState = reduceScreenshotWindowSelectionState(selectionState.windowSelectionState, { type: 'snapshot', payload })
    renderWindowSpotlight()
  }
  const loadToken = ++selectionState.ocrSnapshotLoadToken
  selectionState.ocrSnapshotState = 'loading'
  selectionState.ocrSnapshotBounds = { width: payload.bounds.width, height: payload.bounds.height }
  renderOcrSelectionSize()
  selectionState.ocrSnapshotAvailable = true
  selectionState.snapshotSampler = null
  updateOcrImageActionAvailability()
  renderOcrTip()
  // 快捷 OCR 只依赖主进程内存快照，收到负载即可提交，避免等待整屏 PNG 解码与画布拷贝。
  if (selectionState.quickOcrAutoTranslate) {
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
        if (!selectionState.ocrMode || payload.sessionId !== selectionState.currentOcrSessionId || loadToken !== selectionState.ocrSnapshotLoadToken) return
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
    if (selectionState.ocrMode && payload.sessionId === selectionState.currentOcrSessionId && loadToken === selectionState.ocrSnapshotLoadToken) {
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
export function handleOcrSelectionFailed(payload: OcrSelectionFailedPayload): void {
  // 旧会话的失败通知可能在新截图开始后才到达，不能关闭当前会话。
  if (!selectionState.ocrMode || payload.sessionId !== selectionState.currentOcrSessionId) return
  leaveOcrSelectionMode()
}

/**
 * 截图像素写入后启用图像动作，并刷新依赖原图的标注。
 * @returns 无返回值。
 * @author zhenghq
 */
export function handleOcrSnapshotLoad(): void {
  if (ocrSnapshot.width <= 0 || ocrSnapshot.height <= 0) return
  selectionState.ocrSnapshotState = 'ready'
  renderOcrSelectionSize()
  updateOcrImageActionAvailability()
  renderOcrTip()
  if (selectionState.ocrMode && selectionState.currentRect) {
    redrawAnnotations()
    redrawAnnotationPreview()
  }
}

/**
 * 处理截图资源加载失败，保持复制/保存不可用并显示需重新截图的错误提示。
 * @returns 无返回值。
 * @author zhenghq
 */
export function handleOcrSnapshotError(): void {
  clearOcrSnapshotCanvas()
  selectionState.ocrSnapshotState = 'error'
  renderOcrSelectionSize()
  updateOcrImageActionAvailability()
  renderOcrTip()
  window.api.showScreenshotToast({
    message: t('selection.screenshotLoadFailed'),
    kind: 'error',
    displayTimeMs: 3000
  })
}
