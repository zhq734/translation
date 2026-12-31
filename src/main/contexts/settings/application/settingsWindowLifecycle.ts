/**
 * 设置窗口焦点与弹窗关闭生命周期。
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
  ACTIVATE_DIAGNOSTIC_PREFIX,
  captureSyncStack,
  createActivateSourceRecord,
  formatActivateDiagnosticLog,
  logCandidateProbe
} from '../../../../shared/contexts/core/application/activateDiagnostics'
import {
  canTreatActivateAsDockLaunch,
  classifySelectionPointerDown,
  SelectionInteractionController,
  type DockActivationContext,
  type PointerDownResult
} from '../../../../shared/contexts/selection/domain/selectionInteraction'
import { shouldCompleteSettingsBringToFront } from './settingsBringToFrontGate'
import {
  handleOcrSelectionWindowClosed,
  handleOcrSelectionWindowHide,
  yieldToEventLoop
} from '../../ocr/application/ocrSelectionWindowEvents'
import { collectOwnedWindowCandidates, DeferredDockWindowActivation, OwnedWindowFocusRecency, resolveOwnedWindowKind } from '../../platform/application/dockWindowActivation'
import {
  forceRestoreSettingsWindowFocus,
  suspendSettingsWindowFocusForPopupHide
} from './settingsWindowPopupHideGuard'
import { SELECTION_ACTIVATION_SUPPRESS_MS, isMac } from '../../core/application/mainConstants'
import type { ActivateSourceProbe } from '../../core/application/mainConstants'
import { deferredDockWindowActivation, ownedWindowFocusRecency, selectionInteraction, translationRequestLifecycle } from '../../core/application/mainRuntimeState'
import { isOcrSelectionVisible } from '../../ocr/application/ocrSelectionWindow'
import { lowerSettingsPanelRaiseLevel, openSettings, showOwnWindowForInteraction } from './settingsWindow'



/**
 * 规范化 Renderer 传入的音标请求 ID，避免异常长值或非字符串进入主进程注册表。
 * @param value 未信任请求 ID。
 * @returns 合法请求 ID；非法时返回空字符串。
 * @author zhenghq
 */
/**
 * 采集设置窗口当前的可见性布尔值，供 activate 来源诊断打点使用。
 * @returns 设置窗口存在、未销毁且可见时返回 true，否则返回 false。
 * @author zhenghq
 */
export function isSettingsWindowVisibleForProbe(): boolean {
  return Boolean(settingsWin && !settingsWin.isDestroyed() && settingsWin.isVisible())
}


/**
 * 判断本次 activate 事件是否为用户真正的 Dock 激活操作。
 * macOS 的 activate 会在应用内任意窗口被激活时触发，包括划词过程中显示的
 * “译”按钮与翻译弹窗。若不加区分就打开设置窗口，会在用户划词时突然抢走
 * 前台应用焦点，导致原生选区失效、随后取词失败。
 * @param probe activate 回调在进入异步边界前采集的同步指纹。
 * @returns 应立即恢复窗口时返回 true；内部激活或请求已延后时返回 false。
 * @author zhenghq
 */
