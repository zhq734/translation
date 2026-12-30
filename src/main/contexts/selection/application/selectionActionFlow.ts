/**
 * 主进程划词动作与翻译队列。
 * @author zhenghq
 */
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
} from './selectionButton'
import { shouldPrefetchSelectionForButton } from '../../../../shared/contexts/platform/domain/platformCapture'
import {
  POPUP_FOREGROUND_RESTORE_SETTLE_MS,
  shouldActivatePopupForCaptureFailure,
  shouldRestoreForegroundBeforeCapture
} from '../../../../shared/contexts/popup/domain/popupForeground'
import {
  decideSelectionAction,
  resolveSelectionCaptureFailureMessage,
  resolveLanguagePair,
  isSelectionGestureInsideOwnWindows,
  isPointInsideBounds,
  type ScreenBounds,
  type SelectionGesture
} from '../../../../shared/contexts/selection/domain/selectionBehavior'
import {
  canTreatActivateAsDockLaunch,
  classifySelectionPointerDown,
  SelectionInteractionController,
  type DockActivationContext,
  type PointerDownResult
} from '../../../../shared/contexts/selection/domain/selectionInteraction'
import {
  SelectionCaptureCoordinator,
  type SelectionCaptureContext,
  type SelectionCaptureResult
} from '../../../../shared/contexts/selection/domain/selectionCaptureCoordinator'
import {
  recordCaptureOutcome,
  resetCopyTimeoutTracker
} from '../../capture/application/copyTimeoutTracker'
import {
  forceRestoreSettingsWindowFocus,
  suspendSettingsWindowFocusForPopupHide
} from '../../settings/application/settingsWindowPopupHideGuard'
import { SELECTION_SETTLE_DELAY_MS, waitFor, waitForSelectionWindowSnapshot } from '../../core/application/mainConstants'
import { whenApplicationServicesReady } from '../../core/application/mainRuntimeAccessors'
import { applicationServicesGate, selectionInteraction, t, translationRequestLifecycle } from '../../core/application/mainRuntimeState'
import { isOcrSelectionVisible } from '../../ocr/application/ocrSelectionWindow'
import { logSettingsPanelBringToFront, lowerSettingsPanelRaiseLevel } from '../../settings/application/settingsWindow'
import { beginSelectionFocusLease, invalidateSelectionFlowWithFocusCleanup, releaseSelectionFocusLease, releaseSelectionFocusLeaseIfIdle, releaseSelectionInteraction, suppressSelectionActivationWindowGap, suspendSettingsWindowForExternalSelection } from '../../settings/application/settingsWindowLifecycle'
import { handleTranslateError, translateText } from '../../translation/application/translationFlow'
import { autoRepairMacHiServices } from './accessibilityRecovery'
import { canTreatVisibleSettingsWindowAsPointerTarget, describeSuppressedOwnWindowHit, getFocusedOwnWindowBounds, isPointInsideFocusedOwnWindow, isPointInsideVisibleSettingsWindow, isPointInsideVisibleWebReaderWindow } from './ownWindowHit'



/**
 * 安排一次选区处理动作；按钮模式显示图标，支持快速预取的平台后台只读取词。
 * @param anchor 选区按钮或翻译弹窗使用的屏幕锚点。
 * @param selectionPoint 本次划选的真实鼠标起点，用于区分同窗口内的多个选区。
 * @returns 无返回值。
 * @author zhenghq
 */
