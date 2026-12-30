/**
 * 发音卡与单词播放职责实现，由翻译弹窗入口与共享运行时状态驱动。
 * @author zhenghq
 */
import type { PronunciationDefinition, PronunciationResult, PronunciationVariant } from '../../../../../shared/types'
import type { PronunciationCardContext, PronunciationCardState } from './pronunciationCard'
import type { PronunciationPlaybackLease, PronunciationPlaybackTarget } from './pronunciationPlayback'
import { parsePronunciationWord, splitPronunciationText } from '../../../../../shared/contexts/pronunciation/domain/pronunciationWord'
import { beginPronunciationLookup, closePronunciationCard, createPronunciationCardState, selectPronunciationVariant, settlePronunciationLookup } from './pronunciationCard'
import { computePronunciationCardPlacement } from './pronunciationCardPosition'
import { createPronunciationClickGate, createPronunciationInteractionDeduper, shouldLookupPronunciationWord } from './pronunciationInteraction'
import { createPronunciationPlaybackCoordinator } from './pronunciationPlayback'
import { startPronunciationSpeechFallback } from './pronunciationSpeechFallback'
import { currentSelectionOrigin } from '../application/popupSession'
import { currentSettings } from '../application/popupSettings'
import { originalEl, popupRootEl, pronunciationCardEl, pronunciationVariantsEl, pronunciationWordEl, resultEl } from '../infrastructure/popupDom'
import { t } from '../infrastructure/popupRuntime'
import { historyOpen } from './popupHistory'
import { mode, requestAutoResize } from './popupLayout'
import { edgeSpeechController, isSpeechPlaying, stopSpeech, stopTextPlayback, syncSourceSpeechButton, syncSpeechButton, systemSpeechController, toggleSourcePlayback, toggleSpeech } from './popupSpeech'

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

export { pronunciationCard, pronunciationAnchorEl, pronunciationLookupSequence, pronunciationLookupRequestId, pronunciationAudioRequestId, wordAudio, wordAudioUrl, wordPlaybackLease, activeVariantId, originalPointerStart, originalPointerTravel, originalClickGate, translationClickGate, pronunciationInteractionDeduper, translationPointerStart, translationPointerTravel, releaseWordAudio, cancelPronunciationAudioRequest, cancelPronunciationLookup, stopPronunciationPlayback, pronunciationPlayback, finishPronunciationPlayback, setPronunciationInteraction, canUseSourcePronunciation, renderPronunciationCard, createPronunciationWordPlayButton, positionPronunciationCard, renderPronunciationDefinitions, createPronunciationDefinition, closePronunciation, lookupPronunciation, playPronunciationWordImmediately, activatePronunciationWord, renderOriginalPronunciation, renderTranslationPronunciation, getPronunciationWordTarget, handleOriginalPointerDown, handleOriginalPointerUp, handleOriginalClick, handleTranslationPointerDown, handleTranslationPointerUp, handleTranslationClick, toggleWordPlayback, playWordAudio, fallbackWordSpeech, togglePronunciationPlayback }