export function shouldTreatActivateAsDockLaunch(probe: ActivateSourceProbe): boolean {
  /** 读取当前交互与保护期；无参数，返回不含旧事件可见标记的快照。@author zhenghq */
  const readContext = (): DockActivationContext => ({
    interactionState: selectionInteraction.snapshot().state,
    selectionButtonVisible: isSelectionButtonVisible(),
    popupVisible: isPopupVisible(),
    hiServicesRepairRunning,
    ocrVisible: isOcrSelectionVisible(),
    listenerPausedForOcr: selectionListenerController.isPausedForOcr(),
    selectionActivationSuppressUntil
  })
  const decision = canTreatActivateAsDockLaunch({ ...readContext(), hasVisibleWindows: probe.hasVisibleWindows })
  // 来源取证必须先于判定日志输出：同步栈已经由调用方在事件回调入口采集，
  // 这里只做校验与序列化；任何诊断异常都不得中断 activate 原有流程。
  try {
    const diagnostic = createActivateSourceRecord({
      timestampMs: probe.timestampMs,
      decision: decision.allowed ? 'allow' : 'ignore',
      reason: decision.allowed ? undefined : decision.reason ?? 'unknown',
      stack: probe.stack,
      event: { hasVisibleWindows: probe.hasVisibleWindows }
    })
    if (diagnostic.ok) {
      console.log(formatActivateDiagnosticLog(diagnostic.record))
    } else {
      console.log(`${ACTIVATE_DIAGNOSTIC_PREFIX} dropped: ${diagnostic.error}`)
    }
  } catch (error) {
    console.log(
      '[activate-diagnostics] output failed:',
      error instanceof Error ? error.message : String(error)
    )
  }
  if (decision.allowed) {
    // 放行路径也要留痕：只有记录判定依据，才能事后区分真实 Dock 启动
    // 与收尾窗口期漏网的内部 activate。
    console.log('[main] activate 按 Dock 启动处理:', JSON.stringify(decision.checks ?? {}))
  } else {
    console.log(`[main] 忽略内部 activate: ${decision.reason ?? 'unknown'}`)
  }
  return decision.allowed && !deferredDockWindowActivation.defer(probe.hasVisibleWindows, {
    readContext, readEpoch: () => settingsBringToFrontEpoch, readToken: () => selectionInteraction.snapshot().token,
    isAppActive: isMacAppActiveByEvents, hasFocusedWindow: () => Boolean(BrowserWindow.getFocusedWindow()?.isVisible()),
    activate: activateExistingPageOrOpenSettings
  })
}


/**
 * 续期划词内部动作的 activate 抑制。
 *
 * 只应在确实由划词流程引发的内部窗口显隐/焦点变化前后调用。每次调用只把
 * 截止时间向后顺延一个短窗口，不会把用户紧接着点击 Dock 的真实激活永久拦截。
 * @returns 无返回值。
 * @author zhenghq
 */
export function suppressSelectionActivationWindowGap(): void {
  selectionActivationSuppressUntil = Date.now() + SELECTION_ACTIVATION_SUPPRESS_MS
  // 划词内部动作开始即宣告“当前用户交互属于划词”：任何仍在等待 await 收尾的
  // 设置页显式置前都必须立即失效，不能在用户已经开始划词后再把窗口顶到最前。
  settingsBringToFrontEpoch += 1
}


/**
 * 处理翻译弹窗关闭生命周期的内部窗口收尾。
 *
 * 关闭开始与真实隐藏完成时都必须续期划词 activate 抑制，并立即回收设置页
 * 临时提升的层级，防止异步前台交还期间或隐藏后的迟到 activate 把设置页置前。
 * @returns 无返回值。
 * @author zhenghq
 */
export function handlePopupInternalWindowTransition(): void {
  suppressSelectionActivationWindowGap()
  lowerSettingsPanelRaiseLevel()
}


/**
 * 外部划词开始时暂时隐藏后台设置页，消除 macOS 重新选中它的竞态源。
 *
 * 只在 macOS 且设置页可见、未聚焦、未最小化时执行。正在使用的设置页不能被
 * 划词流程隐藏；该函数的调用方已通过 isSelectionGestureInsideOwnWindows()
 * 排除了自有窗口内手势，这里再做窗口状态复核，防止事件时序误伤。
 * @returns 无返回值。
 * @author zhenghq
 */
export function suspendSettingsWindowForExternalSelection(): void {
  if (!isMac || !settingsWin || settingsWin.isDestroyed()) return
  if (!settingsWin.isVisible() || settingsWin.isFocused() || settingsWin.isMinimized()) return
  // 先登记再隐藏：hide 事件会同步清理焦点租约，若顺序相反，事件回调可能看不到
  // “本轮隐藏是划词触发的”这一语义。显式入口会统一解除该标记。
  settingsWindowHiddenForSelection = true
  // 隐藏本身就是一次新的前台意图：必须同步递增代际，使已经越过 await 的启动
  // 首开或 Dock 激活收尾立即失效，不能等到后续 suppressSelectionActivationWindowGap()。
  settingsBringToFrontEpoch += 1
  settingsWin.hide()
  logCandidateProbe('settings-hidden-for-selection', false)
}


