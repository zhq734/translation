/**
 * 主进程辅助功能权限恢复与监听控制。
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
import { execFile, spawn } from 'node:child_process'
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
import {
  recordCaptureOutcome,
  resetCopyTimeoutTracker
} from '../../capture/application/copyTimeoutTracker'
import { isMac } from '../../core/application/mainConstants'
import { ACCESSIBILITY_AUTHORIZATION_RECOVERY_POLL_INTERVAL_MS, ACCESSIBILITY_AUTHORIZATION_RECOVERY_TIMEOUT_MS, t } from '../../core/application/mainRuntimeState'
import type { AccessibilityAuthorizationRecovery } from '../../core/application/mainRuntimeState'
import { lowerSettingsPanelRaiseLevel, openSettingsFromPopup } from '../../settings/application/settingsWindow'
import { invalidateSelectionFlowWithFocusCleanup, releaseSelectionFocusLeaseIfIdle, suppressSelectionActivationWindowGap } from '../../settings/application/settingsWindowLifecycle'



/**
 * 根据触发方式启停全局划词监听；仅快捷键模式不需要监听鼠标拖拽。
 * @returns 无返回值。
 * @author zhenghq
 */
export function applySelectionListener(): void {
  const triggerMode = getSettings().triggerMode
  latestSelectionGesture += 1
  lowerSettingsPanelRaiseLevel()
  invalidateSelectionFlowWithFocusCleanup()
  selectionCapture.invalidate()
  hideSelectionButton()
  releaseSelectionFocusLeaseIfIdle()
  selectionListenerController.setMode(getSettings().triggerMode)
  if (triggerMode === 'hotkey') {
    cancelAccessibilityAuthorizationRecovery()
  } else {
    void beginAccessibilityAuthorizationRecovery()
  }
  if (triggerMode !== 'hotkey' && !selectionListenerController.isRunning()) {
    console.warn('[autoTrigger] 划词监听未能启动，划词与双击将不可用，快捷键仍可使用')
  }
}


/**
 * 停止并清理辅助功能授权完成恢复流程。
 * @returns 无返回值。
 * @author zhenghq
 */
export function cancelAccessibilityAuthorizationRecovery(): void {
  const recovery = accessibilityAuthorizationRecovery
  if (!recovery) return
  accessibilityAuthorizationRecovery = null
  if (recovery.timer) clearTimeout(recovery.timer)
}


/**
 * 在 macOS 全局划词监听需要辅助功能权限时登记授权完成恢复流程。
 *
 * uIOhook 启动时会触发系统授权框，但授权完成后应用可能只收到一次 activate；
 * 该 activate 会被通用的已可见窗口防闪现逻辑拦截。这里独立观察权限变化，
 * 授权完成后主动重建监听并把设置页恢复到前台。
 * @returns 完成首次权限检查并安排轮询后的 Promise。
 * @author zhenghq
 */
export async function beginAccessibilityAuthorizationRecovery(): Promise<void> {
  if (!isMac) return
  if (getSettings().triggerMode === 'hotkey') {
    cancelAccessibilityAuthorizationRecovery()
    return
  }
  if (accessibilityAuthorizationRecovery) return

  const recovery: AccessibilityAuthorizationRecovery = {
    startedAt: Date.now(),
    timer: null,
    checking: false
  }
  // 在权限检查前先登记，避免连续 applySelectionListener() 调用创建多个恢复轮询。
  accessibilityAuthorizationRecovery = recovery
  let trusted = false
  try {
    trusted = await checkAccessibilityPermission(false)
  } catch (error) {
    console.warn(
      '[accessibility] 检查辅助功能授权状态失败:',
      error instanceof Error ? error.message : error
    )
    cancelAccessibilityAuthorizationRecovery()
    return
  }
  if (accessibilityAuthorizationRecovery !== recovery) return
  if (trusted || getSettings().triggerMode === 'hotkey') {
    cancelAccessibilityAuthorizationRecovery()
    return
  }
  console.log('[accessibility] 等待用户完成辅助功能授权，完成后将自动恢复设置页')
  void pollAccessibilityAuthorizationRecovery(recovery)
}


/**
 * 轮询辅助功能授权状态，并在授权完成后恢复监听与设置页。
 * @param recovery 本轮恢复状态；只处理仍为当前单例的轮询。
 * @returns 本轮权限检查及后续定时安排完成后的 Promise。
 * @author zhenghq
 */
