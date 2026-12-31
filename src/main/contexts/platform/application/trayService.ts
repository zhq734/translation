/**
 * 主进程托盘与退出清理。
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
import { LANGUAGES } from '../../../../shared/contexts/core/domain/langs'
import {
  getDocumentPlatformCapability,
  getDocumentPlatformUnsupportedMessageKey
} from '../../../../shared/contexts/document/domain/documentPlatformCapability'
import { applySettingsPatch } from '../../../ipc/mainIpc'
import { isMac } from '../../core/application/mainConstants'
import { getRealtimeSubtitleCapability, getWebReader, runWhenDeferredServicesReady } from '../../core/application/mainRuntimeAccessors'
import { applicationServicesGate, deferredDockWindowActivation, selectionInteraction, t } from '../../core/application/mainRuntimeState'
import { resetDocumentWorkspaceSession } from '../../document/application/documentMainService'
import { translateClipboardImage } from '../../ocr/application/ocrTranslationFlow'
import { cancelAccessibilityAuthorizationRecovery, repairMacHiServicesManually } from '../../selection/application/accessibilityRecovery'
import { openDocumentWorkspaceFromPopup, openSettings } from '../../settings/application/settingsWindow'
import { requestOcrSelection, toggleRealtimeSubtitleFromShortcut } from '../../translation/application/globalShortcuts'
import { openManualTranslation } from '../../translation/application/translationFlow'



// ---- 托盘 ----

/**
 * 停止划词翻译后台服务并退出应用。
 * @returns 无返回值。
 * @author zhenghq
 */
export function stopApplicationService(): void {
  app.quit()
}


/**
 * 加载适配当前操作系统的翻译主题托盘图标。
 * @returns 已加载的托盘图标。
 * @author zhenghq
 */
export function loadTrayIcon(): NativeImage {
  const filename = isMac ? 'trayTemplate.png' : 'tray.png'
  const icon = nativeImage.createFromPath(join(app.getAppPath(), 'build', filename))
  if (icon.isEmpty()) {
    throw new Error(t('error.trayIconLoadFailed', { message: filename }))
  }
  if (isMac) icon.setTemplateImage(true)
  return icon
}


/**
 * 响应托盘显式点击，打开设置页并按需展示快捷动作指南。
 * @param showGuide 是否在设置页面加载完成后打开指南。
 * @returns 设置窗口打开流程及指南消息登记完成后的 Promise。
 * @author zhenghq
 */
export async function openSettingsFromTray(showGuide = false): Promise<void> {
  try {
    const win = await openSettings({ source: 'tray', explicitEntry: true })
    if (!showGuide || win.isDestroyed() || !win.isVisible() || win.isMinimized()) return
    const contents = win.webContents
    /** 向本次打开且仍可用的窗口发送指南消息；无参数和返回值。@author zhenghq */
    const openGuide = (): void => {
      if (win.isDestroyed() || !win.isVisible() || win.isMinimized()) return
      contents.send('shortcut-guide:open')
    }
    // 首帧就绪不代表渲染器已注册指南监听，冷启动时需等主框架加载完成。
    if (contents.isLoadingMainFrame()) contents.once('did-finish-load', openGuide)
    else openGuide()
  } catch (error) {
    console.error('[settings] 从托盘打开设置窗口失败:', error)
  }
}


/**
 * 创建仅显示模板图标的菜单栏状态项，减少 macOS 菜单栏占用宽度。
 * 左键单击或双击图标时直接打开设置主页面，右键仍弹出托盘菜单。
 * @returns 无返回值。
 * @author zhenghq
 */
export function createTray(): void {
  tray = new Tray(loadTrayIcon())
  tray.setToolTip(t('app.name'))
  if (isMac) {
    // macOS 上 setContextMenu 会让左键点击也弹出菜单，因此改为右键事件时动态弹出
    tray.on('right-click', () => tray?.popUpContextMenu(buildTrayMenu()))
  } else {
    tray?.setContextMenu(buildTrayMenu())
  }
  tray.on('click', () => void openSettingsFromTray())
  tray.on('double-click', () => void openSettingsFromTray())
}


/**
 * 构建包含触发方式开关、自动中英互译和手动语言选项的托盘菜单。
 * @returns Electron 托盘菜单。
 * @author zhenghq
 */
