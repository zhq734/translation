/**
 * 主进程 OCR 翻译结果与提交。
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
import { recordTranslationUsage, recordUsage, recordWebPageUsage } from '../../core/application/usageReporter'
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
  decideSelectionAction,
  resolveSelectionCaptureFailureMessage,
  resolveLanguagePair,
  isSelectionGestureInsideOwnWindows,
  isPointInsideBounds,
  type ScreenBounds,
  type SelectionGesture
} from '../../../../shared/contexts/selection/domain/selectionBehavior'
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
import { recognizeAdaptiveOcr } from './adaptiveOcr'
import {
  buildOcrSessionResultKey,
  OcrSessionResultCache
} from '../infrastructure/ocrSessionResultCache'
import { translateOcrResult } from './ocrTranslate'
import { readClipboardImage } from '../../capture/application/clipboardImage'
import { OcrEngineError, type OcrRecognizeResult } from '../../../../shared/contexts/ocr/domain/ocrEngine'
import { OCR_TIMEOUT_MS, isMac } from '../../core/application/mainConstants'
import { getAiConfiguration, getDingTalkConfiguration, whenApplicationServicesReady } from '../../core/application/mainRuntimeAccessors'
import { applicationServicesGate, ocrSessionResultCache, t } from '../../core/application/mainRuntimeState'
import { normalizeOcrSelectionBounds } from './ocrSelectionSession'
import { hideOcrSelectionWindow, restoreSelectionListenerAfterOcr } from './ocrSelectionWindow'
import { cropOcrSnapshotSelection } from './ocrSnapshotActions'
import { createOcrDispatcher, resolveOcrEnginePreference, resolveOcrErrorCode } from './ocrWebImage'



/**
 * 根据 OCR 翻译结果更新弹窗。
 * @param result OCR 翻译结果，包含本次请求运行时返回的实际通道标识。
 * @param settings 当前设置。
 * @param requestId 请求序号。
 * @param anchor 弹窗锚点。
 * @returns 无返回值。
 * @author zhenghq
 */
export function showOcrTranslationResult(
  result: Awaited<ReturnType<typeof translateOcrResult>>,
  settings: Settings,
  requestId: number,
  anchor: { x: number; y: number }
): void {
  const sourcePreference = settings.sourceLang
  const targetPreference = settings.targetLang
  const code = result.ocrCode === 'cancelled' ? 'timeout' : result.ocrCode
  lastOcrEngine = result.ocrEngine
  if (result.ocrText) {
    lastOcrText = result.ocrText
    lastOcrAnchor = anchor
  }
  if (code || result.error) {
    showPopup({
      ok: false,
      origin: 'ocr',
      requestId,
      original: result.ocrText,
      error: result.error ?? t('error.noTranslatableText'),
      ocrText: result.ocrText,
      ocrRawText: result.ocrRawText,
      ocrEngine: result.ocrEngine,
      ocrCode: code,
      sourcePreference,
      targetPreference,
      targetLang: settings.targetLang
    }, 5000, anchor)
    return
  }
  const pair = resolveLanguagePair(result.ocrText, sourcePreference, targetPreference)
  if (result.translation?.trim()) recordTranslationUsage('ocr', result.provider, pair.targetLang)
  void translationHistory.record(result.ocrText, result, pair, 'ocr')
  showPopup({
    ok: true,
    origin: 'ocr',
    requestId,
    original: result.ocrText,
    translation: result.translation,
    detectedLang: result.detectedLang,
    sourceLang: pair.sourceLang,
    targetLang: pair.targetLang,
    sourcePreference,
    targetPreference,
    provider: result.provider,
    channel: result.channel,
    channelId: result.channelId,
    ocrText: result.ocrText,
    ocrRawText: result.ocrRawText,
    ocrEngine: result.ocrEngine
  }, settings.autoHideMs, anchor)
}


/**
 * 在 OCR 识别完成后先更新弹窗原文，译文区域继续显示翻译中。
 * @param recognized 已完成清洗与质量门禁的 OCR 识别结果。
 * @param settings 当前设置。
 * @param requestId 当前请求序号，用于让后续译文更新同一弹窗。
 * @param anchor 弹窗锚点。
 * @returns 无返回值。
 * @author zhenghq
 */