/**
 * 解除外部划词对设置页的临时隐藏，并清理残留的后台保护状态。
 *
 * 只由 openSettings() 等显式用户入口调用。窗口实例保留，后续复用路径会正常
 * show()/moveTop()/focus()；不能在这里提前 show()，否则 Dock/托盘入口的异步
 * 建窗流程可能再次产生后台窗口闪现。
 * @returns 无返回值。
 * @author zhenghq
 */
export function resumeSettingsWindowAfterExternalSelection(): void {
  if (!settingsWindowHiddenForSelection) return
  settingsWindowHiddenForSelection = false
  // 恢复意图必须取得新的置前代际，避免划词前尚未完成的旧异步置前在窗口重新
  // 显示后迟到执行。真正的可聚焦性恢复仍由 bringSettingsWindowToFrontSafely()
  // 在确认显式入口有效后完成。
  settingsBringToFrontEpoch += 1
  logCandidateProbe('settings-resume-explicit-entry', isSettingsWindowVisibleForProbe())
}


/**
 * 在设置页失焦时立即撤销其 key window 候选资格。
 *
 * 划词开始时应用通常已经失活，此时再申请焦点保护会因安全门禁直接跳过；
 * 必须趁设置页刚失焦、应用仍处于激活状态时完成撤销，避免后续按钮或弹窗
 * 显隐触发 macOS 重新选择后台设置页。该租约长期持有，仅由用户显式打开设置页
 * 或设置页真实 pointerdown 恢复，隐藏和销毁只释放引用。
 * @returns 无返回值。
 * @author zhenghq
 */
export function suspendSettingsWindowFocusAfterSettingsBlur(): void {
  if (restoreSettingsWindowFocusAfterSettingsBlur) return
  const lease = suspendSettingsWindowFocusForPopupHide(
    process.platform,
    settingsWin,
    {
      appActive: isMacAppActiveByEvents(),
      source: 'window-blur',
      onDiagnostic: logSettingsFocusSuspendDiagnostic
    }
  )
  // 安全门禁跳过时返回的是空操作，不能把它当作长期租约缓存，否则设置页之后
  // 真正进入后台时不会再次尝试撤销候选资格。
  if (!lease.acquired) return
  restoreSettingsWindowFocusAfterSettingsBlur = lease
}


/**
 * 记录设置页焦点保护是否实际写入系统窗口能力。
 * @param event 本次挂起的来源、应用激活状态与实际执行结果。
 * @returns 无返回值。
 * @author zhenghq
 */
export function logSettingsFocusSuspendDiagnostic(event: {
  source: 'popup-hide' | 'selection' | 'window-blur'
  appActive: boolean
  applied: boolean
  reason: string
}): void {
  console.log(
    `[main] settings-focus-suspend source=${event.source} appActive=${event.appActive} applied=${event.applied} reason=${event.reason}`
  )
}


/**
 * 释放设置页后台焦点租约引用，但不在后台恢复其可聚焦性。
 * @returns 无返回值。
 * @author zhenghq
 */
export function releaseSettingsWindowFocusAfterSettingsBlur(): void {
  const restore = restoreSettingsWindowFocusAfterSettingsBlur
  restoreSettingsWindowFocusAfterSettingsBlur = null
  restore?.()
}


/**
 * 取得覆盖完整划词生命周期的设置页焦点租约。
 *
 * 连续划词、按钮预取和结果弹窗会交错执行，重复调用必须复用同一份租约，
 * 不能先恢复再挂起，否则 macOS 会在两次调用之间重新选择设置页为 key window。
 * @returns 无返回值。
 * @author zhenghq
 */
