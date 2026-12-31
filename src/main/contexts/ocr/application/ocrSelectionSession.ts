/**
 * 主进程 OCR 选区会话与取消流程。
 * @author zhenghq
 */
import { collectScreenshotWindowCandidates, screenshotWindowsOptions } from '../../capture/infrastructure/screenshotWindowCandidates'
import {
  app,
  Tray,
  Menu,
  nativeImage,
  net,
  globalShortcut,
  ipcMain,
  clipboard,
  shell,
  BrowserWindow,
  desktopCapturer,
  safeStorage,
  screen,
  dialog,
  utilityProcess,
  type NativeImage,
  type SourcesOptions,
  type BrowserView
} from 'electron'
import { loadSettings, saveSettings, getSettings } from '../../settings/application/settings'
import { recordTranslationUsage, recordUsage, recordWebPageUsage } from '../../core/application/usageReporter'
import {
  captureSelection,
  captureSelectionByNativeOnly,
  captureSelectionAfterButtonClick,
  PermissionError,
  checkAccessibilityPermission,
  hasScreenRecordingPermission,
  setPendingCopyModifierRelease,
  setPendingMacOSCommandWasDown
} from '../../../capture'
import {
  configurePopup,
  showPopup,
  sendPopupDelta,
  hidePopup,
  hidePopupForInternalWindowSwitch,
  dismissPopupOnExternalPointerDown,
  isPopupVisible,
  isPopupPinned,
  isPopupActivated,
  isPopupHoldingKeyWindow,
  deactivatePopupForCapture,
  beginPopupSettingsOpenGuard,
  endPopupSettingsOpenGuard,
  isPopupSettingsOpenGuardActive,
  setPopupLanguageInteraction,
  isPopupWebContents,
  suppressExternalPointerDismissForButtonClick,
  isPointInsidePopup,
  getPopupCloseVersion,
  setPopupPinned,
  setPronunciationInteraction,
  showManualTranslationPopup,
  resizePopup
} from '../../../popup'
import {
  forgetFrontmostApp,
  handBackFrontmostApp,
  handBackKeyWindowToFrontmostApp,
  handBackFrontmostThen,
  isMacAppActiveByEvents,
  isOwnWindowHoldingKeyWindow,
  readFrontmostAppSnapshot,
  rememberFrontmostApp,
  rememberFrontmostAppIfInactiveAsync,
  rememberFrontmostWindowAtPoint
} from '../../../macForeground'
import {
  configureSelectionButton,
  showSelectionButton,
  hideSelectionButton,
  isSelectionButtonVisible,
  isPointInsideSelectionButton,
  isPointInsideSelectionLanguagePicker,
  isSelectionLanguagePickerVisible,
  openSelectionLanguageMenu,
  isSelectionLanguageMenuOpen,
  showSelectionLanguagePicker,
  isSelectionButtonWebContents,
  updateSelectionLanguagePicker
} from '../../selection/application/selectionButton'
import {
  captureRegionAsPng,
  ScreenCaptureError,
  type CaptureBounds
} from '../../capture/infrastructure/screenCapture'
import {
  handleOcrSelectionWindowClosed,
  handleOcrSelectionWindowHide,
  yieldToEventLoop
} from './ocrSelectionWindowEvents'
import type {
  OcrErrorCode,
  OcrSelectionBounds,
  OcrSelectionFailedPayload,
  OcrStatus,
  RealtimeSubtitleWindowMoveRequest,
  RealtimeSubtitleDragHitArea,
  ScreenshotExportImageRequest,
  ScreenshotOcrActionRequest,
  ScreenshotOcrErrorCode,
  ScreenshotToastKind,
  WebPagePdfExportResult,
  WebTranslationMode,
  WebTranslationRunRequest,
  WebViewBounds
} from '../../../../shared/types'
import { MIN_OCR_SELECTION_SIZE, isMac } from '../../core/application/mainConstants'
import { FRONT_RESTORE_DELAY_MS, FRONT_RESTORE_VERIFY_DELAY_MS, OCR_PREVIEW_CAPTURE_TIMEOUT_MS, activeScreenshotOcrRequests, ocrSelectionWindowShownSessions, ocrSessionResultCache, selectionInteraction, t } from '../../core/application/mainRuntimeState'
import { captureOcrPreviewSnapshot } from './ocrPreviewCapture'
import { getOcrSelectionWindow, hideOcrSelectionWindow, isCurrentOcrCapture, isOcrSelectionVisible, resolveOcrSelectionReady, restoreSelectionListenerAfterOcr, scheduleOcrSelectionRelease, sendToOcrSelectionWindow, suspendSelectionListenerForOcr, waitForOcrSelectionReady, whenOcrSelectionWindowReady } from './ocrSelectionWindow'
import { resolveOcrErrorCode } from './ocrWebImage'