export function showRecognizedOcrText(
  recognized: {
    ocrText: string
    ocrRawText: string
    ocrEngine: OcrRecognizeResult['engine']
  },
  settings: Settings,
  requestId: number,
  anchor: { x: number; y: number }
): void {
  lastOcrEngine = recognized.ocrEngine
  lastOcrText = recognized.ocrText
  lastOcrAnchor = anchor
  showPopup({
    ok: true,
    origin: 'ocr',
    requestId,
    loading: true,
    loadingMessage: t('selection.loadingTranslating'),
    original: recognized.ocrText,
    ocrText: recognized.ocrText,
    ocrRawText: recognized.ocrRawText,
    ocrEngine: recognized.ocrEngine,
    sourcePreference: settings.sourceLang,
    targetPreference: settings.targetLang,
    targetLang: settings.targetLang
  }, 0, anchor)
}


/**
 * 把已得到的 OCR 结果接入现有多通道翻译管道。
 *
 * 识别动作与翻译动作共用本入口：命中会话识别结果缓存时直接复用识别结果，
 * 未命中时才由 processOcrImageBytes 先识别再调用这里，保证两条路径的
 * 清洗、质量门禁与翻译通道选择语义完全一致。
 * @param ocr OCR 识别结果。
 * @param settings 当前设置。
 * @param onRecognized 有效原文就绪时的可选回调。
 * @param onDelta 翻译安全增量就绪时的可选回调。
 * @returns OCR 翻译结果及本次运行时实际通道标识。
 * @author zhenghq
 */
export async function translateRecognizedOcrResult(
  ocr: OcrRecognizeResult,
  settings: Settings,
  onRecognized?: (recognized: Awaited<ReturnType<typeof translateOcrResult>>) => void,
  onDelta?: (delta: string) => void
): Promise<Awaited<ReturnType<typeof translateOcrResult>>> {
  if (!applicationServicesGate.isReady()) {
    return whenApplicationServicesReady(() => translateRecognizedOcrResult(
      ocr,
      settings,
      onRecognized,
      onDelta
    ))
  }
  const result = await translateOcrResult(ocr, settings, {
    onRecognized,
    onDelta,
    translate: async (text, requestSettings, _dingTalkCredentials, _aiApiKey, streamDelta, signal) => {
      const dingTalkCredentials = settings.dingTalkEnabled ? getDingTalkConfiguration().getCredentialsSnapshot() : null
      const aiApiKey = settings.aiEnabled ? getAiConfiguration().getApiKey() : null
      return translateStream(text, legacyTranslationSettings(requestSettings ?? settings), dingTalkCredentials, aiApiKey, {
        onDelta: streamDelta ?? (() => undefined), signal
      })
    }
  })
  return result
}

/**
 * 对 PNG 图片字节执行 OCR 识别与翻译，并复用现有多通道翻译管道。
 * @param imageBytes PNG 图片字节。
 * @param settings 当前设置。
 * @param onRecognized 有效原文就绪时的可选回调。
 * @param onDelta 翻译安全增量就绪时的可选回调。
 * @returns OCR 翻译结果。
 * @author zhenghq
 */
export async function processOcrImageBytes(
  imageBytes: Buffer,
  settings: Settings,
  onRecognized?: (recognized: Awaited<ReturnType<typeof translateOcrResult>>) => void,
  onDelta?: (delta: string) => void
): Promise<Awaited<ReturnType<typeof translateOcrResult>>> {
  const dispatcher = await createOcrDispatcher(settings)
  const ocr = await recognizeAdaptiveOcr(
    {
      imageBytes,
      maxScale: settings.ocrScale,
      language: settings.ocrLang
    },
    {
      recognize: (preparedImageBytes) =>
        dispatcher.recognize({
          imageBytes: preparedImageBytes,
          language: settings.ocrLang,
          timeoutMs: OCR_TIMEOUT_MS
        }, resolveOcrEnginePreference(settings))
    }
  )
  return translateRecognizedOcrResult(ocr, settings, onRecognized, onDelta)
}


/**
 * 处理 OCR 框选提交：截图、识别、翻译并展示弹窗。
 * @param value Renderer 提交的选区。
 * @returns 翻译流程完成后的 Promise。
 * @author zhenghq
 */
