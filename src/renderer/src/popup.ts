import { LANGUAGES, langLabel, localizedLanguages } from '../../shared/langs'
import {
  getTranslationChannels,
  isTranslationChannelAvailable,
  translationChannelLabel,
  translationProviderLabel
} from '../../shared/translationProviders'
import {
  beginManualTranslation,
  canSubmitManualTranslation,
  clearManualTranslation,
  createManualTranslationState,
  failManualTranslation,
  insertManualClipboardText,
  updateManualDraft,
  validateManualTranslationText,
  type ManualTranslationState
} from '../../shared/manualTranslationBehavior'
import { observeTripleSpace, type TripleSpaceState } from '../../shared/tripleSpaceTrigger'
import type {
  DocumentPlatformCapability,
  PronunciationDefinition,
  PronunciationResult,
  PronunciationVariant,
  Settings,
  TranslateDeltaPayload,
  TranslatePayload,
  TranslationHistoryEntry
} from '../../shared/types'
import {
  POPUP_AUTO_SIZE_LIMITS,
  isCompactPopupHeight,
  resolveNaturalHeightWithWorkspaceOverflow
} from '../../shared/popupAutoSize'
import { bindPopupMenu } from './popupMenu'
import { createPopupHistoryRows, searchPopupHistory } from './popupHistoryList'
import { bindPopupTooltips } from './popupTooltip'
import { createThrottledScheduler } from '../../shared/throttledScheduler'
import {
  parsePronunciationWord,
  splitPronunciationText
} from '../../shared/pronunciationWord'
import {
  appendProgressiveText,
  createProgressiveRevealState,
  finalizeProgressiveText,
  nextRevealLength,
  resolveRevealStepMs,
  settleProgressiveText,
  shouldPreservePartialReveal,
  type ProgressiveRevealState
} from '../../shared/progressiveReveal'
import {
  createSpeechController,
  hasEdgeSpeechText,
  resolveSpeechLanguage,
  type SpeechController,
  type SpeechSynthesisLike,
  type SpeechUtteranceLike
} from './speech'
import {
  createEdgePlaybackController,
  type EdgeAudioLike,
  type EdgePlaybackController
} from './edgeSpeechPlayback'
import { startThemeRuntime } from './theme'
import { startLocaleRuntime } from './locale'
import { applyWin7CompatibilityAttribute } from './runtimeCompatibility'
import {
  beginPronunciationLookup,
  closePronunciationCard,
  createPronunciationCardState,
  selectPronunciationVariant,
  settlePronunciationLookup,
  type PronunciationCardContext,
  type PronunciationCardState
} from './pronunciationCard'
import { computePronunciationCardPlacement } from './pronunciationCardPosition'
import {
  createPronunciationClickGate,
  createPronunciationInteractionDeduper,
  shouldLookupPronunciationWord
} from './pronunciationInteraction'
import {
  createPronunciationPlaybackCoordinator,
  type PronunciationPlaybackLease,
  type PronunciationPlaybackTarget
} from './pronunciationPlayback'
import { startPronunciationSpeechFallback } from './pronunciationSpeechFallback'

applyWin7CompatibilityAttribute()
startThemeRuntime(window.api)
const localeRuntime = startLocaleRuntime(window.api)

/**
 * 使用当前界面语言翻译词条。
 * @param key 语义化词条 key。
 * @param params 可选插值参数。
 * @returns 当前语言下的词条文本。
 * @author zhenghq
 */
function t(key: string, params?: Record<string, string | number>): string {
  return localeRuntime.translator.t(key, params)
}

const languagePickerEl = document.getElementById('language-picker') as HTMLElement
const popupMenuAnchor = document.getElementById('popup-menu-anchor') as HTMLElement
const sourceLangEl = document.getElementById('source-lang') as HTMLSelectElement
const targetLangEl = document.getElementById('target-lang') as HTMLSelectElement
const selectionViewEl = document.getElementById('selection-view') as HTMLElement
const manualViewEl = document.getElementById('manual-view') as HTMLElement
const historyViewEl = document.getElementById('history-view') as HTMLElement
const historyTitleEl = document.getElementById('history-title') as HTMLElement
const historyListEl = document.getElementById('history-list') as HTMLElement
const historySearchEl = document.getElementById('history-search') as HTMLInputElement
const historyEmptyEl = document.getElementById('history-empty') as HTMLElement
const historyStatusEl = document.getElementById('history-status') as HTMLElement
const historyMenuAnchor = document.getElementById('history-menu-anchor') as HTMLElement
const historyMenuToggle = document.getElementById('history-menu-toggle') as HTMLButtonElement
const historyMenuEl = document.getElementById('history-menu') as HTMLElement
const historyConfirmEl = document.getElementById('history-confirm') as HTMLElement
const historyConfirmMessage = document.getElementById('history-confirm-message') as HTMLElement
const historyConfirmCancel = document.getElementById('history-confirm-cancel') as HTMLButtonElement
const historyConfirmRemove = document.getElementById('history-confirm-remove') as HTMLButtonElement
const historyCategories = {
  unstarred: document.getElementById('history-unstarred') as HTMLButtonElement,
  starred: document.getElementById('history-starred') as HTMLButtonElement
}
const historyCounts = {
  unstarred: document.getElementById('history-unstarred-count') as HTMLElement,
  starred: document.getElementById('history-starred-count') as HTMLElement
}
const historyClearUnfavoritedBtn = document.getElementById('history-clear-unfavorited') as HTMLButtonElement
const historyBtn = document.getElementById('open-history') as HTMLButtonElement
const historyMenu = bindPopupMenu(historyMenuToggle, historyMenuEl)
const sourceSectionHeadEl = document.getElementById('source-section-head') as HTMLElement
const sourceSectionLabelEl = document.getElementById('source-section-label') as HTMLElement
const resultEl = document.getElementById('result') as HTMLElement
const originalEl = document.getElementById('original') as HTMLElement
const readOriginalBtn = document.getElementById('read-original') as HTMLButtonElement
const sourcePlayIcons = readOriginalBtn.querySelectorAll('.source-speech-play-icon')
const sourceStopIcon = readOriginalBtn.querySelector('.source-speech-stop-icon') as SVGElement
const selectionSourceActionsEl = document.getElementById('selection-source-actions') as HTMLElement
const selectionSourceGroupEl = document.getElementById('selection-source-group') as HTMLElement
const copyOriginalBtn = document.getElementById('copy-original') as HTMLButtonElement
const clearSelectionBtn = document.getElementById('clear-selection') as HTMLButtonElement
const favoriteSelectionBtn = document.getElementById('favorite-selection') as HTMLButtonElement
const resultSectionLabelEl = document.getElementById('result-section-label') as HTMLElement
const selectionProviderSlotEl = document.getElementById('selection-provider-slot') as HTMLElement
const selectionResultActionsEl = document.getElementById('selection-result-actions') as HTMLElement
const retranslateSelectionBtn = document.getElementById('retranslate-selection') as HTMLButtonElement
const toggleTranslationBtn = document.getElementById('toggle-translation') as HTMLButtonElement
const providerBarEl = document.getElementById('popup-provider-bar') as HTMLElement
const footerProviderSlotEl = document.getElementById('footer-provider-slot') as HTMLElement
const footerActionsEl = document.getElementById('footer-actions') as HTMLElement
const pronunciationCardEl = document.getElementById('pronunciation-card') as HTMLElement
/** 音标卡浮层的定位基准：弹窗根节点。 */
const popupRootEl = document.getElementById('popup') as HTMLElement
const popupResizeHandleEl = document.getElementById('popup-resize-handle') as HTMLElement
const pronunciationWordEl = document.getElementById('pronunciation-word') as HTMLElement
const pronunciationVariantsEl = document.getElementById('pronunciation-variants') as HTMLElement
const pronunciationCloseBtn = document.getElementById('pronunciation-close') as HTMLButtonElement
const statusEl = document.getElementById('status') as HTMLElement
const translationProviderEl = document.getElementById('translation-provider') as HTMLSelectElement
const copyBtn = document.getElementById('copy') as HTMLButtonElement
const manualModeBtn = document.getElementById('manual-mode') as HTMLButtonElement
const speakBtn = document.getElementById('speak') as HTMLButtonElement
const speakPlayIcons = speakBtn.querySelectorAll('.speak-play-icon')
const speakStopIcon = speakBtn.querySelector('.speak-stop-icon') as SVGElement
const speakLabelEl = document.getElementById('speak-label') as HTMLElement
const manualSourceEl = document.getElementById('manual-source') as HTMLTextAreaElement
const manualSourceActionsEl = document.getElementById('manual-source-actions') as HTMLElement
const manualSourceEndEl = document.getElementById('manual-source-end') as HTMLElement
const manualProviderSlotEl = document.getElementById('manual-provider-slot') as HTMLElement
const manualResultActionsEl = document.getElementById('manual-result-actions') as HTMLElement
const manualClearBtn = document.getElementById('manual-clear') as HTMLButtonElement
const manualCountEl = document.getElementById('manual-count') as HTMLElement
const manualSubmitBtn = document.getElementById('manual-submit') as HTMLButtonElement
const manualResultEl = document.getElementById('manual-result') as HTMLElement
const manualStaleEl = document.getElementById('manual-stale') as HTMLElement
const ocrSourceEl = document.getElementById('ocr-source') as HTMLElement
const ocrSourceLabelEl = document.getElementById('ocr-source-label') as HTMLElement
const ocrSourceTextEl = document.getElementById('ocr-source-text') as HTMLElement
const ocrEngineBadgeEl = document.getElementById('ocr-engine-badge') as HTMLElement
const pinBtn = document.getElementById('pin') as HTMLButtonElement
const webReaderBtn = document.getElementById('open-web-reader') as HTMLButtonElement
const documentTranslationBtn = document.getElementById('open-document-translation') as HTMLButtonElement
const settingsBtn = document.getElementById('open-settings') as HTMLButtonElement
const closeBtn = document.getElementById('close') as HTMLButtonElement
const popupMenu = bindPopupMenu(
  document.getElementById('popup-menu-toggle') as HTMLButtonElement,
  document.getElementById('popup-menu') as HTMLElement
)
const popupTooltips = bindPopupTooltips(
  document.getElementById('popup') as HTMLElement,
  document.getElementById('popup-tooltip') as HTMLElement
)

let lastTranslation = ''
let lastOriginal = ''
let lastOcrText = ''
let selectionStatus = ''
let selectionSourceLangCode: string | null = null
/** 原文朗读使用的源语言快照，严格按 detectedLang ?? sourceLang 取值。 */
let selectionOriginalSpeechLanguage = 'auto'
let selectionTargetLangCode = ''
let selectionProvider: TranslatePayload['provider'] | undefined
let currentSelectionOrigin: TranslatePayload['origin'] = 'selection'
let selectionLoading = false
let translationCollapsed = false
let selectionToolbarRetranslation: object | null = null
/** 收藏关联属于单次成功结果；即使后续翻译返回同一个 ID，也不会复用旧关联对象。 */
interface TranslationHistoryLink {
  id: string
  entry: TranslationHistoryEntry | null
  busy: 'loading' | 'writing' | null
}
let manualStatus = ''
let manualSourceLangCode: string | null = null
let manualTargetLangCode = ''
let manualProvider: TranslatePayload['provider'] | undefined
let statusTimer: ReturnType<typeof setTimeout> | null = null
let pinned = false
let currentSettings: Settings | null = null
/** 保留已知通道的原始模型名，避免模型删除后仍展示的译文丢失来源；不缓存本地化前缀。 @author zhenghq */
const popupAiModelNames = new Map<string, string>()
let documentTranslationCapability: DocumentPlatformCapability | null = null
let mode: 'selection' | 'manual' = 'selection'
/** 历史面板是否打开；独立于翻译模式，关闭后恢复此前视图。 */
let historyOpen = false
/** 当前从主进程加载的统一翻译历史。 */
let translationHistory: TranslationHistoryEntry[] = []
/** 历史列表请求序号，用于丢弃迟到的旧响应。 */
let historyLoadSequence = 0
type HistoryCategory = keyof typeof historyCategories
type HistoryRemoval = { action: 'clear' } | { action: 'delete'; id: string }
type HistoryWrite = HistoryRemoval | { action: 'favorite'; id: string }
const historyCategoryState: Record<HistoryCategory, { query: string; expandedId: string | null; scrollTop: number }> = {
  unstarred: { query: '', expandedId: null, scrollTop: 0 },
  starred: { query: '', expandedId: null, scrollTop: 0 }
}
let historyCategory: HistoryCategory = 'unstarred'
let historyConfirmation: { request: HistoryRemoval; trigger: HTMLButtonElement } | null = null
let historyWriting = false
let manualState: ManualTranslationState = createManualTranslationState()
let selectionSpeechLanguage = ''
let manualSpeechLanguage = ''
let speechOperationId = 0
let lastRequestedAutoSize = { width: 0, height: 0 }
/** 人工缩放之后禁用任何内容触发的自动尺寸测量。 */
let manuallySized = false
/** 用户拖动角标时的起始指针及窗口尺寸；置空表示不在拖拽。 */
let popupResizeDrag: {
  pointerId: number
  screenX: number
  screenY: number
  width: number
  height: number
} | null = null
/** 划词结果的渐进展示状态。 */
let selectionReveal: ProgressiveRevealState = createProgressiveRevealState()
/** 手动翻译结果的渐进展示状态。 */
let manualReveal: ProgressiveRevealState = createProgressiveRevealState()
let revealTimer: ReturnType<typeof setTimeout> | null = null
let revealTarget: 'selection' | 'manual' | null = null
let revealSequence = 0
/** 当前划词渐进展示状态所属的请求序号，用于失败时只保留本请求的片段。 */
let selectionRevealRequestId = 0
/** 音标卡当前状态。 */
let pronunciationCard: PronunciationCardState = createPronunciationCardState()
/** 音标卡浮层当前贴靠的触发词元素。 */
let pronunciationAnchorEl: HTMLElement | null = null
/** 当前音标查询序号；关闭或切换单词后旧结果会被丢弃。 */
let pronunciationLookupSequence = 0
/** 当前音标查询对应的主进程请求 ID。 */
let pronunciationLookupRequestId = ''
/** 当前单词音频下载对应的主进程请求 ID。 */
let pronunciationAudioRequestId = ''
/** 当前单词播放的临时音频与 Blob URL。 */
let wordAudio: HTMLAudioElement | null = null
let wordAudioUrl = ''
/** 当前单词播放对应的会话租约，用于忽略迟到音频。 */
let wordPlaybackLease: PronunciationPlaybackLease | null = null
/** 当前正在播放的音标变体 ID，用于同步发音按钮的可访问状态。 */
let activeVariantId: string | null = null
/** 指针按下位置，用于区分单击与拖拽。 */
let originalPointerStart: { x: number; y: number } | null = null
/** 最近一次原文指针移动距离；超过阈值后禁止本次 click 触发查词。 */
let originalPointerTravel = 0
/** 原文单击/双击门控，避免双击第一次 click 提前查词。 */
const originalClickGate = createPronunciationClickGate({
  delayMs: 250,
  schedule: (callback) => window.setTimeout(callback, 250),
  cancel: (timer) => window.clearTimeout(timer as number)
})
/** 译文单击/双击门控，避免双击第一次 click 提前查词。 */
const translationClickGate = createPronunciationClickGate({
  delayMs: 250,
  schedule: (callback) => window.setTimeout(callback, 250),
  cancel: (timer) => window.clearTimeout(timer as number)
})
/** 原文与译文共用的同词短时去重器，避免一次交互被重复激活。 */
const pronunciationInteractionDeduper = createPronunciationInteractionDeduper({
  windowMs: 350
})
/** 译文区指针按下位置，用于区分单击与拖拽。 */
let translationPointerStart: { x: number; y: number } | null = null
/** 最近一次译文指针移动距离。 */
let translationPointerTravel = 0

const speechSynthesisApi: SpeechSynthesisLike | null = 'speechSynthesis' in window
  ? window.speechSynthesis as unknown as SpeechSynthesisLike
  : null
const systemSpeechController: SpeechController = createSpeechController({
  synthesis: speechSynthesisApi,
  getMessage: (key: string) => t(key),
  createUtterance(text: string): SpeechUtteranceLike {
    return new SpeechSynthesisUtterance(text) as unknown as SpeechUtteranceLike
  },
  onSpeakingChange: () => syncSpeechButton(),
  onComplete: () => flashStatus(t('popup.speechCompleted')),
  onError: (message: string) => flashStatus(message)
})
const edgeSpeechController: EdgePlaybackController = createEdgePlaybackController({
  getMessage: (key: string) => t(key),
  /**
   * 发起可取消的 Edge 片段合成请求。
   * @param text 待合成的文本片段。
   * @param language 朗读语言。
   * @param signal 当前片段的取消信号。
   * @param ipa 可选 IPA 音标。
   * @param chunk 播放目标和片段序号，用于诊断。
   * @returns 合成结果，或已取消状态。
   * @author zhenghq
   */
  synthesize: (text, language, signal, ipa, chunk) => {
    const requestId = `${Date.now()}-${Math.random().toString(16).slice(2)}`
    let aborted = signal?.aborted === true

    /**
     * 将 Renderer 内的取消信号转换为可跨 contextBridge 传递的请求标识。
     * @returns 无返回值。
     * @author zhenghq
     */
    const abort = (): void => {
      aborted = true
      window.api.cancelEdgeSpeech(requestId)
    }

    signal?.addEventListener('abort', abort, { once: true })
    if (aborted) return Promise.resolve({ ok: false, error: t('popup.edgeSpeechCancelled') })
    return window.api
      .synthesizeEdgeSpeech(text, language, requestId, ipa, chunk)
      .then((result) => aborted
        ? { ok: false, error: t('popup.edgeSpeechCancelled') }
        : result)
      .finally(() => signal?.removeEventListener('abort', abort))
  },
  createAudio(url: string): EdgeAudioLike {
    const audio = document.createElement('audio')
    audio.preload = 'auto'
    audio.volume = 1
    audio.muted = false
    audio.src = url
    document.body.append(audio)
    return audio as unknown as EdgeAudioLike
  },
  createObjectUrl: (blob) => URL.createObjectURL(blob),
  revokeObjectUrl: (url) => URL.revokeObjectURL(url),
  createAudioContext: () => {
    try {
      return typeof AudioContext === 'function' ? new AudioContext() : null
    } catch {
      return null
    }
  },
  onSynthesisStart: () => flashStatus(t('popup.edgeSpeechRequesting'), 20_000),
  onAudioReady: (byteLength) => flashStatus(t('popup.edgeAudioReceived', { bytes: byteLength }), 5000),
  onPlaybackStart: () => flashStatus(t('popup.edgeSpeechPlaying'), 5000),
  onSpeakingChange: () => syncSpeechButton(),
  onComplete: () => flashStatus(t('popup.speechCompleted'))
})

