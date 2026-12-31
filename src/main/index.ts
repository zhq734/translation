import { portableRuntimeInfo } from './contexts/core/application/portableBootstrap'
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
import { registerEarlyIpc, registerStartupIpc } from './ipc/earlyIpc'
import { registerSelectionLanguagePickerIpc } from './ipc/selectionLanguagePickerIpc'
import { loadSettings, saveSettings, getSettings } from './contexts/settings/application/settings'
import { createTranslationHistoryController } from './contexts/translation/application/translationHistoryController'
import { createAppLogger, type LogEntry } from './contexts/core/infrastructure/logging'
import { createMainI18nRuntime, type MainI18nRuntime } from './contexts/core/application/i18n'
import {
  captureSelection,
  captureSelectionByNativeOnly,
  captureSelectionAfterButtonClick,
  PermissionError,
  checkAccessibilityPermission,
  hasScreenRecordingPermission,
  setPendingCopyModifierRelease,
  setPendingMacOSCommandWasDown
} from './capture'
import { captureInputWithCompatibility as captureFocusedInput, replaceInputWithCompatibility as replaceFocusedInput, configureInputCompatibility } from './contexts/capture/application/inputCompatibility'
import { recordCaptureDiagnostic, queryFrontmostApp, getCaptureDiagnosticsStore } from './contexts/capture/application/captureDiagnostics'
import {
  checkDingTalk as checkDingTalkTranslation,
  checkBilibiliIndex as checkBilibiliIndexTranslation,
  checkMicrosoft as checkMicrosoftTranslation,
  configureTranslationFetch,
  resetDingTalkTranslationRuntime,
  resetBilibiliIndexTranslationRuntime,
  resetMicrosoftTranslationRuntime,
  resetAiTranslationRuntime,
  resetDeepLxTranslationRuntime,
  legacyTranslationSettings,
  translate,
  translateStream
} from './translate'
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
} from './popup'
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
} from './contexts/selection/application/selectionButton'
import {
  resetAutoTriggerPointerState,
  startAutoTrigger,
  stopAutoTrigger,
  setTripleSpaceCallback
} from './contexts/translation/application/autoTrigger'
import { SelectionListenerController } from './contexts/selection/application/selectionListenerController'
import { createExternalInputTranslation } from './contexts/translation/application/externalInputTranslation'
import {
  ACTIVATE_DIAGNOSTIC_PREFIX,
  captureSyncStack,
  createActivateSourceRecord,
  formatActivateDiagnosticLog,
  logCandidateProbe
} from '../shared/contexts/core/application/activateDiagnostics'
import {
  decideSelectionAction,
  resolveSelectionCaptureFailureMessage,
  resolveLanguagePair,
  isSelectionGestureInsideOwnWindows,
  isPointInsideBounds,
  type ScreenBounds,
  type SelectionGesture
} from '../shared/contexts/selection/domain/selectionBehavior'
import {
  SelectionCaptureCoordinator,
  type SelectionCaptureContext,
  type SelectionCaptureResult
} from '../shared/contexts/selection/domain/selectionCaptureCoordinator'
import {
  isMacOSDiskImageExecution,
  shouldOpenSettingsOnInitialLaunch
} from './contexts/core/application/appLifecycle'
import { monitorElectronMemory } from './contexts/core/infrastructure/electronMemoryBudget'
import { collectOwnedWindowCandidates, DeferredDockWindowActivation, OwnedWindowFocusRecency, resolveOwnedWindowKind } from './contexts/platform/application/dockWindowActivation'
import {
  createMacosScreenCaptureClient,
  type MacosScreenCaptureClient
} from './contexts/capture/infrastructure/macosScreenCapture'
import { PRELOAD_PATH, isMac } from './contexts/core/application/mainConstants'
import { getAiConfiguration, getDingTalkConfiguration, startDeferredStartupServices, whenApplicationServicesReady } from './contexts/core/application/mainRuntimeAccessors'
import { deferredDockWindowActivation, exposeMainRuntimeValue, ownedWindowFocusRecency, pronunciationRequests, t } from './contexts/core/application/mainRuntimeState'
import { releaseIdleOcrSelectionWindow } from './contexts/ocr/application/ocrSelectionWindow'
import { applyAutoLaunch, configureMacOSMenuBarApplication, confirmMacOSInstalledApplicationLaunch } from './contexts/platform/application/mainAppLifecycle'
import { cleanupBeforeQuit, createTray, refreshLocalizedApplicationChrome } from './contexts/platform/application/trayService'
import { applySelectionListener } from './contexts/selection/application/accessibilityRecovery'
import { handleCopyShortcut, handlePasteShortcut, handleSelectionGesture, handleSelectionPointerDown } from './contexts/selection/application/selectionActionFlow'
import { forceLowerRaisedInteractionWindows, openSettings } from './contexts/settings/application/settingsWindow'
import { activateExistingPageOrOpenSettings, finishPopupInternalWindowTransitionBeforeFocusRestore, handlePopupCloseCancelled, handlePopupCloseEnd, handlePopupCloseStart, releaseSettingsWindowFocusLeaseAfterFrontRecheck, shouldTreatActivateAsDockLaunch, suppressSelectionActivationWindowGap, suspendSettingsWindowForExternalSelection } from './contexts/settings/application/settingsWindowLifecycle'
import { registerGlobalShortcuts } from './contexts/translation/application/globalShortcuts'
import { registerIpc } from './ipc/mainIpc'