export function scheduleSelectionAction(anchor: { x: number; y: number }, selectionPoint: { x: number; y: number }): void {
  // 外部划词开始前把后台设置页移出窗口服务器候选集合；仅设置不可聚焦或回收
  // 最高层级仍会让弹窗显隐、复制前交还和迟到 activate 重新选中普通窗口。
  suspendSettingsWindowForExternalSelection()
  documentWorkspace?.suspendForExternalSelection(process.platform)
  // 划词属于内部交互：先在旧保护状态内实际回收设置页临时置顶层级，再续期
  // activate 抑制租约。反序会让回收器看到新保护期而只清空登记，窗口仍保持
  // screen-saver 层级，随后任何内部 activate 都可能把设置页顶到最前。
  lowerSettingsPanelRaiseLevel()
  suppressSelectionActivationWindowGap()
  // 真机日志此前只能看到 initial-launch-final 的 isAlwaysOnTop=true，无法确认
  // 划词开始时层级是否真的已回收。这里同步记录降级后的真实窗口状态，便于排查
  // 普通窗口仍被 screen-saver 层级或残留焦点带到前台的问题。
  logSettingsPanelBringToFront('selection-start-lowered')
  const gestureId = ++latestSelectionGesture
  beginSelectionFocusLease()
  invalidateSelectionFlowWithFocusCleanup()
  selectionCapture.invalidate()
  hideSelectionButton()
  lastSelectionAnchor = anchor
  const action = decideSelectionAction(isPopupVisible(), getSettings().triggerMode)
  if (action === 'ignore') return
  // 记录本次划词时用户正在使用的源应用与源窗口：结果弹窗在 macOS 上会以
  // show() 激活本应用，隐藏时必须把前台交还给这个应用/窗口，否则下一次取词的
  // Command+C 会打在本应用或微信错误窗口上而超时。必须在显示“译”按钮 /
  // 读取弹窗之前读取，此时本应用尚未抢占前台，读到的才是真实源窗口。
  lastSelectionWindowContext = undefined
  selectionCapture.setWindowContext(undefined)
  const windowSnapshotTask = rememberFrontmostWindowAtPoint(anchor)
  selectionWindowSnapshotTask = windowSnapshotTask
  selectionWindowSnapshotGestureId = gestureId
  void windowSnapshotTask.then((recorded) => {
    if (!recorded || gestureId !== latestSelectionGesture) return
    lastSelectionWindowContext = {
      bundleId: recorded.snapshot.bundleId,
      pid: recorded.snapshot.pid,
      windowNumber: recorded.snapshot.windowNumber,
      bounds: recorded.snapshot.bounds,
      titleFingerprint: recorded.snapshot.titleFingerprint,
      selectionPoint: { x: selectionPoint.x, y: selectionPoint.y },
      windowLocate: recorded.snapshot.windowLocate,
      // 入口层若已执行精确交还，复制链路不得再次激活同一窗口。
      windowActivationSettled: false
    }
    selectionCapture.setWindowContext(lastSelectionWindowContext)
    // 按钮预取会锁定启动时的窗口上下文，必须等快照写入后再开始，否则首轮
    // AX helper 与复制前激活都只能拿到应用级信息，微信多窗口仍会读错窗口。
    if (action === 'show-button' && shouldPrefetchSelectionForButton(process.platform)) {
      void selectionCapture.prepare(anchor)
    }
  })

  if (action === 'show-button') {
    selectionInteraction.showButton()
    showSelectionButton(anchor)
    return
  }

  selectionCapture.markEntry('auto')
  const interactionToken = selectionInteraction.beginTranslation()
  setTimeout(() => {
    if (gestureId !== latestSelectionGesture || !selectionInteraction.isCurrent(interactionToken)) return
    void queueSelectionTranslation(anchor, interactionToken)
  }, SELECTION_SETTLE_DELAY_MS)
}


/**
 * 响应一次全局划词动作，决定显示图标还是直接自动翻译。
 * 双击与拖拽都只是手势来源，按钮模式下统一走 scheduleSelectionAction：
 * 立即显示“译”按钮并后台只读预取，点击时预取命中即用、未命中再走复制兜底。
 * 这样 IDEA 等不通过 Accessibility 暴露选区文本的自绘应用也能正常双击取词。
 * @param gesture 划词拖拽及选区锚点信息。
 * @returns 无返回值。
 * @author zhenghq
 */