/**
 * 处理 OCR 预览采集失败：通知覆盖窗口退出框选、隐藏窗口、恢复划词监听并展示错误弹窗。
 * @param interactionToken 本次 OCR 交互 token。
 * @param error 采集失败的异常。
 * @param anchor 弹窗锚点（快捷键按下时的光标位置）。
 * @returns 无返回值。
 * @author zhenghq
 */
export function failOcrSelectionCapture(interactionToken: number, error: unknown, anchor: { x: number; y: number }): void {
  // 旧采集的失败不得打断新会话。
  if (!isCurrentOcrCapture(interactionToken)) return
  const settings = getSettings()
  const code = resolveOcrErrorCode(error)
  const message = error instanceof Error ? error.message : t('error.screenCaptureFailed')
  const failedPayload: OcrSelectionFailedPayload = {
    sessionId: ocrSelectionSessionSeq,
    message,
    ocrCode: code
  }
  if (ocrSelectionWin && !ocrSelectionWin.isDestroyed()) {
    sendToOcrSelectionWindow(ocrSelectionWin, 'ocr-selection:failed', failedPayload)
  }
  latestOcrSnapshot = null
  ocrSessionResultCache.clear()
  const hideOverlay = (): void => {
    hideOcrSelectionWindow()
    restoreSelectionListenerAfterOcr(interactionToken)
  }
  const showErrorPopup = (): void => {
    showPopup({
      ok: false,
      origin: 'ocr',
      original: '',
      error: message,
      ocrCode: code,
      sourcePreference: settings.sourceLang,
      targetPreference: settings.targetLang,
      targetLang: settings.targetLang
    }, code === 'permission' ? 8000 : 5000, anchor)
  }
  // macOS 上覆盖窗口是应用内最后一个 key window：直接隐藏会让系统把设置页提升为 key window
  // 并顶到其它应用之上，因此先显示错误弹窗接管 key window，再收起覆盖窗口。
  // 弹窗层级低于覆盖窗口（floating < screen-saver），先显示不会在覆盖层上露出。
  // Windows 保持原顺序：弹窗显示时机依赖覆盖窗口隐藏后的前台状态，改动会影响取词焦点。
  if (isMac) {
    showErrorPopup()
    hideOverlay()
  } else {
    hideOverlay()
    showErrorPopup()
  }
  if (code === 'permission') {
    void shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture')
  }
}


/**
 * 打开 OCR 框选窗口：先通知 Renderer 清理上一轮会话，再采集鼠标所在显示器快照并回填背景图。
 * Windows 与 macOS 在采集完成前保持覆盖窗口隐藏，避免系统截图把应用自身遮罩采入 OCR 输入；
 * Linux 保留先显示后采集的低延迟路径。
 * @returns 打开流程完成后的 Promise。
 * @author zhenghq
 */
