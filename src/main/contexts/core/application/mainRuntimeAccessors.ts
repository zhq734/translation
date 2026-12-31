/**
 * 主进程运行期服务访问器。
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
import { recordTranslationUsage, recordUsage, recordWebPageUsage } from './usageReporter'
import {
  createDeferredServicesGate,
  markDeferredServicesFailed,
  markDeferredServicesReady
} from './deferredServicesGate'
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
import type { EdgeSpeechChunkContext, EdgeSpeechResult } from '../../../../shared/types'
import { DingTalkConfigurationService } from '../../ai/infrastructure/dingtalkConfig'
import { AiConfigurationService } from '../../ai/infrastructure/aiConfig'
import { DeepgramConfigurationService } from '../../ai/infrastructure/deepgramConfig'
import { WhisperConfigurationService } from '../../ai/infrastructure/whisperConfig'
import { DashScopeConfigurationService } from '../../ai/infrastructure/dashScopeConfig'
import { OpenAIRealtimeConfigurationService } from '../../ai/infrastructure/openAIRealtimeConfig'
import { GeminiLiveConfigurationService } from '../../ai/infrastructure/geminiLiveConfig'
import { DeepLxConfigurationService } from '../../ai/infrastructure/deepLxConfig'
import type { UpdateManager } from '../../../updateManager'
import { WebReaderManager } from '../../../webReaderWindow'
import { DocumentWorkspaceManager } from '../../document/application/documentWorkspaceWindow'
import {
  createScreenshotPinWindowManager,
  type ScreenshotPinWindowManager
} from '../../capture/application/screenshotPinWindow'
import { RealtimeSubtitleController } from '../../../realtimeSubtitleController'
import { createSubtitleWindow, type SubtitleWindowController } from '../../subtitle/application/subtitleWindow'
import {
  SUBTITLE_WINDOW_STATE_FILE,
  loadSubtitleWindowState,
  saveSubtitleWindowState
} from '../../subtitle/application/subtitleWindowState'
import {
  createRealtimeSubtitleViewModel,
  type RealtimeSubtitleSnapshot
} from '../../../../shared/contexts/subtitle/domain/subtitleSession'
import { getRealtimeSubtitlePlatformCapability } from '../../../../shared/contexts/subtitle/domain/realtimeSubtitlePlatform'
import { loadRendererHtml } from '../../translation/application/globalShortcuts'
import { PRELOAD_PATH } from './mainConstants'
import { initializeDeferredStartupServices } from './mainDeferredStartup'
import { applicationServicesGate, edgeSpeechClient, edgeSpeechRequests, t } from './mainRuntimeState'



/**
 * 返回已初始化的钉钉配置服务。
 * @returns 主进程钉钉配置服务。
 * @author zhenghq
 */
export function getDingTalkConfiguration(): DingTalkConfigurationService {
  if (!dingTalkConfiguration) throw new Error(t('app.serviceNotInitialized.dingtalk'))
  return dingTalkConfiguration
}


/**
 * 获取已就绪的贴图窗口管理器。
 * @returns 贴图窗口管理器实例。
 * @author zhenghq
 */
export function getScreenshotPinManager(): ScreenshotPinWindowManager {
  if (!screenshotPinManager) throw new Error(t('app.serviceNotInitialized.screenshotPin'))
  return screenshotPinManager
}


/**
 * 启动重后台服务并缓存唯一初始化 Promise，供首屏提前注册的 IPC 等待。
 * @returns 重后台服务初始化 Promise。
 * @author zhenghq
 */
export function startDeferredStartupServices(): Promise<void> {
  if (!deferredStartupServices) {
    deferredStartupServices = initializeDeferredStartupServices()
    void deferredStartupServices.then(() => {
      markDeferredServicesReady(applicationServicesGate)
    }).catch((error: unknown) => {
      markDeferredServicesFailed(applicationServicesGate, error)
    })
  }
  void deferredStartupServices.catch((error: unknown) => {
    appLogger.append('warn', [
      `[startup] deferred services failed: ${error instanceof Error ? error.message : String(error)}`
    ], 'main')
  })
  return deferredStartupServices
}


