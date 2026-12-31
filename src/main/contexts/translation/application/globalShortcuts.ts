/**
 * 主进程全局快捷键与热键处理。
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
import { basename, dirname, isAbsolute, join } from 'node:path'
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
} from '../../selection/application/selectionButton'
import {
  collectShortcutRegistrationStates,
  findShortcutConflict,
  type GlobalShortcutId,
  type GlobalShortcutRegistrationState
} from '../../platform/application/globalShortcutRegistry'
import {
  resolveHotkeyCaptureDelay,
  resolveHotkeyModifiers,
  shouldReleaseHotkeyModifiersBeforeCopy
} from '../../../../shared/contexts/settings/domain/hotkeyCaptureTiming'
import type {
  BilibiliIndexCheckStatus,
  DingTalkCheckStatus,
  DingTalkConfigPatch,
  MicrosoftCheckStatus,
  AiConfigPatch,
  AiCheckStatus,
  AiModelListResult,
  DeepLxConfigPatch,
  Settings,
  DeepLxStatus,
  MacOSQuarantineResult,
  OcrEnginePreference,
  UpdateStatus,
  ManualTranslateRequest,
  TranslationOrigin,
  TranslationProviderId,
  TranslatePayload,
  TranslateDeltaPayload,
  DocumentFileSelectionResult,
  DeepgramConfigPatch,
  DashScopeConfigPatch,
  OpenAIRealtimeConfigPatch,
  GeminiLiveConfigPatch,
  WhisperConfigPatch
} from '../../../../shared/types'
import { broadcast } from '../../../ipc/mainIpc'
import { getRealtimeSubtitleController, whenApplicationServicesReady } from '../../core/application/mainRuntimeAccessors'
import { applicationServicesGate, selectionInteraction, t } from '../../core/application/mainRuntimeState'
import { openOcrSelection } from '../../ocr/application/ocrSelectionSession'
import { queueSelectionTranslation, showSelectionReadingPopup } from '../../selection/application/selectionActionFlow'
import { openDocumentWorkspaceFromShortcut, openWebReaderFromShortcut } from '../../settings/application/settingsWindow'
import { beginSelectionFocusLease, invalidateSelectionFlowWithFocusCleanup, suspendSettingsWindowForExternalSelection } from '../../settings/application/settingsWindowLifecycle'
import { openManualTranslation } from './translationFlow'



/**
 * 加载渲染页面，开发模式使用 Vite 服务，生产模式使用构建文件。
 * @param win 目标窗口。
 * @param html HTML 文件名。
 * @returns 无返回值。
 * @author zhenghq
 */
export function loadRendererHtml(win: BrowserWindow, html: string): void {
  if (process.env['ELECTRON_RENDERER_URL']) {
    void win.loadURL(`${process.env['ELECTRON_RENDERER_URL']}/${html}`)
  } else {
    void win.loadFile(join(__dirname, `../renderer/${html}`))
  }
}


/**
 * 注册全局翻译与 OCR 快捷键。
 * @param settings 当前设置。
 * @returns 无返回值。
 * @author zhenghq
 */
export function registerGlobalShortcuts(settings: Settings): void {
  shortcutRegistrationStates = collectShortcutRegistrationStates(settings, {
    unregisterAll: () => globalShortcut.unregisterAll(),
    register: (accelerator) => globalShortcut.register(accelerator, () => onGlobalShortcut(accelerator))
  })
  broadcast('shortcuts:registration-changed', shortcutRegistrationStates)
}


/**
 * 分发全局快捷键动作。
 * @param accelerator Electron 快捷键描述。
 * @returns 无返回值。
 * @author zhenghq
 */
export function onGlobalShortcut(accelerator: string): void {
  if (!applicationServicesGate.isReady()) {
    void whenApplicationServicesReady(() => onGlobalShortcut(accelerator)).catch((error: unknown) => {
      appLogger.append('warn', [
        `[startup] shortcut action dropped: ${error instanceof Error ? error.message : String(error)}`
      ], 'main')
    })
    return
  }
  const settings = getSettings()
  if (accelerator === settings.hotkey) {
    onHotkey()
  } else if (accelerator === settings.ocrHotkey) {
    onOcrHotkey()
  } else if (accelerator === settings.ocrQuickHotkey) {
    onOcrQuickHotkey()
  } else if (accelerator === settings.manualTranslationHotkey) {
    void openManualTranslation()
  } else if (accelerator === settings.webReaderHotkey) {
    openWebReaderFromShortcut()
  } else if (accelerator === settings.documentTranslationHotkey) {
    openDocumentWorkspaceFromShortcut()
  } else if (accelerator === settings.realtimeSubtitleHotkey) {
    toggleRealtimeSubtitleFromShortcut()
  }
}


/**
 * 通过全局快捷键切换实时字幕，并在后台服务未就绪时等待后重放。
 * @returns 无返回值。
 * @author zhenghq
 */
export function toggleRealtimeSubtitleFromShortcut(): void {
  if (!applicationServicesGate.isReady()) {
    void whenApplicationServicesReady(() => toggleRealtimeSubtitleFromShortcut()).catch((error: unknown) => {
      appLogger.append('warn', [
        `[startup] subtitle shortcut dropped: ${error instanceof Error ? error.message : String(error)}`
      ], 'main')
    })
    return
  }
  const controller = getRealtimeSubtitleController()
  if (controller) {
    try {
      controller.toggle()
    } catch (error) {
      console.error('[subtitle] 快捷键切换失败:', error instanceof Error ? error.message : error)
    }
    return
  }
  dialog.showErrorBox(
    t('settings.realtimeSubtitle.title'),
    t('settings.realtimeSubtitle.error.unsupportedPlatform')
  )
}