export async function openOcrSelection(): Promise<void> {
  // 每个入口只消费一次自动翻译意图，避免后续高级截图误继承快捷模式。
  const autoTranslate = nextOcrSelectionAutoTranslate
  nextOcrSelectionAutoTranslate = false
  if (ocrPreviewCaptureInFlight) return
  // OCR 框选已经进行时拒绝重复入口，避免旧截图请求与新 token 互相恢复监听。
  if (selectionInteraction.snapshot().state === 'ocr-selecting') return
  // 覆盖窗口显示后应用会成为前台应用，这里先记录截图前的状态，供收尾时决定是否归还前台。
  ocrSessionAppWasFrontmost = BrowserWindow.getFocusedWindow() !== null
  // 采集截图前最前的应用：必须赶在覆盖窗口显示之前，且与随后的屏幕采集并发进行，
  // 收尾时才消费结果，因此不会额外增加覆盖窗口出现的延迟。
  // 截图前本应用已是最前时没有可交还的目标，同时清掉上一轮可能残留的记录，
  // 避免它把用户当前正在用的应用换掉。
  forgetFrontmostApp()
  const previousAppPromise = isMac && !ocrSessionAppWasFrontmost ? readFrontmostAppSnapshot() : null
  const hotkeyAt = Date.now()
  latestSelectionGesture += 1
  const interactionToken = selectionInteraction.beginOcrSelection()
  ocrInteractionToken = interactionToken
  // 每次打开都自增会话序号：begin 与 snapshot 携带同一序号，
  // Renderer 据此识别并丢弃上一次会话残留的选区与快照。
  ocrSelectionSessionSeq += 1
  const ocrSessionId = ocrSelectionSessionSeq
  selectionCapture.invalidate()
  suspendSelectionListenerForOcr()
  hideSelectionButton()
  const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
  const anchor = screen.getCursorScreenPoint()
  latestOcrSnapshot = null
  // 新会话必须作废上一轮识别结果，避免跨会话复用旧选区文本。
  ocrSessionResultCache.clear()

  let timeoutTimer: NodeJS.Timeout | null = null
  let timedOut = false
  try {
    const win = getOcrSelectionWindow(display.bounds)
    // 复用窗口切换显示器时才重新对齐；使用外层坐标，避免 macOS 再次换算内容坐标。
    const currentBounds = win.getBounds()
    if (currentBounds.x !== display.bounds.x || currentBounds.y !== display.bounds.y ||
        currentBounds.width !== display.bounds.width || currentBounds.height !== display.bounds.height) {
      win.setBounds(display.bounds)
    }
    try {
      await whenOcrSelectionWindowReady(win)
    } catch (error) {
      // 首屏失败的窗口不能复用，否则下一次截图会继续读到同一个已拒绝的 Promise。
      failOcrSelectionCapture(interactionToken, error, anchor)
      if (!win.isDestroyed()) win.destroy()
      return
    }
    if (!isCurrentOcrCapture(interactionToken)) {
      restoreSelectionListenerAfterOcr(interactionToken)
      return
    }
    // macOS 未授予「屏幕录制」权限时，screencapture 会被系统授权弹窗阻塞到 5 秒超时，
    // 只能报出误导性的「屏幕采集超时」。这里先做同步预检，立即按权限错误收尾并引导授权。
    if (!hasScreenRecordingPermission()) {
      throw new ScreenCaptureError('permission', t('error.screenRecordingPermission'))
    }
    // 复用窗口时必须先让 Renderer 清空上一轮选区、截图和面板内容，
    // 再显示窗口，避免旧画面在新一轮截图开始时短暂闪现。
    // 先登记 ready 等待，再发送 begin，避免 Renderer 同步回执时丢失确认。
    const rendererReadyPromise = waitForOcrSelectionReady(win, ocrSessionId)
    sendToOcrSelectionWindow(win, 'ocr-selection:begin', {
      sessionId: ocrSessionId,
      bounds: display.bounds,
      cursorPoint: { x: anchor.x - display.bounds.x, y: anchor.y - display.bounds.y },
      autoTranslate
    })
    // Windows GDI BitBlt 与 macOS screencapture 都会读取当前屏幕合成结果；覆盖窗口若先显示，
    // 应用自身的半透明遮罩会进入快照，导致三个 OCR 引擎共享同一张无有效文字的输入图。
    // 两个平台都保持隐藏到采集完成；Linux 暂时保留先显示再采集的原有交互时序。
    const showBeforeCapture = !['win32', 'darwin'].includes(process.platform)
    let hotkeyToShowMs = 0
    timeoutTimer = setTimeout(() => {
      timedOut = true
      failOcrSelectionCapture(
        interactionToken,
        new ScreenCaptureError('no-source', t('error.screenCaptureTimeout')),
        anchor
      )
    }, OCR_PREVIEW_CAPTURE_TIMEOUT_MS)

    // begin 只清理隐藏窗口里的上一轮 UI 状态，不改变屏幕内容，因此不必串行等待回执：
    // 先把 begin 发出去让 Renderer 开始清理，紧接着采集屏幕，采集完成后再汇合回执。
    // 这样一次 IPC 往返与整轮 UI 重置都被藏进屏幕采集时间里，直接缩短按下快捷键到可拖拽的延迟。
    if (showBeforeCapture) {
      // Linux 保留「先清理旧会话、显示窗口，再采集」的原有交互时序。
      const readyBeforeShow = await rendererReadyPromise
      if (!readyBeforeShow || !isCurrentOcrCapture(interactionToken)) {
        clearTimeout(timeoutTimer)
        restoreSelectionListenerAfterOcr(interactionToken)
        return
      }
      ocrSelectionWindowShownSessions.set(win, ocrSessionId)
      win.show()
      win.focus()
      hotkeyToShowMs = Date.now() - hotkeyAt
    }
    // 覆盖层尚未显示时冻结系统窗口；快捷 OCR 不枚举、不改变原自动提交语义。
    const windowCandidatesPromise = autoTranslate ? Promise.resolve([]) : collectScreenshotWindowCandidates({
      platform: process.platform,
      bounds: display.bounds,
      windowsOptions: screenshotWindowsOptions(screen, display, win.getNativeWindowHandle())
    })
    ocrPreviewCaptureInFlight = true
    const capturePromise = captureOcrPreviewSnapshot(display.bounds).finally(() => {
      ocrPreviewCaptureInFlight = false
      scheduleOcrSelectionRelease()
    })
    const prepareMs = Date.now() - hotkeyAt
    const [rendererReady, preview, windowCandidates] = await Promise.all([
      showBeforeCapture ? Promise.resolve(true) : rendererReadyPromise,
      capturePromise,
      windowCandidatesPromise
    ])
    const rendererReadyMs = Date.now() - hotkeyAt
    if (timeoutTimer) clearTimeout(timeoutTimer)
    if (timedOut) return
    if (!rendererReady || !isCurrentOcrCapture(interactionToken)) {
      restoreSelectionListenerAfterOcr(interactionToken)
      return
    }
    if (!showBeforeCapture) {
      // 采集已经完成后再显示覆盖层，保证 Windows/macOS 不会把本窗口遮罩采进 OCR 快照。
      // 显示前收齐前台应用快照：此刻本应用还不是最前，读到的仍是截图前的应用。
      // 记录写进 macForeground 的共享状态：覆盖窗口收起后由翻译弹窗继续持有并最终交还。
      if (previousAppPromise) {
        const previousApp = await previousAppPromise
        if (!isCurrentOcrCapture(interactionToken) || win.isDestroyed()) return
        rememberFrontmostApp(previousApp)
      }
      ocrSelectionWindowShownSessions.set(win, ocrSessionId)
      win.show()
      win.focus()
      hotkeyToShowMs = Date.now() - hotkeyAt
    }
    // show() 只是把显示请求投递给系统，紧接着同步执行预览负载构建会阻塞消息循环，
    // 窗口反而要等构建结束才上屏。先让出一次事件循环让窗口完成合成，再构建预览负载。
    await yieldToEventLoop()
    // 让出事件循环期间可能收到取消或窗口关闭；不能把迟到的快照重新挂回主进程。
    if (!isCurrentOcrCapture(interactionToken) || win.isDestroyed()) return
    const previewData = autoTranslate ? null : preview.buildPreviewPayload()
    const previewPayload = previewData?.preview
    latestOcrSnapshot = preview.snapshot
    const sendStartedAt = Date.now()
    sendToOcrSelectionWindow(win, 'ocr-selection:snapshot', {
      sessionId: ocrSessionId,
      bounds: preview.snapshot.bounds,
      windowCandidates,
      ...(autoTranslate ? {} : previewPayload)
    })
    console.log('[ocr] 预览就绪', {
      source: preview.snapshot.source,
      hotkeyToShowMs,
      prepareMs,
      rendererReadyMs,
      captureMs: preview.captureMs,
      previewEncodeMs: previewData?.previewEncodeMs ?? 0,
      ipcSendMs: Date.now() - sendStartedAt
    })
    recordUsage('capture')
  } catch (error) {
    if (timeoutTimer) clearTimeout(timeoutTimer)
    if (timedOut) return
    failOcrSelectionCapture(interactionToken, error, anchor)
  }
}