export function handleSelectionGesture(gesture: SelectionGesture): void {
  if (!applicationServicesGate.isReady()) {
    void whenApplicationServicesReady(() => handleSelectionGesture(gesture)).catch((error: unknown) => {
      appLogger.append('warn', [
        `[startup] selection gesture dropped: ${error instanceof Error ? error.message : String(error)}`
      ], 'main')
    })
    return
  }
  const ocrActive = selectionInteraction.snapshot().state === 'ocr-selecting' || isOcrSelectionVisible()
  const focusedOwnWindow = isSelectionGestureInsideOwnWindows(gesture, getFocusedOwnWindowBounds())
  const popupHit = isPointInsidePopup(gesture.start) || isPointInsidePopup(gesture.end)
  const buttonHit =
    isPointInsideSelectionButton(gesture.start) || isPointInsideSelectionButton(gesture.end)
  if (ocrActive || focusedOwnWindow || popupHit || buttonHit) {
    const reasons: string[] = []
    if (ocrActive) reasons.push('ocr')
    if (focusedOwnWindow) reasons.push('focused-own-window')
    if (popupHit) reasons.push('popup')
    if (buttonHit) reasons.push('selection-button')
    console.log(
      `[selection] 忽略划词手势 reasons=${reasons.join(',')} startX=${Math.round(gesture.start.x)} startY=${Math.round(gesture.start.y)} endX=${Math.round(gesture.end.x)} endY=${Math.round(gesture.end.y)}`
    )
    return
  }

  const settings = getSettings()
  if (gesture.clicks >= 2 && settings.triggerMode === 'button') {
    if (!settings.doubleClickSelectionButtonEnabled) return
  }

  scheduleSelectionAction(gesture.anchor, gesture.start)
}


/**
 * 响应全局鼠标按下事件，在“译”按钮被按下时立即捕获选中文字，避免源应用先清除选区。
 * 其他位置的鼠标按下会使已失效的选区缓存和“译”按钮立即消失。
 * @param point 鼠标按下时的屏幕坐标。
 * @returns 外部应用返回 track，自有窗口返回 ignore，按钮或 OCR 返回 consume。
 * @author zhenghq
 */
