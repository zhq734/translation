/**
 * 主进程启动后 Dock 与自启动生命周期。
 * @author zhenghq
 */
import { portableRuntimeInfo } from '../../core/application/portableBootstrap'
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
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { basename, dirname, isAbsolute, join } from 'node:path'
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
  ACTIVATE_DIAGNOSTIC_PREFIX,
  captureSyncStack,
  createActivateSourceRecord,
  formatActivateDiagnosticLog,
  logCandidateProbe
} from '../../../../shared/contexts/core/application/activateDiagnostics'
import {
  isMacOSDiskImageExecution,
  shouldOpenSettingsOnInitialLaunch
} from '../../core/application/appLifecycle'
import {
  captureWindowsOcrPngPreferGdi,
  captureWindowsOcrPreviewPreferGdi,
  warmUpWindowsGdiCapture,
  type WindowsPixelCapture,
  type WindowsPreviewCapture
} from '../../capture/infrastructure/windowsGdiCapture'
import {
  captureWindowsRegionAsPng,
  prewarmWindowsCaptureHelper,
  type WindowsScreenCaptureDeps
} from '../../capture/infrastructure/windowsScreenCapture'
import { isWindows7CompatibilityRuntime } from '../infrastructure/platformCompatibility'
import { resolveMacOSDockPresentation, type MacOSDockPresentation } from './dockVisibility'
import {
  buildLinuxAutostartEntry,
  buildLoginItemSettings,
  resolveAutoLaunchStrategy,
  resolveLinuxAutostartEntryPath
} from './autoLaunch'
import { APP_ID, isMac } from '../../core/application/mainConstants'
import { SCREENSHOT_PREWARM_DELAY_MS, selectionInteraction, t } from '../../core/application/mainRuntimeState'
import { buildWindowsScreenCaptureDeps } from '../../ocr/application/ocrPreviewCapture'
import { isSelectionWindowRaiseGuardActive, isSettingsWindowVisibleForProbe } from '../../settings/application/settingsWindowLifecycle'



/**
 * 加载 macOS Dock 使用的自定义应用图标，避免应用从菜单栏形态恢复时回退为 Electron 默认图标。
 * @returns 已加载的应用图标。
 * @author zhenghq
 */
export function loadMacOSDockIcon(): NativeImage {
  const iconPath = app.isPackaged
    ? join(process.resourcesPath, 'icon.png')
    : join(app.getAppPath(), 'build', 'icon.png')
  const icon = nativeImage.createFromPath(iconPath)
  if (icon.isEmpty()) {
    throw new Error(t('error.dockIconLoadFailed', { message: iconPath }))
  }
  return icon
}


/**
 * 根据用户设置和常规窗口状态成对切换 macOS 激活策略与 Dock 图标可见性。
 * regular 策略必须显示 Dock，accessory 策略必须隐藏 Dock；用户开启功能且任一常规窗口存在时显示图标。
 * 设置窗口关闭但网页翻译窗口仍打开时必须保持当前激活策略，避免重排窗口层级把翻译页压到最下层。
 * @param showDockIcon 用户保存的 Dock 图标设置。
 * @returns 无返回值。
 * @author zhenghq
 */
export async function applyMacOSDockVisibility(showDockIcon: boolean): Promise<void> {
  if (!isMac) return
  dockIconEnabled = showDockIcon
  // 划词保护期内必须完全推迟 Dock 呈现切换：setActivationPolicy()/dock.hide()
  // 会重排窗口层级，dock.show() 会激活整个应用，均可能把设置页顶到前台应用之上。
  if (isSelectionWindowRaiseGuardActive()) {
    scheduleMacOSDockVisibilityAfterSelectionGuard()
    return
  }
  // 应用已失活时整个呈现切换都必须原子跳过：setActivationPolicy()、dock.hide()
  // 与 dock.show() 都会让 macOS 重排本应用全部窗口，仅拦 dock.show() 仍会把
  // 后台设置页闪到用户正在使用的应用之前。这里也不能登记 applied 状态，后续
  // 托盘、菜单或 Dock 等显式入口重新刷新时仍需完成真正的呈现切换。
  if (!isMacAppActiveByEvents()) {
    logCandidateProbe('dock-presentation-skipped-inactive', isSettingsWindowVisibleForProbe())
    return
  }
  const presentation = resolveMacOSDockPresentation({
    showDockIcon,
    settingsOpen: Boolean(settingsWin && !settingsWin.isDestroyed()),
    webReaderOpen: webReaderWindowOpen,
    documentWorkspaceOpen
  })
  // 呈现方式没有变化时必须直接返回：关闭网页翻译等场景会重复刷新 Dock 状态，
  // 重复切换激活策略会再次重排窗口层级，可能把设置页顶到前台应用之上。
  if (
    appliedMacOSDockPresentation?.policy === presentation.policy &&
    appliedMacOSDockPresentation.dockVisible === presentation.dockVisible
  ) {
    return
  }
  app.setActivationPolicy(presentation.policy)
  if (presentation.dockVisible) {
    try {
      app.dock?.setIcon(loadMacOSDockIcon())
      // app.dock.show() 会把整个应用激活到最前，连带把设置页与阅读器顶到
      // 划词应用之上。划词保护期内必须延后这次激活，等保护期结束再补执行。
      if (isSelectionWindowRaiseGuardActive()) {
        scheduleMacOSDockShowAfterSelectionGuard()
      } else {
        // 调用前后各打一条：用于区分“进入本次刷新前应用已被激活”与
        // “dock.show() 本身激活应用”，打点不改变 await 顺序。
        logCandidateProbe('dock-show-sync-before', isSettingsWindowVisibleForProbe())
        await app.dock?.show()
        logCandidateProbe('dock-show-sync-after', isSettingsWindowVisibleForProbe())
      }
    } catch (error) {
      console.error('[main] 恢复 macOS Dock 图标失败:', error)
    }
    appliedMacOSDockPresentation = presentation
    return
  }
  await app.dock?.hide()
  appliedMacOSDockPresentation = presentation
}