/**
 * 把 macOS 前台交还给截图前的应用，随后收起覆盖窗口。
 *
 * 覆盖窗口是应用内最后一个 key window：一旦隐藏，系统会把应用内下一个窗口（通常是设置页）
 * 提升为 key window 并顶到所有应用最前，用户表现为「截屏复制后设置页自动弹出」。
 * 交还细节（先激活源应用、确认失活后再隐藏）见 macForeground.handBackFrontmostThen。
 *
 * 拿不到源应用或激活无效时退化为隐藏应用再恢复：窗口会短暂消失，但同样不会让设置页留在最前。
 * @returns 无返回值。
 * @author zhenghq
 */
export function returnFrontmostThenHideOcrSelection(): void {
  const sessionSeqAtReturn = ocrSelectionSessionSeq
  const hideOverlay = (): void => {
    // 期间又开了新截图会话时放弃收起，避免把新会话的覆盖窗口隐藏掉。
    if (ocrSelectionSessionSeq !== sessionSeqAtReturn) return
    hideOcrSelectionWindow()
  }
  handBackFrontmostThen(ocrSelectionWin, hideOverlay, () => {
    if (ocrSelectionSessionSeq !== sessionSeqAtReturn) return
    hideOverlay()
    restoreAppWindowsByHidingApp()
  })
}