/**
 * 释放单词词典音频对象与临时 Blob URL。
 * @returns 无返回值。
 * @author zhenghq
 */
function releaseWordAudio(): void {
  wordPlaybackLease = null
  if (wordAudio) {
    wordAudio.onended = null
    wordAudio.onerror = null
    wordAudio.pause()
    wordAudio.removeAttribute('src')
    wordAudio.load()
    wordAudio.remove()
    wordAudio = null
  }
  if (wordAudioUrl) {
    URL.revokeObjectURL(wordAudioUrl)
    wordAudioUrl = ''
  }
}

/**
 * 取消当前单词音频下载并清空请求 ID。
 * @returns 无返回值。
 * @author zhenghq
 */
function cancelPronunciationAudioRequest(): void {
  if (pronunciationAudioRequestId) {
    window.api.cancelPronunciationRequest(pronunciationAudioRequestId)
    pronunciationAudioRequestId = ''
  }
}

/**
 * 取消当前音标查询并清空请求 ID。
 * @returns 无返回值。
 * @author zhenghq
 */
function cancelPronunciationLookup(): void {
  if (pronunciationLookupRequestId) {
    window.api.cancelPronunciationRequest(pronunciationLookupRequestId)
    pronunciationLookupRequestId = ''
  }
}

/**
 * 停止所有播放目标并释放音频、语音和渐进资源。
 * @returns 无返回值。
 * @author zhenghq
 */
function stopPronunciationPlayback(): void {
  pronunciationPlayback.stop()
}

/**
 * 创建统一播放协调器，并在切换目标时释放对应的音频或语音资源。
 * @returns 无返回值。
 * @author zhenghq
 */
const pronunciationPlayback = createPronunciationPlaybackCoordinator({
  onStop: (target: PronunciationPlaybackTarget) => {
    if (target === 'word') {
      activeVariantId = null
      cancelPronunciationAudioRequest()
      releaseWordAudio()
      systemSpeechController.stop()
      edgeSpeechController.stop()
      renderPronunciationCard()
    }
    if (target === 'source') {
      stopTextPlayback()
    }
    if (target === 'translation') {
      stopSpeech()
      return
    }
    syncSpeechButton()
    syncSourceSpeechButton()
  }
})

/**
 * 判断系统或 Edge 语音控制器是否存在有效会话。
 * @returns 正在合成或播放时返回 true。
 * @author zhenghq
 */
function isSpeechPlaying(): boolean {
  return systemSpeechController.isSpeaking() || edgeSpeechController.isSpeaking()
}

/**
 * 初始化语言选择器、翻译 API 选择器和当前设置。
 * @returns 初始化完成后的 Promise。
 * @author zhenghq
 */
async function initializeSelectors(): Promise<void> {
  const languages = localizedLanguages(localeRuntime.locale)
  const sourceOptions = [{ code: 'auto', label: t('popup.autoDetect') }, ...languages]
  const targetOptions = [{ code: 'auto', label: t('popup.autoBilingual') }, ...languages]
  for (const language of sourceOptions) sourceLangEl.add(new Option(language.label, language.code))
  for (const language of targetOptions) targetLangEl.add(new Option(language.label, language.code))
  const settings = await window.api.getSettings()
  currentSettings = settings
  sourceLangEl.value = settings.sourceLang
  targetLangEl.value = settings.targetLang
  renderTranslationProviderOptions(settings)
  renderMode()
}

/**
 * 复用共享名称与现有 AI 词条，保留已删除模型的名称以展示尚存的译文来源。
 * @param id 通道或旧 API 标识。
 * @param settings 当前完整设置。
 * @returns 当前界面语言下的通道名称。
 * @author zhenghq
 */
function popupTranslationChannelLabel(id: string, settings: Settings): string {
  const label = translationChannelLabel(id, settings, localeRuntime.locale)
  if (!id.startsWith('ai:')) return label
  const model = settings.aiTranslationModels.find((item) => `ai:${item.id}` === id)
  if (model) popupAiModelNames.set(id, model.name)
  const modelName = popupAiModelNames.get(id)
  const aiLabel = translationProviderLabel('ai', localeRuntime.locale)
  return modelName
    ? `${aiLabel}（${modelName}）`
    : aiLabel
}

/**
 * 根据设置按用户顺序渲染独立模型和 API，自动选项固定置顶。
 * @param settings 当前完整设置。
 * @returns 无返回值。
 * @author zhenghq
 */
function renderTranslationProviderOptions(settings: Settings): void {
  translationProviderEl.replaceChildren()
  translationProviderEl.add(new Option(t('popup.autoSelect'), 'auto'))
  for (const channel of getTranslationChannels(settings)) {
    const available = isTranslationChannelAvailable(channel.id, settings)
    const providerLabel = popupTranslationChannelLabel(channel.id, settings)
    const option = new Option(
      available ? providerLabel : t('popup.providerDisabledLabel', { provider: providerLabel }),
      channel.id
    )
    option.disabled = !available
    translationProviderEl.add(option)
  }
  translationProviderEl.value = normalizePopupTranslationPreference(settings.preferredTranslationProvider, settings)
  if (!translationProviderEl.value) translationProviderEl.value = 'auto'
  renderTranslationProviderResult(
    mode === 'manual' ? manualProvider : selectionProvider,
    mode === 'manual' ? manualChannelId : selectionChannelId
  )
}

/**
 * 显示首选翻译 API 与实际命中的翻译通道。
 * @param actualProvider 本次实际完成翻译的 API。
 * @param channelId 本次实际完成翻译的具体模型通道，优先于旧 API 字段。
 * @returns 无返回值。
 * @author zhenghq
 */
function renderTranslationProviderResult(
  actualProvider?: TranslatePayload['provider'],
  channelId?: TranslatePayload['channelId']
): void {
  if (!currentSettings) return
  const preferredProvider = translationProviderEl.value || 'auto'
  const selectedOption = translationProviderEl.selectedOptions[0]
  if (!selectedOption) return
  const preferredLabel = popupTranslationChannelLabel(preferredProvider, currentSettings)
  const actualChannel = channelId || actualProvider
  if (!actualChannel) {
    selectedOption.textContent = selectedOption.disabled
      ? t('popup.providerDisabledLabel', { provider: preferredLabel })
      : preferredLabel
    translationProviderEl.title = t('popup.providerPreferred', { provider: preferredLabel })
    return
  }
  const actualLabel = popupTranslationChannelLabel(actualChannel, currentSettings)
  // 旧结果只携带 ai 时无法断言命中具体模型，不凭当前首选臆测同类降级。
  const legacyAiResult = !channelId && actualProvider === 'ai' && preferredProvider.startsWith('ai:')
  if (preferredProvider === 'auto') {
    selectedOption.textContent = t('popup.providerAutoActualShort', { provider: actualLabel })
    translationProviderEl.title = t('popup.providerAutoActual', { provider: actualLabel })
  } else if (preferredProvider !== actualChannel && !legacyAiResult) {
    selectedOption.textContent = `${preferredLabel} → ${actualLabel}`
    translationProviderEl.title = t('popup.providerFallbackActual', {
      preferred: preferredLabel,
      actual: actualLabel
    })
  } else {
    selectedOption.textContent = legacyAiResult ? actualLabel : preferredLabel
    translationProviderEl.title = t('popup.providerPreferredActual', {
      provider: legacyAiResult ? actualLabel : preferredLabel
    })
  }
}

/**
 * 在弹窗底部短暂显示操作状态。
 * @param message 需要展示的状态文本。
 * @returns 无返回值。
 * @author zhenghq
 */
function flashStatus(message: string, durationMs = 1400): void {
  const target = historyOpen ? historyStatusEl : statusEl
  target.textContent = message
  if (statusTimer) clearTimeout(statusTimer)
  statusTimer = setTimeout(() => {
    target.textContent = target === historyStatusEl ? '' : mode === 'manual' ? manualStatus : selectionStatus
    statusTimer = null
  }, durationMs)
}

/**
 * 获取当前模式下可复制或朗读的有效译文。
 * @returns 有效译文；当前没有可操作内容时返回空字符串。
 * @author zhenghq
 */
function getCurrentTranslation(): string {
  if (historyOpen) return ''
  if (mode === 'manual') {
    if (
      !manualState.translation
      || manualState.loading
      || Boolean(manualState.error)
      || manualState.stale
    ) return ''
    return manualState.translation
  }
  return lastTranslation
}

/** 返回当前视图的完整可操作原文，OCR 保留原始识别内容；无参数，历史视图返回空字符串。@author zhenghq */
function getCurrentOriginal(): string {
  if (historyOpen) return ''
  return mode === 'manual' ? manualState.draft : currentSelectionOrigin === 'ocr' ? lastOcrText : lastOriginal
}

/**
 * 获取当前译文对应的实际目标语言。
 * @returns 用于语音匹配的项目语言代码或语音语言代码。
 * @author zhenghq
 */
function getCurrentSpeechLanguage(): string {
  return mode === 'manual'
    ? manualSpeechLanguage || targetLangEl.value
    : selectionSpeechLanguage || targetLangEl.value
}

/**
 * 同步朗读按钮的禁用、按下、图标和无障碍状态。
 * @returns 无返回值。
 * @author zhenghq
 */
function syncSpeechButton(): void {
  const translation = getCurrentTranslation()
  const speaking =
    pronunciationPlayback.activeTarget() === 'translation' &&
    isSpeechPlaying()
  const disabled = !translation && !speaking
  speakBtn.disabled = disabled
  speakBtn.setAttribute('aria-pressed', String(pronunciationPlayback.activeTarget() === 'translation'))
  // 图标工具栏的提示从 aria-label 读取。@author zhenghq
  speakLabelEl.textContent = speaking ? t('popup.speechStop') : t('popup.speechRead')
  const label = speaking
    ? t('popup.speechStop')
    : disabled
      ? t('popup.speechUnavailable')
      : currentSettings?.speechProvider === 'edge'
        ? t('popup.speechEdgeHint')
        : systemSpeechController.canSpeak(getCurrentSpeechLanguage())
        ? t('popup.speechRead')
        : t('popup.speechSystemUnavailable')
  speakBtn.setAttribute('aria-label', label)
  for (const icon of speakPlayIcons) icon.toggleAttribute('hidden', speaking)
  speakStopIcon.toggleAttribute('hidden', !speaking)
  syncSelectionToolbar()
}

/**
 * 同步原文朗读按钮的可用、按下和无障碍状态。
 * @returns 无返回值。
 * @author zhenghq
 */
function syncSourceSpeechButton(): void {
  const available = Boolean(getCurrentOriginal().trim())
  const active = pronunciationPlayback.activeTarget() === 'source'
  readOriginalBtn.disabled = !available
  readOriginalBtn.setAttribute('aria-pressed', String(active))
  const label = active ? t('popup.speechStop') : t('popup.readOriginal')
  readOriginalBtn.setAttribute('aria-label', label)
  for (const icon of sourcePlayIcons) icon.toggleAttribute('hidden', active)
  sourceStopIcon.toggleAttribute('hidden', !active)
}

/** 判断是否展示划词与截图共用的翻译工具栏；无参数，返回可见状态。@author zhenghq */
function isSelectionToolbarVisible(): boolean {
  return mode === 'selection' && !historyOpen
}

/** 将既有控件移动到当前模式的约定插槽，并刷新折叠布局；无参数、无返回值。@author zhenghq */
function placeTranslationToolbars(): void {
  const selection = isSelectionToolbarVisible()
  const manual = mode === 'manual' && !historyOpen
  const providerSlot = manual ? manualProviderSlotEl : selection ? selectionProviderSlotEl : footerProviderSlotEl
  if (providerBarEl.parentElement !== providerSlot) providerSlot.append(providerBarEl)
  const actions = manual ? manualResultActionsEl : selection ? selectionResultActionsEl : footerActionsEl
  if (speakBtn.parentElement !== actions) {
    const anchor = selection ? retranslateSelectionBtn : null
    actions.insertBefore(speakBtn, anchor)
    actions.insertBefore(copyBtn, anchor)
  }
  const sourceGroup = manual ? manualSourceActionsEl : selectionSourceGroupEl
  if (readOriginalBtn.parentElement !== sourceGroup) {
    const anchor = manual ? manualClearBtn : clearSelectionBtn
    sourceGroup.insertBefore(readOriginalBtn, anchor)
    sourceGroup.insertBefore(copyOriginalBtn, anchor)
  }
  const favoriteSlot = manual ? manualSourceEndEl : selectionSourceActionsEl
  if (favoriteSelectionBtn.parentElement !== favoriteSlot) {
    favoriteSlot.insertBefore(favoriteSelectionBtn, manual ? manualCountEl : null)
  }
  selectionSourceActionsEl.hidden = !selection
  selectionProviderSlotEl.hidden = !selection
  selectionResultActionsEl.hidden = !selection
  resultSectionLabelEl.hidden = true
  resultEl.hidden = selection && translationCollapsed
}

/** 同步划词和手动工具栏的可用性和动态名称；无参数、无返回值。@author zhenghq */
function syncSelectionToolbar(): void {
  const selection = isSelectionToolbarVisible()
  const manual = mode === 'manual' && !historyOpen
  const visible = mode === 'selection' && !historyOpen
  const hasOriginal = Boolean(getCurrentOriginal().trim())
  const link = manual ? manualHistoryLink : selectionHistoryLink
  const canFavorite = (selection || (manual && Boolean(getCurrentTranslation()))) && Boolean(link?.entry)
  const starred = canFavorite && Boolean(link?.entry?.favorite)
  syncSourceSpeechButton()
  copyOriginalBtn.disabled = !getCurrentOriginal().trim()
  clearSelectionBtn.disabled = !selection || Boolean(selectionClearPending)
    || (!hasOriginal && !resultEl.textContent)
  favoriteSelectionBtn.disabled = !canFavorite || Boolean(link?.busy) || historyWriting
    || selectionHistoryLink?.busy === 'writing' || manualHistoryLink?.busy === 'writing'
  favoriteSelectionBtn.setAttribute('aria-pressed', String(starred))
  favoriteSelectionBtn.setAttribute('aria-label', t(starred ? 'popup.unfavoriteSelection' : 'popup.favoriteSelection'))
  retranslateSelectionBtn.disabled = !selection || !hasOriginal || selectionLoading
    || selectionResultsInvalidated || Boolean(selectionToolbarRetranslation || selectionClearPending)
  toggleTranslationBtn.disabled = !selection || !resultEl.textContent
  toggleTranslationBtn.setAttribute('aria-expanded', String(!translationCollapsed))
  toggleTranslationBtn.setAttribute('aria-label', t(translationCollapsed ? 'popup.expandTranslation' : 'popup.collapseTranslation'))
  // 各翻译来源在空态也保留相同的操作位置。@author zhenghq
  if (manual || selection) copyBtn.hidden = false
  else copyBtn.hidden = !visible || !lastTranslation
  copyBtn.disabled = !getCurrentTranslation()
  copyBtn.setAttribute('aria-label', t(manual ? 'popup.copyTranslation' : 'popup.copy'))
}

/** 折叠或展开译文正文并重新测量弹窗；无参数、无返回值。@author zhenghq */
function toggleSelectionTranslation(): void {
  if (toggleTranslationBtn.disabled) return
  translationCollapsed = !translationCollapsed
  if (translationCollapsed && pronunciationCard.context === 'translation') closePronunciation()
  placeTranslationToolbars()
  syncSelectionToolbar()
  requestAutoResize()
}

/**
 * 在播放自然结束或失败后结束对应协调器会话，并刷新三个播放入口。
 * @param target 已结束的播放目标。
 * @param lease 结束回调所属的播放会话租约。
 * @returns 无返回值。
 * @author zhenghq
 */
function finishPronunciationPlayback(
  target: PronunciationPlaybackTarget,
  lease: PronunciationPlaybackLease
): void {
  if (!lease.isCurrent() || pronunciationPlayback.activeTarget() !== target) return
  pronunciationPlayback.stop()
  if (target === 'word') activeVariantId = null
  renderPronunciationCard()
  syncSpeechButton()
  syncSourceSpeechButton()
}

/**
 * 使当前文本朗读会话失效，并同时停止 Edge 与系统语音。
 * @returns 无返回值。
 * @author zhenghq
 */
function stopTextPlayback(): void {
  speechOperationId += 1
  systemSpeechController.stop()
  edgeSpeechController.stop()
}

/**
 * 停止当前语音会话并立即刷新朗读按钮状态。
 * @returns 无返回值。
 * @author zhenghq
 */
function stopSpeech(): void {
  stopTextPlayback()
  syncSpeechButton()
}

/**
 * 设置音标交互状态；打开卡片时暂停自动隐藏，关闭后恢复原有计时。
 * @param active 是否正在查看或操作音标卡。
 * @returns 无返回值。
 * @author zhenghq
 */
function setPronunciationInteraction(active: boolean): void {
  window.api.setPronunciationInteraction(active)
}

/**
 * 判断当前模式是否支持划词正文的音标交互；无参数。
 * @returns 划词模式且不是 OCR 原文时返回 true。
 * @author zhenghq
 */
function canUseSourcePronunciation(): boolean {
  return mode === 'selection' && !historyOpen && currentSelectionOrigin !== 'ocr'
}

/**
 * 根据当前音标卡状态渲染卡片结构、加载态、空态和发音按钮。
 * @returns 无返回值。
 * @author zhenghq
 */
