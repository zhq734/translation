/**
 * 主进程延迟启动服务初始化。
 * @author zhenghq
 */
import { portableRuntimeInfo } from './portableBootstrap'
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
import { copyFile, open as openFile, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join } from 'node:path'
import { loadSettings, saveSettings, getSettings } from '../../settings/application/settings'
import { recordTranslationUsage, recordUsage, recordWebPageUsage } from './usageReporter'
import { maybeSendInstallUpgradeNotification } from '../../update/application/installUpgradeNotification'
import { createTranslator } from '../../../../shared/i18n'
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
} from '../../../translate'
import { applyTranslationProxy, createTranslationWebSocket, translationFetch } from '../infrastructure/network'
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
import { DingTalkCredentialStore } from '../../ai/infrastructure/dingtalkCredentials'
import { DingTalkConfigurationService } from '../../ai/infrastructure/dingtalkConfig'
import { AiCredentialStore } from '../../ai/infrastructure/aiCredentials'
import { AiConfigurationService } from '../../ai/infrastructure/aiConfig'
import { DeepgramCredentialStore } from '../../ai/infrastructure/deepgramCredentials'
import { DeepgramConfigurationService } from '../../ai/infrastructure/deepgramConfig'
import { WhisperCredentialStore } from '../../ai/infrastructure/whisperCredentials'
import { WhisperConfigurationService } from '../../ai/infrastructure/whisperConfig'
import { DashScopeCredentialStore } from '../../ai/infrastructure/dashScopeCredentials'
import { DashScopeConfigurationService } from '../../ai/infrastructure/dashScopeConfig'
import { OpenAIRealtimeCredentialStore } from '../../ai/infrastructure/openAIRealtimeCredentials'
import { OpenAIRealtimeConfigurationService } from '../../ai/infrastructure/openAIRealtimeConfig'
import { GeminiLiveCredentialStore } from '../../ai/infrastructure/geminiLiveCredentials'
import { GeminiLiveConfigurationService } from '../../ai/infrastructure/geminiLiveConfig'
import { AiModelDiscoveryService } from '../../ai/application/aiModelDiscovery'
import { AiCheckService } from '../../ai/application/aiCheck'
import { DeepLxConfigurationService } from '../../ai/infrastructure/deepLxConfig'
import { DeepLxCheckService } from '../../ai/infrastructure/deepLxCheck'
import type { UpdateManager } from '../../../updateManager'
import { recognizeAdaptiveOcr } from '../../ocr/application/adaptiveOcr'
import { evaluateOcrQuality } from '../../../../shared/contexts/ocr/domain/ocrQuality'
import { buildScreenshotSaveFileName, validateAnnotatedExportPayload } from '../../capture/application/screenshotExportPayload'
import { isWindows7CompatibilityRuntime } from '../../platform/infrastructure/platformCompatibility'
import { cleanOcrText } from '../../../../shared/contexts/ocr/domain/ocrText'
import { WebReaderManager } from '../../../webReaderWindow'
import { DocumentWorkspaceManager } from '../../document/application/documentWorkspaceWindow'
import {
  createScreenshotPinWindowManager,
  type ScreenshotPinWindowManager
} from '../../capture/application/screenshotPinWindow'
import {
  getDocumentPlatformCapability,
  getDocumentPlatformUnsupportedMessageKey
} from '../../../../shared/contexts/document/domain/documentPlatformCapability'
import {
  DOCUMENT_WINDOW_STATE_FILE,
  loadDocumentWindowState,
  saveDocumentWindowState
} from '../../document/application/documentWindowState'
import { broadcast } from '../../../ipc/mainIpc'
import { resetDocumentWorkspaceSession } from '../../document/application/documentMainService'
import { showScreenshotToast } from '../../ocr/application/ocrSelectionWindow'
import { createOcrDispatcher, createWebReaderImageSource, resolveOcrEnginePreference } from '../../ocr/application/ocrWebImage'
import { prewarmScreenshotRuntime, refreshMacOSDockVisibility } from '../../platform/application/mainAppLifecycle'
import { refreshTrayMenu } from '../../platform/application/trayService'
import { warnIfNoAccessibility } from '../../selection/application/accessibilityRecovery'
import { checkForApplicationUpdates } from '../../settings/application/configChecks'
import { lowerSettingsPanelRaiseLevel, showOwnWindowForInteraction } from '../../settings/application/settingsWindow'
import { loadRendererHtml } from '../../translation/application/globalShortcuts'
import { OCR_TIMEOUT_MS, PRELOAD_PATH, UPDATE_CHECK_DELAY_MS } from './mainConstants'
import { createUnsupportedRealtimeSubtitleSnapshot, createUpdateManagerGate, getAiConfiguration, getDingTalkConfiguration, getRealtimeSubtitleController, initializeRealtimeSubtitle } from './mainRuntimeAccessors'
import { t } from './mainRuntimeState'