/**
 * 退化方案：先隐藏应用让系统重新激活截图前的应用，再延后恢复应用内窗口。
 *
 * app.hide() 隐藏全部窗口（含正在展示的提示窗口），因此这条路径只在拿不到目标应用时使用；
 * 恢复用 app.show()（unhideWithoutActivation）：它不激活应用，也不把窗口提到前台应用之上，
 * 设置页会回到原本的层叠位置。
 * 注意不能改用 win.showInactive() 逐个恢复窗口——orderFront 会把窗口顶到前台应用之上，
 * 用户仍然会看到设置页盖在自己的应用上（真机用 CGWindowList 采样 z 序验证过）。
 * @returns 无返回值。
 * @author zhenghq
 */
export function restoreAppWindowsByHidingApp(): void {
  const sessionSeqAtHide = ocrSelectionSessionSeq
  app.hide()
  const restoreAppWindows = (): void => {
    // 期间又开了新截图会话时放弃恢复，避免把窗口可见性改回上一次会话的状态。
    if (ocrSelectionSessionSeq !== sessionSeqAtHide) return
    app.show()
  }
  setTimeout(restoreAppWindows, FRONT_RESTORE_DELAY_MS)
  // app.hide() 生效较慢时首次 app.show() 会被覆盖，补一次校验恢复，避免窗口一直不可见。
  setTimeout(restoreAppWindows, FRONT_RESTORE_VERIFY_DELAY_MS)
}


/**
 * 取消 OCR 框选并隐藏覆盖窗口。
 * @returns 无返回值。
 * @author zhenghq
 */
export function cancelOcrSelection(): void {
  activeScreenshotOcrRequests.clear()
  resolveOcrSelectionReady(false)
  latestOcrSnapshot = null
  ocrSessionResultCache.clear()
  restoreSelectionListenerAfterOcr()
  const wasVisible = isOcrSelectionVisible()
  // 截图前应用不在最前时，覆盖窗口一隐藏设置页就会被顶到最前，
  // 因此这条路径先交还前台、再收起覆盖窗口（见 returnFrontmostThenHideOcrSelection）。
  if (wasVisible && !ocrSessionAppWasFrontmost) {
    ocrSessionAppWasFrontmost = true
    returnFrontmostThenHideOcrSelection()
    return
  }
  hideOcrSelectionWindow()
  ocrSessionAppWasFrontmost = true
}


/**
 * 结束当前截图会话但不隐藏覆盖窗口：
 * 供复制/保存成功后调用，先释放快照，
 * 全局划词监听延迟恢复以等待覆盖窗口关闭动画播完，
 * 避免新窗口（如独立 toast）被误判为划词触发"译"按钮。
 * @returns 无返回值。
 * @author zhenghq
 */
export function finishScreenshotSession(): void {
  activeScreenshotOcrRequests.clear()
  latestOcrSnapshot = null
  ocrSessionResultCache.clear()
  // 划词监听由 toast 窗口统一接管：toast 显示期间保持暂停，隐藏后再恢复
}


/** 截图选区动作错误：携带细分错误码，便于截图窗口展示差异化提示。
 * @author zhenghq
 */
export class ScreenshotSelectionError extends Error {
  /** 细分错误码。 */
  readonly code: ScreenshotOcrErrorCode

  /**
   * 创建截图选区动作错误。
   * @param code 细分错误码。
   * @param message 面向用户的描述。
   * @author zhenghq
   */
  constructor(code: ScreenshotOcrErrorCode, message: string) {
    super(message)
    this.name = 'ScreenshotSelectionError'
    this.code = code
  }
}


/**
 * 校验 Renderer 提交的 OCR 框选区域，并转换为全局屏幕坐标。
 * @param value Renderer 提交的未知选区。
 * @returns 全局屏幕坐标下的有效选区。
 * @author zhenghq
 */
export function normalizeOcrSelectionBounds(value: unknown): CaptureBounds | null {
  if (!value || typeof value !== 'object') return null
  const bounds = value as Partial<OcrSelectionBounds>
  const x = Number(bounds.x)
  const y = Number(bounds.y)
  const width = Number(bounds.width)
  const height = Number(bounds.height)
  if (![x, y, width, height].every(Number.isFinite)) return null
  if (width < MIN_OCR_SELECTION_SIZE || height < MIN_OCR_SELECTION_SIZE) return null
  const windowBounds = ocrSelectionWin?.getBounds() ?? { x: 0, y: 0, width: 0, height: 0 }
  return {
    x: Math.round(windowBounds.x + x),
    y: Math.round(windowBounds.y + y),
    width: Math.round(width),
    height: Math.round(height)
  }
}