function renderPronunciationCard(): void {
  const visible = mode === 'selection'
    && currentSelectionOrigin !== 'ocr'
    && pronunciationCard.status !== 'hidden'
  pronunciationCardEl.hidden = !visible
  setPronunciationInteraction(visible)
  if (!visible) {
    requestAutoResize()
    return
  }

  pronunciationWordEl.textContent = pronunciationCard.word
  pronunciationVariantsEl.replaceChildren()
  const definitions = pronunciationCard.definitions
  if (pronunciationCard.status === 'loading') {
    const loading = document.createElement('span')
    loading.className = 'pronunciation-status'
    loading.textContent = t('popup.pronunciationLoading')
    pronunciationVariantsEl.append(loading)
    renderPronunciationDefinitions(definitions)
    positionPronunciationCard()
    requestAutoResize()
    return
  }
  if (pronunciationCard.status !== 'available' || pronunciationCard.variants.length === 0) {
    const empty = document.createElement('span')
    empty.className = 'pronunciation-status'
    empty.textContent = t('popup.pronunciationUnavailable')
    const fallback = createPronunciationWordPlayButton()
    const emptyRow = document.createElement('span')
    emptyRow.className = 'pronunciation-empty-row'
    emptyRow.append(empty, fallback)
    pronunciationVariantsEl.append(emptyRow)
    renderPronunciationDefinitions(definitions)
    positionPronunciationCard()
    requestAutoResize()
    return
  }

  for (const variant of pronunciationCard.variants) {
    const item = document.createElement('span')
    item.className = 'pronunciation-variant'
    item.dataset.variantId = variant.id
    const accent = document.createElement('span')
    accent.className = 'pronunciation-accent'
    accent.textContent = variant.accent === 'US'
      ? t('popup.pronunciationUS')
      : variant.accent === 'UK'
        ? t('popup.pronunciationUK')
        : t('popup.pronunciationOther')
    const ipa = document.createElement('span')
    ipa.className = 'pronunciation-ipa'
    ipa.textContent = variant.ipa
    item.append(accent, ipa)
    const play = document.createElement('button')
    play.type = 'button'
    play.className = 'pronunciation-play'
    play.dataset.variantId = variant.id
    const playing = pronunciationPlayback.activeTarget() === 'word' && activeVariantId === variant.id
    play.setAttribute('aria-pressed', String(playing))
    play.setAttribute('aria-label', playing
      ? t('popup.pronunciationPlayVariantPlaying', {
          word: pronunciationCard.word,
          accent: accent.textContent ?? ''
        })
      : t('popup.pronunciationPlayVariant', {
          word: pronunciationCard.word,
          accent: accent.textContent ?? ''
        }))
    play.textContent = playing ? '■' : '▶'
    item.append(play)
    pronunciationVariantsEl.append(item)
  }
  renderPronunciationDefinitions(definitions)
  positionPronunciationCard()
  requestAutoResize()
}

/**
 * 创建无音标时仍可触发单词 TTS 的播放按钮。
 * @returns 可访问的单词播放按钮。
 * @author zhenghq
 */
function createPronunciationWordPlayButton(): HTMLButtonElement {
  const button = document.createElement('button')
  button.type = 'button'
  button.className = 'pronunciation-play pronunciation-play-word'
  const playing = pronunciationPlayback.activeTarget() === 'word' && !activeVariantId
  button.setAttribute('aria-pressed', String(playing))
  button.setAttribute('aria-label', playing
    ? t('popup.pronunciationPlayWordPlaying', { word: pronunciationCard.word })
    : t('popup.pronunciationPlayWord', { word: pronunciationCard.word }))
  button.textContent = playing ? '■' : '▶'
  return button
}

/**
 * 将音标卡浮层定位到触发词附近：优先下方、空间不足时翻到上方并夹进弹窗可视区。
 * 触发词元素已随重新渲染离开文档时，立即关闭卡片避免浮层残影。
 * @returns 无返回值。
 * @author zhenghq
 */
function positionPronunciationCard(): void {
  if (pronunciationCardEl.hidden) return
  const anchorEl = pronunciationAnchorEl
  if (!anchorEl || !anchorEl.isConnected) {
    closePronunciation()
    return
  }
  const popupRect = popupRootEl.getBoundingClientRect()
  const anchorRect = anchorEl.getBoundingClientRect()
  const cardRect = pronunciationCardEl.getBoundingClientRect()
  // 绝对定位相对弹窗内边距盒，坐标换算需扣除边框厚度。
  const placement = computePronunciationCardPlacement({
    anchorRect: {
      left: anchorRect.left - popupRect.left - popupRootEl.clientLeft,
      top: anchorRect.top - popupRect.top - popupRootEl.clientTop,
      right: anchorRect.right - popupRect.left - popupRootEl.clientLeft,
      bottom: anchorRect.bottom - popupRect.top - popupRootEl.clientTop
    },
    cardSize: { width: cardRect.width, height: cardRect.height },
    popupSize: { width: popupRootEl.clientWidth, height: popupRootEl.clientHeight }
  })
  pronunciationCardEl.style.left = `${placement.left}px`
  pronunciationCardEl.style.top = `${placement.top}px`
}

/**
 * 把当前单词释义渲染到音标卡，没有释义时不创建空节点。
 * @param definitions 当前单词释义列表。
 * @returns 无返回值。
 * @author zhenghq
 */
function renderPronunciationDefinitions(definitions: PronunciationDefinition[]): void {
  const existing = pronunciationCardEl.querySelector('.pronunciation-definitions')
  existing?.remove()
  if (!Array.isArray(definitions) || definitions.length === 0) return
  const list = document.createElement('div')
  list.className = 'pronunciation-definitions'
  for (const definition of definitions) {
    list.append(createPronunciationDefinition(definition))
  }
  pronunciationCardEl.append(list)
}

/**
 * 创建单条释义节点，并区分词性和中英文来源。
 * @param definition 主进程返回的释义。
 * @returns 释义节点。
 * @author zhenghq
 */
function createPronunciationDefinition(definition: PronunciationDefinition): HTMLElement {
  const item = document.createElement('div')
  item.className = 'pronunciation-definition'
  item.lang = definition.language
  if (definition.partOfSpeech) {
    const pos = document.createElement('span')
    pos.className = 'pronunciation-definition-pos'
    pos.textContent = definition.partOfSpeech
    item.append(pos)
  }
  const text = document.createElement('span')
  text.className = 'pronunciation-definition-text'
  text.textContent = definition.text
  item.append(text)
  return item
}

/**
 * 关闭音标卡并清理当前查询、播放和自动隐藏交互状态。
 * @returns 无返回值。
 * @author zhenghq
 */
function closePronunciation(): void {
  pronunciationLookupSequence += 1
  cancelPronunciationLookup()
  cancelPronunciationAudioRequest()
  pronunciationCard = closePronunciationCard(pronunciationCard)
  if (pronunciationPlayback.activeTarget() === 'word') pronunciationPlayback.stop()
  activeVariantId = null
  releaseWordAudio()
  renderPronunciationCard()
}

/**
 * 查询并展示指定英文单词的音标；旧请求结果不会覆盖新单词。
 * @param word 待查询的英文单词。
 * @returns 查询完成后的 Promise。
 * @author zhenghq
 */
async function lookupPronunciation(
  word: string,
  context: PronunciationCardContext = 'source'
): Promise<void> {
  if (context === 'source' && !canUseSourcePronunciation()) return
  if (context === 'translation' && (mode !== 'selection' || currentSelectionOrigin === 'ocr')) return
  const parsed = parsePronunciationWord(word)
  if (!parsed) return
  if (
    pronunciationCard.word === parsed.word
    && pronunciationCard.context === context
    && pronunciationCard.status !== 'hidden'
  ) {
    renderPronunciationCard()
    return
  }
  stopPronunciationPlayback()
  const requestId = ++pronunciationLookupSequence
  cancelPronunciationLookup()
  const apiRequestId = `pronunciation-lookup-${requestId}`
  pronunciationLookupRequestId = apiRequestId
  pronunciationCard = beginPronunciationLookup(pronunciationCard, parsed.word, requestId, context)
  renderPronunciationCard()
  try {
    const result = await window.api.lookupPronunciation(parsed.word, apiRequestId)
    if (pronunciationLookupRequestId !== apiRequestId) return
    if (pronunciationLookupRequestId === apiRequestId) pronunciationLookupRequestId = ''
    if (requestId !== pronunciationLookupSequence) return
    pronunciationCard = settlePronunciationLookup(pronunciationCard, requestId, result)
    renderPronunciationCard()
  } catch {
    if (pronunciationLookupRequestId !== apiRequestId) return
    if (pronunciationLookupRequestId === apiRequestId) pronunciationLookupRequestId = ''
    if (requestId !== pronunciationLookupSequence) return
    const unavailable: PronunciationResult = {
      status: 'unavailable',
      word: parsed.word,
      language: 'en',
      variants: [],
      source: 'dictionaryapi'
    }
    pronunciationCard = settlePronunciationLookup(pronunciationCard, requestId, unavailable)
    renderPronunciationCard()
  }
}

/**
 * 立即使用当前语音偏好播放单词，不等待音标或释义查询结果。
 * @param word 待朗读的英文单词。
 * @returns 播放启动完成后的 Promise。
 * @author zhenghq
 */
async function playPronunciationWordImmediately(word: string): Promise<void> {
  const parsed = parsePronunciationWord(word)
  if (!parsed) return
  const toggle = pronunciationPlayback.toggle('word')
  if (toggle.action === 'stop') {
    activeVariantId = null
    renderPronunciationCard()
    return
  }
  const lease = toggle.lease
  if (!lease) return
  wordPlaybackLease = lease
  activeVariantId = null
  renderPronunciationCard()
  await fallbackWordSpeech(parsed.word, lease)
}

/**
 * 并行启动单词释义查询与发音，任一流程失败都不阻塞另一流程。
 * @param word 被点击的英文单词。
 * @param context 音标卡所在的原文或译文区域。
 * @param anchor 触发点击的单词节点。
 * @returns 无返回值。
 * @author zhenghq
 */
function activatePronunciationWord(word: string, context: PronunciationCardContext, anchor: HTMLElement | null): void {
  // 单击延迟执行；清空、折叠或切换模式后，旧词不再触发查词或播放。
  const section = context === 'source' ? originalEl : resultEl
  if (!canUseSourcePronunciation() || section.hidden || !anchor || !section.contains(anchor)) return
  if (!pronunciationInteractionDeduper.claim(word, context)) return
  pronunciationAnchorEl = anchor
  void lookupPronunciation(word, context)
  void playPronunciationWordImmediately(word)
}

/**
 * 将原文中的英文单词渲染为可点击片段，查询由用户点击后按需触发。
 * @param text 当前原文。
 * @returns 无返回值。
 * @author zhenghq
 */
function renderOriginalPronunciation(text: string): void {
  originalEl.textContent = text
  syncSourceSpeechButton()
  if (!canUseSourcePronunciation() || !text) return
  const segments = splitPronunciationText(text)
  if (!segments.some((segment) => segment.kind === 'word')) return
  originalEl.replaceChildren()
  for (const segment of segments) {
    if (segment.kind === 'text') {
      originalEl.append(document.createTextNode(segment.text))
      continue
    }
    const word = document.createElement('span')
    word.className = 'pronunciation-word-token'
    word.dataset.pronunciationWord = segment.word.word
    word.textContent = segment.text
    originalEl.append(word)
  }
}

/**
 * 将划词译文中的英文单词渲染为可点击片段，中文、数字和链接保持纯文本。
 * @param text 已稳定展示的完整译文。
 * @returns 无返回值。
 * @author zhenghq
 */
function renderTranslationPronunciation(text: string): void {
  if (mode !== 'selection' || currentSelectionOrigin === 'ocr') {
    resultEl.textContent = text
    return
  }
  const segments = splitPronunciationText(text)
  if (!segments.some((segment) => segment.kind === 'word')) {
    resultEl.textContent = text
    return
  }
  const fragment = document.createDocumentFragment()
  for (const segment of segments) {
    if (segment.kind === 'text') {
      fragment.append(document.createTextNode(segment.text))
      continue
    }
    const word = document.createElement('span')
    word.className = 'pronunciation-word-token translation-pronunciation-word'
    word.dataset.pronunciationWord = segment.word.word
    word.textContent = segment.text
    fragment.append(word)
  }
  resultEl.replaceChildren(fragment)
}

/**
 * 从事件目标中提取可查询的原文单词元素。
 * @param target 指针或点击事件目标。
 * @returns 单词元素；目标不是可查询词片段时返回 null。
 * @author zhenghq
 */
function getPronunciationWordTarget(target: EventTarget | null): HTMLElement | null {
  if (!(target instanceof Element)) return null
  const element = target.closest('.pronunciation-word-token, [data-pronunciation-word]')
  return element instanceof HTMLElement ? element : null
}

/**
 * 记录原文区指针按下位置，用于区分单击与拖拽选择。
 * @param event 原文区指针事件。
 * @returns 无返回值。
 * @author zhenghq
 */
function handleOriginalPointerDown(event: PointerEvent): void {
  originalPointerTravel = 0
  originalPointerStart = event.button === 0
    ? { x: event.clientX, y: event.clientY }
    : null
}

/**
 * 计算原文区指针移动距离，并在抬起时更新拖拽判定所需状态。
 * @param event 原文区指针事件。
 * @returns 无返回值。
 * @author zhenghq
 */
function handleOriginalPointerUp(event: PointerEvent): void {
  if (!originalPointerStart) return
  originalPointerTravel = Math.hypot(
    event.clientX - originalPointerStart.x,
    event.clientY - originalPointerStart.y
  )
}

/**
 * 在原文区按需查询被单击的英文单词，同时保留选择和复制行为。
 * @param event 原文区点击事件。
 * @returns 无返回值。
 * @author zhenghq
 */
function handleOriginalClick(event: MouseEvent): void {
  const wordTarget = getPronunciationWordTarget(event.target)
  const start = originalPointerStart
  const pointerTravel = start
    ? Math.max(originalPointerTravel, Math.hypot(event.clientX - start.x, event.clientY - start.y))
    : originalPointerTravel
  originalPointerStart = null
  const word = wordTarget?.dataset.pronunciationWord?.trim()
  if (!word) return
  if (!shouldLookupPronunciationWord({
    targetKind: 'word',
    hasSelection: Boolean(window.getSelection()?.toString().trim()),
    pointerTravel,
    clickCount: event.detail
  })) return
  originalClickGate.click(() => activatePronunciationWord(word, 'source', wordTarget))
}

/**
 * 记录译文区指针按下位置，用于区分单击与拖拽选择。
 * @param event 译文区指针事件。
 * @returns 无返回值。
 * @author zhenghq
 */
function handleTranslationPointerDown(event: PointerEvent): void {
  translationPointerTravel = 0
  translationPointerStart = event.button === 0
    ? { x: event.clientX, y: event.clientY }
    : null
}

/**
 * 计算译文区指针移动距离，并更新拖拽判定状态。
 * @param event 译文区指针事件。
 * @returns 无返回值。
 * @author zhenghq
 */
function handleTranslationPointerUp(event: PointerEvent): void {
  if (!translationPointerStart) return
  translationPointerTravel = Math.hypot(
    event.clientX - translationPointerStart.x,
    event.clientY - translationPointerStart.y
  )
}

/**
 * 在译文区按需查询被单击的英文单词，同时保留选择和复制行为。
 * @param event 译文区点击事件。
 * @returns 无返回值。
 * @author zhenghq
 */
function handleTranslationClick(event: MouseEvent): void {
  const translationPronunciationWordTarget = getPronunciationWordTarget(event.target)
  const start = translationPointerStart
  const pointerTravel = start
    ? Math.max(translationPointerTravel, Math.hypot(event.clientX - start.x, event.clientY - start.y))
    : translationPointerTravel
  translationPointerStart = null
  const word = translationPronunciationWordTarget?.dataset.pronunciationWord?.trim()
  if (!word) return
  if (!shouldLookupPronunciationWord({
    targetKind: 'word',
    hasSelection: Boolean(window.getSelection()?.toString().trim()),
    pointerTravel,
    clickCount: event.detail
  })) return
  translationClickGate.click(() => activatePronunciationWord(word, 'translation', translationPronunciationWordTarget))
}

/**
 * 处理朗读按钮点击，在开始和停止之间切换当前语音会话。
 * @returns 无返回值。
 * @author zhenghq
 */
async function toggleSpeech(): Promise<void> {
  const toggle = pronunciationPlayback.toggle('translation')
  if (toggle.action === 'stop') {
    flashStatus(t('popup.speechStopped'))
    return
  }
  const lease = toggle.lease
  if (!lease) return
  const translation = getCurrentTranslation()
  if (!translation) {
    pronunciationPlayback.stop()
    syncSpeechButton()
    return
  }
  await startTranslationPlayback(translation, lease)
}
/**
 * 使用当前语音设置播放译文，并在会话失效时停止迟到播放。
 * @param text 待朗读译文。
 * @param lease 统一播放会话租约。
 * @returns 播放完成后的 Promise。
 * @author zhenghq
 */
async function startTranslationPlayback(text: string, lease: PronunciationPlaybackLease): Promise<void> {
  const language = getCurrentSpeechLanguage()
  await startTextPlayback(text, language, 'translation', lease)
}

/**
 * 按当前语音设置朗读文本；Edge 失败时回退系统语音，并同步结束对应播放会话。
 * @param text 待朗读文本。
 * @param language 文本实际语言。
 * @param target 当前播放目标。
 * @param lease 统一播放会话租约。
 * @returns 播放完成后的 Promise。
 * @author zhenghq
 */
async function startTextPlayback(
  text: string,
  language: string,
  target: 'translation' | 'source',
  lease: PronunciationPlaybackLease
): Promise<void> {
  const operationId = ++speechOperationId
  const resolvedLanguage = resolveSpeechLanguage(text, language)
  if (currentSettings?.speechProvider === 'edge') {
    if (!hasEdgeSpeechText(text)) {
      finishPronunciationPlayback(target, lease)
      flashStatus(t('rendererSpeech.error.noText'))
      return
    }
    const result = await edgeSpeechController.start(text, resolvedLanguage, undefined, target)
    if (!lease.isCurrent()) return
    if (result.ok) {
      finishPronunciationPlayback(target, lease)
      return
    }
    if (result.error !== t('popup.edgeSpeechCancelled')) {
      flashStatus(t('popup.edgeSpeechUnavailableWithError', {
        error: result.error ?? t('common.unknownError')
      }), 8000)
      if (operationId !== speechOperationId) return
    } else {
      finishPronunciationPlayback(target, lease)
      return
    }
  }
  const result = systemSpeechController.start(text, resolvedLanguage)
  if (result.ok) {
    const timer = window.setInterval(() => {
      if (!lease.isCurrent()) {
        window.clearInterval(timer)
        return
      }
      if (!systemSpeechController.isSpeaking()) {
        window.clearInterval(timer)
        finishPronunciationPlayback(target, lease)
      }
    }, 150)
  } else if (lease.isCurrent()) {
    pronunciationPlayback.stop()
  }
  syncSpeechButton()
  syncSourceSpeechButton()
}