/**
 * 等待重后台服务就绪，不主动触发初始化。
 * @returns 重后台服务就绪后完成的 Promise。
 * @author zhenghq
 */
export function waitForDeferredStartupServices(): Promise<void> {
  return applicationServicesGate.getInitializationPromise()
}


/**
 * 登记仅在重后台服务就绪后执行的动作。
 * @param action 待执行的无参数动作。
 * @returns 无返回值。
 * @author zhenghq
 */
export function queueDeferredServiceWaiter(action: () => void): void {
  applicationServicesGate.whenReady(action)
}


/**
 * 在重后台服务就绪后执行显式用户动作。
 * @param action 待执行的同步或异步动作。
 * @returns 动作完成后的结果。
 * @author zhenghq
 */
export async function whenApplicationServicesReady<T>(action: () => T | Promise<T>): Promise<T> {
  if (applicationServicesGate.isReady()) return action()
  return waitForDeferredStartupServices().then(action).catch((error: unknown) => {
    throw error
  })
}


/**
 * 以不阻塞调用方的方式执行依赖重后台服务的动作。
 * @param action 待执行的无参数动作。
 * @returns 无返回值。
 * @author zhenghq
 */
export function runWhenDeferredServicesReady(action: () => void): void {
  if (applicationServicesGate.isReady()) {
    action()
    return
  }
  queueDeferredServiceWaiter(() => {
    void whenApplicationServicesReady(action).catch((error: unknown) => {
      appLogger.append('warn', [
        `[startup] deferred user action dropped: ${error instanceof Error ? error.message : String(error)}`
      ], 'main')
    })
  })
}


/**
 * 等待重后台服务初始化完成，保证提前到达的 IPC 不会读到未初始化的服务。
 * 设置页首开后会立即启动后台服务，后续调用复用同一份结果。
 * @returns 后台服务就绪后完成的 Promise。
 * @author zhenghq
 */
export function ensureDeferredStartupServicesInitialized(): Promise<void> {
  return startDeferredStartupServices()
}


/**
 * 创建更新管理器就绪 gate，供更新 IPC 在 manager 延后构造期间等待。
 * @returns 更新管理器就绪后完成的 Promise。
 * @author zhenghq
 */
export function createUpdateManagerGate(): Promise<void> {
  const gate = new Promise<void>((resolve, reject) => {
    resolveUpdateManagerInitialization = resolve
    rejectUpdateManagerInitialization = reject
  })
  void gate.catch(() => undefined)
  updateManagerInitialization = gate
  return gate
}


/**
 * 等待更新管理器初始化完成，避免早期更新操作因 manager 尚未构造而失败。
 * @returns 更新管理器就绪后完成的 Promise。
 * @author zhenghq
 */
export function ensureUpdateManagerInitialized(): Promise<void> {
  if (!updateManagerInitialization) createUpdateManagerGate()
  return updateManagerInitialization as Promise<void>
}


/**
 * 读取当前更新状态；管理器尚未构造时返回不影响首屏的空闲快照。
 * @returns 当前可展示的自动更新状态。
 * @author zhenghq
 */
export function getUpdateStatusSnapshot(): UpdateStatus {
  const status = updateManager?.getStatus()
  return {
    ...(status ?? {}),
    phase: updateManager ? updateManager.getStatus().phase : 'idle',
    currentVersion: status?.currentVersion ?? app.getVersion(),
    installMode: status?.installMode ?? 'disabled',
    message: status?.message ?? t('update.idle'),
    releaseUrl: status?.releaseUrl ?? 'https://github.com/zhq734/translation/releases/latest'
  }
}


/**
 * 获取已初始化的 AI 配置服务实例。
 * @returns AI 配置服务实例。
 * @author zhenghq
 */
export function getAiConfiguration(): AiConfigurationService {
  if (!aiConfiguration) throw new Error(t('app.serviceNotInitialized.aiConfig'))
  return aiConfiguration
}


/**
 * 获取已初始化的 Deepgram ASR 配置服务。
 * @returns Deepgram 配置服务实例。
 * @author zhenghq
 */