export function beginSelectionFocusLease(): void {
  if (restoreSelectionFocusLease) return
  // 启动时设置页可能只以 show({focus:false}) 上屏，从未获得焦点，因此也不会
  // 派发 blur。首次划词时必须为这种后台窗口补一次保护。即使 blur 长期租约已经
  // 存在，也要取得划词生命周期引用：隐藏设置页会释放长期引用，而划词可能仍在
  // 进行，必须继续持有同一共享租约，避免窗口重新获得 key window 候选资格。
  const lease = suspendSettingsWindowFocusForPopupHide(
    process.platform,
    settingsWin,
    {
      appActive: isMacAppActiveByEvents(),
      source: 'selection',
      onDiagnostic: logSettingsFocusSuspendDiagnostic
    }
  )
  // 设置页可能恰好仍在聚焦或尚不可见；这类空操作不能占住本轮划词租约槽位，
  // 否则后续按钮点击等入口不会重试，后台设置页仍可能被 macOS 重新选中。
  if (!lease.acquired) return
  restoreSelectionFocusLease = lease
}


/**
 * 释放当前划词生命周期持有的设置页焦点租约。
 * @returns 无返回值。
 * @author zhenghq
 */
export function releaseSelectionFocusLease(): void {
  const restore = restoreSelectionFocusLease
  restoreSelectionFocusLease = null
  restore?.()
}


/**
 * 仅在划词交互、选区按钮和翻译弹窗均已收尾时释放划词焦点租约。
 *
 * 弹窗关闭回调可能晚于下一轮划词开始；若此时无条件恢复设置页，macOS 会立即
 * 把它提升到用户正在划词的应用之前。因此必须同时校验所有可见交互状态。
 * @returns 无返回值。
 * @author zhenghq
 */
export function releaseSelectionFocusLeaseIfIdle(): void {
  if (
    selectionInteraction.snapshot().state !== 'idle' ||
    isPopupVisible() ||
    isSelectionButtonVisible()
  ) {
    return
  }
  releaseSelectionFocusLease()
}


/** 关闭开始同步取消翻译、回收临时层级并保护设置页焦点，不能等待异步 handBack。 @param token 关闭轮次。 @returns 无返回值。 @author zhenghq */
export function handlePopupCloseStart(token: number): void {
  translationRequestLifecycle.cancel()
  handlePopupInternalWindowTransition()
  suspendSettingsWindowFocusForPopupClose(token)
}

/**
 * 为一次弹窗关闭取得设置页焦点保护租约。
 * @param token 弹窗关闭轮次。
 * @returns 无返回值。
 * @author zhenghq
 */
export function suspendSettingsWindowFocusForPopupClose(token: number): void {
  const lease = suspendSettingsWindowFocusForPopupHide(
    process.platform,
    settingsWin,
    { appActive: isMacAppActiveByEvents() }
  )
  // 通用弹窗关闭在应用失活时会被安全门禁跳过。空操作仍必须放入本轮 token 槽，
  // 让关闭流程能够正常清理；但它不能冒充底层保护引用，避免后续释放时误操作。
  restoreSettingsWindowFocusAfterPopupHide = lease.acquired ? lease : null
  restoreSettingsWindowFocusAfterPopupFrontRecheck = {
    token,
    restore: lease
  }
}


/**
 * 在弹窗真实隐藏后、前台复核前完成不涉及设置页焦点的通用收尾。
 * @returns 无返回值。
 * @author zhenghq
 */
export function finishPopupInternalWindowTransitionBeforeFocusRestore(token: number): void {
  if (restoreSettingsWindowFocusAfterPopupFrontRecheck?.token !== token) return
  restoreSettingsWindowFocusAfterPopupHide = null
  handlePopupInternalWindowTransition()
}


/**
 * 弹窗隐藏后的前台复核完成时释放设置页焦点保护租约。
 *
 * 复核可能因源应用已在前台而直接结束，也可能在再次恢复时异常；无论走哪条
 * 分支，都必须释放关闭开始时取得的焦点保护租约，避免设置页永久不可聚焦。
 * @param token 本次关闭的弹窗生命周期 token。
 * @param restored 复核触发的再次交还是否确认成功；无需再次交还时为 true。
 * @returns 无返回值。
 * @author zhenghq
 */