/**
 * 切换原文整段朗读；使用原文和检测到的源语言，不读取译文或目标语言。
 * @returns 无返回值。
 * @author zhenghq
 */
function toggleSourcePlayback(): void {
  const text = getCurrentOriginal().trim()
  if (!text) return
  const toggle = pronunciationPlayback.toggle('source')
  if (toggle.action === 'stop') return
  const lease = toggle.lease
  if (!lease) return
  const language = mode === 'manual'
    ? (getCurrentTranslation() && manualSourceLangCode) || sourceLangEl.value
    : selectionOriginalSpeechLanguage
  syncSourceSpeechButton()
  void startTextPlayback(text, language, 'source', lease)
}

/**
 * 切换当前音标词发音；优先请求词典音频，失败时回退系统 TTS。
 * @param variantId 用户点击的音标变体标识；缺省时回退到第一个可用变体。
 * @returns 播放完成后的 Promise。
 * @author zhenghq
 */
async function toggleWordPlayback(variantId?: string): Promise<void> {
  const word = pronunciationCard.word
  if (!word || pronunciationCard.status === 'hidden') return
  const toggle = pronunciationPlayback.toggle('word')
  if (toggle.action === 'stop') {
    activeVariantId = null
    renderPronunciationCard()
    return
  }
  const lease = toggle.lease
  if (!lease) return
  wordPlaybackLease = lease
  const variant = variantId
    ? selectPronunciationVariant(pronunciationCard.variants, variantId)
    : selectPronunciationVariant(pronunciationCard.variants)
  activeVariantId = variant?.id ?? null
  renderPronunciationCard()
  if (variant) {
    cancelPronunciationAudioRequest()
    const audioRequestId = `pronunciation-audio-${pronunciationLookupSequence}-${variant.id}`
    pronunciationAudioRequestId = audioRequestId
    try {
      const result = await window.api.fetchPronunciationAudio(word, variant.id, audioRequestId)
      if (pronunciationAudioRequestId !== audioRequestId) return
      if (pronunciationAudioRequestId === audioRequestId) pronunciationAudioRequestId = ''
      if (!lease.isCurrent()) return
      if (result.ok) {
        await playWordAudio(result.audio, result.mimeType, lease, variant)
        return
      }
    } catch {
      if (pronunciationAudioRequestId !== audioRequestId) return
      if (pronunciationAudioRequestId === audioRequestId) pronunciationAudioRequestId = ''
      if (!lease.isCurrent()) return
    }
  }
  if (!lease.isCurrent()) return
  const started = await startPronunciationSpeechFallback(word, {
    speechProvider: currentSettings?.speechProvider,
    variant,
    isCurrent: () => lease.isCurrent(),
    edge: edgeSpeechController,
    system: systemSpeechController
  })
  if (!lease.isCurrent()) return
  if (started.status === 'failed') {
    pronunciationPlayback.stop()
    activeVariantId = null
    renderPronunciationCard()
    return
  }
  // start() 已确认会话建立；后续轮询只负责识别自然结束，不能在启动瞬间用瞬时状态取消。
  const timer = window.setInterval(() => {
    if (!lease.isCurrent()) {
      window.clearInterval(timer)
      return
    }
    if (!isSpeechPlaying()) {
      window.clearInterval(timer)
      finishPronunciationPlayback('word', lease)
    }
  }, 150)
}

/**
 * 将词典音频字节转为 Blob URL 并播放，结束后释放资源。
 * @param bytes 音频字节。
 * @param mimeType 音频 MIME 类型。
 * @param lease 当前单词播放会话租约。
 * @param variant 当前点击的音标变体；词典音频播放失败时保留其 IPA。
 * @returns 播放结束后的 Promise。
 * @author zhenghq
 */
function playWordAudio(
  bytes: Uint8Array,
  mimeType: string,
  lease: PronunciationPlaybackLease,
  variant?: PronunciationVariant
): Promise<void> {
  return new Promise((resolve) => {
    if (!lease.isCurrent()) {
      resolve()
      return
    }
    const buffer = new ArrayBuffer(bytes.byteLength)
    new Uint8Array(buffer).set(bytes)
    const url = URL.createObjectURL(new Blob([buffer], { type: mimeType }))
    const audio = document.createElement('audio')
    wordAudioUrl = url
    wordAudio = audio
    audio.src = url
    audio.preload = 'auto'
    let fallbackStarted = false
    /**
     * 确保词典音频的 error 与 play 拒绝只触发一次 TTS 兜底。
     * @returns 无返回值。
     * @author zhenghq
     */
    const fallbackOnce = (): void => {
      if (fallbackStarted) return
      fallbackStarted = true
      if (!lease.isCurrent()) {
        resolve()
        return
      }
      releaseWordAudio()
      void fallbackWordSpeech(pronunciationCard.word, lease, variant)
      resolve()
    }
    const finish = (): void => {
      if (wordAudio === audio) releaseWordAudio()
      finishPronunciationPlayback('word', lease)
      resolve()
    }
    audio.onended = finish
    audio.onerror = fallbackOnce
    audio.play().catch(fallbackOnce)
  })
}

/**
 * 词典音频无法播放时按当前语音偏好回退 TTS，并监听自然结束。
 * @param word 待朗读的英文单词。
 * @param lease 当前单词播放会话租约。
 * @param variant 当前点击的音标变体；用于选择口音和 IPA。
 * @returns 播放启动完成后的 Promise。
 * @author zhenghq
 */
async function fallbackWordSpeech(
  word: string,
  lease: PronunciationPlaybackLease,
  variant?: PronunciationVariant
): Promise<void> {
  const started = await startPronunciationSpeechFallback(word, {
    speechProvider: currentSettings?.speechProvider,
    variant,
    isCurrent: () => lease.isCurrent(),
    edge: edgeSpeechController,
    system: systemSpeechController
  })
  if (!lease.isCurrent()) return
  if (started.status === 'failed') {
    pronunciationPlayback.stop()
    return
  }
  const timer = window.setInterval(() => {
    if (!lease.isCurrent()) {
      window.clearInterval(timer)
      return
    }
    if (!isSpeechPlaying()) {
      window.clearInterval(timer)
      finishPronunciationPlayback('word', lease)
    }
  }, 150)
}

/**
 * 根据统一播放目标切换对应入口。
 * @param target 译文、原文或单词播放目标。
 * @returns 无返回值。
 * @author zhenghq
 */
function togglePronunciationPlayback(
  target: PronunciationPlaybackTarget,
  variantId?: string
): void {
  if (target === 'translation') {
    void toggleSpeech()
  } else if (target === 'source') {
    toggleSourcePlayback()
  } else {
    void toggleWordPlayback(variantId)
  }
}

/**
 * 将语言偏好回显到选择器，避免实际语言覆盖 auto 选项。
 * @param payload 翻译状态或结果负载。
 * @returns 无返回值。
 * @author zhenghq
 */
function syncLanguageSelectors(payload: TranslatePayload): void {
  if (popupRetranslationRunning) return
  if (payload.sourcePreference) sourceLangEl.value = payload.sourcePreference
  if (payload.targetPreference) targetLangEl.value = payload.targetPreference
}

/**
 * 渲染划词翻译结果，并在手动模式下只更新隐藏的划词会话内容。
 * @param payload 划词翻译状态或结果负载。
 * @returns 无返回值。
 * @author zhenghq
 */

/**
 * 返回 OCR 引擎的中文显示名称。
 * @param engine OCR 引擎标识。
 * @returns 中文名称。
 * @author zhenghq
 */
function ocrEngineLabel(engine: string | undefined): string {
  if (engine === 'system') return t('popup.ocrSystem')
  if (engine === 'paddle') return 'PaddleOCR'
  if (engine === 'tesseract') return 'Tesseract'
  return 'OCR'
}

/**
 * 返回 OCR 原始识别文本；没有原始文本时回退清洗后的 OCR 文本。
 * @param payload 翻译结果负载。
 * @returns OCR 原始文本。
 * @author zhenghq
 */
function getOcrRawText(payload: TranslatePayload): string {
  return payload.ocrRawText ?? payload.ocrText ?? ''
}

/**
 * 重置 OCR 内容区域的辅助状态。
 * @returns 无返回值。
 * @author zhenghq
 */
function resetOcrSourceState(): void {
  ocrSourceLabelEl.hidden = false
  ocrSourceTextEl.removeAttribute('role')
  ocrSourceTextEl.removeAttribute('aria-labelledby')
}

/**
 * 渲染 OCR 内容区域：有 OCR 文本或错误时展示，无时隐藏。
 * @param payload 翻译结果负载。
 * @returns 无返回值。
 * @author zhenghq
 */
function renderOcrSource(payload: TranslatePayload): void {
  resetOcrSourceState()
  const hasOcr = Boolean(payload.ocrText || payload.ocrRawText || payload.ocrEngine || payload.ocrCode)
  if (!hasOcr) {
    ocrSourceEl.hidden = true
    ocrSourceTextEl.textContent = ''
    ocrEngineBadgeEl.hidden = true
    ocrEngineBadgeEl.textContent = ''
    return
  }
  ocrSourceEl.hidden = false
  if (payload.ocrCode === 'empty') {
    ocrSourceTextEl.textContent = t('popup.ocrEmpty')
    ocrSourceTextEl.className = 'original ocr-source-text ocr-empty'
  } else if (payload.ocrCode === 'noise') {
    ocrSourceTextEl.textContent = t('popup.ocrNoise')
    ocrSourceTextEl.className = 'original ocr-source-text ocr-noise'
  } else if (payload.ocrCode === 'permission') {
    ocrSourceTextEl.textContent = t('popup.ocrPermission')
    ocrSourceTextEl.className = 'original ocr-source-text ocr-error'
  } else if (payload.ocrCode === 'no-clipboard-image') {
    ocrSourceTextEl.textContent = t('popup.ocrNoClipboardImage')
    ocrSourceTextEl.className = 'original ocr-source-text ocr-error'
  } else if (payload.ocrCode === 'timeout') {
    ocrSourceTextEl.textContent = t('popup.ocrTimeout')
    ocrSourceTextEl.className = 'original ocr-source-text ocr-error'
  } else if (payload.ocrCode === 'engine-unavailable') {
    ocrSourceTextEl.textContent = t('popup.ocrEngineUnavailable')
    ocrSourceTextEl.className = 'original ocr-source-text ocr-error'
  } else if (payload.ocrText || payload.ocrRawText) {
    const ocrText = getOcrRawText(payload)
    ocrSourceTextEl.textContent = ocrText
    ocrSourceTextEl.className = 'original ocr-source-text'
  } else {
    ocrSourceEl.hidden = true
    return
  }
  if (payload.ocrEngine) {
    ocrEngineBadgeEl.textContent = ocrEngineLabel(payload.ocrEngine)
    ocrEngineBadgeEl.hidden = false
  } else {
    ocrEngineBadgeEl.hidden = true
  }
}

/**
 * 渲染 OCR 识别中的状态，确保截图后立即展示可见反馈。
 * @param payload OCR loading 负载。
 * @returns 无返回值。
 * @author zhenghq
 */
function renderOcrLoading(payload: TranslatePayload): void {
  // 识别完成后原文已经可用：保留正常原文样式，只让译文区域继续显示翻译中。
  if (payload.ocrText || payload.ocrRawText) {
    renderOcrSource(payload)
    return
  }
  resetOcrSourceState()
  ocrSourceEl.hidden = false
  ocrSourceTextEl.textContent = payload.original ?? t('popup.ocrRecognizing')
  ocrSourceTextEl.className = 'original ocr-source-text ocr-loading'
  ocrEngineBadgeEl.textContent = 'OCR'
  ocrEngineBadgeEl.hidden = false
}

/**
 * 渲染划词或 OCR 翻译的读取中、成功及失败状态。
 * @param payload 主进程发送的翻译状态负载。
 * @returns 无返回值。
 * @author zhenghq
 */
function renderSelection(payload: TranslatePayload): void {
  const visible = mode === 'selection' && !historyOpen
  const hasRecognizedOcr = payload.origin === 'ocr' && Boolean(payload.ocrText || payload.ocrRawText)
  if (visible) syncLanguageSelectors(payload)
  if ((payload.origin ?? 'selection') !== currentSelectionOrigin
    || (payload.loading && payload.requestId !== latestSelectionRequestId)) translationCollapsed = false
  if (payload.requestId !== undefined) latestSelectionRequestId = payload.requestId
  currentSelectionOrigin = payload.origin ?? 'selection'
  selectionLoading = Boolean(payload.loading)
  selectionHistoryLink = null
  sourceSectionHeadEl.hidden = false
  sourceSectionLabelEl.hidden = payload.origin === 'ocr'
  if (payload.origin !== 'ocr') {
    if (lastOriginal !== payload.original) {
      stopPronunciationPlayback()
      closePronunciation()
      translationCollapsed = false
    }
    lastOriginal = payload.original ?? ''
  }
  placeTranslationToolbars()
  if (payload.origin === 'ocr') {
    lastOcrText = payload.ocrCode ? '' : getOcrRawText(payload)
  }
  if (payload.loading) {
    closePronunciation()
    stopProgressiveReveal()
    selectionReveal = createProgressiveRevealState()
    lastTranslation = ''
    selectionSpeechLanguage = ''
    selectionProvider = undefined
    selectionChannelId = undefined
    selectionSourceLangCode = null
    selectionOriginalSpeechLanguage = 'auto'
    selectionTargetLangCode = payload.targetLang ?? ''
    selectionStatus = payload.loadingMessage ?? (payload.targetLang
      ? t('popup.translatingInto', { language: langLabel(payload.targetLang, localeRuntime.locale) })
      : t('popup.translating'))
    if (visible) renderTranslationProviderResult()
    resultEl.textContent = payload.origin === 'ocr'
      ? (hasRecognizedOcr ? selectionStatus : (payload.original ?? t('popup.ocrRecognizing')))
      : (payload.loadingMessage ?? t('popup.translating'))
    resultEl.classList.add('loading')
    originalEl.textContent = payload.origin === 'ocr' ? '' : payload.original ?? ''
    if (payload.origin !== 'ocr' && payload.original !== undefined) {
      renderOriginalPronunciation(payload.original)
    }
    if (payload.origin === 'ocr') {
      renderOcrLoading(payload)
    } else {
      renderOcrSource({} as TranslatePayload)
    }
    if (visible) statusEl.textContent = selectionStatus
    syncSpeechButton()
    requestAutoResize()
    return
  }
  resultEl.classList.remove('loading')
  if (!payload.ok) {
    closePronunciation()
    // 首个安全片段已经展示后当前通道失败：保留已揭示内容并提示重试，
    // 不得静默清空用户已经看到的译文。
    // 仅当失败属于当前请求且已经展示过安全片段时才保留，避免旧请求错误污染新结果。
    if (payload.requestId !== undefined
      && payload.requestId === selectionRevealRequestId
      && shouldPreservePartialReveal(selectionReveal)) {
      stopProgressiveReveal()
      selectionReveal = settleProgressiveText(selectionReveal)
      renderRevealText('selection')
      selectionStatus = `${t('popup.translationFailed')}：${payload.error ?? t('common.unknownError')}`
      originalEl.textContent = payload.origin === 'ocr' ? '' : payload.original ?? ''
      if (payload.origin !== 'ocr' && payload.original !== undefined) {
        renderOriginalPronunciation(payload.original)
      }
      if (payload.origin === 'ocr') {
        renderOcrSource(payload)
      } else {
        renderOcrSource({} as TranslatePayload)
      }
      if (visible) statusEl.textContent = selectionStatus
      syncSpeechButton()
      requestAutoResize()
      return
    }
    stopProgressiveReveal()
    selectionReveal = createProgressiveRevealState()
    lastTranslation = ''
    selectionSpeechLanguage = ''
    selectionProvider = undefined
    selectionChannelId = undefined
    selectionSourceLangCode = null
    selectionOriginalSpeechLanguage = 'auto'
    selectionTargetLangCode = payload.targetLang ?? ''
    selectionStatus = t('popup.translationFailed')
    if (visible) renderTranslationProviderResult()
    resultEl.textContent = payload.error ?? t('common.unknownError')
    originalEl.textContent = payload.origin === 'ocr' ? '' : payload.original ?? ''
    if (payload.origin !== 'ocr' && payload.original !== undefined) {
      renderOriginalPronunciation(payload.original)
    }
    if (payload.origin === 'ocr') {
      renderOcrSource(payload)
    } else {
      renderOcrSource({} as TranslatePayload)
    }
    if (visible) statusEl.textContent = selectionStatus
    syncSpeechButton()
    requestAutoResize()
    return
  }
  closePronunciation()
  const sourceName = payload.detectedLang
    ? langLabel(payload.detectedLang, localeRuntime.locale)
    : payload.sourceLang === 'auto'
      ? t('popup.autoDetect')
      : langLabel(payload.sourceLang ?? '', localeRuntime.locale)
  const targetName = langLabel(payload.targetLang ?? '', localeRuntime.locale)
  selectionSourceLangCode = payload.detectedLang ?? payload.sourceLang ?? 'auto'
  selectionOriginalSpeechLanguage = payload.detectedLang ?? payload.sourceLang ?? 'auto'
  selectionTargetLangCode = payload.targetLang ?? ''
  selectionProvider = payload.provider
  selectionChannelId = payload.channelId
  selectionStatus = `${sourceName} → ${targetName}`
  if (visible) renderTranslationProviderResult(selectionProvider, selectionChannelId)
  const finalTranslation = payload.translation ?? ''
  lastTranslation = finalTranslation
  if (finalTranslation && payload.historyId) {
    selectionHistoryLink = { id: payload.historyId, entry: null, busy: 'loading' }
    void loadTranslationHistory()
  }
  selectionSpeechLanguage = payload.targetLang ?? targetLangEl.value
  if (payload.progressive === false) {
    // 关闭流式开关时结果一次性返回：跳过逐字揭示，直接完整展示译文。
    stopProgressiveReveal()
    selectionReveal = settleProgressiveText({ ...selectionReveal, fullText: finalTranslation })
    renderRevealText('selection')
  } else {
    startProgressiveReveal('selection', finalTranslation, payload.channel === t('translate.channel.cached'))
  }
  originalEl.textContent = payload.origin === 'ocr' ? '' : payload.original ?? ''
  if (payload.origin !== 'ocr' && payload.original !== undefined) {
    renderOriginalPronunciation(payload.original)
  }
  if (visible) statusEl.textContent = selectionStatus
  if (payload.origin === 'ocr') {
    renderOcrSource(payload)
  } else {
    renderOcrSource({} as TranslatePayload)
  }
  syncSpeechButton()
  requestAutoResize()
}

