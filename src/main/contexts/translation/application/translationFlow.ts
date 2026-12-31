/**
 * 主进程文本翻译与手动翻译流程。
 * @author zhenghq
 */
import { loadSettings, saveSettings, getSettings } from '../../settings/application/settings'
import { recordTranslationUsage, recordUsage, recordWebPageUsage } from '../../core/application/usageReporter'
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
import { validateManualTranslationText } from '../../../../shared/contexts/popup/domain/manualTranslationBehavior'
import { getAiConfiguration, getDingTalkConfiguration, whenApplicationServicesReady } from '../../core/application/mainRuntimeAccessors'
import { applicationServicesGate, t, translationRequestLifecycle } from '../../core/application/mainRuntimeState'
import { openAccessibilitySettings } from '../../selection/application/accessibilityRecovery'
import { releaseSelectionInteraction } from '../../settings/application/settingsWindowLifecycle'


/**
 * 翻译指定文本，并使用请求序号和关闭版本阻止旧结果覆盖新结果或重新打开已关闭弹窗。
 * @param text 待翻译文本。
 * @param anchor 首次展示弹窗时使用的选区锚点。
 * @param preferences 可选的语言偏好。
 * @param origin 当前展示来源；仅划词使用用户通道排序，其他来源沿用兼容策略。
 * @param interactionToken 当前选区交互 token；省略时不释放选区交互状态。
 * @param historyOrigin 写入统一历史时使用的来源；默认与展示来源一致。
 * @param usageOrigin 使用量统计来源；快捷键单独计数，其余默认随历史来源。
 * @returns 翻译流程完成后的 Promise。
 * @author zhenghq
 */
export async function translateText(
  text: string,
  anchor?: { x: number; y: number },
  preferences?: { sourceLang: string; targetLang: string },
  origin: TranslationOrigin = 'selection',
  interactionToken?: number,
  historyOrigin: TranslationOrigin = origin,
  usageOrigin: TranslationOrigin | 'hotkey' = historyOrigin
): Promise<void> {
  if (!applicationServicesGate.isReady()) {
    return whenApplicationServicesReady(() => translateText(text, anchor, preferences, origin, interactionToken, historyOrigin, usageOrigin))
  }
  const settings = getSettings()
  const sourcePreference = preferences?.sourceLang ?? settings.sourceLang
  const targetPreference = preferences?.targetLang ?? settings.targetLang
  const pair = resolveLanguagePair(text, sourcePreference, targetPreference)
  const requestSettings: Settings = {
    ...(origin === 'selection' ? settings : legacyTranslationSettings(settings, origin === 'manual')),
    sourceLang: pair.sourceLang,
    targetLang: pair.targetLang
  }
  const requestId = ++latestTranslationRequest
  const abortController = translationRequestLifecycle.begin()
  latestTranslationOrigin = origin
  const closeVersion = getPopupCloseVersion()
  if (origin === 'selection') {
    lastSelectedText = text
    if (anchor) lastSelectionAnchor = anchor
  }
  showPopup(
    {
      ok: true,
      origin,
      requestId,
      loading: true,
      original: text,
      sourceLang: pair.sourceLang,
      targetLang: pair.targetLang,
      sourcePreference,
      targetPreference,
      ocrText: origin === 'ocr' ? text : undefined,
      ocrRawText: origin === 'ocr' ? text : undefined,
      ocrEngine: origin === 'ocr' ? lastOcrEngine : undefined
    },
    0,
    anchor,
    // 选区取词刚通过 open -b 交还前台，加载态若立即 win.show() 会与交还动作
    // 竞争并产生迟到的 blur；等最终翻译结果到达后再激活，避免弹窗一闪即关。
    origin !== 'selection'
  )
  try {
    const dingTalkCredentials = settings.dingTalkEnabled
      ? getDingTalkConfiguration().getCredentialsSnapshot()
      : null
    const aiApiKey = settings.aiEnabled ? getAiConfiguration().getApiKey() : null
    let deltaSequence = 0
    const output = await translateStream(
      text, requestSettings, dingTalkCredentials, aiApiKey,
      {
        signal: abortController.signal,
        onDelta: (delta) => {
          if (requestId !== latestTranslationRequest || closeVersion !== getPopupCloseVersion()) return
          const payload: TranslateDeltaPayload = {
            origin,
            requestId,
            delta,
            sequence: deltaSequence,
            final: false
          }
          deltaSequence += 1
          sendPopupDelta(payload)
        }
      }
    )
    if (requestId !== latestTranslationRequest || closeVersion !== getPopupCloseVersion()) return
    if (output.translation.trim()) recordTranslationUsage(usageOrigin, output.provider, pair.targetLang)
    const historyEntry = await translationHistory.record(text, output, pair, historyOrigin)
    if (requestId !== latestTranslationRequest || closeVersion !== getPopupCloseVersion()) return
    showPopup(
      {
        ok: true,
        origin,
        requestId,
        historyId: historyEntry?.id,
        original: text,
        translation: output.translation,
        detectedLang: output.detectedLang,
        sourceLang: pair.sourceLang,
        targetLang: pair.targetLang,
        sourcePreference,
        targetPreference,
        provider: output.provider,
        channel: output.channel,
        channelId: output.channelId,
        ocrText: origin === 'ocr' ? text : undefined,
        ocrRawText: origin === 'ocr' ? text : undefined,
        ocrEngine: origin === 'ocr' ? lastOcrEngine : undefined
      },
      settings.autoHideMs, anchor
    )
  } catch (e) {
    if (requestId !== latestTranslationRequest || closeVersion !== getPopupCloseVersion()) return
    handleTranslateError(
      e as Error,
      requestSettings,
      anchor,
      { sourceLang: sourcePreference, targetLang: targetPreference },
      { origin, requestId, original: text }
    )
  } finally {
    translationRequestLifecycle.finish(abortController)
    if (interactionToken !== undefined) releaseSelectionInteraction(interactionToken)
  }
}