// 按钮显示期间用只读直读做后台预取，点击按钮时只消费已经完成的有效缓存；
// 预取未完成或为空时立即取消它，并通过按钮专用管线优先发送复制快捷键。
const selectionCapture = new SelectionCaptureCoordinator(
  captureSelection,
  captureSelectionByNativeOnly,
  captureSelectionAfterButtonClick,
  {
    onDiagnostic: (input) => {
      // 惰性查询前台应用标识，取词结果不等待它；查询失败兜底为 unknown。
      void queryFrontmostApp().then(({ app }) => {
        recordCaptureDiagnostic({
          at: input.at,
          entry: input.entry ?? 'button',
          platform: input.platform,
          level: input.level,
          reason: input.reason,
          elapsedMs: input.elapsedMs,
          app,
          windowLocate: input.windowLocate,
          windowCount: input.windowCount,
          windowMatched: input.windowMatched
        })
      })
    }
  }
)
exposeMainRuntimeValue('selectionCapture', selectionCapture)


const selectionListenerController = new SelectionListenerController({
  start: (mode) => startAutoTrigger(
    mode === 'hotkey' ? undefined : handleSelectionGesture,
    mode === 'hotkey' ? undefined : handleSelectionPointerDown,
    mode === 'hotkey' ? undefined : handleCopyShortcut,
    mode === 'hotkey' ? undefined : handlePasteShortcut
  ),
  stop: () => stopAutoTrigger(),
  log: (message) => console.warn(message),
  alwaysRun: true
})
exposeMainRuntimeValue('selectionListenerController', selectionListenerController)


setTripleSpaceCallback(() => { if (getSettings().tripleSpaceTranslationEnabled) void whenApplicationServicesReady(() => externalInputTranslation.run()) })

const externalInputTranslation = createExternalInputTranslation({
  capture: captureFocusedInput,
  replace: replaceFocusedInput,
  getSettings,
  resolveLanguagePair,
  getDingTalkCredentials: () => getDingTalkConfiguration().getCredentialsSnapshot(),
  getAiApiKey: () => getAiConfiguration().getApiKey(),
  translate,
  // 原生点击早于菜单 IPC，须在胶囊显示前隐藏后台设置页；参数为锚点和语言，无返回值。@author zhenghq
  showPicker: (anchor, targetLang) => { suppressSelectionActivationWindowGap(); suspendSettingsWindowForExternalSelection(); showSelectionLanguagePicker(anchor, targetLang) },
  updatePicker: updateSelectionLanguagePicker,
  warn: (message) => console.warn(message)
})
exposeMainRuntimeValue('externalInputTranslation', externalInputTranslation)