/**
 * 根据设置同步系统开机自启动状态。
 * 安装版 macOS/Windows 写入系统登录项，Linux 写入桌面入口；便携及开发模式跳过，绝不删除安装版登录项。
 * @param enabled 是否开启开机自启动。
 * @returns 无返回值。
 * @author zhenghq
 */
export function applyAutoLaunch(enabled: boolean): void {
  const strategy = resolveAutoLaunchStrategy({
    platform: process.platform,
    packaged: app.isPackaged,
    portable: portableRuntimeInfo.enabled
  })
  if (strategy === 'skipped' || strategy === 'unsupported') {
    console.log(`[autoLaunch] 当前环境不写入自启动配置: ${strategy}`)
    return
  }
  try {
    if (strategy === 'login-item') {
      app.setLoginItemSettings(
        buildLoginItemSettings({
          platform: process.platform,
          enabled,
          execPath: process.execPath
        })
      )
      return
    }
    const entryPath = resolveLinuxAutostartEntryPath(homedir(), APP_ID)
    if (!enabled) {
      rmSync(entryPath, { force: true })
      return
    }
    mkdirSync(dirname(entryPath), { recursive: true })
    writeFileSync(
      entryPath,
      buildLinuxAutostartEntry({ appName: app.getName(), execPath: process.execPath }),
      { mode: 0o644 }
    )
  } catch (error) {
    console.error('[autoLaunch] 同步开机自启动失败:', (error as Error).message)
  }
}


/**
 * 根据当前设置和常规窗口状态刷新 macOS Dock 图标。
 * @returns 无返回值。
 * @author zhenghq
 */
export async function refreshMacOSDockVisibility(): Promise<void> {
  await applyMacOSDockVisibility(dockIconEnabled)
}


/**
 * 在划词置前保护期结束后补执行被延后的 macOS Dock 显示。
 *
 * `app.dock.show()` 会激活整个应用，是划词期间窗口被顶到最前的直接来源之一。
 * 保护期内只能先把 Dock 呈现登记为已应用，等用户划词交互结束再真正显示，
 * 避免内部刷新把整个应用拉到前台。
 * @returns 无返回值。
 * @author zhenghq
 */
export function scheduleMacOSDockShowAfterSelectionGuard(): void {
  if (!isMac) return
  if (pendingMacOSDockShowTimer) clearTimeout(pendingMacOSDockShowTimer)
  const delayMs = Math.max(0, selectionActivationSuppressUntil - Date.now()) + 20
  pendingMacOSDockShowTimer = setTimeout(() => {
    pendingMacOSDockShowTimer = null
    // 保护期被新的划词动作续期、或划词交互仍在进行时继续等待：
    // 连续快速划词会在两次交互之间出现短暂空闲，只在保护期计时会过早重放并激活应用。
    if (
      isSelectionWindowRaiseGuardActive() ||
      selectionInteraction.snapshot().state !== 'idle'
    ) {
      scheduleMacOSDockShowAfterSelectionGuard()
      return
    }
    // 保护期结束不等于用户仍在操作本应用。用户若已切到 IntelliJ/Chrome，
    // 延迟重放 dock.show() 仍会激活本应用并把后台设置页闪到最前；此时放弃
    // 自动重放，后续显式入口会重新应用 Dock 呈现。
    if (!isMacAppActiveByEvents()) {
      logCandidateProbe('dock-show-delayed-skipped-inactive', isSettingsWindowVisibleForProbe())
      return
    }
    logCandidateProbe('dock-show-delayed', isSettingsWindowVisibleForProbe())
    const showPromise = app.dock?.show()
    if (showPromise) {
      void showPromise.catch((error: unknown) => {
        console.error('[main] 划词结束后恢复 macOS Dock 图标失败:', error)
      })
    }
  }, delayMs)
}