/**
 * 展示翻译异常，并在缺少辅助功能权限时打开系统设置。
 * @param err 翻译或取词异常。
 * @param settings 当前翻译设置。
 * @param anchor 弹窗定位锚点。
 * @param preferences 弹窗中需要回显的语言偏好。
 * @param context 翻译来源、请求序号和原文上下文。
 * @returns 无返回值。
 * @author zhenghq
 */
export function handleTranslateError(
  err: Error,
  settings: Settings,
  anchor?: { x: number; y: number },
  preferences?: { sourceLang: string; targetLang: string },
  context?: { origin: TranslationOrigin; requestId: number; original: string }
): void {
  const common = {
    origin: context?.origin ?? 'selection',
    requestId: context?.requestId,
    original: context?.original,
    sourcePreference: preferences?.sourceLang ?? settings.sourceLang,
    targetPreference: preferences?.targetLang ?? settings.targetLang,
    targetLang: settings.targetLang,
    ocrText: context?.origin === 'ocr' ? context.original : undefined,
    ocrRawText: context?.origin === 'ocr' ? context.original : undefined,
    ocrEngine: context?.origin === 'ocr' ? lastOcrEngine : undefined
  }
  if (err instanceof PermissionError) {
    showPopup(
      {
        ok: false,
        error: t('error.accessibilityPermission'),
        ...common
      },
      8000,
      anchor
    )
    openAccessibilitySettings()
  } else {
    showPopup(
      { ok: false, error: err.message || t('error.translationFailed'), ...common },
      5000,
      anchor
    )
  }
}


/**
 * 显示并固定手动翻译模式，取消自动隐藏并通知 Renderer 聚焦原文输入框。
 * @returns 无返回值。
 * @author zhenghq
 */
export async function openManualTranslation(): Promise<void> {
  if (!applicationServicesGate.isReady()) {
    return whenApplicationServicesReady(() => openManualTranslation())
  }
  // 托盘入口触发时本应用未必已在前台：弹窗 show() 会激活应用，
  // 若没有源应用记录，关闭弹窗时系统会把设置页提升为 key window 顶到最前。
  await rememberFrontmostAppIfInactiveAsync()
  setPopupPinned(true)
  showManualTranslationPopup()
}


/**
 * 校验并提交手动翻译请求，非法输入只返回脱敏错误且不调用翻译运行时。
 * @param request Renderer 传入的未知请求负载。
 * @returns 翻译流程完成后的 Promise。
 * @author zhenghq
 */
export async function translateManualRequest(request: unknown): Promise<void> {
  const raw = request && typeof request === 'object'
    ? request as Partial<ManualTranslateRequest>
    : {}
  const text = raw.text
  const validationError = validateManualTranslationText(text, mainI18n?.translator)
  const settings = getSettings()
  const sourceLang = typeof raw.sourceLang === 'string' && raw.sourceLang
    ? raw.sourceLang
    : settings.sourceLang
  const targetLang = typeof raw.targetLang === 'string' && raw.targetLang
    ? raw.targetLang
    : settings.targetLang

  if (validationError) {
    const requestId = ++latestTranslationRequest
    latestTranslationOrigin = 'manual'
    showPopup({
      ok: false,
      origin: 'manual',
      requestId,
      original: typeof text === 'string' ? text : '',
      sourcePreference: sourceLang,
      targetPreference: targetLang,
      targetLang,
      error: validationError
    }, 0)
    return
  }

  await requestManualTranslation(text as string, sourceLang, targetLang)
}


/**
 * 在重后台服务就绪后提交手动翻译，确保语言与翻译通道已经可用。
 * @param text 已通过校验的原文。
 * @param sourceLang 源语言偏好。
 * @param targetLang 目标语言偏好。
 * @returns 翻译流程完成后的 Promise。
 * @author zhenghq
 */
export async function requestManualTranslation(
  text: string,
  sourceLang: string,
  targetLang: string
): Promise<void> {
  if (!applicationServicesGate.isReady()) {
    return whenApplicationServicesReady(() => requestManualTranslation(text, sourceLang, targetLang))
  }
  await translateText(text, undefined, { sourceLang, targetLang }, 'manual')
}