export async function submitOcrSelection(value: unknown): Promise<void> {
  const bounds = normalizeOcrSelectionBounds(value)
  // 恢复自身幂等且不依赖窗口可见状态，避免任何早退路径把全局钩子留在停用状态。
  const restoreSelectionListener = (): void => {
    restoreSelectionListenerAfterOcr()
  }
  if (!bounds) {
    latestOcrSnapshot = null
    ocrSessionResultCache.clear()
    hideOcrSelectionWindow()
    restoreSelectionListener()
    return
  }
  const settings = getSettings()
  const requestId = ++latestTranslationRequest
  latestTranslationOrigin = 'ocr'
  const anchor = { x: bounds.x + bounds.width, y: bounds.y + bounds.height }
  const closeVersion = getPopupCloseVersion()
  let deltaSequence = 0
  // 缓存键里的会话序号必须与识别动作写入时一致；提交时该序号仍是当前会话。
  const sessionId = ocrSelectionSessionSeq
  // 会话识别结果必须在显示 loading 之前取出：一来命中时可以给出准确的提示文案，
  // 二来即使 hide 事件同步派发也不影响已取到的结果。
  const cached = ocrSessionResultCache.get(
    buildOcrSessionResultKey(sessionId, bounds, settings)
  )
  const showLoadingPopup = (original = t('selection.loadingRecognizing')): void => {
    showPopup({
      ok: true,
      origin: 'ocr',
      requestId,
      loading: true,
      original,
      sourcePreference: settings.sourceLang,
      targetPreference: settings.targetLang,
      targetLang: settings.targetLang
    }, 0, anchor)
  }
  const showRecognizedOcrPopup = (recognized: Awaited<ReturnType<typeof translateOcrResult>>): void => {
    if (requestId !== latestTranslationRequest || closeVersion !== getPopupCloseVersion()) return
    showRecognizedOcrText(recognized, settings, requestId, anchor)
  }
  const sendOcrDelta = (delta: string): void => {
    if (requestId !== latestTranslationRequest || closeVersion !== getPopupCloseVersion()) return
    const payload: TranslateDeltaPayload = {
      origin: 'ocr',
      requestId,
      delta,
      sequence: deltaSequence,
      final: false
    }
    deltaSequence += 1
    sendPopupDelta(payload)
  }
  // macOS 上覆盖窗口是应用内最后一个 key window：一旦隐藏，系统会把应用内下一个窗口
  // （通常是设置页）提升为 key window 并顶到其它应用之上。
  // 因此先显示「正在识别」弹窗接管 key window，再收起覆盖窗口；
  // 弹窗层级低于覆盖窗口（floating < screen-saver），先显示不会在覆盖层上露出。
  // 其它平台保持原顺序：立即收起覆盖窗口，采集完成后再显示弹窗。
  if (isMac) showLoadingPopup(cached ? t('selection.loadingTranslating') : undefined)
  hideOcrSelectionWindow()
  try {
    // 命中会话识别结果时直接进入翻译管道：同一会话、同一选区、同一 OCR 设置下
    // 重识别只会得到相同文本，白白多花 200–600ms。查询必须早于裁剪，因为
    // cropOcrSnapshotSelection 会消费快照；直接翻译（未先识别）时缓存为空，仍走原路径。
    if (cached) {
      ocrSessionResultCache.clear()
      // 命中路径跳过了 cropOcrSnapshotSelection，必须在这里显式释放快照，
      // 否则翻译结束后整屏快照会一直驻留到下一次会话开始。
      latestOcrSnapshot = null
      // 与未命中路径一致：无论 hide 事件是否同步派发，都显式恢复普通划词监听。
      restoreSelectionListener()
      // 未命中路径在裁剪完成后为 Windows 显示 loading 弹窗；命中路径跳过了裁剪，
      // 这里补上同样的反馈，避免翻译期间界面上没有任何进度提示。
      if (!isMac) showLoadingPopup(t('selection.loadingTranslating'))
      const cachedResult = await translateRecognizedOcrResult(
        cached,
        settings,
        showRecognizedOcrPopup,
        sendOcrDelta
      )
      if (requestId !== latestTranslationRequest || closeVersion !== getPopupCloseVersion()) return
      showOcrTranslationResult(cachedResult, settings, requestId, anchor)
      return
    }
    const imageBytes = await cropOcrSnapshotSelection(bounds)
    restoreSelectionListener()
    if (!isMac) showLoadingPopup()
    const result = await processOcrImageBytes(
      imageBytes,
      settings,
      showRecognizedOcrPopup,
      sendOcrDelta
    )
    if (requestId !== latestTranslationRequest || closeVersion !== getPopupCloseVersion()) return
    showOcrTranslationResult(result, settings, requestId, anchor)
  } catch (error) {
    latestOcrSnapshot = null
    ocrSessionResultCache.clear()
    restoreSelectionListener()
    if (requestId !== latestTranslationRequest || closeVersion !== getPopupCloseVersion()) return
    const code = resolveOcrErrorCode(error)
    const message = error instanceof Error ? error.message : t('error.ocrFailed')
    showPopup({
      ok: false,
      origin: 'ocr',
      requestId,
      original: '',
      error: message,
      ocrCode: code,
      sourcePreference: settings.sourceLang,
      targetPreference: settings.targetLang,
      targetLang: settings.targetLang
    }, code === 'permission' ? 8000 : 5000, anchor)
    if (code === 'permission') {
      void shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture')
    }
  }
}