export function handleSelectionPointerDown(point: { x: number; y: number }, button = 1): PointerDownResult {
  // 非左键（右键/中键/侧键）只允许隐藏按钮与取消选区，绝不能当作点击“译”按钮：
  // 否则右键点在按钮上会直接注入复制快捷键并弹出翻译。
  const primaryButton = button === 1
  const ocrActive = selectionInteraction.snapshot().state === 'ocr-selecting' || isOcrSelectionVisible()
  const selectionButtonHit = isPointInsideSelectionButton(point)
  if (primaryButton && isSelectionLanguagePickerVisible()) {
    if (!isPointInsideSelectionLanguagePicker(point) && !isSelectionLanguageMenuOpen()) {
      externalInputTranslation.dismiss()
      hideSelectionButton()
    }
    return 'ignore'
  }
  const popupHit = isPointInsidePopup(point)
  // 第二次从翻译弹窗点击“设置/翻译页面”时，设置页或阅读器窗口可能已经
  // 可见并与弹窗坐标区域重叠。全局 mousedown 会先于按钮 IPC 到达；若继续
  // 进入分类或内部窗口兜底，弹窗可能被提前隐藏，后续 IPC 失去宿主窗口，
  // 表现为第二次点击直接关闭。弹窗自身命中必须在分类前短路。
  if (popupHit && primaryButton) return 'ignore'
  // 后台收尾不再自动恢复 setFocusable(true)，直接点击仍可见的设置页就是显式
  // 恢复入口。必须早于分类与外部点击兜底，否则设置页可能保持不可聚焦，或被
  // 误判为弹窗外部点击。弹窗自身命中已在上方优先返回，不影响内部窗口切换。
  if (primaryButton && canTreatVisibleSettingsWindowAsPointerTarget(point)) {
    forceRestoreSettingsWindowFocus(process.platform, settingsWin)
    releaseSelectionFocusLease()
    return 'ignore'
  }
  // 设置窗口的 focus 事件可能晚于全局 mousedown 到达，此时 isFocused() 仍为 false，
  // 点击设置页会被误分类为弹窗外部点击并关闭翻译弹窗。处于设置打开保护期时，
  // 直接按可见矩形把这次按下识别为应用内点击。这里不能叠加应用激活事件门禁：
  // macOS 的 did-become-active 可能晚于全局 mousedown，设置窗口已经获得焦点时
  // 事件状态仍为 false，会把点击设置页误判为外部点击并触发 hidePopup 交还前台。
  // 保护期由设置窗口失焦/隐藏/销毁解除，因此后台设置窗口不会长期吞掉其它应用点击。
  const settingsWindowHit = isPopupSettingsOpenGuardActive() &&
    isPointInsideVisibleSettingsWindow(point)
  const focusedOwnWindowHit = settingsWindowHit || isPointInsideFocusedOwnWindow(point)
  const result = classifySelectionPointerDown({
    ocrActive,
    selectionButtonHit,
    popupHit,
    // 翻译弹窗内部的拖动也属于应用内交互，按下阶段直接忽略，
    // 避免 mouseup 时再被拼成一次跨应用划词。
    focusedOwnWindowHit
  })
  // 外部应用的正常按下是绝对多数，不逐条记录；只有按 track 继续跟踪、
  // 却落在已失活自有窗口矩形内的场景需要留痕，用于实机确认门禁生效。
  if (result === 'track') {
    // 点击可见设置页属于应用内交互，不是弹窗外部点击。全局按下必须直接忽略，
    // 不得调用任何 hidePopup 入口：弹窗是否需要关闭由设置页打开流程的显式语义决定。
    if (isPopupVisible() && isPointInsideVisibleSettingsWindow(point)) {
      return 'ignore'
    }
    // 网页阅读器与设置页同属应用内部窗口，命中可见阅读器时同样只忽略本次按下，
    // 不得继续走外部点击关闭兜底，否则阅读器会被一起隐藏。
    if (isPopupVisible() && isPointInsideVisibleWebReaderWindow(point)) {
      return 'ignore'
    }
    // 弹窗已经失去 key window 时，用户点击外部不会再产生 blur，弹窗会一直
    // 留在屏上且前台不归还。这里在全局按下阶段兜底关闭，保证归还流程一定执行。
    dismissPopupOnExternalPointerDown(point)
    // 应用失活却落在自有窗口矩形内，正是修复前划词被静默吞掉的场景；
    // 这里按 track 继续跟踪说明门禁生效，记录一行便于实机确认。
    const suppressedDetail = describeSuppressedOwnWindowHit(point)
    if (suppressedDetail) {
      console.log(
        `[selection] pointerdown 应用失活，已抑制自有窗口矩形排除 hit=${suppressedDetail} x=${Math.round(point.x)} y=${Math.round(point.y)}`
      )
    }
  }
  if (result === 'consume' && selectionButtonHit && primaryButton) {
    void translateSelectionButton()
  }
  // 非左键不参与“点击按钮”语义，但必须继续走下面的隐藏/取消逻辑，
  if (result === 'consume' && primaryButton) return result
  // OCR 框选进行中的非左键（常见于“右键取消”手势）只丢弃本次框选，不得清空
  // 已经预取好的选区缓存，否则随后的点击“译”按钮只能退回复制兜底。
  if (result === 'consume' && ocrActive && !selectionButtonHit) return result
  // 焦点在设置窗口等自有窗口内时的点击属于应用内交互，不参与跨应用取词，
  // 也不应清空当前已捕获的选区缓存，否则设置页操作会让划词结果丢失。
  if (result === 'ignore' && primaryButton) return result
  latestSelectionGesture += 1
  invalidateSelectionFlowWithFocusCleanup()
  selectionCapture.invalidate()
  hideSelectionButton()
  releaseSelectionFocusLeaseIfIdle()
  return primaryButton ? 'track' : 'ignore'
}