export function getDeepgramConfiguration(): DeepgramConfigurationService {
  if (!deepgramConfiguration) throw new Error('Deepgram configuration service is not initialized')
  return deepgramConfiguration
}


/**
 * 获取已初始化的 Whisper ASR 配置服务。
 * @returns Whisper 配置服务实例。
 * @author zhenghq
 */
export function getWhisperConfiguration(): WhisperConfigurationService {
  if (!whisperConfiguration) throw new Error('Whisper configuration service is not initialized')
  return whisperConfiguration
}


/**
 * 获取已初始化的 DashScope ASR 配置服务。
 * @returns DashScope 配置服务实例。
 * @author zhenghq
 */
export function getDashScopeConfiguration(): DashScopeConfigurationService {
  if (!dashScopeConfiguration) {
    throw new Error('DashScope configuration service is not initialized')
  }
  return dashScopeConfiguration
}


/**
 * 获取已初始化的 OpenAI Realtime 转写配置服务。
 * @returns OpenAI Realtime 配置服务实例。
 * @author zhenghq
 */
export function getOpenAIRealtimeConfiguration(): OpenAIRealtimeConfigurationService {
  if (!openAIRealtimeConfiguration) {
    throw new Error('OpenAI Realtime configuration service is not initialized')
  }
  return openAIRealtimeConfiguration
}


/**
 * 获取已初始化的 Gemini Live 配置服务。
 * @returns Gemini Live 配置服务实例。
 * @author zhenghq
 */
export function getGeminiLiveConfiguration(): GeminiLiveConfigurationService {
  if (!geminiLiveConfiguration) {
    throw new Error('Gemini Live configuration service is not initialized')
  }
  return geminiLiveConfiguration
}


/**
 * 判断当前系统是否支持实时字幕。
 * @returns 当前平台能力。
 * @author zhenghq
 */
export function getRealtimeSubtitleCapability() {
  return getRealtimeSubtitlePlatformCapability()
}


/**
 * 构造不支持平台时的稳定快照，确保设置页仍能展示原因和恢复建议。
 * @param reason 平台不支持原因。
 * @returns 空闲状态的实时字幕快照。
 * @author zhenghq
 */
export function createUnsupportedRealtimeSubtitleSnapshot(
  reason: 'unsupported-platform' | 'macos-version-unsupported'
): RealtimeSubtitleSnapshot {
  const settings = getSettings()
  const error = reason === 'macos-version-unsupported'
    ? t('settings.realtimeSubtitle.error.macosVersion')
    : t('settings.realtimeSubtitle.error.unsupportedPlatform')
  return {
    state: 'idle',
    audioSource: settings.realtimeSubtitleAudioSource,
    displayMode: settings.realtimeSubtitleDisplayMode,
    windowVisible: false,
    sourceText: '',
    translatedText: '',
    audioActivity: 'idle',
    segments: [],
    error,
    errorCode: 'unsupported-platform'
  }
}


/**
 * 构造后台服务尚未初始化时的中性空闲快照，避免设置页首屏误报平台不支持。
 * @returns 不含错误信息的空闲状态实时字幕快照。
 * @author zhenghq
 */
export function createIdleRealtimeSubtitleSnapshot(): RealtimeSubtitleSnapshot {
  const settings = getSettings()
  return {
    state: 'idle',
    audioSource: settings.realtimeSubtitleAudioSource,
    displayMode: settings.realtimeSubtitleDisplayMode,
    windowVisible: false,
    sourceText: '',
    translatedText: '',
    audioActivity: 'idle',
    segments: []
  }
}


/**
 * 获取实时字幕控制器；不支持平台时返回 null，避免触发 sidecar。
 * @returns 已初始化的控制器或 null。
 * @author zhenghq
 */
export function getRealtimeSubtitleController(): RealtimeSubtitleController | null {
  return realtimeSubtitleController
}


/**
 * 初始化实时字幕窗口与控制器。
 * @returns 无返回值。
 * @author zhenghq
 */