/**
 * 响应全局快捷键并翻译当前选中文字。
 * @returns 无返回值。
 * @author zhenghq
 */
export function onHotkey(): void {
  // 快捷键取词和拖拽/双击一样可能发生在设置页已切到后台之后。若不先隐藏
  // 设置页，后续读取弹窗显隐和复制前交还 key window 仍可能让系统重选它。
  suspendSettingsWindowForExternalSelection()
  documentWorkspace?.suspendForExternalSelection(process.platform)
  latestSelectionGesture += 1
  selectionCapture.markEntry('hotkey')
  beginSelectionFocusLease()
  invalidateSelectionFlowWithFocusCleanup()
  const interactionToken = selectionInteraction.beginTranslation()
  hideSelectionButton()
  // 快捷键取词与按钮取词一样：结果弹窗会以 show() 激活本应用，隐藏时必须把
  // 前台交还给用户触发快捷键时正在使用的应用。记录必须早于显示读取弹窗，
  // 否则弹窗已激活本应用，快照只能读到自身而失去精确交还目标。
  lastSelectionWindowContext = undefined
  selectionCapture.setWindowContext(undefined)
  const interactionSnapshot = selectionInteraction.snapshot()
  const windowSnapshotGestureId = latestSelectionGesture
  const windowSnapshotTask = rememberFrontmostWindowAtPoint(screen.getCursorScreenPoint())
  selectionWindowSnapshotTask = windowSnapshotTask
  selectionWindowSnapshotGestureId = windowSnapshotGestureId
  void windowSnapshotTask.then((recorded) => {
    if (windowSnapshotGestureId !== latestSelectionGesture) return
    const current = selectionInteraction.snapshot()
    if (!recorded ||
        current.state !== interactionSnapshot.state ||
        current.token !== interactionSnapshot.token) return
    lastSelectionWindowContext = {
      bundleId: recorded.snapshot.bundleId,
      pid: recorded.snapshot.pid,
      windowNumber: recorded.snapshot.windowNumber,
      bounds: recorded.snapshot.bounds,
      titleFingerprint: recorded.snapshot.titleFingerprint,
      windowLocate: recorded.snapshot.windowLocate,
      // 入口层若已执行精确交还，复制链路不得再次激活同一窗口。
      windowActivationSettled: false
    }
    selectionCapture.setWindowContext(lastSelectionWindowContext)
  })
  const popupCloseVersion = showSelectionReadingPopup()
  const captureDelay = resolveHotkeyCaptureDelay(process.platform)
  const hotkeyModifiers = resolveHotkeyModifiers(getSettings().hotkey, process.platform)
  if (process.platform === 'darwin') {
    setPendingMacOSCommandWasDown(hotkeyModifiers.includes('meta'))
  }
  // Windows 的全局快捷键在按键按下阶段回调，用户此时仍按住 Alt、Control 等修饰键，
  // 注入的复制快捷键会与这些残留修饰键叠加成其他组合而不触发复制，导致取词超时。
  // 先登记这些修饰键，模拟复制前会显式释放左右两侧按键。
  if (shouldReleaseHotkeyModifiersBeforeCopy(process.platform)) {
    setPendingCopyModifierRelease(hotkeyModifiers)
  }
  // 快捷键在 macOS 上无修饰键释放等待；若窗口枚举尚未完成就开始取词，
  // AX helper 会拿不到窗口编号。只等待有硬超时的窗口快照任务，不阻塞弹窗显示。
  if (captureDelay === 0 && process.platform === 'darwin') {
    void windowSnapshotTask.then(() => {
      if (!selectionInteraction.isCurrent(interactionToken)) return
      if (popupCloseVersion !== getPopupCloseVersion()) return
      selectionCapture.setWindowContext(lastSelectionWindowContext)
      void queueSelectionTranslation(undefined, interactionToken, false, popupCloseVersion, 'hotkey')
    })
    return
  }
  if (captureDelay > 0) {
    // Windows 先非激活显示读取弹窗，再等待快捷键修饰键释放并直接发送 Ctrl+C 取词。
    setTimeout(
      () => {
        // 等待修饰键释放期间，用户可能复制/粘贴、切换触发模式或开始新一轮划词。
        // 旧定时器必须先确认本次交互仍持有所有权，再启动取词；否则会绕过
        // queueSelectionTranslation() 的延迟 token 校验，干扰新的取词流程。
        if (!selectionInteraction.isCurrent(interactionToken)) return
        void queueSelectionTranslation(undefined, interactionToken, true, popupCloseVersion, 'hotkey')
      },
      captureDelay
    )
    return
  }
  void queueSelectionTranslation(undefined, interactionToken, false, popupCloseVersion, 'hotkey')
}


/**
 * 响应全局 OCR 快捷键并打开截图框选窗口。
 * @returns 无返回值。
 * @author zhenghq
 */
export function onOcrHotkey(): void {
  latestSelectionGesture += 1
  hideSelectionButton()
  requestOcrSelection(false)
}


/**
 * 响应快捷 OCR 快捷键并打开自动翻译框选窗口。
 * @returns 无返回值。
 * @author zhenghq
 */
export function onOcrQuickHotkey(): void {
  latestSelectionGesture += 1
  hideSelectionButton()
  requestOcrSelection(true)
}


/**
 * 记录本次 OCR 框选模式并打开覆盖窗口。
 * @param autoTranslate 是否在首次有效框选松开后自动识别并翻译。
 * @returns 无返回值。
 * @author zhenghq
 */
export function requestOcrSelection(autoTranslate: boolean): void {
  nextOcrSelectionAutoTranslate = autoTranslate
  void openOcrSelection()
}