/**
 * 开始一次渐进展示；先立即显示已揭示前缀，再按计时器推进。
 * @param target 展示目标区域。
 * @param fullText 完整最终译文。
 * @param cached 是否为缓存命中。
 * @returns 无返回值。
 * @author zhenghq
 */
function startProgressiveReveal(target: 'selection' | 'manual', fullText: string, cached = false): void {
  stopProgressiveReveal()
  const state = target === 'selection' ? selectionReveal : manualReveal
  const settled = finalizeProgressiveText(state, fullText, cached)
  if (target === 'selection') selectionReveal = settled
  else manualReveal = settled
  renderRevealText(target)
  revealTarget = target
  const step = Math.max(1, Math.ceil(fullText.length / 400))
  const stepMs = resolveRevealStepMs(fullText.length, cached)
  revealSequence += 1
  const sequence = revealSequence
  const tick = (): void => {
    if (sequence !== revealSequence || revealTarget !== target) return
    const current = target === 'selection' ? selectionReveal : manualReveal
    if (current.visibleLength >= current.fullText.length) {
      revealTimer = null
      renderRevealText(target)
      return
    }
    const next = nextRevealLength(current, step)
    if (target === 'selection') selectionReveal = next
    else manualReveal = next
    renderRevealText(target)
    revealTimer = setTimeout(tick, stepMs)
  }
  revealTimer = setTimeout(tick, stepMs)
}

/**
 * 停止当前渐进展示并递增序号，防止旧计时器继续修改界面。
 * @returns 无返回值。
 * @author zhenghq
 */
function stopProgressiveReveal(): void {
  revealSequence += 1
  if (revealTimer) {
    clearTimeout(revealTimer)
    revealTimer = null
  }
  revealTarget = null
}

/**
 * 立即结束当前正在进行的渐进展示，把已确定内容一次性完整揭示。
 * 切换模式或关闭窗口前调用，避免切回时停留在中间态。
 * @returns 无返回值。
 * @author zhenghq
 */
function settleActiveReveal(): void {
  if (revealTarget === 'selection') {
    selectionReveal = settleProgressiveText(selectionReveal)
    renderRevealText('selection')
  } else if (revealTarget === 'manual') {
    manualReveal = settleProgressiveText(manualReveal)
    renderRevealText('manual')
  }
}

/**
 * 将渐进展示状态渲染到对应结果区域。
 * @param target 展示目标区域。
 * @returns 无返回值。
 * @author zhenghq
 */
function renderRevealText(target: 'selection' | 'manual'): void {
  const state = target === 'selection' ? selectionReveal : manualReveal
  const text = state.fullText.slice(0, state.visibleLength)
  const element = target === 'selection' ? resultEl : manualResultEl
  if (
    target === 'selection'
    && state.visibleLength >= state.fullText.length
  ) {
    renderTranslationPronunciation(text)
  } else {
    element.textContent = text
  }
  element.classList.toggle('streaming-cursor', state.visibleLength < state.fullText.length)
  syncSpeechButton()
  requestAutoResize()
}

/**
 * 渲染手动翻译会话状态，并同步按钮可用性和字符计数。
 * @returns 无返回值。
 * @author zhenghq
 */
function renderManualState(): void {
  if (manualSourceEl.value !== manualState.draft) manualSourceEl.value = manualState.draft
  manualCountEl.textContent = t('popup.manualCharacterCount', { count: manualState.draft.length })
  manualClearBtn.disabled = !manualState.draft && !manualState.translation && !manualState.error
  manualSubmitBtn.disabled = Boolean(activeManualSubmission)
    || !canSubmitManualTranslation(manualState, localeRuntime.translator)
  manualSubmitBtn.textContent = manualState.loading ? t('popup.translating') : t('popup.translate')
  manualResultEl.className = 'manual-result'
  if (manualState.loading) {
    // 流式片段已经到达时继续展示已揭示前缀，避免加载态重渲染清空正在生长的译文。
    if (manualReveal.fullText) {
      renderRevealText('manual')
    } else {
      manualResultEl.classList.add('loading')
      manualResultEl.textContent = t('popup.translating')
    }
  } else if (manualState.error) {
    // 流式片段已经展示后当前请求失败：保留已收到的部分译文，
    // 错误提示继续由状态行展示，避免整段译文被错误文本替换。
    if (shouldPreservePartialReveal(manualReveal)) {
      manualReveal = settleProgressiveText(manualReveal)
      renderRevealText('manual')
    } else {
      manualResultEl.classList.add('error')
      manualResultEl.textContent = manualState.error
    }
  } else if (manualState.translation) {
    if (manualReveal.fullText !== manualState.translation) {
      startProgressiveReveal('manual', manualState.translation)
    } else {
      renderRevealText('manual')
    }
  } else {
    manualResultEl.classList.add('empty')
    manualResultEl.textContent = t('popup.translationPlaceholder')
  }
  manualStaleEl.hidden = !manualState.stale
  syncSpeechButton()
  requestAutoResize()
}

/**
 * 根据当前模式切换顶栏及内容视图，保留原翻译会话状态；无参数。
 * @returns 无返回值。
 * @author zhenghq
 */
function renderMode(): void {
  popupMenu.close()
  placeTranslationToolbars()
  const manual = mode === 'manual'
  manualViewEl.hidden = historyOpen || !manual
  selectionViewEl.hidden = historyOpen || manual
  historyViewEl.hidden = !historyOpen
  languagePickerEl.hidden = historyOpen
  popupMenuAnchor.hidden = historyOpen
  historyTitleEl.hidden = !historyOpen
  historyMenuAnchor.hidden = !historyOpen || historyCategory === 'starred'
  popupRootEl.classList.toggle('history-open', historyOpen)
  historyBtn.setAttribute('aria-pressed', String(historyOpen))
  manualModeBtn.setAttribute('aria-pressed', String(manual && !historyOpen))
  manualModeBtn.setAttribute('aria-label', t(historyOpen ? 'popup.manualTranslation' : manual ? 'popup.switchToSelection' : 'popup.manualMode'))
  translationProviderEl.disabled = false
  statusEl.textContent = manual ? manualStatus : selectionStatus
  renderTranslationProviderResult(
    manual ? manualProvider : selectionProvider,
    manual ? manualChannelId : selectionChannelId
  )
  renderManualState()
  syncSpeechButton()
  requestAutoResize()
}

/** 获取当前历史滚动容器；无参数，返回常规列表或矮窗工作区。@author zhenghq */
function historyScroller(): HTMLElement {
  return popupRootEl.classList.contains('compact-height') ? historyViewEl : historyListEl
}

/** 保存当前分类的滚动位置；无参数、无返回值。@author zhenghq */
function saveHistoryScroll(): void {
  historyCategoryState[historyCategory].scrollTop = historyScroller().scrollTop
}

/** 还原列表中原有的键盘焦点；参数为动作、记录 ID 和原位置，无返回值。@author zhenghq */
function restoreHistoryRowFocus(action: string | undefined, id: string | undefined, index: number): void {
  const buttons = Array.from(historyListEl.querySelectorAll<HTMLButtonElement>('button'))
  const summaries = buttons.filter((button) => button.dataset.action === 'expand')
  const fallback = summaries[Math.min(index, summaries.length - 1)] ?? historyCategories[historyCategory]
  const matched = buttons.find((button) => button.dataset.historyId === id && button.dataset.action === action)
  const target = matched ?? fallback
  target.focus({ preventScroll: true })
}

/** 按分类和搜索条件重绘历史；参数控制是否保留当前滚动，无返回值。@author zhenghq */
function renderHistoryList(preserveScroll = true): void {
  if (preserveScroll) saveHistoryScroll()
  const state = historyCategoryState[historyCategory]
  const starredCount = translationHistory.filter((entry) => entry.favorite).length
  const unstarredCount = translationHistory.length - starredCount
  const starred = historyCategory === 'starred'
  historyCounts.unstarred.textContent = String(unstarredCount)
  historyCounts.starred.textContent = String(starredCount)
  historyCategories.unstarred.setAttribute('aria-pressed', String(!starred))
  historyCategories.starred.setAttribute('aria-pressed', String(starred))
  historyMenuAnchor.hidden = starred
  historyClearUnfavoritedBtn.disabled = unstarredCount === 0
  historySearchEl.placeholder = t(starred ? 'popup.historySearchStarred' : 'popup.historySearchUnstarred')
  historySearchEl.setAttribute('aria-label', historySearchEl.placeholder)
  if (historySearchEl.value !== state.query) historySearchEl.value = state.query

  const active = document.activeElement as HTMLButtonElement | null
  const focusInList = active && historyListEl.contains(active)
  const index = focusInList ? Array.from(historyListEl.querySelectorAll<HTMLElement>('.history-item'))
    .findIndex((row) => row.dataset.historyId === active.dataset.historyId) : -1
  const categoryEntries = translationHistory.filter((entry) => entry.favorite === starred)
  if (state.expandedId && !categoryEntries.some((entry) => entry.id === state.expandedId)) state.expandedId = null
  const visible = searchPopupHistory(categoryEntries, state.query, localeRuntime.translator)
  historyListEl.replaceChildren(createPopupHistoryRows(visible, state.expandedId, localeRuntime.translator))
  historyListEl.hidden = visible.length === 0
  historyEmptyEl.hidden = visible.length > 0
  historyEmptyEl.textContent = t(state.query.trim() ? 'popup.historyNoMatches'
    : starred ? 'popup.historyEmptyStarred' : 'popup.historyEmptyUnstarred')
  renderHistoryConfirmation()
  historyScroller().scrollTop = state.scrollTop
  if (index >= 0) restoreHistoryRowFocus(active?.dataset.action, active?.dataset.historyId, index)
}

/** 显示当前删除确认文案；无参数、无返回值。@author zhenghq */
function renderHistoryConfirmation(): void {
  const request = historyConfirmation?.request
  historyConfirmEl.hidden = !request
  if (!request) return
  historyConfirmMessage.textContent = request.action === 'clear'
    ? t('popup.historyConfirmClear', { count: translationHistory.filter((entry) => !entry.favorite).length })
    : t('popup.historyConfirmDelete')
}

/** 打开删除确认并聚焦取消按钮；参数为删除请求和触发按钮，无返回值。@author zhenghq */
function askHistoryRemoval(request: HistoryRemoval, trigger: HTMLButtonElement): void {
  if (historyWriting) return
  historyConfirmation = { request, trigger }
  renderHistoryConfirmation()
  historyConfirmCancel.focus()
}

/** 清除删除确认；参数控制是否归还焦点，无返回值。@author zhenghq */
function cancelHistoryRemoval(restoreFocus = false): void {
  const trigger = historyConfirmation?.trigger
  historyConfirmation = null
  renderHistoryConfirmation()
  if (!restoreFocus || !trigger) return
  if (trigger === historyMenuToggle || historyViewEl.contains(trigger)) trigger.focus()
  else restoreHistoryRowFocus(trigger.dataset.action, trigger.dataset.historyId, 0)
}

/** 切换历史分类；参数为目标分类，无返回值。@author zhenghq */
function selectHistoryCategory(category: HistoryCategory): void {
  if (historyCategory === category) return
  saveHistoryScroll()
  historyMenu.close()
  cancelHistoryRemoval()
  historyCategory = category
  renderHistoryList(false)
}

/** 更新当前分类的搜索词并从顶部显示结果；无参数、无返回值。@author zhenghq */
function updateHistorySearch(): void {
  const state = historyCategoryState[historyCategory]
  state.query = historySearchEl.value
  state.scrollTop = 0
  cancelHistoryRemoval()
  renderHistoryList(false)
}

/**
 * 从主进程加载统一翻译历史并刷新面板及精确收藏关联。
 * @returns 加载完成后的 Promise。
 * @author zhenghq
 */
async function loadTranslationHistory(): Promise<void> {
  const sequence = ++historyLoadSequence
  const links = [selectionHistoryLink, manualHistoryLink]
  try {
    const entries = await window.api.listTranslationHistory()
    if (sequence !== historyLoadSequence) return
    applyHistorySnapshot(entries)
  } catch {
    if (sequence !== historyLoadSequence) return
    if (historyOpen) flashStatus(t('popup.historyActionFailed'))
  } finally {
    if (sequence === historyLoadSequence) {
      for (const link of links) if (link?.busy === 'loading') link.busy = null
      syncSelectionToolbar()
    }
  }
}

/** 应用通过会话检查的历史快照；参数为最新记录列表，无返回值。@author zhenghq */
function applyHistorySnapshot(entries: TranslationHistoryEntry[]): void {
  translationHistory = entries
  for (const link of [selectionHistoryLink, manualHistoryLink]) {
    if (!link) continue
    link.entry = entries.find((entry) => entry.id === link.id) ?? null
    if (link.busy === 'loading') link.busy = null
  }
  syncSelectionToolbar()
  if (historyOpen) renderHistoryList()
}

/** 收藏当前成功译文的精确历史记录；无参数，返回写入完成的 Promise。@author zhenghq */
async function toggleTranslationFavorite(): Promise<void> {
  const selectionLink = selectionHistoryLink
  const manualLink = manualHistoryLink
  const link = mode === 'manual' ? manualLink : selectionLink
  if (historyOpen || favoriteSelectionBtn.disabled || !link?.entry) return
  link.busy = 'writing'
  syncSelectionToolbar()
  try {
    const entries = await window.api.setTranslationHistoryFavorite(link.id, !link.entry.favorite)
    if (selectionLink !== selectionHistoryLink || manualLink !== manualHistoryLink) return
    historyLoadSequence += 1
    applyHistorySnapshot(entries)
  } catch {
    if (!historyOpen && link === (mode === 'manual' ? manualHistoryLink : selectionHistoryLink)) {
      flashStatus(t('popup.favoriteFailed'))
    }
  } finally {
    link.busy = null
    syncSelectionToolbar()
  }
}

/**
 * 打开统一翻译历史面板并加载最新记录。
 * @returns 无返回值。
 * @author zhenghq
 */
function openHistory(): void {
  stopPronunciationPlayback()
  closePronunciation()
  stopSpeech()
  settleActiveReveal()
  stopProgressiveReveal()
  historyOpen = true
  setPronunciationInteraction(true)
  // zhenghq：历史不请求新尺寸，按实际高度选择滚动容器，而不是沿用上一轮测量的目标高度。
  syncCompactHeightClass(window.innerHeight)
  renderMode()
  renderHistoryList(false)
  historySearchEl.focus({ preventScroll: true })
  void loadTranslationHistory()
}

/** 离开历史前保存分类位置并清理临时交互；无参数、无返回值。@author zhenghq */
function exitHistoryView(): void {
  if (historyOpen) saveHistoryScroll()
  historyMenu.close()
  cancelHistoryRemoval()
  historyStatusEl.textContent = ''
  historyOpen = false
}

/**
 * 关闭历史面板并恢复此前的翻译视图。
 * @returns 无返回值。
 * @author zhenghq
 */
function closeHistory(): void {
  if (!historyOpen) return
  exitHistoryView()
  setPronunciationInteraction(false)
  renderMode()
  historyBtn.focus({ preventScroll: true })
}

/** 执行一次历史写入；参数为收藏或已确认的删除请求，返回操作完成的 Promise。@author zhenghq */
async function writeHistory(request: HistoryWrite): Promise<void> {
  const selectionLink = selectionHistoryLink
  const manualLink = manualHistoryLink
  if (historyWriting || selectionLink?.busy === 'writing' || manualLink?.busy === 'writing') return
  const entry = request.action === 'clear' ? null : translationHistory.find((item) => item.id === request.id)
  if (request.action !== 'clear' && !entry) return
  historyWriting = true
  syncSelectionToolbar()
  try {
    const entries = await (request.action === 'clear' ? window.api.clearUnfavoritedTranslationHistory()
      : request.action === 'delete' ? window.api.deleteTranslationHistory(request.id)
      : window.api.setTranslationHistoryFavorite(request.id, !entry?.favorite))
    if (selectionLink !== selectionHistoryLink || manualLink !== manualHistoryLink) return
    historyLoadSequence += 1
    applyHistorySnapshot(entries)
    if (historyOpen && request.action === 'favorite') flashStatus(t(entry?.favorite
      ? 'popup.historyMovedToUnstarred' : 'popup.historyMovedToStarred'))
  } catch {
    if (historyOpen) flashStatus(t('popup.historyActionFailed'))
  } finally {
    historyWriting = false
    syncSelectionToolbar()
  }
}

/** 执行历史摘要或详情按钮；参数为被触发的按钮，返回操作完成的 Promise。@author zhenghq */
async function handleHistoryAction(button: HTMLButtonElement): Promise<void> {
  const { action, historyId: id } = button.dataset
  const entry = translationHistory.find((item) => item.id === id)
  if (!entry) return
  if (action === 'delete') {
    askHistoryRemoval({ action, id: entry.id }, button)
    return
  }
  cancelHistoryRemoval()
  if (action === 'expand') {
    const state = historyCategoryState[historyCategory]
    state.expandedId = state.expandedId === id ? null : entry.id
    renderHistoryList()
    return
  }
  if (action === 'favorite') {
    await writeHistory({ action, id: entry.id })
    return
  }
  try {
    if (action === 'copy') {
      await window.api.copy(entry.translatedText)
      flashStatus(t('popup.copied'))
    } else if (action === 'retranslate') {
      mode = 'selection'
      closeHistory()
      await window.api.retranslateHistoryEntry(entry.id)
    }
  } catch {
    flashStatus(t('popup.historyActionFailed'))
  }
}

/**
 * 拼接元素的计算字体，供离屏画布测量文本行宽。
 * @param style 元素的计算样式。
 * @returns 可直接赋给 Canvas 上下文的 font 字符串。
 * @author zhenghq
 */