export function releaseSettingsWindowFocusLeaseAfterFrontRecheck(token: number, restored: boolean): void {
  const slot = restoreSettingsWindowFocusAfterPopupFrontRecheck
  if (!slot || slot.token !== token) return
  slot.restore()
  if (restoreSettingsWindowFocusAfterPopupFrontRecheck === slot) {
    restoreSettingsWindowFocusAfterPopupFrontRecheck = null
  }
  if (!restored) {
    console.log('[main] 弹窗关闭后复核交还未确认，已释放设置页焦点保护')
  }
  releaseSelectionFocusLeaseIfIdle()
}


/**
 * 在翻译弹窗真实隐藏后释放设置页焦点保护租约。
 * @param token 本次关闭的弹窗生命周期 token。
 * @returns 无返回值。
 * @author zhenghq
 */
export function releaseSettingsWindowFocusAfterPopupHide(token: number): void {
  const slot = restoreSettingsWindowFocusAfterPopupFrontRecheck
  if (!slot || slot.token !== token) return
  restoreSettingsWindowFocusAfterPopupHide?.()
  slot.restore()
  restoreSettingsWindowFocusAfterPopupHide = null
  if (restoreSettingsWindowFocusAfterPopupFrontRecheck === slot) {
    restoreSettingsWindowFocusAfterPopupFrontRecheck = null
  }
  releaseSelectionFocusLeaseIfIdle()
}


/**
 * 处理翻译弹窗真实隐藏完成。
 *
 * 先释放设置页焦点保护租约，再续期内部 activate 抑制并回收层级，覆盖 hide() 后
 * 可能迟到的系统激活事件。
 * @param token 本次关闭的弹窗生命周期 token。
 * @returns 无返回值。
 * @author zhenghq
 */
export function handlePopupCloseEnd(token: number): void {
  releaseSettingsWindowFocusAfterPopupHide(token)
  handlePopupInternalWindowTransition()
}


/**
 * 处理上一轮弹窗关闭被新一轮显示取消。
 *
 * 旧轮次不能再执行异步隐藏或影响当前轮次，但它已经取得的设置页焦点租约仍须
 * 释放，否则窗口会永久不可聚焦。释放时必须校验 token，不能误伤新轮次。
 * @param token 被新显示取消的旧关闭轮次。
 * @returns 无返回值。
 * @author zhenghq
 */
export function handlePopupCloseCancelled(token: number): void {
  const slot = restoreSettingsWindowFocusAfterPopupFrontRecheck
  if (slot?.token === token) {
    // 新显示取消旧关闭时，旧轮次已经取得的焦点租约必须真正释放，否则设置页
    // 会永久失去 key window 候选资格。释放只结束引用，不会在后台恢复可聚焦性。
    restoreSettingsWindowFocusAfterPopupHide?.()
    slot.restore()
    restoreSettingsWindowFocusAfterPopupHide = null
    if (restoreSettingsWindowFocusAfterPopupFrontRecheck === slot) {
      restoreSettingsWindowFocusAfterPopupFrontRecheck = null
    }
  }
  // 关闭轮次 token 不能直接决定划词生命周期租约的归属：上一轮关闭可能在新一轮
  // 划词已经开始后才被取消。共享租约只能在交互、按钮和弹窗全部空闲时释放。
  releaseSelectionFocusLeaseIfIdle()
}


/**
 * 判断当前是否处于划词置前保护期。
 *
 * 划词手势结束到按钮/弹窗状态生效之间存在短暂空档，activate 判定可能呈现
 * “全空闲”而被误判为 Dock 点击；同时 Dock 策略刷新与设置页延迟置前都可能
 * 在这个窗口期把整个应用激活到最前。保护期复用 activate 抑制租约，保证这些
 * 内部动作被推迟而不是当作显式用户入口执行。
 * @returns 保护期仍然有效时返回 true。
 * @author zhenghq
 */
export function isSelectionWindowRaiseGuardActive(): boolean {
  return selectionActivationSuppressUntil > Date.now()
}