/**
 * 读取剪贴板图片并执行 OCR 翻译；无图片时给出专用提示。
 * @returns 翻译流程完成后的 Promise。
 * @author zhenghq
 */
export async function translateClipboardImage(): Promise<void> {
  if (!applicationServicesGate.isReady()) {
    return whenApplicationServicesReady(() => translateClipboardImage())
  }
  // 与手动翻译一致：显示弹窗前先记录源应用，供弹窗隐藏时交还前台。
  await rememberFrontmostAppIfInactiveAsync()
  const settings = getSettings()
  const anchor = screen.getCursorScreenPoint()
  const requestId = ++latestTranslationRequest
  latestTranslationOrigin = 'ocr'
  const closeVersion = getPopupCloseVersion()
  let deltaSequence = 0
  const clipboardImage = readClipboardImage(clipboard)
  if (clipboardImage.kind !== 'image' || !clipboardImage.png) {
    showPopup({
      ok: false,
      origin: 'ocr',
      requestId,
      original: '',
      error: t('error.noClipboardImage'),
      ocrCode: 'no-clipboard-image',
      sourcePreference: settings.sourceLang,
      targetPreference: settings.targetLang,
      targetLang: settings.targetLang
    }, 5000, anchor)
    return
  }

  showPopup({
    ok: true,
    origin: 'ocr',
    requestId,
    loading: true,
    original: t('selection.loadingClipboardImage'),
    sourcePreference: settings.sourceLang,
    targetPreference: settings.targetLang,
    targetLang: settings.targetLang
  }, 0, anchor)

  try {
    const sendOcrDelta = (delta: string): void => {
      if (requestId !== latestTranslationRequest || closeVersion !== getPopupCloseVersion()) return
      const payload: TranslateDeltaPayload = {
        origin: 'ocr',
        requestId,
        delta,
        sequence: deltaSequence,
        final: false
      }
      deltaSequence += 1
      sendPopupDelta(payload)
    }
    const result = await processOcrImageBytes(
      clipboardImage.png,
      settings,
      (recognized) => {
        if (requestId !== latestTranslationRequest || closeVersion !== getPopupCloseVersion()) return
        showRecognizedOcrText(recognized, settings, requestId, anchor)
      },
      sendOcrDelta
    )
    if (requestId !== latestTranslationRequest || closeVersion !== getPopupCloseVersion()) return
    showOcrTranslationResult(result, settings, requestId, anchor)
  } catch (error) {
    if (requestId !== latestTranslationRequest || closeVersion !== getPopupCloseVersion()) return
    const code = resolveOcrErrorCode(error)
    const message = error instanceof Error ? error.message : t('error.ocrFailed')
    showPopup({
      ok: false,
      origin: 'ocr',
      requestId,
      original: '',
      error: message,
      ocrCode: code,
      sourcePreference: settings.sourceLang,
      targetPreference: settings.targetLang,
      targetLang: settings.targetLang
    }, 5000, anchor)
  }
}