function buildCanvasFont(style: CSSStyleDeclaration): string {
  const weight = style.fontWeight || '400'
  const size = style.fontSize || '14px'
  const family = style.fontFamily || 'sans-serif'
  return `${weight} ${size} ${family}`
}

/**
 * 测量一段文本在指定字体下的最大单行宽度。
 * @param text 待测量文本，可包含换行。
 * @param font Canvas 使用的字体描述。
 * @returns 最宽一行的像素宽度。
 * @author zhenghq
 */
function measureTextLineWidth(text: string, font: string): number {
  if (!text) return 0
  const context = document.createElement('canvas').getContext('2d')
  if (!context) return 0
  context.font = font
  let widest = 0
  for (const line of text.split('\n')) {
    widest = Math.max(widest, context.measureText(line).width)
  }
  return widest
}

/**
 * 测量当前内容需要的弹窗自然尺寸。
 * 宽度取可见文本最宽单行加内边距，并限制在舒适阅读宽度内；
 * 高度则在临时套用目标宽度后放开高度约束读取，保证换行结果与最终窗口一致。
 * @returns 测量得到的宽高，单位逻辑像素。
 * @author zhenghq
 */
function measureAutoSize(): { width: number; height: number } {
  const popupEl = document.getElementById('popup') as HTMLElement
  // 流式展示期间最终译文尚未写回 lastTranslation/manualState.translation，
  // 宽度测量必须纳入当前已揭示的译文前缀，否则窗口宽度只会等全部返回后才变化。
  const selectionRevealText = selectionReveal.fullText.slice(0, selectionReveal.visibleLength)
  const manualRevealText = manualReveal.fullText.slice(0, manualReveal.visibleLength)
  const sourceTexts = mode === 'manual'
    ? [manualState.draft, manualState.translation ?? '', manualRevealText]
    : resultEl.hidden
      ? [lastOriginal]
      : [lastOriginal, lastTranslation, currentSelectionOrigin === 'ocr' ? lastOcrText : '', selectionRevealText]
  const sourceFont = buildCanvasFont(getComputedStyle(originalEl))
  const resultFont = buildCanvasFont(getComputedStyle(resultEl))
  const widestText = sourceTexts.reduce((widest, text) => Math.max(
    widest,
    measureTextLineWidth(text, sourceFont),
    measureTextLineWidth(text, resultFont)
  ), 0)
  // 水平方向额外预留左右内边距、透明宿主边距与边框。
  const horizontalChrome = 60
  // 文本过长时不再继续撑宽窗口，避免出现难以阅读的超长行。
  const comfortMaxWidth = Math.min(POPUP_AUTO_SIZE_LIMITS.maxWidth, 640)
  const desiredWidth = Math.max(
    POPUP_AUTO_SIZE_LIMITS.minWidth,
    Math.min(comfortMaxWidth, Math.ceil(widestText + horizontalChrome))
  )

  const previousWidth = popupEl.style.width
  // 窗口比 #popup 多出透明宿主左右内边距，测量宽度需扣除后才能与最终换行一致。
  const bodyStyle = getComputedStyle(document.body)
  const hostHorizontalPadding =
    Number.parseFloat(bodyStyle.paddingLeft || '0') +
    Number.parseFloat(bodyStyle.paddingRight || '0')
  const hostVerticalPadding =
    Number.parseFloat(bodyStyle.paddingTop || '0') +
    Number.parseFloat(bodyStyle.paddingBottom || '0')
  popupEl.style.width = `${Math.max(0, desiredWidth - hostHorizontalPadding)}px`
  // 测量必须按普通布局进行：矮窗紧凑态的高度需求更小，若按它上报尺寸，
  // 窗口实际越过阈值后紧凑样式失效，会再次出现溢出与滚动条。
  popupEl.classList.remove('compact-height')
  popupEl.classList.add('auto-size-measuring')
  // scrollHeight 不含弹窗边框与透明宿主的上下内边距，需一并计入窗口高度。
  const verticalChrome = popupEl.offsetHeight - popupEl.clientHeight + hostVerticalPadding
  const naturalHeight = popupEl.scrollHeight + verticalChrome
  popupEl.classList.remove('auto-size-measuring')
  // 测量态的 auto 行高可能低于最终布局网格行的 min-content 下限（例如底部操作
  // 行换行后的最小高度），按自然高度模拟落地并补上工作区滚动溢出量，
  // 避免长文粘贴后工作区滚动条与文本滚动条同时出现。
  const workspaceOverflow = measureWorkspaceOverflowAt(popupEl, naturalHeight, hostVerticalPadding)
  popupEl.style.width = previousWidth
  const height = Math.max(
    resolveNaturalHeightWithWorkspaceOverflow(naturalHeight, workspaceOverflow),
    POPUP_AUTO_SIZE_LIMITS.minHeight
  )
  syncCompactHeightClass(height)
  return { width: desiredWidth, height }
}

/**
 * 按窗口高度同步紧凑布局类。
 * 紧凑样式由渲染进程类名驱动（原为视口媒体查询）：自适应测量期间必须先移除
 * 该类按普通布局测量，得到最终窗口高度后再挂回，保证测量与落地布局一致。
 * @param height 当前或目标窗口高度，单位逻辑像素。
 * @returns 无返回值。
 * @author zhenghq
 */
function syncCompactHeightClass(height: number): void {
  popupRootEl.classList.toggle('compact-height', isCompactPopupHeight(height))
}

/**
 * 在指定窗口高度下测量当前可见工作区的滚动溢出量。
 * 手动翻译与翻译历史视图是带独立滚动条的工作区，其网格 / 弹性行存在
 * min-content 下限；测量态按内容测得的行高可能低于该下限，需要在落地
 * 高度下读取溢出量并补回窗口高度。
 * @param popupEl 弹窗根节点。
 * @param windowHeight 模拟落地的窗口高度。
 * @param hostVerticalPadding 透明宿主上下内边距之和。
 * @returns 工作区内容超出可视高度的像素数，未溢出时为 0。
 * @author zhenghq
 */
function measureWorkspaceOverflowAt(
  popupEl: HTMLElement,
  windowHeight: number,
  hostVerticalPadding: number
): number {
  if (!Number.isFinite(windowHeight)) return 0
  const previousHeight = popupEl.style.height
  popupEl.style.height = `${Math.max(0, windowHeight - hostVerticalPadding)}px`
  const overflow = readVisibleWorkspaceOverflow()
  popupEl.style.height = previousHeight
  return overflow
}

/**
 * 读取当前可见工作区的滚动溢出量。
 * 供测量落地补偿与窗口 resize 后的自愈检查共用同一选择器口径。
 * @returns 工作区内容超出可视高度的像素数，未溢出时为 0。
 * @author zhenghq
 */
function readVisibleWorkspaceOverflow(): number {
  const workspace = document.querySelector<HTMLElement>(
    '.manual-view:not([hidden]), .history-view:not([hidden])'
  )
  if (!workspace) return 0
  return Math.max(0, workspace.scrollHeight - workspace.clientHeight)
}

/**
 * 内容变化时测量并上报自适应尺寸。
 *
 * 使用节流（而非去抖）调度：流式打字机每 16ms 就触发一次尺寸请求，去抖会
 * 被持续重置导致回调被无限推迟，只有流式结束才真正测量一次。节流保证在
 * 流式过程中按固定间隔周期性测量，窗口随内容增长平滑变大。
 * @returns 无返回值。
 * @author zhenghq
 */
const requestAutoResize = createThrottledScheduler((): void => {
  if (manuallySized) {
    positionPronunciationCard()
    return
  }
  // 历史始终在当前窗口内滚动，不因搜索或展开长文改变窗口尺寸。
  if (historyOpen) return
  const size = measureAutoSize()
  if (size.width !== lastRequestedAutoSize.width || size.height !== lastRequestedAutoSize.height) {
    lastRequestedAutoSize = size
    window.api.resizePopup(size)
  }
  // 窗口尺寸或内容换行变化后，浮层音标卡需要重新贴靠触发词。
  positionPronunciationCard()
}, 60)

/**
 * 从角标开始人工缩放，以屏幕坐标计算位移，避免窗口放大后局部坐标跳变。
 * @param event 角标上的指针按下事件。
 * @returns 无返回值。
 * @author zhenghq
 */
function startPopupResize(event: PointerEvent): void {
  if (event.button !== 0) return
  event.preventDefault()
  event.stopPropagation()
  popupResizeDrag = {
    pointerId: event.pointerId,
    screenX: event.screenX,
    screenY: event.screenY,
    width: window.innerWidth,
    height: window.innerHeight
  }
  popupResizeHandleEl.setPointerCapture(event.pointerId)
}

/**
 * 按角标拖拽的屏幕位移发送人工尺寸；无有效位移时不锁住内容自适应。
 * @param event 当前指针事件。
 * @returns 无返回值。
 * @author zhenghq
 */
function movePopupResize(event: PointerEvent): void {
  const drag = popupResizeDrag
  if (!drag || drag.pointerId !== event.pointerId) return
  event.preventDefault()
  const width = Math.round(drag.width + event.screenX - drag.screenX)
  const height = Math.round(drag.height + event.screenY - drag.screenY)
  if (width === drag.width && height === drag.height) return
  window.api.resizePopupManually({ width, height })
}

/**
 * 结束角标拖拽并释放指针捕获。
 * @param event 指针抬起或取消事件。
 * @returns 无返回值。
 * @author zhenghq
 */
function stopPopupResize(event: PointerEvent): void {
  if (popupResizeDrag?.pointerId !== event.pointerId) return
  popupResizeDrag = null
  if (popupResizeHandleEl.hasPointerCapture(event.pointerId)) {
    popupResizeHandleEl.releasePointerCapture(event.pointerId)
  }
}

/**
 * 支持键盘方向键微调可聚焦的缩放角标，只有实际改变尺寸时发送人工请求。
 * @param event 角标上的按键事件。
 * @returns 无返回值。
 * @author zhenghq
 */
function resizePopupWithKeyboard(event: KeyboardEvent): void {
  const changes: Record<string, [number, number]> = {
    ArrowRight: [20, 0], ArrowLeft: [-20, 0], ArrowDown: [0, 20], ArrowUp: [0, -20]
  }
  const change = changes[event.key]
  if (!change) return
  event.preventDefault()
  window.api.resizePopupManually({ width: window.innerWidth + change[0], height: window.innerHeight + change[1] })
}

popupResizeHandleEl.addEventListener('pointerdown', startPopupResize)
popupResizeHandleEl.addEventListener('pointermove', movePopupResize)
popupResizeHandleEl.addEventListener('pointerup', stopPopupResize)
popupResizeHandleEl.addEventListener('pointercancel', stopPopupResize)
popupResizeHandleEl.addEventListener('keydown', resizePopupWithKeyboard)
window.api.onPopupSizeLocked(() => { manuallySized = true })

/**
 * 进入手动模式并请求主进程固定弹窗。
 * @returns 无返回值。
 * @author zhenghq
 */
function enterManualMode(): void {
  stopPronunciationPlayback()
  closePronunciation()
  stopSpeech()
  settleActiveReveal()
  stopProgressiveReveal()
  if (historyOpen) closeHistory()
  mode = 'manual'
  renderMode()
  window.api.openManualTranslate()
}

/**
 * 切回划词翻译模式，不改变当前固定状态。
 * @returns 无返回值。
 * @author zhenghq
 */
function leaveManualMode(): void {
  stopPronunciationPlayback()
  closePronunciation()
  stopSpeech()
  settleActiveReveal()
  stopProgressiveReveal()
  if (historyOpen) closeHistory()
  mode = 'selection'
  renderMode()
}

/**
 * 响应主进程手动打开通知并把焦点放到原文输入框。
 * @returns 无返回值。
 * @author zhenghq
 */
function handleManualOpen(): void {
  stopPronunciationPlayback()
  closePronunciation()
  stopSpeech()
  exitHistoryView()
  setPronunciationInteraction(false)
  mode = 'manual'
  renderMode()
  manualSourceEl.focus()
  manualSourceEl.setSelectionRange(manualSourceEl.value.length, manualSourceEl.value.length)
}

/**
 * 响应主进程划词 / OCR 打开通知，把界面切回划词视图。
 *
 * 手动模式不会因划词流程自动退出：用户可能先在手动翻译里输入了内容，
 * 再按划词快捷键。此时必须显式切回划词视图，否则翻译负载虽已到达，
 * 界面仍停留在手动输入区，表现为「划词快捷键打开的依旧是手动翻译」。
 * @returns 无返回值。
 * @author zhenghq
 */
function handleSelectionOpen(): void {
  if (mode === 'selection' && !historyOpen) return
  stopPronunciationPlayback()
  closePronunciation()
  stopSpeech()
  settleActiveReveal()
  stopProgressiveReveal()
  exitHistoryView()
  setPronunciationInteraction(false)
  mode = 'selection'
  renderMode()
}

/**
 * 响应主进程完成弹窗隐藏的通知，清理所有可能脱离界面的播放资源。
 *
 * 弹窗也可能因失焦、外部点击或自动隐藏关闭，这些路径不会执行关闭按钮，
 * 因此必须在这里统一停止系统语音、Edge 音频和词典音频。
 * @returns 无返回值。
 * @author zhenghq
 */
function handlePopupHidden(): void {
  popupMenu.close()
  closeHistory()
  popupTooltips.hide()
  stopPronunciationPlayback()
  closePronunciation()
  stopSpeech()
}

/** 设置切换快照：来源在事件发生时固定，避免异步保存后串用另一模式。 */
interface PopupRetranslation {
  origin: 'manual' | 'selection' | 'ocr'
  text: string
  selectionGeneration: number
  sourceLang: string
  targetLang: string
  preferredTranslationProvider: Settings['preferredTranslationProvider']
}

let pendingPopupRetranslation: PopupRetranslation | null = null
let popupRetranslationTask: Promise<void> | null = null
let popupRetranslationRunning = false
let activeManualSubmission: Promise<void> | null = null
let selectionChannelId: TranslatePayload['channelId']
let manualChannelId: TranslatePayload['channelId']
let manualResultsInvalidated = false
let selectionResultsInvalidated = false
let latestManualResultRequestId = 0
let manualAwaitingResponse = false
let languageRetranslationDepth = 0
let ignoredManualRequestThrough = 0
let ignoredSelectionRequestThrough = 0
let selectionHistoryLink: TranslationHistoryLink | null = null
let manualHistoryLink: TranslationHistoryLink | null = null
let manualClearGeneration = 0
/** 手动输入框的三击空格识别状态。 */
let manualTripleSpaceState: TripleSpaceState = { count: 0, lastAt: 0 }
/** 该请求完成后是否用译文替换手动输入框原文。 */
let replaceManualSourceRequestId: number | null = null
/** 下一次手动提交成功后是否替换输入框原文。 */
let replaceManualSourceOnNextSubmit = false
let selectionClearGeneration = 0
let clearedSelectionRequestThrough = 0
let selectionAwaitingLoading = false
type SelectionEvent = { type: 'result'; payload: TranslatePayload } | { type: 'delta'; payload: TranslateDeltaPayload }
let selectionClearPending: SelectionEvent[] | null = null
/** 保存操作的广播回声；用于屏蔽早于或晚于保存响应的重复通知。 */
const popupSettingsEchoes = new Map<string, number>()

/** 清空后仅由超过分界的带序号 loading 恢复会话；参数为划词事件，返回是否立即消费。@author zhenghq */
function acceptSelectionEvent(event: SelectionEvent): boolean {
  const { requestId } = event.payload
  if (requestId !== undefined && requestId <= Math.max(ignoredSelectionRequestThrough, clearedSelectionRequestThrough)) return false
  if (selectionClearPending) {
    if (requestId !== undefined) selectionClearPending.push(event)
    return false
  }
  if (selectionAwaitingLoading) {
    if (requestId === undefined || event.type !== 'result' || !event.payload.loading) return false
    selectionAwaitingLoading = false
  }
  return true
}

/** 处理划词或 OCR 状态；参数为主进程负载，无返回值。@author zhenghq */
function handleSelectionResult(payload: TranslatePayload): void {
  if (selectionResultsInvalidated) return
  if (payload.requestId !== undefined && payload.requestId < latestSelectionRequestId) return
  if (!acceptSelectionEvent({ type: 'result', payload })) return
  renderSelection(payload)
}

/** 清空当前划词会话并与主进程对齐分界；无参数，返回分界同步完成后的 Promise。@author zhenghq */
async function clearSelectionTranslation(): Promise<void> {
  if (clearSelectionBtn.disabled) return
  const stagedEvents: SelectionEvent[] = []
  selectionClearPending = stagedEvents
  selectionClearGeneration += 1
  selectionAwaitingLoading = true
  clearedSelectionRequestThrough = Math.max(clearedSelectionRequestThrough, latestSelectionRequestId)
  selectionResultsInvalidated = false
  if (pendingPopupRetranslation?.origin !== 'manual') pendingPopupRetranslation = null
  selectionHistoryLink = null
  selectionToolbarRetranslation = null
  stopPronunciationPlayback()
  closePronunciation()
  stopSpeech()
  if (revealTarget === 'selection') stopProgressiveReveal()
  selectionReveal = createProgressiveRevealState()
  selectionRevealRequestId = 0
  lastOriginal = ''
  lastOcrText = ''
  renderOcrSource({} as TranslatePayload)
  lastTranslation = ''
  selectionLoading = false
  translationCollapsed = false
  selectionSpeechLanguage = ''
  selectionOriginalSpeechLanguage = 'auto'
  selectionSourceLangCode = null
  selectionTargetLangCode = ''
  selectionProvider = undefined
  selectionChannelId = undefined
  selectionStatus = ''
  originalEl.textContent = ''
  resultEl.textContent = ''
  resultEl.classList.remove('loading', 'streaming-cursor')
  renderTranslationProviderResult()
  placeTranslationToolbars()
  syncSpeechButton()
  flashStatus(t('popup.selectionCleared'))
  requestAutoResize()
  try {
    const barrier = await window.api.clearSelectionTranslation()
    clearedSelectionRequestThrough = Math.max(clearedSelectionRequestThrough, barrier)
    selectionClearPending = null
    // IPC 回复与下一次加载可能交错，按原到达顺序仅重放分界之后的事件。
    for (const event of stagedEvents) {
      if (event.type === 'result') handleSelectionResult(event.payload)
      else handleTranslateDelta(event.payload)
    }
  } catch {
    // 主进程不可用时不恢复已暂存的旧内容；后续带新序号的划词仍可恢复。
    for (const { payload } of stagedEvents) {
      clearedSelectionRequestThrough = Math.max(clearedSelectionRequestThrough, payload.requestId ?? 0)
    }
    if (isSelectionToolbarVisible()) flashStatus(t('popup.clearSelectionFailed'))
  } finally {
    selectionClearPending = null
    syncSelectionToolbar()
  }
}

