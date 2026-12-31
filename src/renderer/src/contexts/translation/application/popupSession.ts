/**
 * 翻译会话状态与流式结果职责实现，由翻译弹窗入口与共享运行时状态驱动。
 * @author zhenghq
 */
import type { ManualTranslationState } from '../../../../../shared/contexts/popup/domain/manualTranslationBehavior'
import type { ProgressiveRevealState } from '../../../../../shared/contexts/popup/domain/progressiveReveal'
import type { TripleSpaceState } from '../../../../../shared/contexts/selection/domain/tripleSpaceTrigger'
import type { Settings, TranslateDeltaPayload, TranslatePayload } from '../../../../../shared/types'
import type { PopupRetranslation, SelectionEvent, TranslationHistoryLink } from '../domain/popupTypes'
import { langLabel } from '../../../../../shared/contexts/core/domain/langs'
import { beginManualTranslation, canSubmitManualTranslation, clearManualTranslation, createManualTranslationState, failManualTranslation, insertManualClipboardText, updateManualDraft, validateManualTranslationText } from '../../../../../shared/contexts/popup/domain/manualTranslationBehavior'
import { appendProgressiveText, createProgressiveRevealState, finalizeProgressiveText, nextRevealLength, resolveRevealStepMs, settleProgressiveText, shouldPreservePartialReveal } from '../../../../../shared/contexts/popup/domain/progressiveReveal'
import { observeTripleSpace } from '../../../../../shared/contexts/selection/domain/tripleSpaceTrigger'
import { clearSelectionBtn, manualSourceEl, originalEl, resultEl, retranslateSelectionBtn, sourceLangEl, sourceSectionHeadEl, sourceSectionLabelEl, statusEl, targetLangEl, translationProviderEl } from '../infrastructure/popupDom'
import { localeRuntime, t } from '../infrastructure/popupRuntime'
import { historyOpen, loadTranslationHistory } from '../presentation/popupHistory'
import { getOcrRawText, renderOcrLoading, renderOcrSource, renderTranslationProviderResult, syncLanguageSelectors } from '../presentation/popupLanguageView'
import { mode, requestAutoResize } from '../presentation/popupLayout'
import { renderManualState, renderRevealText } from '../presentation/popupManualView'
import { closePronunciation, pronunciationPlayback, renderOriginalPronunciation, stopPronunciationPlayback } from '../presentation/popupPronunciation'
import { stopSpeech, syncSpeechButton } from '../presentation/popupSpeech'
import { flashStatus } from '../presentation/popupStatus'
import { isSelectionToolbarVisible, placeTranslationToolbars, syncSelectionToolbar } from '../presentation/popupToolbars'
import { currentSettings, expectPopupSettingsEcho, popupSettingsEchoes, popupTranslationSettingsKey, retranslateWithCurrentLanguages, setCurrentSettings } from './popupSettings'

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

let manualStatus = ''

let manualSourceLangCode: string | null = null

let manualTargetLangCode = ''

let manualProvider: TranslatePayload['provider'] | undefined

let manualState: ManualTranslationState = createManualTranslationState()

let selectionSpeechLanguage = ''

let manualSpeechLanguage = ''

/** 划词结果的渐进展示状态。 */
let selectionReveal: ProgressiveRevealState = createProgressiveRevealState()

/** 手动翻译结果的渐进展示状态。 */
let manualReveal: ProgressiveRevealState = createProgressiveRevealState()

let revealTimer: ReturnType<typeof setTimeout> | null = null

let revealTarget: 'selection' | 'manual' | null = null

let revealSequence = 0

/** 当前划词渐进展示状态所属的请求序号，用于失败时只保留本请求的片段。 */
let selectionRevealRequestId = 0

/**
 * 更新译文折叠状态。
 * @param value 是否折叠译文。
 * @returns 无返回值。
 * @author zhenghq
 */
function setTranslationCollapsed(value: boolean): void {
  translationCollapsed = value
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
 * 更新手动译文渐进展示状态。
 * @param value 新的渐进展示状态。
 * @returns 无返回值。
 * @author zhenghq
 */
function setManualReveal(value: ProgressiveRevealState): void {
  manualReveal = value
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

let selectionClearPending: SelectionEvent[] | null = null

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
      setCurrentSettings(settings)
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
 * 更新划词会话状态提示。
 * @param value 状态提示文本。
 * @returns 无返回值。
 * @author zhenghq
 */
function setSelectionStatus(value: string): void {
  selectionStatus = value
}

/**
 * 更新手动翻译状态提示。
 * @param value 状态提示文本。
 * @returns 无返回值。
 * @author zhenghq
 */
function setManualStatus(value: string): void {
  manualStatus = value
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
 * 处理主进程推送的翻译结果与状态负载。
 * @param payload 主进程发送的翻译状态负载。
 * @returns 无返回值。
 * @author zhenghq
 */
function handleResultPayload(payload: TranslatePayload): void {  if (payload.origin === 'manual') {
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
}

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

/**
 * 同步手动输入框草稿，并停止发音卡片播放后重绘手动状态。
 * @returns 无返回值。
 * @author zhenghq
 */
function handleManualSourceInput(): void {
  manualState = updateManualDraft(manualState, manualSourceEl.value)
  stopPronunciationPlayback()
  renderManualState()
}

export { lastTranslation, lastOriginal, lastOcrText, selectionStatus, selectionSourceLangCode, selectionOriginalSpeechLanguage, selectionTargetLangCode, selectionProvider, currentSelectionOrigin, selectionLoading, translationCollapsed, selectionToolbarRetranslation, manualStatus, manualSourceLangCode, manualTargetLangCode, manualProvider, manualState, selectionSpeechLanguage, manualSpeechLanguage, selectionReveal, manualReveal, revealTimer, revealTarget, revealSequence, selectionRevealRequestId, setTranslationCollapsed, renderSelection, startProgressiveReveal, stopProgressiveReveal, settleActiveReveal, setManualReveal, pendingPopupRetranslation, popupRetranslationTask, popupRetranslationRunning, activeManualSubmission, selectionChannelId, manualChannelId, manualResultsInvalidated, selectionResultsInvalidated, latestManualResultRequestId, manualAwaitingResponse, ignoredManualRequestThrough, ignoredSelectionRequestThrough, selectionHistoryLink, manualHistoryLink, manualClearGeneration, manualTripleSpaceState, replaceManualSourceRequestId, replaceManualSourceOnNextSubmit, selectionClearGeneration, clearedSelectionRequestThrough, selectionAwaitingLoading, selectionClearPending, acceptSelectionEvent, handleSelectionResult, clearSelectionTranslation, retranslateSelection, queuePopupRetranslation, drainPopupRetranslations, submitManualTranslation, clearManualSession, setSelectionStatus, setManualStatus, handleManualSourceKeydown, handleManualSourceContextMenu, handleResultPayload, handleTranslateDelta, scheduleStreamingReveal, latestSelectionRequestId, handleManualSourceInput }