export function initializeRealtimeSubtitle(): void {
  const capability = getRealtimeSubtitleCapability()
  if (!capability.supported) {
    unsupportedRealtimeSubtitleSnapshot = createUnsupportedRealtimeSubtitleSnapshot(
      capability.reason ?? 'unsupported-platform'
    )
    return
  }

  subtitleWindow = createSubtitleWindow({
    preloadPath: PRELOAD_PATH,
    loadPage: (win) => loadRendererHtml(win, 'subtitle.html'),
    createWindow: (options) => new BrowserWindow(options),
    getDisplay: () => screen.getDisplayNearestPoint(screen.getCursorScreenPoint()),
    getDisplays: () => screen.getAllDisplays().map((display) => ({
      workArea: display.workArea
    })),
    loadBounds: () => loadSubtitleWindowState(
      join(app.getPath('userData'), SUBTITLE_WINDOW_STATE_FILE)
    ),
    saveBounds: (bounds) => saveSubtitleWindowState(
      join(app.getPath('userData'), SUBTITLE_WINDOW_STATE_FILE),
      bounds
    ),
    getCursorPoint: () => screen.getCursorScreenPoint(),
    getViewModel: () => realtimeSubtitleController?.viewModel() ?? createRealtimeSubtitleViewModel(
      createUnsupportedRealtimeSubtitleSnapshot('unsupported-platform')
    )
  })

  realtimeSubtitleController = new RealtimeSubtitleController({
    getSettings,
    getDingTalkCredentials: () => getSettings().dingTalkEnabled
      ? getDingTalkConfiguration().getCredentialsSnapshot()
      : null,
    getAiApiKey: () => getSettings().aiEnabled
      ? getAiConfiguration().getApiKey()
      : null,
    getDeepgramApiKey: () => getSettings().realtimeSubtitleDeepgramApiKeyConfigured
      ? getDeepgramConfiguration().getApiKey()
      : null,
    getWhisperApiKey: () => getSettings().realtimeSubtitleWhisperApiKeyConfigured
      ? getWhisperConfiguration().getApiKey()
      : null,
    getDashScopeApiKey: () => getSettings().realtimeSubtitleDashScopeApiKeyConfigured
      ? getDashScopeConfiguration().getApiKey()
      : null,
    getOpenAIRealtimeApiKey: () => getSettings().realtimeSubtitleOpenAIRealtimeApiKeyConfigured
      ? getOpenAIRealtimeConfiguration().getApiKey()
      : null,
    getGeminiApiKey: () => getSettings().realtimeSubtitleGeminiApiKeyConfigured
      ? getGeminiLiveConfiguration().getApiKey()
      : null,
    getNetworkErrorMessage: () => t('settings.realtimeSubtitle.error.network'),
    translateStream: (text, settings, dingTalkCredentials, aiApiKey, options) => translateStream(
      text, legacyTranslationSettings(settings), dingTalkCredentials, aiApiKey, options
    ),
    onSessionReady: () => recordUsage('subtitle'),
    onSegmentTranslated: (provider, targetLang) => recordUsage('subtitleTranslation', provider, targetLang),
    onSnapshot: (snapshot) => {
      const settingsTarget = settingsWin
      if (settingsTarget && !settingsTarget.isDestroyed()) {
        settingsTarget.webContents.send('subtitle:update', snapshot)
      }
      subtitleWindow?.render(createRealtimeSubtitleViewModel(snapshot))
    },
    setWindowVisible: (visible) => subtitleWindow?.setVisible(visible),
    setWindowAppearance: (appearance) => subtitleWindow?.setAppearance(appearance)
  })
}


/**
 * 获取已初始化的 DeepLX 配置服务。
 * @returns DeepLX 配置服务实例。
 * @author zhenghq
 */
export function getDeepLxConfiguration(): DeepLxConfigurationService {
  if (!deepLxConfiguration) throw new Error(t('app.serviceNotInitialized.deepLx'))
  return deepLxConfiguration
}


/**
 * 返回已初始化的自动更新管理器。
 * @returns 自动更新管理器。
 * @author zhenghq
 */