/**
 * 响应用户复制快捷键，取消自动取词以保护剪贴板，但保留语言胶囊。
 * @returns 无返回值。
 * @author zhenghq
 */
export function handleCopyShortcut(): void {
  latestSelectionGesture += 1
  invalidateSelectionFlowWithFocusCleanup()
  selectionCapture.invalidate()
  if (!isSelectionLanguagePickerVisible()) hideSelectionButton()
  releaseSelectionFocusLeaseIfIdle()
}


/**
 * 响应粘贴快捷键，取消选区取词但保留语言胶囊，避免译文回填误关。
 * @returns 无返回值。
 * @author zhenghq
 */
export function handlePasteShortcut(): void {
  latestSelectionGesture += 1
  invalidateSelectionFlowWithFocusCleanup()
  selectionCapture.invalidate()
  if (!isSelectionLanguagePickerVisible()) hideSelectionButton()
  releaseSelectionFocusLeaseIfIdle()
}


/**
 * 非激活显示选区读取状态，使源应用继续保持焦点以便随后复制取词。
 * @param anchor 弹窗定位锚点；省略时使用当前鼠标位置。
 * @returns 显示读取状态时的弹窗关闭版本号，用于阻止关闭后的异步结果重新打开弹窗。
 * @author zhenghq
 */
export function showSelectionReadingPopup(anchor?: { x: number; y: number }): number {
  const settings = getSettings()
  // 显示读取弹窗之前，若旧弹窗已经激活，先让出前台焦点，避免弹窗保持最前。
  // Windows 需要把前台焦点交还源窗口；macOS 需要让 panel 退出 key window。
  // Linux 无复制兜底，不干预焦点。
  const popupHoldingKeyWindow = process.platform === 'darwin'
    ? isPopupHoldingKeyWindow()
    : isPopupActivated()
  if (shouldRestoreForegroundBeforeCapture(process.platform, popupHoldingKeyWindow)) {
    deactivatePopupForCapture()
  }
  // 以非激活方式显示读取状态弹窗。弹窗已可见且已被激活（上次翻译结果调用了
  // win.show()）时，showPopup 的降级分支会调用 win.showInactive() 归还前台焦点
  // 给源应用；弹窗未激活时仅更新内容。两种情况都不关闭弹窗。
  const popupCloseVersion = getPopupCloseVersion()
  showPopup(
    {
      ok: true,
      origin: 'selection',
      loading: true,
      loadingMessage: t('selection.loadingReading'),
      sourcePreference: settings.sourceLang,
      targetPreference: settings.targetLang,
      targetLang: settings.targetLang
    },
    0,
    anchor,
    false
  )
  // showPopup(activate=false) 之后 panel 仍可能成为 key window：shownInactive
  // 记账标志只代表调用方式，不能证明焦点已经交还。必须在显示完成后按真实焦点
  // 状态再确认一次，确保随后注入的 Command+C 落到源应用而不是自有弹窗。
  // 该时序空窗仅存在于 macOS nonactivating panel，Windows 保持既有行为不变。
  if (process.platform === 'darwin' && isPopupHoldingKeyWindow()) {
    deactivatePopupForCapture()
  }
  return popupCloseVersion
}


/**
 * 捕获当前选中文字，并在取词完成后执行翻译。
 * @param anchor 本次选区右上角锚点。
 * @param interactionToken 已经取得所有权的交互 token；省略时创建新的翻译流程。
 * @param directCapture 是否跳过原生直读并直接执行复制取词。
 * @param popupCloseVersion 读取弹窗显示时的关闭版本；变化后丢弃异步结果。
 * @param usageOrigin 快捷键发起时显式指定，避免后续划词翻译误计为快捷键。
 * @returns 取词与翻译流程安排完成后的 Promise。
 * @author zhenghq
 */