export async function pollAccessibilityAuthorizationRecovery(
  recovery: AccessibilityAuthorizationRecovery
): Promise<void> {
  if (accessibilityAuthorizationRecovery !== recovery || recovery.checking) return
  if (Date.now() - recovery.startedAt >= ACCESSIBILITY_AUTHORIZATION_RECOVERY_TIMEOUT_MS) {
    console.warn('[accessibility] 等待辅助功能授权超时，停止自动恢复')
    cancelAccessibilityAuthorizationRecovery()
    return
  }

  recovery.checking = true
  let trusted = false
  try {
    trusted = await checkAccessibilityPermission(false)
  } catch (error) {
    console.warn(
      '[accessibility] 检查辅助功能授权状态失败:',
      error instanceof Error ? error.message : error
    )
  } finally {
    recovery.checking = false
  }
  if (accessibilityAuthorizationRecovery !== recovery) return
  if (trusted) {
    completeAccessibilityAuthorizationRecovery()
    return
  }
  if (Date.now() - recovery.startedAt >= ACCESSIBILITY_AUTHORIZATION_RECOVERY_TIMEOUT_MS) {
    console.warn('[accessibility] 等待辅助功能授权超时，停止自动恢复')
    cancelAccessibilityAuthorizationRecovery()
    return
  }
  recovery.timer = setTimeout(() => {
    recovery.timer = null
    void pollAccessibilityAuthorizationRecovery(recovery)
  }, ACCESSIBILITY_AUTHORIZATION_RECOVERY_POLL_INTERVAL_MS)
}


/**
 * 在辅助功能授权完成后重建全局监听，并通过显式入口恢复设置页焦点。
 * @returns 无返回值。
 * @author zhenghq
 */
export function completeAccessibilityAuthorizationRecovery(): void {
  cancelAccessibilityAuthorizationRecovery()
  console.log('[accessibility] 检测到辅助功能授权完成，恢复划词监听与设置页')
  selectionListenerController.restart()
  openSettingsFromPopup()
}


/**
 * 检查自动翻译模式所需的辅助功能权限，并在未授权时提示用户。
 * @returns 检查流程完成后的 Promise。
 * @author zhenghq
 */
export async function warnIfNoAccessibility(): Promise<void> {
  if (getSettings().triggerMode !== 'auto') return
  const ok = await checkAccessibilityPermission()
  if (!ok) {
    void beginAccessibilityAuthorizationRecovery()
    const settings = getSettings()
    showPopup(
      {
        ok: false,
        error: t('error.accessibilityPermissionAuto'),
        sourcePreference: settings.sourceLang,
        targetPreference: settings.targetLang,
        targetLang: settings.targetLang
      },
      10000
    )
    openAccessibilitySettings()
  }
}


/**
 * 打开 macOS 辅助功能授权页面。
 * @returns 无返回值。
 * @author zhenghq
 */
export function openAccessibilitySettings(): void {
  void shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility')
}


/**
 * 重启 macOS hiservices 系统服务，修复模拟按键注入失效。
 * hiservices 半故障时所有第三方应用的 CGEvent/System Events 注入都会到不了前台，
 * 表现为划词取词反复超时；杀掉该服务后系统会自动重启并恢复注入。
 * @returns 修复命令执行完成的 Promise。
 * @author zhenghq
 */
export function restartMacHiServices(): Promise<{ ok: true } | { ok: false; error: string }> {
  return new Promise((resolve) => {
    execFile('pkill', ['-9', '-f', 'com.apple.hiservices-xpcservice'], (error) => {
      // pkill 返回 1 表示未找到进程，此时仍重建应用侧监听，避免控制器保留失效状态。
      if (error && error.code !== 1) {
        resolve({ ok: false, error: error.message })
        return
      }
      setTimeout(() => {
        selectionListenerController.restart()
        resolve({ ok: true })
      }, 500)
    })
  })
}


/**
 * 执行一次 macOS hiservices 自动修复。
 *
 * 该路径完全静默：不显示原生对话框，也不调用应用级前台交还，避免修复动作
 * 本身把设置页或其它自有窗口提升到前台。执行期间只记录日志。
 * @returns 修复流程完成后的 Promise。
 * @author zhenghq
 */
export async function autoRepairMacHiServices(): Promise<void> {
  if (hiServicesRepairRunning || process.platform !== 'darwin') return
  hiServicesRepairRunning = true
  resetCopyTimeoutTracker()
  try {
    console.warn('[main] 检测到取词超时，自动重启 macOS hiservices 服务')
    const repairResult = await restartMacHiServices()
    if (repairResult.ok) {
      console.log('[main] macOS hiservices 自动修复完成')
    } else {
      console.error('[main] macOS hiservices 自动修复失败:', repairResult.error)
    }
  } finally {
    resetCopyTimeoutTracker()
    // 重启监听与系统服务重建可能派发迟到的内部 activate；修复结束前续期一次，
    // 避免该 activate 在 hiServicesRepairRunning 复位后被误判为 Dock 点击。
    suppressSelectionActivationWindowGap()
    hiServicesRepairRunning = false
  }
}


/**
 * 从托盘菜单手动执行一次 hiservices 修复。
 * @returns 修复流程完成后的 Promise。
 * @author zhenghq
 */
export async function repairMacHiServicesManually(): Promise<void> {
  await autoRepairMacHiServices()
}