export function getUpdateManager(): UpdateManager {
  if (!updateManager) throw new Error(t('app.serviceNotInitialized.update'))
  return updateManager
}


/**
 * 返回已初始化的网页阅读器管理器。
 * @returns 网页阅读器管理器。
 * @author zhenghq
 */
export function getWebReader(): WebReaderManager {
  if (!webReader) throw new Error(t('app.serviceNotInitialized.webReader'))
  return webReader
}


/**
 * 返回已初始化的文档翻译工作台管理器。
 * @returns 文档翻译工作台管理器。
 * @author zhenghq
 */
export function getDocumentWorkspace(): DocumentWorkspaceManager {
  if (!documentWorkspace) throw new Error(t('error.openDocumentTranslation'))
  return documentWorkspace
}


/**
 * 判断 IPC 是否来自当前有效的文档工作台窗口。
 * @param sender Renderer 的 WebContents。
 * @returns 属于当前文档窗口时返回 true。
 * @author zhenghq
 */
export function isDocumentWorkspaceSender(sender: Electron.WebContents): boolean {
  const senderWindow = BrowserWindow.fromWebContents(sender)
  return Boolean(senderWindow && documentWorkspace?.ownsWindow(senderWindow))
}


/**
 * 判断 IPC 是否来自当前有效的网页翻译阅读器窗口。
 * @param sender Renderer 的 WebContents。
 * @returns 属于当前阅读器壳窗口时返回 true。
 * @author zhenghq
 */
export function isWebReaderSender(sender: Electron.WebContents): boolean {
  const senderWindow = BrowserWindow.fromWebContents(sender)
  return Boolean(senderWindow && webReader?.ownsWindow(senderWindow))
}


/**
 * 判断 IPC 是否来自当前设置窗口。
 * @param sender Renderer 的 WebContents。
 * @returns 属于当前设置窗口时返回 true。
 * @author zhenghq
 */
export function isSettingsWindowSender(sender: Electron.WebContents): boolean {
  const senderWindow = BrowserWindow.fromWebContents(sender)
  return Boolean(senderWindow && settingsWin === senderWindow && !settingsWin.isDestroyed())
}


/**
 * 通过主进程请求 Edge 在线语音并隔离请求取消状态。
 * @param requestId Renderer 请求标识。
 * @param text 待朗读文本。
 * @param language 朗读语言代码。
 * @param ipa 可选 IPA 音标；提供时由 Edge 按音素精确合成。
 * @param chunk 可选的播放目标与片段序号，用于诊断。
 * @returns 临时音频或脱敏错误。
 * @author zhenghq
 */
export async function synthesizeEdgeSpeech(
  requestId: string,
  text: string,
  language: string,
  ipa = '',
  chunk?: EdgeSpeechChunkContext
): Promise<EdgeSpeechResult> {
  const normalizedText = String(text ?? '').trim()
  if (!normalizedText) return { ok: false, error: t('error.edgeSpeechEmptyText') }
  const diagnostics = { requestId, language, textLength: normalizedText.length, ...chunk }
  console.log('[edge-speech] IPC 请求开始', diagnostics)
  const controller = new AbortController()
  edgeSpeechRequests.set(requestId, controller)
  try {
    const result = await edgeSpeechClient.synthesize(normalizedText, language, controller.signal, ipa, requestId)
    console.log('[edge-speech] IPC 请求完成', {
      ...diagnostics,
      ok: result.ok,
      audioBytes: result.audio?.byteLength ?? 0,
      error: result.error
    })
    return result
  } catch {
    console.error('[edge-speech] IPC 请求异常', diagnostics)
    return { ok: false, error: t('error.edgeSpeechUnavailable') }
  } finally {
    edgeSpeechRequests.delete(requestId)
  }
}


/**
 * 取消主进程中尚未完成的 Edge 语音请求。
 * @param requestId Renderer 请求标识。
 * @returns 无返回值。
 * @author zhenghq
 */
export function cancelEdgeSpeech(requestId: string): void {
  edgeSpeechRequests.get(String(requestId))?.abort()
  edgeSpeechRequests.delete(String(requestId))
}