/** 复制当前视图的完整原文；无参数，返回系统确认后的完成状态。@author zhenghq */
async function copyCurrentOriginal(): Promise<void> {
  const original = getCurrentOriginal()
  if (!original.trim()) return
  try {
    await window.api.copy(original)
    flashStatus(t('popup.copied'))
  } catch {
    flashStatus(t('popup.copyFailed'))
  }
}

/** 沿用语言设置重译队列，同一操作未完成时不再提交；无参数，返回队列完成后的 Promise。@author zhenghq */
async function retranslateSelection(): Promise<void> {
  if (retranslateSelectionBtn.disabled) return
  const operation = {}
  selectionToolbarRetranslation = operation
  syncSelectionToolbar()
  try {
    await retranslateWithCurrentLanguages()
  } finally {
    if (selectionToolbarRetranslation === operation) {
      selectionToolbarRetranslation = null
      syncSelectionToolbar()
    }
  }
}

/**
 * 登记一次设置保存的广播回声，同一快照的多个 IPC 分别计数。
 * @param key 翻译偏好标识。
 * @returns 无返回值。
 * @author zhenghq
 */
function expectPopupSettingsEcho(key: string): void {
  popupSettingsEchoes.set(key, (popupSettingsEchoes.get(key) ?? 0) + 1)
}

/**
 * 消费一个已登记的本地设置广播，避免迟到回声覆盖更新的选择。
 * @param key 翻译偏好标识。
 * @returns 是否匹配本地保存。
 * @author zhenghq
 */
function consumePopupSettingsEcho(key: string): boolean {
  const count = popupSettingsEchoes.get(key) ?? 0
  if (!count) return false
  if (count === 1) popupSettingsEchoes.delete(key)
  else popupSettingsEchoes.set(key, count - 1)
  return true
}

/**
 * 生成翻译偏好标识，不包含主题、语音等无关设置。
 * @param settings 含语言与翻译渠道的设置快照。
 * @returns 可用于广播去重的标识。
 * @author zhenghq
 */
function popupTranslationSettingsKey(settings: Pick<Settings, 'sourceLang' | 'targetLang' | 'preferredTranslationProvider'>): string {
  return JSON.stringify([settings.sourceLang, settings.targetLang, settings.preferredTranslationProvider])
}

/**
 * 合并设置切换，立即废弃旧结果，并串行处理最新一次重译意图。
 * @returns 保存设置及最新重译完成后的 Promise。
 * @author zhenghq
 */
function queuePopupRetranslation(): Promise<void> {
  const origin = mode === 'manual' ? 'manual' : currentSelectionOrigin === 'ocr' ? 'ocr' : 'selection'
  pendingPopupRetranslation = {
    origin,
    text: origin === 'manual' ? manualState.draft : origin === 'ocr' ? lastOcrText : lastOriginal,
    selectionGeneration: selectionClearGeneration,
    sourceLang: sourceLangEl.value,
    targetLang: targetLangEl.value,
    preferredTranslationProvider: translationProviderEl.value as Settings['preferredTranslationProvider']
  }
  stopSpeech()
  stopProgressiveReveal()
  if (origin === 'manual') {
    manualResultsInvalidated = true
    ignoredManualRequestThrough = Math.max(ignoredManualRequestThrough, latestManualResultRequestId)
    manualState = { ...manualState, stale: true }
    manualSpeechLanguage = ''
    renderManualState()
  } else {
    if (origin !== 'selection' || (!selectionAwaitingLoading && !selectionClearPending)) {
      selectionResultsInvalidated = true
      ignoredSelectionRequestThrough = Math.max(ignoredSelectionRequestThrough, latestSelectionRequestId)
      lastTranslation = ''
      selectionSpeechLanguage = ''
      selectionHistoryLink = null
      syncSpeechButton()
    }
  }
  if (!popupRetranslationTask) {
    popupRetranslationRunning = true
    popupRetranslationTask = drainPopupRetranslations().finally(() => {
      // 没有发出新请求（空白、失败或模式变化）也必须允许后续显式提交与新来源结果。
      if (manualResultsInvalidated) {
        ignoredManualRequestThrough = Math.max(ignoredManualRequestThrough, latestManualResultRequestId)
        manualResultsInvalidated = false
      }
      if (selectionResultsInvalidated) {
        selectionResultsInvalidated = false
        syncSpeechButton()
      }
      popupRetranslationRunning = false
      popupRetranslationTask = null
    })
  }
  return popupRetranslationTask
}

/**
 * 保存最新设置并等待旧手动请求结束；等待期间的新切换覆盖旧意图但不丢失。
 * @returns 队列全部处理完成后的 Promise。
 * @author zhenghq
 */
async function drainPopupRetranslations(): Promise<void> {
  while (pendingPopupRetranslation) {
    const intent = pendingPopupRetranslation
    pendingPopupRetranslation = null
    const { sourceLang, targetLang, preferredTranslationProvider } = intent
    const patch = { sourceLang, targetLang, preferredTranslationProvider }
    const key = popupTranslationSettingsKey(patch)
    expectPopupSettingsEcho(key)
    try {
      const settings = await window.api.setSettings({
        preferredTranslationProvider: preferredTranslationProvider,
        sourceLang,
        targetLang
      })
      if (intent.origin !== 'manual' && intent.selectionGeneration !== selectionClearGeneration) continue
      currentSettings = settings
      if (intent.origin === 'manual' && activeManualSubmission) await activeManualSubmission.catch(() => {})
      if (pendingPopupRetranslation) continue
      const visibleOrigin = mode === 'manual' ? 'manual' : currentSelectionOrigin === 'ocr' ? 'ocr' : 'selection'
      if (visibleOrigin !== intent.origin) continue
      if (intent.origin === 'manual') {
        if (validateManualTranslationText(manualState.draft, localeRuntime.translator)) continue
        manualResultsInvalidated = false
        await submitManualTranslation()
      } else {
        const text = intent.origin === 'ocr' ? lastOcrText : lastOriginal
        if (!text.trim() || text !== intent.text) continue
        selectionResultsInvalidated = false
        // retranslate 自身也会广播语言设置，因此同一快照需再次登记回声。
        expectPopupSettingsEcho(key)
        await window.api.retranslate(sourceLang, targetLang, intent.origin)
      }
    } catch {
      popupSettingsEchoes.delete(key)
      if (intent.origin === 'manual' || intent.selectionGeneration === selectionClearGeneration) {
        flashStatus(t('popup.retranslationFailed'))
      }
    }
  }
}

/**
 * 提交手动翻译请求，避免空文本和加载期间重复提交；设置切换由队列等待后再提交。
 * @returns 翻译请求完成后的 Promise。
 * @author zhenghq
 */
async function submitManualTranslation(): Promise<void> {
  const validationError = validateManualTranslationText(manualState.draft, localeRuntime.translator)
  if (validationError) {
    manualState = { ...manualState, error: validationError }
    renderManualState()
    return
  }
  if (activeManualSubmission || manualResultsInvalidated || !canSubmitManualTranslation(manualState, localeRuntime.translator)) return
  const generation = manualClearGeneration
  if (pronunciationPlayback.activeTarget() === 'translation') stopPronunciationPlayback()
  manualHistoryLink = null
  manualSpeechLanguage = ''
  // 新请求必须丢弃上一次的流式累积与打字机状态，避免旧译文被追加到新结果前。
  stopProgressiveReveal()
  manualReveal = createProgressiveRevealState()
  manualState = beginManualTranslation(manualState)
  replaceManualSourceRequestId = replaceManualSourceOnNextSubmit ? manualState.requestId : null
  replaceManualSourceOnNextSubmit = false
  renderManualState()
  manualAwaitingResponse = true
  try {
    activeManualSubmission = window.api.translateManual({
      text: manualState.submittedText,
      sourceLang: sourceLangEl.value,
      targetLang: targetLangEl.value
    })
    await activeManualSubmission
  } catch {
    if (manualResultsInvalidated || generation !== manualClearGeneration) return
    replaceManualSourceRequestId = null
    manualState = failManualTranslation(
      manualState,
      manualState.requestId,
      t('popup.translationRequestFailed')
    )
    renderManualState()
  } finally {
    activeManualSubmission = null
    if (generation === manualClearGeneration) {
      manualState = { ...manualState, loading: false }
    }
    renderManualState()
  }
}

/** 清空手动会话并废弃在途结果，不触及划词和历史；无参数、无返回值。@author zhenghq */
function clearManualSession(): void {
  stopPronunciationPlayback()
  manualClearGeneration += 1
  manualTripleSpaceState = { count: 0, lastAt: 0 }
  replaceManualSourceRequestId = null
  replaceManualSourceOnNextSubmit = false
  manualAwaitingResponse = false
  ignoredManualRequestThrough = Math.max(ignoredManualRequestThrough, latestManualResultRequestId)
  manualHistoryLink = null
  manualSpeechLanguage = ''
  manualProvider = undefined
  manualChannelId = undefined
  manualSourceLangCode = null
  manualTargetLangCode = ''
  manualStatus = ''
  if (revealTarget === 'manual') stopProgressiveReveal()
  manualReveal = createProgressiveRevealState()
  manualState = clearManualTranslation(manualState)
  renderTranslationProviderResult()
  statusEl.textContent = ''
  renderManualState()
  manualSourceEl.focus()
}

/**
 * 开启语言选择器交互保护，避免原生下拉展开时的窗口失焦误关弹窗。
 * @returns 无返回值。
 * @author zhenghq
 */
function beginLanguageInteraction(): void {
  window.api.setPopupLanguageInteraction(true, 'selector')
}

/**
 * 结束语言选择器交互保护，恢复正常的外部点击关闭语义。
 * @returns 无返回值。
 * @author zhenghq
 */
function endLanguageInteraction(): void {
  window.api.setPopupLanguageInteraction(false, 'selector')
}

/**
 * 在语言重译开始前延长保护，覆盖下拉收起与翻译请求之间的异步间隙。
 * @returns 无返回值。
 * @author zhenghq
 */
function beginLanguageRetranslation(): void {
  if (languageRetranslationDepth++ === 0) window.api.setPopupLanguageInteraction(true, 'retranslation')
}

/**
 * 在语言重译结束或失败后解除保护。
 * @returns 无返回值。
 * @author zhenghq
 */
function endLanguageRetranslation(): void {
  languageRetranslationDepth = Math.max(0, languageRetranslationDepth - 1)
  if (languageRetranslationDepth === 0) window.api.setPopupLanguageInteraction(false, 'retranslation')
}

/**
 * 处理语言下拉变化：先结束原生控件保护，再进入独立的重译保护。
 *
 * 原生 select 可能在 change 后立即派发 focusout；若不先结束 selector 域，
 * 该 focusout 会迟到并错误解除重译保护。两个域独立后，任何事件顺序都不会
 * 提前关闭正在重译的弹窗。
 * @returns 无返回值。
 * @author zhenghq
 */
function handleLanguageChange(): void {
  endLanguageInteraction()
  void retranslateWithCurrentLanguages()
}

/**
 * 处理翻译渠道下拉变化：先结束原生控件保护，再进入独立的渠道变更流程。
 *
 * 原生 select 在渠道切换时同样可能让窗口短暂失焦；若不先结束 selector 域，
 * 迟到的 focusout 会与渠道变更流程的保护互相干扰。两个域独立后，任何事件
 * 顺序都不会提前关闭正在切换渠道的弹窗。
 * @returns 无返回值。
 * @author zhenghq
 */
function handleProviderChange(): void {
  endLanguageInteraction()
  void changeTranslationProvider()
}

/**
 * 保存语言变化，并对当前来源的有效原文自动重译。
 * @returns 最新语言设置保存及重译完成后的 Promise。
 * @author zhenghq
 */
async function retranslateWithCurrentLanguages(): Promise<void> {
  beginLanguageRetranslation()
  try {
    await queuePopupRetranslation()
  } finally {
    endLanguageRetranslation()
  }
}

/**
 * 保存翻译 API 变化，复用语言切换队列避免广播及加载态丢失重译。
 * @returns 最新翻译 API 保存及重译完成后的 Promise。
 * @author zhenghq
 */
async function changeTranslationProvider(): Promise<void> {
  beginLanguageRetranslation()
  try {
    await queuePopupRetranslation()
  } finally {
    endLanguageRetranslation()
  }
}

/**
 * 将旧 AI 首选映射到首模型，已删除的模型通道安全回退到自动。
 * @param preference 待回显的通道首选。
 * @param settings 当前完整设置。
 * @returns 可在下拉框中安全回显的首选。
 * @author zhenghq
 */
function normalizePopupTranslationPreference(
  preference: Settings['preferredTranslationProvider'],
  settings: Settings
): Settings['preferredTranslationProvider'] {
  if (preference === 'auto') return preference
  if (preference === 'ai') {
    const firstModel = settings.aiTranslationModels?.[0]
    return firstModel ? `ai:${firstModel.id}` : 'auto'
  }
  if (preference.startsWith('ai:')) {
    return settings.aiTranslationModels?.some((model) => `ai:${model.id}` === preference) ? preference : 'auto'
  }
  return preference
}

/**
 * 同步外部设置；本地保存的广播仅同步非翻译设置，避免重复请求或回滚新选择。
 * @param settings 主进程广播的最新设置。
 * @returns 无返回值。
 * @author zhenghq
 */
function syncSettings(settings: Settings): void {
  const previousSettings = currentSettings
  const ownEcho = consumePopupSettingsEcho(popupTranslationSettingsKey(settings))
  settings = {
    ...settings,
    preferredTranslationProvider: normalizePopupTranslationPreference(settings.preferredTranslationProvider, settings)
  }
  const speechProviderChanged = currentSettings?.speechProvider !== settings.speechProvider
  if (speechProviderChanged) stopSpeech()
  if (ownEcho) {
    currentSettings = {
      ...settings,
      sourceLang: sourceLangEl.value,
      targetLang: targetLangEl.value,
      preferredTranslationProvider: normalizePopupTranslationPreference(
        translationProviderEl.value as Settings['preferredTranslationProvider'], settings
      )
    }
    renderTranslationProviderOptions(currentSettings)
    renderMode()
    return
  }
  currentSettings = settings
  sourceLangEl.value = settings.sourceLang
  targetLangEl.value = settings.targetLang
  renderTranslationProviderOptions(settings)
  const translationSettingsChanged = previousSettings
    && popupTranslationSettingsKey(previousSettings) !== popupTranslationSettingsKey(settings)
  if (translationSettingsChanged) void retranslateWithCurrentLanguages()
  renderMode()
}

/**
 * 界面语言切换后刷新动态文案，同时保留译文、草稿与选择状态。
 * @returns 无返回值。
 * @author zhenghq
 */
function handleLocaleChanged(): void {
  popupTooltips.hide()
  const sourceValue = sourceLangEl.value
  const targetValue = targetLangEl.value
  const providerValue = translationProviderEl.value
  sourceLangEl.replaceChildren()
  targetLangEl.replaceChildren()
  sourceLangEl.add(new Option(t('popup.autoDetect'), 'auto'))
  targetLangEl.add(new Option(t('popup.autoBilingual'), 'auto'))
  for (const language of LANGUAGES) {
    const label = langLabel(language.code, localeRuntime.locale)
    sourceLangEl.add(new Option(label, language.code))
    targetLangEl.add(new Option(label, language.code))
  }
  sourceLangEl.value = sourceValue || 'auto'
  targetLangEl.value = targetValue || 'auto'
  if (currentSettings) renderTranslationProviderOptions(currentSettings)
  if (providerValue) translationProviderEl.value = providerValue
  if (selectionSourceLangCode || selectionTargetLangCode) {
    const sourceName = selectionSourceLangCode === 'auto' || !selectionSourceLangCode
      ? t('popup.autoDetect')
      : langLabel(selectionSourceLangCode, localeRuntime.locale)
    selectionStatus = selectionTargetLangCode
      ? `${sourceName} → ${langLabel(selectionTargetLangCode, localeRuntime.locale)}`
      : selectionStatus
  }
  if (manualSourceLangCode || manualTargetLangCode) {
    const sourceName = manualSourceLangCode === 'auto' || !manualSourceLangCode
      ? t('popup.autoDetect')
      : langLabel(manualSourceLangCode, localeRuntime.locale)
    manualStatus = manualTargetLangCode
      ? `${sourceName} → ${langLabel(manualTargetLangCode, localeRuntime.locale)}`
      : manualStatus
  }
  renderMode()
  if (historyOpen) renderHistoryList()
  renderPinnedState(pinned)
  renderDocumentTranslationCapability()
}

/**
 * 复制当前模式下的成功译文。
 * @returns 系统确认后的完成状态，失败显示错误。
 * @author zhenghq
 */
async function copyTranslation(): Promise<void> {
  const translation = getCurrentTranslation()
  if (!translation) return
  try {
    await window.api.copy(translation)
    flashStatus(t('popup.copied'))
  } catch {
    flashStatus(t('popup.copyFailed'))
  }
}

/**
 * 更新左上角图钉角标的视觉、悬停提示和无障碍状态。
 * @param value 当前固定状态。
 * @returns 无返回值。
 * @author zhenghq
 */
function renderPinnedState(value: boolean): void {
  pinned = value
  pinBtn.setAttribute('aria-pressed', String(value))
  pinBtn.setAttribute('aria-label', value ? t('popup.unpinWindow') : t('popup.pin'))
}

/**
 * 切换翻译弹窗固定状态。
 * @returns 无返回值。
 * @author zhenghq
 */
function togglePinned(): void {
  renderPinnedState(!pinned)
  window.api.setPinned(pinned)
}

/**
 * 打开应用设置页面。
 * @returns 无返回值。
 * @author zhenghq
 */
function openSettings(): void { window.api.openSettings() }

/**
 * 打开内置网页全文翻译阅读器。
 * @returns 无返回值。
 * @author zhenghq
 */
function openWebReader(): void { window.api.openWebReader() }

/**
 * 根据平台能力刷新文档翻译入口的禁用状态和自定义提示名称。
 * @returns 无返回值。
 * @author zhenghq
 */