configureInputCompatibility(() => { externalInputTranslation.dismiss(); hideSelectionButton() })

registerSelectionLanguagePickerIpc({
  isSender: isSelectionButtonWebContents,
  changeTarget: (targetLang) => { void whenApplicationServicesReady(() => externalInputTranslation.changeTarget(targetLang)) },
  changeProvider: (provider) => { void whenApplicationServicesReady(() => externalInputTranslation.changeProvider(provider)) },
  suppressActivationGap: suppressSelectionActivationWindowGap,
  suspendSettingsWindow: suspendSettingsWindowForExternalSelection,
  openMenu: openSelectionLanguageMenu,
  getSettings
})


// ---- 主进程日志层 ----
// 尽早初始化：包装 console 输出，按天滚动落盘并保留最近 1 天，供设置窗口实时查看。
// 必须放在其余模块日志输出之前，确保启动期日志也被采集。
// @author zhenghq
/** 返回本次启动的便携状态；无参数，返回不含凭证的运行时信息。@author zhenghq */
registerEarlyIpc({ portableRuntimeInfo })

const appLogger = createAppLogger({ logDir: app.getPath('logs') })
exposeMainRuntimeValue('appLogger', appLogger)


const translationHistory = createTranslationHistoryController({
  getDirectory: () => app.getPath('userData'),
  getOcrEngine: () => lastOcrEngine,
  reportWarning: (message) => appLogger.append('warn', [message], 'main')
})
exposeMainRuntimeValue('translationHistory', translationHistory)



/**
 * 向存活的设置窗口推送增量日志；窗口未打开时不做任何推送。
 * @param entries 同 tick 聚合后的日志条目。
 * @returns 无返回值。
 * @author zhenghq
 */
function pushLogEntries(entries: LogEntry[]): void {
  if (!settingsWin || settingsWin.isDestroyed()) return
  settingsWin.webContents.send('logs:entry', entries)
}


appLogger.subscribe(pushLogEntries)


const gotLock = app.requestSingleInstanceLock()

if (!gotLock) {
  app.quit()
} else {
  const initialization = app.whenReady()
    .then(() => onReady())
    .catch(handleApplicationInitializationFailure)
  app.on('second-instance', () => {
    void initialization.then((initialized) => {
      if (!initialized) return
      // 第二次启动是用户主动打开应用的显式入口。
      void openSettings({ explicitEntry: true })
    })
  })
  if (isMac) {
    // 应用失活代表用户已明确切换到其它应用。此时必须同步失效在途置前请求，
    // 并强制撤销 screen-saver 层级；只清空登记会让窗口永久置顶。
    app.on('did-resign-active', () => {
      settingsDockActivationEpoch += 1
      settingsBringToFrontEpoch += 1
      deferredDockWindowActivation.cancel()
      forceLowerRaisedInteractionWindows()
    })
    app.on('browser-window-focus', (_event, window) => {
      const kind = resolveOwnedWindowKind(window, settingsWin, webReader, documentWorkspace)
      if (kind) ownedWindowFocusRecency.touch(kind)
    })
    // macOS 通过 Finder 重新打开运行中的应用时通常只激活已有进程，不会创建第二实例。
    app.on('activate', (_event, hasVisibleWindows) => {
      // 调用栈必须在进入任何异步边界之前采集：延迟到 then/await 之后再取栈，
      // 派发者帧已经出栈，只剩事件循环帧，无法指认内部 activate 的来源。
      const activateStack = captureSyncStack()
      const activateTimestampMs = Date.now()
      void initialization.then((initialized) => {
        if (!initialized) return
        // 划词交互中的窗口激活也会触发 activate，此时不能打开设置窗口抢走选区。
        if (!shouldTreatActivateAsDockLaunch({
          stack: activateStack,
          timestampMs: activateTimestampMs,
          hasVisibleWindows
        })) return
        activateExistingPageOrOpenSettings()
      })
    })
  }
}