export async function queueSelectionTranslation(
  anchor?: { x: number; y: number },
  interactionToken?: number,
  directCapture = false,
  popupCloseVersion?: number,
  usageOrigin?: 'hotkey'
): Promise<void> {
  if (selectionInteraction.snapshot().state === 'ocr-selecting') return
  if (popupCloseVersion !== undefined && popupCloseVersion !== getPopupCloseVersion()) return
  const token = interactionToken ?? selectionInteraction.beginTranslation()
  // 按钮/自动入口可能在窗口快照尚未完成时启动：有界等待最新任务，并把快照
  // 重新写入协调器。协调器会在 enqueue 时复制上下文，晚到的异步写入不能
  // 自动修复已排队请求，因此必须在 capture 前完成同步。
  if (selectionWindowSnapshotGestureId === latestSelectionGesture) {
    await waitForSelectionWindowSnapshot(selectionWindowSnapshotTask)
  }
  if (!selectionInteraction.isCurrent(token)) return
  selectionCapture.setWindowContext(lastSelectionWindowContext)
  // 自动模式取词不经过 showSelectionReadingPopup()：上一个常驻翻译弹窗、设置页
  // 或网页阅读器等任意自有窗口都可能仍持有 macOS key window，此时注入的
  // Command+C 会打在自家窗口而不是源应用，导致剪贴板哨兵不变并报取词超时。
  // 共用取词入口在启动 capture（注入复制键）之前按真实 key window 归属再交还
  // 一次；Windows / Linux 既有行为保持不变。
  if (process.platform === 'darwin' && isOwnWindowHoldingKeyWindow()) {
    // 弹窗持有 key window 时先走弹窗专用失活，同时覆盖设置页等普通自有窗口。
    if (isPopupHoldingKeyWindow()) deactivatePopupForCapture()
    const handedBack = await handBackKeyWindowToFrontmostApp()
    if (handedBack && lastSelectionWindowContext) {
      // 入口层已经完成源窗口激活；同一轮复制兜底不得再次切换微信窗口。
      lastSelectionWindowContext = {
        ...lastSelectionWindowContext,
        windowActivationSettled: true
      }
      selectionCapture.setWindowContext(lastSelectionWindowContext)
    }
    // key window 交还是异步生效的：等待系统把焦点真正还给源应用后再启动取词，
    // 避免复制键仍落在自有弹窗上。等待期间交互可能被取消或关闭，必须复核后再继续。
    await waitFor(POPUP_FOREGROUND_RESTORE_SETTLE_MS)
    if (!selectionInteraction.isCurrent(token)) return
    if (popupCloseVersion !== undefined && popupCloseVersion !== getPopupCloseVersion()) {
      // 等待期间弹窗被关闭：本次取词已失效，按既有取消语义释放交互 token，
      // 避免读取弹窗已关闭却仍残留 capturing 状态。
      releaseSelectionInteraction(token)
      return
    }
  }
  const capture = directCapture
    ? selectionCapture.captureDirect(anchor)
    : selectionCapture.capture(anchor)
  void capture.then((result) => {
    if (!selectionInteraction.isCurrent(token)) return
    if (popupCloseVersion !== undefined && popupCloseVersion !== getPopupCloseVersion()) {
      releaseSelectionInteraction(token)
      return
    }
    if (result) {
      handleSelectionCaptureResult(result, token, false, usageOrigin)
      return
    }
    // 取词被取消或覆盖时结果为 null：读取状态弹窗没有后续结果可以收尾，
    // 若不在这里显式关闭，它会一直留在屏上且前台不归还，后续划词的“译”按钮
    // 会被应用级状态吞掉（与外部点击漏关是同一类残留）。
    hidePopup(true, 'stale-token')
    releaseSelectionInteraction(token)
  })
}