export function buildTrayMenu(): Menu {
  if (!applicationServicesGate.isReady()) {
    runWhenDeferredServicesReady(refreshTrayMenu)
  }
  const settings = getSettings()
  const t = mainI18n?.translator ?? {
    t: (key: string) => key
  }

  const targetOptions = [{ code: 'auto', label: t.t('menu.autoBilingual') }, ...LANGUAGES]
  const targetSubmenu = targetOptions.map((language) => ({
    label: language.label,
    type: 'radio' as const,
    checked: settings.targetLang.toLowerCase() === language.code.toLowerCase(),
    click: () => void applySettingsPatch({ targetLang: language.code })
  }))

  const sourceOptions = [{ code: 'auto', label: t.t('settings.sourceLang.auto') }, ...LANGUAGES]
  const sourceSubmenu = sourceOptions.map((language) => ({
    label: language.label,
    type: 'radio' as const,
    checked: settings.sourceLang.toLowerCase() === language.code.toLowerCase(),
    click: () => void applySettingsPatch({ sourceLang: language.code })
  }))

  return Menu.buildFromTemplate([
    { label: `${t.t('app.name')}   ${settings.hotkey}`, enabled: false },
    { type: 'separator' },
    { label: t.t('menu.manualTranslation'), click: () => void openManualTranslation() },
    { label: t.t('menu.openWebTranslation'), enabled: settings.webTranslationEnabled, click: () => {
      void getWebReader().open().catch((error: unknown) => {
        const message = error instanceof Error ? error.message : t.t('error.openWebReader')
        dialog.showErrorBox(t.t('error.webTranslation'), message)
      })
    } },
    {
      label: t.t('menu.openDocumentTranslation'),
      enabled: getDocumentPlatformCapability().supported && settings.documentTranslationEnabled,
      click: () => openDocumentWorkspaceFromPopup()
    },
    {
      label: t.t('menu.screenshotOcr'),
      enabled: true,
      click: () => requestOcrSelection(false)
    },
    {
      label: t.t('menu.quickScreenshotOcr'),
      enabled: true,
      click: () => requestOcrSelection(true)
    },
    {
      label: t.t('settings.realtimeSubtitle.title'),
      enabled: getRealtimeSubtitleCapability().supported,
      click: () => toggleRealtimeSubtitleFromShortcut()
    },
    {
      label: t.t('settings.realtimeSubtitle.pause'),
      enabled: getRealtimeSubtitleCapability().supported &&
        (realtimeSubtitleController?.snapshot().state === 'running' || realtimeSubtitleController?.snapshot().state === 'starting'),
      click: () => realtimeSubtitleController?.pause()
    },
    {
      label: t.t('settings.realtimeSubtitle.resume'),
      enabled: getRealtimeSubtitleCapability().supported && realtimeSubtitleController?.snapshot().state === 'paused',
      click: () => realtimeSubtitleController?.resume()
    },
    {
      label: t.t('settings.realtimeSubtitle.stop'),
      enabled: getRealtimeSubtitleCapability().supported && realtimeSubtitleController?.snapshot().state !== 'idle',
      click: () => realtimeSubtitleController?.stop()
    },
    {
      label: t.t('menu.clipboardImageOcr'),
      enabled: true,
      click: () => void translateClipboardImage()
    },
    { type: 'separator' },
    {
      label: t.t('menu.showSelectionButton'),
      type: 'checkbox',
      checked: settings.triggerMode === 'button',
      click: (menuItem) =>
        void applySettingsPatch({ triggerMode: menuItem.checked ? 'button' : 'hotkey' })
    },
    ...(isMac ? [{
      label: t.t('menu.repairMacSelectionService'),
      click: () => void repairMacHiServicesManually()
    }] : []),
    { type: 'separator' },
    { label: t.t('menu.targetLanguage'), submenu: targetSubmenu },
    { label: t.t('menu.sourceLanguage'), submenu: sourceSubmenu },
    { type: 'separator' },
    { label: t.t('menu.shortcutGuide'), click: () => void openSettingsFromTray(true) },
    { label: t.t('menu.settings'), click: () => void openSettingsFromTray() },
    { label: t.t('menu.quit'), click: () => stopApplicationService() }
  ])
}


/**
 * 在界面语言变化后同步主进程菜单、托盘和已打开窗口标题。
 * @returns 无返回值。
 * @author zhenghq
 */
export function refreshLocalizedApplicationChrome(): void {
  const title = t('app.name')
  tray?.setToolTip(title)
  refreshTrayMenu()
  const settingsTitle = t('settings.windowTitle')
  if (settingsWin && !settingsWin.isDestroyed()) settingsWin.setTitle(settingsTitle)
  if (documentWorkspace) documentWorkspace.setTitle(t('document.windowTitle'))
}


/**
 * 刷新非 macOS 平台预挂的托盘菜单；macOS 的菜单在右键时动态构建，无需刷新。
 * @returns 无返回值。
 * @author zhenghq
 */
export function refreshTrayMenu(): void {
  if (!isMac) tray?.setContextMenu(buildTrayMenu())
}


/**
 * 应用退出前停止全局监听、注销快捷键并移除托盘图标。
 * @returns 无返回值。
 * @author zhenghq
 */
export function cleanupBeforeQuit(): void {
  deferredDockWindowActivation.cancel()
  stopElectronMemoryMonitor?.()
  if (ocrSelectionIdleTimer) clearTimeout(ocrSelectionIdleTimer)
  cancelAccessibilityAuthorizationRecovery()
  realtimeSubtitleController?.dispose()
  realtimeSubtitleController = null
  subtitleWindow?.dispose()
  subtitleWindow = null
  resetDocumentWorkspaceSession()
  documentWorkspace?.dispose()
  documentWorkspace = null
  screenshotPinManager?.dispose()
  screenshotPinManager = null
  webReader?.dispose()
  webReader = null
  selectionInteraction.invalidate()
  selectionListenerController.stop()
  macosScreenCapture?.dispose()
  macosScreenCapture = null
  globalShortcut.unregisterAll()
  tray?.destroy()
  tray = null
}