function renderDocumentTranslationCapability(): void {
  const supported = documentTranslationCapability?.supported ?? false
  documentTranslationBtn.disabled = !supported
  if (supported) {
    const label = t('popup.openDocumentTranslation')
    documentTranslationBtn.setAttribute('aria-label', label)
    return
  }
  const reason = documentTranslationCapability?.reason === 'windows-7-unsupported'
    ? t('document.error.windows7Unsupported')
    : t('settings.document.unsupported')
  documentTranslationBtn.setAttribute('aria-label', reason)
}

/**
 * 打开独立文档翻译工作台。
 * @returns 无返回值。
 * @author zhenghq
 */
function openDocumentTranslation(): void {
  if (!documentTranslationCapability?.supported) return
  window.api.openDocumentWorkspace()
}

/**
 * 查询平台能力并初始化文档翻译入口。
 * @returns 无返回值。
 * @author zhenghq
 */
async function initializeDocumentTranslationEntry(): Promise<void> {
  try {
    documentTranslationCapability = await window.api.getDocumentPlatformCapability()
  } catch {
    documentTranslationCapability = { supported: false, reason: 'unsupported-platform' }
  }
  renderDocumentTranslationCapability()
}

/**
 * 关闭翻译弹窗。
 * @returns 无返回值。
 * @author zhenghq
 */
function closePopup(): void {
  popupMenu.close()
  stopPronunciationPlayback()
  closePronunciation()
  stopSpeech()
  settleActiveReveal()
  stopProgressiveReveal()
  window.api.hide()
}

/**
 * 处理手动原文输入框的键盘操作：Enter 直接提交，Shift+Enter 等仍保留换行。
 *
 * 手动翻译全程使用键盘输入，用户输完后顺手按回车是最自然的提交方式；
 * 要求移动鼠标去点翻译按钮会打断输入节奏。带修饰键的组合也一并支持，
 * 方便习惯 ⌘/Ctrl + Enter 的用户。
 * @param event 当前键盘事件。
 * @returns 无返回值。
 * @author zhenghq
 */
function handleManualSourceKeydown(event: KeyboardEvent): void {
  if (event.key === ' ') {
    if (event.repeat) return
    const observed = observeTripleSpace(manualTripleSpaceState, 32, 32, event.timeStamp)
    manualTripleSpaceState = observed.state
    if (observed.triggered) {
      event.preventDefault()
      const triggerStart = manualSourceEl.value.lastIndexOf('  ')
      if (triggerStart >= 0 && triggerStart + 2 === manualSourceEl.value.length) {
        const value = manualSourceEl.value.slice(0, triggerStart)
        manualSourceEl.value = value
        manualState = updateManualDraft(manualState, value)
        manualSourceEl.focus()
        manualSourceEl.setSelectionRange(value.length, value.length)
        renderManualState()
      }
      replaceManualSourceOnNextSubmit = true
      void submitManualTranslation()
    }
    return
  }
  manualTripleSpaceState = observeTripleSpace(manualTripleSpaceState, 0, 32, event.timeStamp).state
  if (event.key !== 'Enter') return
  // 修饰键组合交给通用快捷键处理，避免与浏览器 / 系统快捷键抢键。
  if (event.metaKey || event.ctrlKey) {
    if (document.activeElement === manualSourceEl) {
      event.preventDefault()
      void submitManualTranslation()
    }
    return
  }
  // Shift + Enter 退化为换行，其余组合键同样保留默认行为。
  if (event.shiftKey || event.altKey) return
  event.preventDefault()
  void submitManualTranslation()
}

/**
 * 处理手动输入框右键：读取剪贴板、替换选区并自动提交翻译。
 *
 * 右键不展示原生菜单，避免用户还需要再点一次粘贴；空白剪贴板只恢复焦点，
 * 不覆盖已有草稿，也不发起无效请求。
 * @param event 当前鼠标事件。
 * @returns 剪贴板读取和处理完成后的 Promise。
 * @author zhenghq
 */
async function handleManualSourceContextMenu(event: MouseEvent): Promise<void> {
  event.preventDefault()
  // 鼠标事件结束后焦点或选区可能变化，先固定本次右键位置，再异步读取剪贴板。
  const selectionStart = manualSourceEl.selectionStart ?? manualSourceEl.value.length
  const selectionEnd = manualSourceEl.selectionEnd ?? selectionStart
  let clipboardText = ''
  try {
    clipboardText = await window.api.readClipboardText()
  } catch {
    manualSourceEl.focus()
    return
  }
  const insertion = insertManualClipboardText(
    manualSourceEl.value,
    clipboardText,
    selectionStart,
    selectionEnd
  )
  if (!insertion.changed) {
    manualSourceEl.focus()
    manualSourceEl.setSelectionRange(insertion.cursor, insertion.cursor)
    return
  }
  manualState = updateManualDraft(manualState, insertion.value)
  stopPronunciationPlayback()
  renderManualState()
  manualSourceEl.focus()
  manualSourceEl.setSelectionRange(insertion.cursor, insertion.cursor)
  void submitManualTranslation()
}

/**
 * 处理弹窗级 Escape 关闭。
 * @param event 当前键盘事件。
 * @returns 无返回值。
 * @author zhenghq
 */
function handleKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape') {
    if (historyOpen) {
      if (historyConfirmation) cancelHistoryRemoval(true)
      else closeHistory()
      event.preventDefault()
      return
    }
    closePopup()
    return
  }
}

window.api.onResult((payload) => {
  if (payload.origin === 'manual') {
    if (manualResultsInvalidated) {
      ignoredManualRequestThrough = Math.max(ignoredManualRequestThrough, payload.requestId ?? 0)
      return
    }
    if (payload.requestId !== undefined && payload.requestId <= ignoredManualRequestThrough) return
    if (!manualState.submittedText) return
    if (payload.original !== undefined && payload.original !== manualState.submittedText) return
    if (payload.requestId !== undefined) {
      if (payload.loading || (!payload.ok && manualAwaitingResponse)) {
        if (payload.requestId <= latestManualResultRequestId) return
        latestManualResultRequestId = payload.requestId
        manualAwaitingResponse = false
      } else if (payload.requestId !== manualState.requestId) return
    }
    const manualVisible = mode === 'manual'
    if (payload.loading) {
      if (replaceManualSourceRequestId !== null && payload.requestId !== undefined) {
        replaceManualSourceRequestId = payload.requestId
      }
      manualSpeechLanguage = ''
      manualState = {
        ...manualState,
        loading: true,
        error: '',
        requestId: payload.requestId ?? manualState.requestId
      }
      manualProvider = undefined
      manualChannelId = undefined
      if (manualVisible) renderTranslationProviderResult()
      manualSourceLangCode = null
      manualTargetLangCode = payload.targetLang ?? ''
      manualStatus = payload.targetLang
        ? t('popup.translatingInto', { language: langLabel(payload.targetLang, localeRuntime.locale) })
        : t('popup.translating')
      if (manualVisible) statusEl.textContent = manualStatus
    } else if (!payload.ok) {
      // 校验错误可能没有经过“加载中”负载；只要原文仍对应当前提交，就接受主进程返回的请求序号。
      if (payload.original !== undefined && payload.original !== manualState.submittedText) return
      manualSpeechLanguage = ''
      if (payload.requestId !== undefined) manualState = { ...manualState, requestId: payload.requestId }
      manualState = failManualTranslation(
        manualState,
        manualState.requestId,
        payload.error ?? t('popup.translationFailed')
      )
      manualStatus = t('popup.translationFailed')
      manualProvider = undefined
      manualChannelId = undefined
      if (manualVisible) renderTranslationProviderResult()
      manualSourceLangCode = null
      manualTargetLangCode = payload.targetLang ?? ''
      manualStatus = t('popup.translationFailed')
      if (manualVisible) statusEl.textContent = t('popup.translationFailed')
    } else {
      if (payload.requestId !== undefined && payload.requestId !== manualState.requestId) return
      const replaceSource = replaceManualSourceRequestId === manualState.requestId
      if (replaceSource && payload.translation) {
        manualState = {
          ...manualState,
          draft: payload.translation,
          submittedText: payload.translation
        }
      }
      manualState = {
        ...manualState,
        loading: false,
        error: '',
        translation: payload.translation ?? '',
        stale: manualState.stale || manualState.draft !== manualState.submittedText
      }
      replaceManualSourceRequestId = null
      if (manualState.translation && payload.historyId) {
        manualHistoryLink = { id: payload.historyId, entry: null, busy: 'loading' }
        void loadTranslationHistory()
      }
      manualSpeechLanguage = payload.targetLang ?? targetLangEl.value
      manualProvider = payload.provider
      manualChannelId = payload.channelId
      manualSourceLangCode = payload.detectedLang ?? payload.sourceLang ?? 'auto'
      manualTargetLangCode = payload.targetLang ?? ''
      if (payload.channelId) {
        if (manualVisible) renderTranslationProviderResult(payload.provider, payload.channelId)
      } else {
        if (manualVisible) renderTranslationProviderResult(payload.provider)
      }
      const sourceName = payload.detectedLang
        ? langLabel(payload.detectedLang, localeRuntime.locale)
        : payload.sourceLang === 'auto'
          ? t('popup.autoDetect')
          : langLabel(payload.sourceLang ?? '', localeRuntime.locale)
      manualStatus = `${sourceName} → ${langLabel(payload.targetLang ?? '', localeRuntime.locale)}`
      if (manualVisible) statusEl.textContent = manualStatus
      if (payload.progressive === false) {
        // 关闭流式开关时结果一次性返回：跳过逐字揭示，直接完整展示译文。
        stopProgressiveReveal()
        manualReveal = settleProgressiveText({
          ...manualReveal,
          fullText: payload.translation ?? ''
        })
      }
    }
    renderManualState()
    return
  }
  if (payload.origin === 'selection' || payload.origin === 'ocr' || payload.origin === undefined) {
    handleSelectionResult(payload)
  }
})

/**
 * 处理主进程推送的流式翻译增量，将安全片段追加到对应渐进展示状态。
 * @param payload 流式增量负载。
 * @returns 无返回值。
 * @author zhenghq
 */
function handleTranslateDelta(payload: TranslateDeltaPayload): void {
  if (payload.origin === 'manual') {
    if (manualResultsInvalidated) return
    if (payload.requestId <= ignoredManualRequestThrough) return
    if (payload.requestId !== manualState.requestId) return
    if (!manualState.loading) return
    if (manualReveal.fullText.length === 0) {
      stopProgressiveReveal()
      manualReveal = createProgressiveRevealState()
      manualState = { ...manualState, translation: '', error: '' }
      renderManualState()
      revealTarget = 'manual'
      revealSequence += 1
    }
    manualReveal = appendProgressiveText(manualReveal, payload.delta)
    scheduleStreamingReveal('manual')
    return
  }
  if (selectionResultsInvalidated) return
  if (!acceptSelectionEvent({ type: 'delta', payload })) return
  if (payload.requestId !== latestSelectionRequestId) return
  // 最终译文到达后渐进计时器仍可能运行，但不再接收同一请求的增量。
  if (!selectionLoading) return
  if (selectionReveal.fullText.length === 0) {
    stopProgressiveReveal()
    selectionReveal = createProgressiveRevealState()
    selectionRevealRequestId = payload.requestId
    resultEl.classList.remove('loading')
    revealTarget = 'selection'
    revealSequence += 1
  }
  selectionReveal = appendProgressiveText(selectionReveal, payload.delta)
  scheduleStreamingReveal('selection')
}

/**
 * 为流式片段安排下一帧渐进揭示，避免高频片段直接抖动界面。
 * @param target 展示目标区域。
 * @returns 无返回值。
 * @author zhenghq
 */
function scheduleStreamingReveal(target: 'selection' | 'manual'): void {
  if (revealTarget !== target || revealTimer !== null) return
  const sequence = revealSequence
  const tick = (): void => {
    if (sequence !== revealSequence || revealTarget !== target) return
    const current = target === 'selection' ? selectionReveal : manualReveal
    if (current.visibleLength >= current.fullText.length) {
      revealTimer = null
      renderRevealText(target)
      return
    }
    const next = nextRevealLength(current, 1)
    if (target === 'selection') selectionReveal = next
    else manualReveal = next
    renderRevealText(target)
    revealTimer = setTimeout(tick, 16)
  }
  revealTimer = setTimeout(tick, 16)
}

/** 最近一次划词翻译请求序号，用于丢弃迟到增量。 */
let latestSelectionRequestId = 0

sourceLangEl.addEventListener('pointerdown', beginLanguageInteraction)
sourceLangEl.addEventListener('focusin', beginLanguageInteraction)
sourceLangEl.addEventListener('focusout', endLanguageInteraction)
sourceLangEl.addEventListener('change', handleLanguageChange)
targetLangEl.addEventListener('pointerdown', beginLanguageInteraction)
targetLangEl.addEventListener('focusin', beginLanguageInteraction)
targetLangEl.addEventListener('focusout', endLanguageInteraction)
targetLangEl.addEventListener('change', handleLanguageChange)
translationProviderEl.addEventListener('pointerdown', beginLanguageInteraction)
translationProviderEl.addEventListener('focusin', beginLanguageInteraction)
translationProviderEl.addEventListener('focusout', endLanguageInteraction)
translationProviderEl.addEventListener('change', handleProviderChange)
manualModeBtn.addEventListener('click', () => mode === 'manual' && !historyOpen ? leaveManualMode() : enterManualMode())
historyBtn.addEventListener('click', () => historyOpen ? closeHistory() : openHistory())
historyCategories.unstarred.addEventListener('click', () => selectHistoryCategory('unstarred'))
historyCategories.starred.addEventListener('click', () => selectHistoryCategory('starred'))
historySearchEl.addEventListener('input', updateHistorySearch)
historyMenuEl.addEventListener('click', (event) => {
  if (historyCategory === 'unstarred' && !historyClearUnfavoritedBtn.disabled
    && historyClearUnfavoritedBtn.contains(event.target as Node)) {
    askHistoryRemoval({ action: 'clear' }, historyMenuToggle)
  }
})
historyConfirmCancel.addEventListener('click', () => cancelHistoryRemoval(true))
historyConfirmRemove.addEventListener('click', () => {
  const request = historyConfirmation?.request
  cancelHistoryRemoval(true)
  if (request) void writeHistory(request)
})
historyListEl.addEventListener('click', (event) => {
  if (!(event.target instanceof Element)) return
  const button = event.target.closest<HTMLButtonElement>('.history-summary, .history-favorite, .history-action')
  if (button) void handleHistoryAction(button)
})
speakBtn.addEventListener('click', () => togglePronunciationPlayback('translation'))
readOriginalBtn.addEventListener('click', () => togglePronunciationPlayback('source'))
copyOriginalBtn.addEventListener('click', copyCurrentOriginal)
clearSelectionBtn.addEventListener('click', () => void clearSelectionTranslation())
favoriteSelectionBtn.addEventListener('click', () => void toggleTranslationFavorite())
retranslateSelectionBtn.addEventListener('click', () => void retranslateSelection())
toggleTranslationBtn.addEventListener('click', toggleSelectionTranslation)
pronunciationCloseBtn.addEventListener('click', closePronunciation)
pronunciationVariantsEl.addEventListener('click', (event) => {
  if (!(event.target instanceof Element)) return
  const play = event.target.closest('.pronunciation-play')
  if (!(play instanceof HTMLElement)) return
  const variantId = play.dataset.variantId
  if (variantId) {
    togglePronunciationPlayback('word', variantId)
  } else {
    togglePronunciationPlayback('word')
  }
})
originalEl.addEventListener('pointerdown', handleOriginalPointerDown)
originalEl.addEventListener('pointerup', handleOriginalPointerUp)
originalEl.addEventListener('click', handleOriginalClick)
originalEl.addEventListener('dblclick', () => originalClickGate.doubleClick())
resultEl.addEventListener('pointerdown', handleTranslationPointerDown)
resultEl.addEventListener('pointerup', handleTranslationPointerUp)
resultEl.addEventListener('click', handleTranslationClick)
resultEl.addEventListener('dblclick', () => translationClickGate.doubleClick())
manualSourceEl.addEventListener('input', () => {
  manualState = updateManualDraft(manualState, manualSourceEl.value)
  stopPronunciationPlayback()
  renderManualState()
})
manualClearBtn.addEventListener('click', clearManualSession)
manualSubmitBtn.addEventListener('click', () => void submitManualTranslation())
manualSourceEl.addEventListener('keydown', handleManualSourceKeydown)
manualSourceEl.addEventListener('contextmenu', handleManualSourceContextMenu)
copyBtn.addEventListener('click', copyTranslation)
pinBtn.addEventListener('click', togglePinned)
webReaderBtn.addEventListener('click', openWebReader)
documentTranslationBtn.addEventListener('click', openDocumentTranslation)
settingsBtn.addEventListener('click', openSettings)
closeBtn.addEventListener('click', closePopup)
document.addEventListener('keydown', handleKeydown)
window.api.onManualTranslateOpen(handleManualOpen)
window.api.onSelectionMode(handleSelectionOpen)
window.api.onTranslateDelta(handleTranslateDelta)
window.api.onPinnedChanged(renderPinnedState)
window.api.onPopupHidden(handlePopupHidden)
window.api.onSettingsChanged(syncSettings)
localeRuntime.onLocaleChanged(handleLocaleChanged)
if ('speechSynthesis' in window) {
  window.speechSynthesis.addEventListener('voiceschanged', syncSpeechButton)
}
renderPinnedState(false)
renderMode()
syncCompactHeightClass(window.innerHeight)
window.addEventListener('resize', () => {
  const previousHistoryScroller = historyOpen ? historyScroller() : null
  const scrollTop = previousHistoryScroller?.scrollTop ?? 0
  syncCompactHeightClass(window.innerHeight)
  if (previousHistoryScroller && previousHistoryScroller !== historyScroller()) historyScroller().scrollTop = scrollTop
  // 窗口落地后工作区仍溢出（屏幕边缘裁剪、字体度量差异等真实环境因素）时，
  // 再触发一次自适应测量自愈；测量收敛后尺寸不变即自然停止，不会循环放大。
  if (readVisibleWorkspaceOverflow() > 0) requestAutoResize()
})
syncSpeechButton()
void initializeSelectors()
void initializeDocumentTranslationEntry()
