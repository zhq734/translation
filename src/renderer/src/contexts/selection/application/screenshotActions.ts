/**
 * 截图识别、翻译、复制、保存、贴图与自动关闭动作。
 * @author zhenghq
 */
import type { ScreenshotOcrActionResult, ScreenshotOcrRecognizeResult } from '../../../../../shared/types'
import { ocrOverlay } from '../infrastructure/selectionDom'
import { t } from '../infrastructure/selectionRuntime'
import { renderOcrPanel } from './ocrPanel'
import { buildAnnotatedExportPayload, buildScreenshotActionRequest } from './screenshotSnapshot'
import { cancelOcrSelection, leaveOcrSelectionMode } from './selectionInteraction'
import { selectionState } from './selectionState'
import { renderOcrTip, updateOcrImageActionAvailability } from './selectionStatus'

/**
 * 触发截图“文字识别”：保持截图窗口打开，在侧栏展示识别结果。
 * @returns 无返回值。
 * @author zhenghq
 */
export function recognizeCurrentOcrSelection(): void {
  if (selectionState.screenshotRecognizePending) return
  // 快照未就绪时（含键盘快捷键路径）不得提交，避免识别到过期或空白画面。
  if (selectionState.ocrSnapshotState !== 'ready') return
  const request = buildScreenshotActionRequest('recognize')
  if (!request) return
  selectionState.screenshotRecognizePending = true
  selectionState.pendingScreenshotRequestId = request.requestId
  updateOcrImageActionAvailability()
  selectionState.ocrPanelStatusMode = 'recognizing'
  selectionState.ocrPanelStatusEngine = ''
  renderOcrPanel('pending', '', t('selection.recognizing'))
  window.api.recognizeOcrSelection(request)
}

/**
 * 处理主进程回传的截图文字识别结果，仅响应当前请求。
 * @param result 识别结果事件负载。
 * @returns 无返回值。
 * @author zhenghq
 */
export function handleOcrRecognizeResult(result: ScreenshotOcrRecognizeResult): void {
  if (result.sessionId !== selectionState.currentOcrSessionId || result.requestId !== selectionState.pendingScreenshotRequestId) return
  selectionState.screenshotRecognizePending = false
  selectionState.pendingScreenshotRequestId = null
  updateOcrImageActionAvailability()
  if (result.ok && result.text) {
    selectionState.ocrPanelStatusMode = result.engine ? 'completeWithEngine' : 'complete'
    selectionState.ocrPanelStatusEngine = result.engine ?? ''
    renderOcrPanel(
      'ready',
      result.text,
      result.engine
        ? t('selection.recognizeCompleteWithEngine', { engine: result.engine })
        : t('selection.recognizeComplete')
    )
  } else if (result.code === 'empty') {
    selectionState.ocrPanelStatusMode = 'empty'
    selectionState.ocrPanelStatusEngine = ''
    renderOcrPanel('ready', '', t('selection.noTextRecognized'))
  } else {
    selectionState.ocrPanelStatusMode = 'failed'
    selectionState.ocrPanelStatusEngine = ''
    renderOcrPanel('ready', '', result.error || t('selection.recognizeFailed'))
  }
}

/**
 * 根据记录的语义状态重新生成 OCR 侧栏描述。
 * @returns 当前语言下的侧栏描述；没有记录时返回空串。
 * @author zhenghq
 */