/**
 * 响应“译”按钮点击，随后才向当前前台应用发送一次复制快捷键并开始翻译。
 * @returns 翻译触发流程完成后的 Promise。
 * @author zhenghq
 */
export async function translateSelectionButton(): Promise<void> {
  if (!isSelectionButtonVisible()) return
  // 按钮点击的全局按下可能被钩子重放 / 延迟派发：第一次事件已隐藏按钮并显示
  // 读取弹窗，迟到事件分类时按钮不可见，会被当成外部点击关闭弹窗。必须在隐藏
  // 按钮和显示弹窗前开启很短的抑制窗口，只吞掉同一次点击的迟到按下。
  // 记录按钮点击坐标：只抑制落在按钮原位置附近的迟到 / 重放按下，
  // 用户在其它位置的真实点击仍会立即关闭弹窗。
  suppressExternalPointerDismissForButtonClick(screen.getCursorScreenPoint())
  setPendingMacOSCommandWasDown(false)
  // 点击“译”按钮同样属于划词内部流程，续期租约覆盖弹窗显隐带来的 activate。
  suppressSelectionActivationWindowGap()
  beginSelectionFocusLease()
  selectionCapture.markEntry('button')
  const interactionToken = selectionInteraction.beginButtonCapture()
  if (interactionToken === null) return
  const anchor = lastSelectionAnchor
  // 快速点击按钮时窗口快照可能仍在读取；等待任务按自身硬超时结束，随后复用
  // 已记录的窗口上下文，确保 AX 直读与复制前窗口激活使用同一目标窗口。
  await waitForSelectionWindowSnapshot(selectionWindowSnapshotTask)
  if (!selectionInteraction.isCurrent(interactionToken)) return
  selectionCapture.setWindowContext(lastSelectionWindowContext)
  latestSelectionGesture += 1
  hideSelectionButton()
  const popupWasActivated = shouldRestoreForegroundBeforeCapture(
    process.platform,
    process.platform === 'darwin' ? isPopupHoldingKeyWindow() : isPopupActivated()
  )
  try {
    const popupCloseVersion = showSelectionReadingPopup(anchor)
    // 弹窗刚从前台失活时，Windows 需要几十毫秒才把焦点交回源应用；
    // 不等待就注入复制键会打在旧焦点上，导致剪贴板哨兵不变而报取词超时。
    if (popupWasActivated) {
      await waitFor(POPUP_FOREGROUND_RESTORE_SETTLE_MS)
      if (!selectionInteraction.isCurrent(interactionToken) ||
          popupCloseVersion !== getPopupCloseVersion()) return
    }
    // macOS 的 key window 切换是异步的：showInactive() 返回时 panel 可能仍短暂
    // 持有焦点；设置页、网页阅读器等任意自有窗口也可能持有 key window。等待窗口
    // 结束后按真实 key window 归属复核一次，确保注入 Command+C 前焦点已经真正
    // 回到源应用，而不是打在自家窗口上。
    if (process.platform === 'darwin' && isOwnWindowHoldingKeyWindow()) {
      if (isPopupHoldingKeyWindow()) deactivatePopupForCapture()
      const handedBack = await handBackKeyWindowToFrontmostApp()
      if (handedBack && lastSelectionWindowContext) {
        // 入口层已经激活过源窗口；把结果写回上下文，复制兜底不得再次激活。
        lastSelectionWindowContext = {
          ...lastSelectionWindowContext,
          windowActivationSettled: true
        }
        selectionCapture.setWindowContext(lastSelectionWindowContext)
      }
      await waitFor(POPUP_FOREGROUND_RESTORE_SETTLE_MS)
      if (!selectionInteraction.isCurrent(interactionToken) ||
          popupCloseVersion !== getPopupCloseVersion()) return
    }
    // 先在很短的有界窗口内消费只读预取：已完成的缓存立即命中，尚未完成的预取最多再等
    // PREPARED_PREFETCH_WAIT_MS，避免快速点击时丢弃即将产出的原生取词结果。
    // 窗口到期仍无文本时才取消预取并走按钮专用取词，绝不无界等待 AX/UIA 直读。
    const consumption = await selectionCapture.consumePreparedBounded()
    console.log(
      `[capture] button-prefetch status=${consumption.status} waitedMs=${consumption.waitedMs}`
    )
    if (!selectionInteraction.isCurrent(interactionToken) ||
        popupCloseVersion !== getPopupCloseVersion()) return
    const result = consumption.result ?? await selectionCapture.captureFromButton(anchor)
    if (!selectionInteraction.isCurrent(interactionToken) || popupCloseVersion !== getPopupCloseVersion()) return
    selectionCapture.invalidate()
    if (result) handleSelectionCaptureResult(result, interactionToken, true)
    else hidePopup(true, 'capture-null')
  } finally {
    if (selectionInteraction.isCurrent(interactionToken) &&
        selectionInteraction.snapshot().state === 'capturing') {
      releaseSelectionInteraction(interactionToken)
    }
  }
}