/**
 * 判断一次设置页显式置前是否仍然有效。
 *
 * 显式入口在新建窗口、等待首帧和刷新 Dock 期间会经过多个异步边界。用户可能
 * 已切换应用并开始新一轮划词；此时旧的置前意图必须失效，不能再恢复设置页
 * 可聚焦性或调用 show()/moveTop()/focus()，否则 macOS 会把后台设置页提到最前。
 * @param bringToFrontEpoch 本次显式置前开始时的代际。
 * @param explicitPopupSource 是否来自翻译弹窗内真实点击。
 * @param initialLaunchSource 是否来自应用启动后的首次设置页打开。
 * @param dockActivationEpoch 本次 Dock 请求的激活代际；非 Dock 来源时缺省。
 * @param traySource 是否来自 macOS 菜单栏的明确点击。
 * @returns 仍可安全执行显式置前时返回 true。
 * @author zhenghq
 */
export function canCompleteSettingsBringToFront(
  bringToFrontEpoch: number,
  explicitPopupSource: boolean,
  initialLaunchSource = false,
  dockActivationEpoch?: number,
  traySource = false
): boolean {
  // 统一门禁集中处理划词隐藏、启动首开、Dock 激活事件延迟以及真正失活等条件，
  // 避免不同异步出口各自维护一套略有差异的判断而产生首次点击被吞的问题。
  return shouldCompleteSettingsBringToFront({
    settingsWindowHiddenForSelection,
    explicitPopupSource,
    initialLaunchSource,
    traySource,
    selectionGuardActive: isSelectionWindowRaiseGuardActive(),
    selectionInteractionIdle: selectionInteraction.snapshot().state === 'idle',
    // Windows/Linux 不派发 macOS 的应用激活事件，不能把初始 false 当成失活；
    // 只有 macOS 才需要该信号作为异步置前的最终门禁。
    appActive: isMac ? isMacAppActiveByEvents() : true,
    bringToFrontEpoch,
    currentBringToFrontEpoch: settingsBringToFrontEpoch,
    dockActivationEpoch,
    currentDockActivationEpoch: settingsDockActivationEpoch
  })
}


/**
 * 仅在置前意图仍有效时恢复设置页可聚焦性并执行窗口级置前。
 *
 * 恢复 setFocusable(true) 本身会触发 macOS 重新选择 key window，因此不能放在
 * openSettings() 等异步流程入口提前执行。只有目标窗口确实准备显示或置前时才
 * 调用本函数；若划词已经抢占前台或置前代际已失效，则保持后台设置页不可聚焦。
 * @param win 待置前的设置窗口。
 * @param options.focus 是否让窗口取得键盘焦点。
 * @param options.restore 是否先恢复最小化窗口。
 * @param options.moveTop 是否调整窗口 z-order。
 * @param options.raiseLevel 是否临时提升窗口层级。
 * @param options.bringToFrontEpoch 本次置前开始时的代际。
 * @param options.explicitPopupSource 是否为弹窗内真实点击。
 * @param options.initialLaunchSource 是否为应用启动后的首次设置页打开。
 * @param options.dockActivationEpoch 本次 Dock 请求的激活代际。
 * @param options.traySource 是否为 macOS 菜单栏显式打开设置。
 * @returns 实际执行置前时返回 true；意图已失效时返回 false。
 * @author zhenghq
 */
export function bringSettingsWindowToFrontSafely(
  win: BrowserWindow,
  options: {
    focus?: boolean
    restore?: boolean
    moveTop?: boolean
    raiseLevel?: boolean
    bringToFrontEpoch: number
    explicitPopupSource: boolean
    initialLaunchSource?: boolean
    dockActivationEpoch?: number
    traySource?: boolean
  }
): boolean {
  if (
    win.isDestroyed() ||
    !canCompleteSettingsBringToFront(
      options.bringToFrontEpoch,
      options.explicitPopupSource,
      options.initialLaunchSource,
      options.dockActivationEpoch,
      options.traySource
    )
  ) {
    return false
  }
  // 恢复可聚焦性只能发生在真正准备置前的同步分支内，避免后台等待期间由
  // macOS 自动选中设置页。弹窗内点击同样必须先恢复，窗口才能接收键盘输入。
  forceRestoreSettingsWindowFocus(process.platform, win)
  releaseSettingsWindowFocusAfterSettingsBlur()
  releaseSelectionFocusLease()
  // 菜单栏点击用 show() 激活普通窗口，不设短保护期内无法及时回收的置顶层级。
  showOwnWindowForInteraction(win, {
    ...options,
    showVisible: options.traySource,
    raiseLevel: !options.traySource && options.raiseLevel
  })
  return true
}