export function localizedOcrPanelStatus(): string {
  switch (selectionState.ocrPanelStatusMode) {
    case 'recognizing':
      return t('selection.recognizing')
    case 'complete':
      return t('selection.recognizeComplete')
    case 'completeWithEngine':
      return t('selection.recognizeCompleteWithEngine', { engine: selectionState.ocrPanelStatusEngine })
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
export function translateCurrentOcrSelection(): void {
  // 快捷模式在主进程持有快照后即可提交；完整截图工作台仍等待预览解码，保持原有交互。
  if (selectionState.quickOcrAutoTranslate ? !selectionState.ocrSnapshotAvailable : selectionState.ocrSnapshotState !== 'ready') return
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
export function copyCurrentOcrSelectionImage(): void {
  if (selectionState.pendingScreenshotRequestId || selectionState.screenshotActionPending) return
  const token = selectionState.ocrSnapshotLoadToken
  selectionState.screenshotActionPending = 'copy-image'
  renderOcrTip(t('selection.copyingImage'))
  updateOcrImageActionAvailability()
  void (async () => {
    try {
      const request = await buildAnnotatedExportPayload('copy-image')
      if (token !== selectionState.ocrSnapshotLoadToken) return
      if (!request) throw new Error(t('selection.screenshotNotReady'))
      selectionState.pendingScreenshotRequestId = request.requestId
      if ('png' in request) window.api.copyAnnotatedOcrSelectionImage(request)
      else window.api.copyOcrSelectionImage(request)
    } catch (error) {
      if (token !== selectionState.ocrSnapshotLoadToken) return
      selectionState.pendingScreenshotRequestId = null
      selectionState.screenshotActionPending = null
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
export function saveCurrentOcrSelectionImage(): void {
  if (selectionState.pendingScreenshotRequestId || selectionState.screenshotActionPending) return
  const token = selectionState.ocrSnapshotLoadToken
  selectionState.screenshotActionPending = 'save-image'
  renderOcrTip(t('selection.preparingSave'))
  updateOcrImageActionAvailability()
  void (async () => {
    try {
      const request = await buildAnnotatedExportPayload('save-image')
      if (token !== selectionState.ocrSnapshotLoadToken) return
      if (!request) throw new Error(t('selection.screenshotNotReady'))
      selectionState.pendingScreenshotRequestId = request.requestId
      if ('png' in request) window.api.saveAnnotatedOcrSelectionImage(request)
      else window.api.saveOcrSelectionImage(request)
    } catch (error) {
      if (token !== selectionState.ocrSnapshotLoadToken) return
      selectionState.pendingScreenshotRequestId = null
      selectionState.screenshotActionPending = null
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
export async function pinCurrentOcrSelectionImage(): Promise<void> {
  if (selectionState.pendingScreenshotRequestId || selectionState.screenshotActionPending) return
  const token = selectionState.ocrSnapshotLoadToken
  selectionState.screenshotActionPending = 'pin-image'
  updateOcrImageActionAvailability()
  renderOcrTip()
  try {
    const exportPayload = await buildAnnotatedExportPayload('copy-image', true)
    if (token !== selectionState.ocrSnapshotLoadToken) return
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
    if (token !== selectionState.ocrSnapshotLoadToken) return
    if (!result.ok) throw new Error(result.error || t('selection.pinImageFailed'))
    leaveOcrSelectionMode()
  } catch (error) {
    if (token !== selectionState.ocrSnapshotLoadToken) return
    selectionState.screenshotActionPending = null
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
export function handleOcrActionResult(result: ScreenshotOcrActionResult): void {
  if (result.sessionId !== selectionState.currentOcrSessionId || result.requestId !== selectionState.pendingScreenshotRequestId) return
  selectionState.pendingScreenshotRequestId = null
  selectionState.screenshotActionPending = null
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
export function scheduleScreenshotAutoClose(): void {
  if (selectionState.screenshotAutoCloseTimer !== null) window.clearTimeout(selectionState.screenshotAutoCloseTimer)
  const sessionId = selectionState.currentOcrSessionId
  ocrOverlay.classList.add('closing')
  selectionState.screenshotAutoCloseTimer = window.setTimeout(() => {
    selectionState.screenshotAutoCloseTimer = null
    if (!selectionState.ocrMode || selectionState.currentOcrSessionId !== sessionId) return
    cancelOcrSelection()
  }, 260)
}