/**
 * 处理取词结果，统一展示权限错误、空选区提示或启动翻译。
 * @param result 选中文字捕获结果。
 * @param interactionToken 当前取词流程 token；省略时仅处理结果而不管理交互状态。
 * @param trackMacCopyTimeout 是否追踪 macOS 按钮复制兜底的超时。
 * @param usageOrigin 可选的快捷键统计来源。
 * @returns 无返回值。
 * @author zhenghq
 */
export function handleSelectionCaptureResult(
  result: SelectionCaptureResult,
  interactionToken?: number,
  trackMacCopyTimeout = false,
  usageOrigin?: 'hotkey'
): void {
  const shouldAutoRepairHiServices = trackMacCopyTimeout && recordCaptureOutcome(result)
  if (result.error) {
    handleTranslateError(result.error, getSettings(), result.anchor)
    if (interactionToken !== undefined) releaseSelectionInteraction(interactionToken)
    return
  }
  if (!result.text) {
    const settings = getSettings()
    // macOS 不能激活本应用：失败提示自动隐藏时会把设置页提升为 key window 顶到最前。
    showPopup(
      {
        ok: false,
        error: resolveSelectionCaptureFailureMessage(
          result.reason,
          result.hasImage,
          mainI18n?.translator
        ),
        sourcePreference: settings.sourceLang,
        targetPreference: settings.targetLang,
        targetLang: settings.targetLang
      },
      2000,
      result.anchor,
      shouldActivatePopupForCaptureFailure(process.platform)
    )
    if (interactionToken !== undefined) releaseSelectionInteraction(interactionToken)
    if (shouldAutoRepairHiServices) void autoRepairMacHiServices()
    return
  }

  if (interactionToken !== undefined) {
    selectionInteraction.transition(interactionToken, 'translating')
  }
  void translateText(result.text, result.anchor, undefined, 'selection', interactionToken, undefined, usageOrigin)
}

/** 清空当前划词或截图翻译及在途请求，不关翻译窗或删历史；无参数，返回旧请求序号屏障。@author zhenghq */
export function clearSelectionTranslation(): number {
  latestSelectionGesture += 1
  invalidateSelectionFlowWithFocusCleanup()
  hideSelectionButton()
  selectionCapture.invalidate()
  if (latestTranslationOrigin === 'selection' || latestTranslationOrigin === 'ocr') {
    ++latestTranslationRequest
    translationRequestLifecycle.cancel()
  }
  lastSelectedText = ''
  lastSelectionAnchor = undefined
  if (latestTranslationOrigin === 'ocr') {
    lastOcrText = ''
    lastOcrAnchor = undefined
  }
  return latestTranslationRequest
}