/**
 * 初始化配置、代理、更新管理器与截图预热等重后台服务。
 * 该函数幂等：首屏期间提前到达的 IPC 只会触发并等待同一份初始化结果。
 * @returns 重后台服务全部就绪后完成的 Promise。
 * @author zhenghq
 */
export async function initializeDeferredStartupServices(): Promise<void> {
  if (deferredStartupServices) return deferredStartupServices
  const initialization: Promise<void> = (async (): Promise<void> => {
    try {
      dingTalkConfiguration = new DingTalkConfigurationService({
        getSettings,
        saveSettings,
        credentialStore: new DingTalkCredentialStore(
          join(app.getPath('userData'), 'credentials.json'),
          safeStorage
        ),
        onSettingsChanged: (settings) => {
          refreshTrayMenu()
          broadcast('settings:changed', settings)
        },
        resetTranslationRuntime: resetDingTalkTranslationRuntime
      })
      dingTalkConfiguration.initialize()
      aiConfiguration = new AiConfigurationService({
        getSettings,
        saveSettings,
        credentialStore: new AiCredentialStore(
          join(app.getPath('userData'), 'ai-credentials.json'),
          safeStorage
        ),
        onSettingsChanged: (settings) => {
          refreshTrayMenu()
          broadcast('settings:changed', settings)
        },
        resetTranslationRuntime: resetAiTranslationRuntime
      })
      aiConfiguration.initialize()
      deepgramConfiguration = new DeepgramConfigurationService({
        getSettings,
        saveSettings,
        credentialStore: new DeepgramCredentialStore(
          join(app.getPath('userData'), 'deepgram-credentials.json'),
          safeStorage
        ),
        onSettingsChanged: (settings) => {
          refreshTrayMenu()
          broadcast('settings:changed', settings)
        },
        resetRealtimeSubtitleRuntime: () => {
          realtimeSubtitleController?.dispose()
          realtimeSubtitleController = null
          subtitleWindow?.dispose()
          subtitleWindow = null
          initializeRealtimeSubtitle()
        }
      })
      deepgramConfiguration.initialize()
      whisperConfiguration = new WhisperConfigurationService({
        getSettings,
        saveSettings,
        credentialStore: new WhisperCredentialStore(
          join(app.getPath('userData'), 'whisper-credentials.json'),
          safeStorage
        ),
        onSettingsChanged: (settings) => {
          refreshTrayMenu()
          broadcast('settings:changed', settings)
        },
        resetRealtimeSubtitleRuntime: () => {
          realtimeSubtitleController?.dispose()
          realtimeSubtitleController = null
          subtitleWindow?.dispose()
          subtitleWindow = null
          initializeRealtimeSubtitle()
        }
      })
      whisperConfiguration.initialize()
      dashScopeConfiguration = new DashScopeConfigurationService({
        getSettings,
        saveSettings,
        credentialStore: new DashScopeCredentialStore(
          join(app.getPath('userData'), 'dashscope-credentials.json'),
          safeStorage
        ),
        onSettingsChanged: (settings) => {
          refreshTrayMenu()
          broadcast('settings:changed', settings)
        },
        resetRealtimeSubtitleRuntime: () => {
          realtimeSubtitleController?.dispose()
          realtimeSubtitleController = null
          subtitleWindow?.dispose()
          subtitleWindow = null
          initializeRealtimeSubtitle()
        }
      })
      dashScopeConfiguration.initialize()
      openAIRealtimeConfiguration = new OpenAIRealtimeConfigurationService({
        getSettings,
        saveSettings,
        credentialStore: new OpenAIRealtimeCredentialStore(
          join(app.getPath('userData'), 'openai-realtime-credentials.json'),
          safeStorage
        ),
        onSettingsChanged: (settings) => {
          refreshTrayMenu()
          broadcast('settings:changed', settings)
        },
        resetRealtimeSubtitleRuntime: () => {
          realtimeSubtitleController?.dispose()
          realtimeSubtitleController = null
          subtitleWindow?.dispose()
          subtitleWindow = null
          initializeRealtimeSubtitle()
        }
      })
      openAIRealtimeConfiguration.initialize()
      geminiLiveConfiguration = new GeminiLiveConfigurationService({
        getSettings,
        saveSettings,
        credentialStore: new GeminiLiveCredentialStore(
          join(app.getPath('userData'), 'gemini-live-credentials.json'),
          safeStorage
        ),
        onSettingsChanged: (settings) => {
          refreshTrayMenu()
          broadcast('settings:changed', settings)
        },
        resetRealtimeSubtitleRuntime: () => {
          realtimeSubtitleController?.dispose()
          realtimeSubtitleController = null
          subtitleWindow?.dispose()
          subtitleWindow = null
          initializeRealtimeSubtitle()
        }
      })
      geminiLiveConfiguration.initialize()
      deepLxConfiguration = new DeepLxConfigurationService({
        getSettings,
        saveSettings,
        onSettingsChanged: (settings) => {
          refreshTrayMenu()
          broadcast('settings:changed', settings)
        },
        resetTranslationRuntime: resetDeepLxTranslationRuntime
      })
      aiModelDiscovery = new AiModelDiscoveryService({ fetch: translationFetch })
      aiCheckService = new AiCheckService({ fetch: translationFetch })
      deepLxCheckService = new DeepLxCheckService({ fetch: translationFetch })
      initializeRealtimeSubtitle()
      await applyTranslationProxy(getSettings())
      configureTranslationFetch(translationFetch)
      webReader = new WebReaderManager({
        preloadPath: PRELOAD_PATH,
        loadRenderer: loadRendererHtml,
        getSettings,
        createImageSource: (view, signal) => createWebReaderImageSource(view, signal),
        recognizeImage: async (bytes, candidate) => {
          const settings = getSettings()
          const dispatcher = await createOcrDispatcher(settings)
          const ocr = await recognizeAdaptiveOcr(
            {
              imageBytes: bytes,
              maxScale: settings.ocrScale,
              language: settings.ocrLang
            },
            {
              recognize: (preparedImageBytes) =>
                dispatcher.recognize({
                  imageBytes: preparedImageBytes,
                  language: settings.ocrLang,
                  timeoutMs: OCR_TIMEOUT_MS
                  // 现代平台继续使用 settings.ocrEnginePreference；Win7 由 resolveOcrEnginePreference 强制 Tesseract。
                }, resolveOcrEnginePreference(settings))
            }
          )
          const text = cleanOcrText(ocr.text ?? '')
          // 复用统一质量评价：噪声或明显语言不匹配的识别结果按空文本处理，
          // 交由图片管道计入跳过，不进入翻译通道。
          const quality = evaluateOcrQuality(ocr, settings.ocrLang)
          if (!quality.valid || quality.languageMismatch) return { text: '', score: 0 }
          return { text, score: quality.averageConfidence ?? Math.min(1, quality.textScore / 10) }
        },
        showSaveDialog: async (suggestedName) => {
          const window = webReader?.getWindow() ?? undefined
          const result = window
            ? await dialog.showSaveDialog(window, {
              title: t('webReader.exportPdf'),
              defaultPath: suggestedName,
              filters: [{ name: 'PDF', extensions: ['pdf'] }]
            })
            : await dialog.showSaveDialog({
              title: t('webReader.exportPdf'),
              defaultPath: suggestedName,
              filters: [{ name: 'PDF', extensions: ['pdf'] }]
            })
          return {
            canceled: result.canceled,
            ...(result.filePath ? { filePath: result.filePath } : {})
          }
        },
        writeFile: async (path, bytes) => {
          await writeFile(path, bytes)
        },
        onWindowStateChanged: (open) => {
          webReaderWindowOpen = open
          void refreshMacOSDockVisibility()
        },
        onInternalWindowFocusLost: () => {
          const focusedWindow = BrowserWindow.getFocusedWindow()
          // 阅读器显式置前会临时提升到 screen-saver；一旦失焦就立即归还普通层级，
          // 不能只依赖 400ms 定时器。统一回收器会忽略未被提升过的设置页。
          lowerSettingsPanelRaiseLevel()
          // 阅读器 blur 可能只是把焦点交给设置页或另一个自有窗口，这仍属于应用内部
          // 切换，不能解除保护。只有焦点为空或已离开全部自有窗口时才恢复弹窗失焦语义。
          if (focusedWindow && (focusedWindow === settingsWin || webReader?.ownsWindow(focusedWindow))) return
          endPopupSettingsOpenGuard()
        },
        hasVisibleSettingsWindow: () => Boolean(
          settingsWin && !settingsWin.isDestroyed() && settingsWin.isVisible()
        ),
        bringToFrontToOwnWindow: (window) => {
          // 阅读器显式置前与设置页共用窗口级入口：普通窗口下必须 show()/focus()
          // 激活目标窗口自身，禁止调用 app.focus() 把同应用其它窗口一起带到最前。
          showOwnWindowForInteraction(window, { raiseLevel: true })
        },
        translate: async (text, sourceLang, targetLang) => {
          const settings = legacyTranslationSettings({ ...getSettings(), sourceLang, targetLang })
          const dingTalkCredentials = settings.dingTalkEnabled
            ? getDingTalkConfiguration().getCredentialsSnapshot()
            : null
          const aiApiKey = settings.aiEnabled ? getAiConfiguration().getApiKey() : null
          const output = await translate(
            text,
            settings,
            dingTalkCredentials,
            aiApiKey
          )
          if (output.translation.trim()) recordWebPageUsage(output.provider, targetLang)
          return { translation: output.translation, provider: output.provider, channel: output.channel }
        }
      })
      documentWorkspace = new DocumentWorkspaceManager({
        preloadPath: PRELOAD_PATH,
        loadRenderer: loadRendererHtml,
        getDocumentPlatformCapability,
        onWindowStateChanged: (open) => {
          documentWorkspaceOpen = open
          if (!open) resetDocumentWorkspaceSession()
          void refreshMacOSDockVisibility()
        },
        onInternalWindowFocusLost: () => {
          const focusedWindow = BrowserWindow.getFocusedWindow()
          // 文档工作台是普通窗口；一旦失焦必须立即撤销可能残留的临时最高层级，
          // 否则用户切换到其它应用后仍会被工作台遮挡。
          lowerSettingsPanelRaiseLevel()
          // 文档窗口失焦可能只是把焦点交给设置页、阅读器或另一个自有窗口；
          // 只有焦点为空或已离开全部自有窗口时才解除弹窗内部切换保护。
          if (focusedWindow && (
            focusedWindow === settingsWin ||
            webReader?.ownsWindow(focusedWindow) ||
            documentWorkspace?.ownsWindow(focusedWindow)
          )) return
          endPopupSettingsOpenGuard()
        },
        hasVisibleSettingsWindow: () => Boolean(
          settingsWin && !settingsWin.isDestroyed() && settingsWin.isVisible()
        ),
        bringToFrontToOwnWindow: (window) => {
          // 文档工作台是普通可交互窗口，不需要越过当前前台应用的系统级层级。
          // 显式入口只提升窗口自身 z-order 并聚焦，用户仍可正常切换到其它应用。
          showOwnWindowForInteraction(window)
        },
        loadBounds: () => loadDocumentWindowState(
          join(app.getPath('userData'), DOCUMENT_WINDOW_STATE_FILE)
        ),
        saveBounds: (bounds) => saveDocumentWindowState(
          join(app.getPath('userData'), DOCUMENT_WINDOW_STATE_FILE),
          bounds
        )
      })
      screenshotPinManager = createScreenshotPinWindowManager({
        preloadPath: PRELOAD_PATH,
        loadPage: (win) => loadRendererHtml(win, 'pin.html'),
        buildFileName: buildScreenshotSaveFileName,
        translate: t,
        showToast: (message, displayTimeMs, kind) => showScreenshotToast(message, displayTimeMs, kind)
      })
      /** 广播更新状态；参数为状态，无返回值。@author zhenghq */
      const onStatusChanged = (status: UpdateStatus): void => broadcast('updater:status', status)
      if (isWindows7CompatibilityRuntime()) {
        // Win7 包不加载 electron-updater，只用 GitHub Release API 检查是否有新版 Win7 安装包。
        const { UpdateManager } = await import('../../../updateManager')
        const { Win7UpdateDriver } = await import('../../update/infrastructure/win7UpdateDriver')
        updateManager = new UpdateManager({
          driver: new Win7UpdateDriver({
            currentVersion: app.getVersion(),
            fetch: translationFetch
          }),
          currentVersion: app.getVersion(),
          enabled: app.isPackaged,
          // manual 模式发现新版后由 UpdateManager 设置 updateAction: 'open-release'。
          installMode: 'manual',
          releaseUrl: 'https://github.com/zhq734/translation/releases/latest',
          isOnline: () => net.isOnline(),
          getTranslator: () => mainI18n?.translator ?? createTranslator('zh-CN'),
          openExternal: (url) => shell.openExternal(url),
          onStatusChanged
        })
      } else if (portableRuntimeInfo.enabled) {
        const { createPortableUpdateManager } = await import('../../update/application/portableUpdater')
        updateManager = await createPortableUpdateManager(onStatusChanged)
      } else {
        const { createApplicationUpdateManager } = await import('../../update/application/updater')
        updateManager = await createApplicationUpdateManager(
          onStatusChanged,
          // electron-updater 的日志（含离线时的 ERR_INTERNET_DISCONNECTED）统一汇入
          // 主进程日志层，不再由 electron-updater 直接输出到 console 刷屏。
          // @author zhenghq
          { warn: (message) => appLogger.append('warn', [message], 'electron-updater') }
        )
      }
      if (!updateManagerInitialization) createUpdateManagerGate()
      resolveUpdateManagerInitialization?.()
      console.log(
        '[main] 启动完成 autoTrigger =',
        getSettings().triggerMode === 'auto',
        'triggerMode =',
        getSettings().triggerMode,
        'hotkey =',
        getSettings().hotkey,
        'proxyMode =',
        getSettings().proxyMode
      )
      if (updateManager) broadcast('updater:status', updateManager.getStatus())
      broadcast('settings:changed', getSettings())
      const snapshot = getRealtimeSubtitleController()?.snapshot() ??
        unsupportedRealtimeSubtitleSnapshot ??
        createUnsupportedRealtimeSubtitleSnapshot('unsupported-platform')
      broadcast('subtitle:update', snapshot)
      // 避免自动更新网络请求与应用首次启动初始化争用资源。
      setTimeout(() => void checkForApplicationUpdates(), UPDATE_CHECK_DELAY_MS)
      // 启动后检测权限：若已开启始终自动翻译但未授权，主动引导。
      setTimeout(() => void warnIfNoAccessibility(), 1500)
      // 避免安装/升级通知网络请求与启动初始化争用资源；失败静默且不阻塞。
      setTimeout(() => void maybeSendInstallUpgradeNotification(), 1_500)
      prewarmScreenshotRuntime()
    } catch (error) {
      if (!updateManagerInitialization) createUpdateManagerGate()
      rejectUpdateManagerInitialization?.(error)
      throw error
    }
  })()
  deferredStartupServices = initialization
  return initialization
}