/**
 * 在划词置前保护期结束后重新应用一次 macOS Dock 呈现。
 *
 * 保护期内 Dock 策略切换与窗口保留都会改变 z-order；这里只登记“稍后重放”，
 * 不在划词过程中做任何激活、显示或置前动作。重放时会重新解析当前窗口状态，
 * 因此期间设置页/阅读器的开关变化也不会丢失。
 * @returns 无返回值。
 * @author zhenghq
 */
export function scheduleMacOSDockVisibilityAfterSelectionGuard(): void {
  if (!isMac) return
  if (pendingMacOSDockVisibilityTimer) clearTimeout(pendingMacOSDockVisibilityTimer)
  const delayMs = Math.max(0, selectionActivationSuppressUntil - Date.now()) + 20
  pendingMacOSDockVisibilityTimer = setTimeout(() => {
    pendingMacOSDockVisibilityTimer = null
    if (
      isSelectionWindowRaiseGuardActive() ||
      selectionInteraction.snapshot().state !== 'idle'
    ) {
      scheduleMacOSDockVisibilityAfterSelectionGuard()
      return
    }
    void refreshMacOSDockVisibility().catch((error: unknown) => {
      console.error('[main] 划词结束后刷新 macOS Dock 呈现失败:', error)
    })
  }, delayMs)
}


/**
 * 将 macOS 应用配置为菜单栏应用，并按用户设置控制 Dock 栏图标。
 * 首次启动即将打开设置页且用户开启 Dock 图标时，延后到设置窗口创建后再切换，避免先隐藏再恢复导致窗口失焦或关闭。
 * @param showDockIcon 是否显示 Dock 栏图标。
 * @param settingsWillOpen 是否即将打开首次设置窗口。
 * @returns 无返回值。
 * @author zhenghq
 */
export async function configureMacOSMenuBarApplication(
  showDockIcon: boolean,
  settingsWillOpen: boolean
): Promise<void> {
  if (!isMac) return
  dockIconEnabled = showDockIcon
  // npm run dev 直接运行 Electron.app，系统默认展示 electron.icns。这里必须在
  // 任何窗口创建和 Dock 可见性刷新之前主动覆盖，否则启动首屏会短暂显示框架图标。
  app.dock?.setIcon(loadMacOSDockIcon())
  if (!showDockIcon || !settingsWillOpen) await applyMacOSDockVisibility(showDockIcon)
  Menu.setApplicationMenu(null)
}


/**
 * 提示从 macOS 磁盘镜像启动的用户先完成应用安装。
 * @returns 用户明确选择继续运行时返回 true，选择退出或非磁盘镜像启动时返回相应结果。
 * @author zhenghq
 */
export async function confirmMacOSInstalledApplicationLaunch(): Promise<boolean> {
  if (!isMacOSDiskImageExecution(process.platform, process.execPath)) return true

  const result = await dialog.showMessageBox({
    type: 'warning',
    title: t('dialog.installFromDiskImage.title'),
    message: t('dialog.installFromDiskImage.message'),
    detail: t('dialog.installFromDiskImage.detail'),
    buttons: [t('dialog.installFromDiskImage.exit'), t('dialog.installFromDiskImage.continue')],
    defaultId: 0,
    cancelId: 0,
    noLink: true
  })
  return result.response === 1
}


/**
 * 空闲时仅预热 Windows 原生 GDI 与回退 helper，不创建隐藏截图窗口。
 * @returns 无返回值。
 * @author zhenghq
 */
export function prewarmScreenshotRuntime(): void {
  if (process.platform !== 'win32' || isWindows7CompatibilityRuntime()) return
  setTimeout(() => {
    try {
      const warmed = warmUpWindowsGdiCapture(process.platform)
      if (warmed) console.log('[ocr] GDI 采集预热完成')
    } catch (error) {
      console.log('[ocr] GDI 采集预热失败', error instanceof Error ? error.message : error)
    }
    // 慢回退路径的 helper exe 也要提前编译：缺失时首次回退采集会在截图热路径上
    // 现场调用 csc，额外增加 1~3 秒。这里只编译并落盘，失败静默，真实采集仍会按需重试。
    void prewarmWindowsCaptureHelper(buildWindowsScreenCaptureDeps()).then((ready) => {
      if (ready) console.log('[ocr] helper exe 预热完成')
    })
  }, SCREENSHOT_PREWARM_DELAY_MS)
}