/**
 * 释放当前交互 token。
 * @param token 需要释放的交互 token。
 * @returns 无返回值。
 * @author zhenghq
 */
export function releaseSelectionInteraction(token: number): void {
  const released = selectionInteraction.release(token)
  // 翻译结果通常在划词手势 1~3 秒后才上屏，最初的短抑制窗口早已过期。
  // 释放交互 token 后系统可能派发一次迟到 activate，必须在收尾处再次续期，
  // 否则它会被误判为 Dock 点击并把已打开的设置页拉到最前。
  if (released) {
    suppressSelectionActivationWindowGap()
    // 弹窗仍可见时，后续关闭流程还要经历 hide() 与前台复核，划词租约必须继续
    // 覆盖这段时间；等弹窗真正隐藏且按钮也已消失后，关闭回调再统一释放。
    if (!isPopupVisible()) {
      releaseSelectionFocusLease()
    }
  }
}


/**
 * 使当前普通选区流程失效并返回新 token。
 * @returns 交互流程被失效时返回新的 token；OCR 独占期间返回 null。
 * @author zhenghq
 */
export function invalidateSelectionFlowWithFocusCleanup(): number | null {
  const invalidatedToken = selectionInteraction.invalidateSelectionFlow()
  return invalidatedToken
}


/**
 * 恢复 Dock 激活时应显示的已有窗口，并只聚焦最近使用的一个。
 * 调用方已经通过 shouldTreatActivateAsDockLaunch() 排除内部窗口激活；
 * 能走到这里的是用户点击 Dock 图标，属于显式入口。
 * @returns 无返回值。
 * @author zhenghq
 */
export function activateExistingPageOrOpenSettings(): void {
  logCandidateProbe('settings-activate-entry', isSettingsWindowVisibleForProbe())
  if (isSelectionWindowRaiseGuardActive()) return
  const ownedWindows = collectOwnedWindowCandidates(settingsWin, webReader?.getWindow() ?? null, documentWorkspace?.getWindow() ?? null)
  // 先锁定目标：恢复窗口会派发焦点并覆盖选择结果。
  const target = ownedWindowFocusRecency.resolveMostRecent(ownedWindows)?.window
  resumeSettingsWindowAfterExternalSelection()
  documentWorkspace?.restoreAfterExternalSelection(process.platform)
  for (const { window: win } of ownedWindows) {
    if (win && !win.isDestroyed() && (!win.isVisible() || win.isMinimized())) {
      showOwnWindowForInteraction(win, { focus: false, moveTop: false, raiseLevel: false })
    }
  }
  // 设置页目标须走 openSettings 的 Dock 安全置前链路，避免绕过焦点租约与代际门禁。
  if (target && target !== settingsWin) {
    showOwnWindowForInteraction(target)
    return
  }
  const dockActivationEpoch = ++settingsDockActivationEpoch
  void openSettings({
    bringToFront: true,
    explicitEntry: true,
    source: 'dock',
    dockActivationEpoch
  })
    .then(async () => {
      const target = settingsWin
      if (!target || target.isDestroyed() || !target.isVisible()) return
      await yieldToEventLoop()
      if (settingsWin !== target || target.isDestroyed() || !target.isVisible()) return
      if (dockActivationEpoch !== settingsDockActivationEpoch) return
      if (isSelectionWindowRaiseGuardActive()) return
      bringSettingsWindowToFrontSafely(target, {
        raiseLevel: false,
        bringToFrontEpoch: settingsBringToFrontEpoch,
        explicitPopupSource: false,
        dockActivationEpoch
      })
    })
    .catch((error: unknown) => {
      console.error('[settings] Dock 激活打开设置窗口失败:', error)
    })
}