/**
 * 统一处理应用启动初始化异常，避免应用在无 Dock、无菜单栏入口的状态下继续驻留。
 * @param error 启动初始化过程中抛出的异常。
 * @returns 固定返回 false，表示应用未完成初始化。
 * @author zhenghq
 */
function handleApplicationInitializationFailure(error: unknown): false {
  const message = error instanceof Error ? error.message : String(error)
  console.error('[main] 应用初始化失败:', error)
  dialog.showErrorBox(
    t('app.startupFailed.title'),
    t('app.startupFailed.message', { message })
  )
  app.quit()
  return false
}


/**
 * 初始化主进程窗口、全局监听、托盘和 IPC。
 * @returns 初始化完成时返回 true；用户选择退出磁盘镜像实例时返回 false。
 * @author zhenghq
 */
async function onReady(): Promise<boolean> {
  if (!(await confirmMacOSInstalledApplicationLaunch())) {
    app.quit()
    return false
  }

  loadSettings()
  macosScreenCapture = process.platform === 'darwin'
    ? createMacosScreenCaptureClient({
        resourcesPath: process.resourcesPath,
        cwd: process.cwd()
      })
    : null
  mainI18n = createMainI18nRuntime({
    getUiLocale: () => getSettings().uiLocale,
    localeSources: {
      preferredSystemLanguages: app.getPreferredSystemLanguages(),
      systemLocale: app.getSystemLocale(),
      appLocale: app.getLocale(),
      env: process.env
    },
    onLocaleChanged: () => refreshLocalizedApplicationChrome()
  })
  registerStartupIpc({ getLocale: () => mainI18n?.locale })
  const openSettingsOnInitialLaunch = shouldOpenSettingsOnInitialLaunch(process.platform)
  await configureMacOSMenuBarApplication(
    getSettings().showDockIcon,
    openSettingsOnInitialLaunch
  )
  applyAutoLaunch(getSettings().autoLaunch)
  createTray()
  configurePopup({
    preloadPath: PRELOAD_PATH,
    onWindowShown: suppressSelectionActivationWindowGap,
    onPopupHidden: () => pronunciationRequests.cancelAll(),
    onPopupCloseStart: handlePopupCloseStart,
    onPopupCloseEndBeforeHideRestore: finishPopupInternalWindowTransitionBeforeFocusRestore,
    onFrontRecheckComplete: releaseSettingsWindowFocusLeaseAfterFrontRecheck,
    onPopupCloseEnd: handlePopupCloseEnd,
    onPopupCloseCancelled: handlePopupCloseCancelled
  })
  configureSelectionButton(PRELOAD_PATH, suppressSelectionActivationWindowGap)
  registerGlobalShortcuts(getSettings())
  applySelectionListener()
  registerIpc()
  stopElectronMemoryMonitor = monitorElectronMemory(() => app.getAppMetrics(), releaseIdleOcrSelectionWindow)
  // 应用启动是明确的用户入口：设置页必须主动放到最前，不能被其它应用遮挡。
  // 该置前只通过统一窗口级入口影响设置窗口自身，不会拉起翻译弹窗等其它窗口。
  if (openSettingsOnInitialLaunch) await openSettings({ bringToFront: true, source: 'initial-launch' })
  startDeferredStartupServices()
  return true
}


app.on('before-quit', cleanupBeforeQuit)

// 托盘服务不依赖隐藏窗口保活；显式退出仍由菜单或系统触发。
app.on('window-all-closed', () => undefined)
