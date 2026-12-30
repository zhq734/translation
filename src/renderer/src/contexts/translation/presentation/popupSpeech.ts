/**
 * 文本朗读与播放职责实现，由翻译弹窗入口与共享运行时状态驱动。
 * @author zhenghq
 */
import type { EdgeAudioLike, EdgePlaybackController } from '../application/edgeSpeechPlayback'
import type { PronunciationPlaybackLease } from './pronunciationPlayback'
import type { SpeechController, SpeechSynthesisLike, SpeechUtteranceLike } from '../application/speech'
import { createEdgePlaybackController } from '../application/edgeSpeechPlayback'
import { createSpeechController, hasEdgeSpeechText, resolveSpeechLanguage } from '../application/speech'
import { currentSelectionOrigin, lastOcrText, lastOriginal, lastTranslation, manualSourceLangCode, manualSpeechLanguage, manualState, selectionOriginalSpeechLanguage, selectionSpeechLanguage } from '../application/popupSession'
import { currentSettings } from '../application/popupSettings'
import { readOriginalBtn, sourceLangEl, sourcePlayIcons, sourceStopIcon, speakBtn, speakLabelEl, speakPlayIcons, speakStopIcon, targetLangEl } from '../infrastructure/popupDom'
import { t } from '../infrastructure/popupRuntime'
import { historyOpen } from './popupHistory'
import { mode } from './popupLayout'
import { finishPronunciationPlayback, pronunciationPlayback } from './popupPronunciation'
import { flashStatus } from './popupStatus'
import { syncSelectionToolbar } from './popupToolbars'

let speechOperationId = 0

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
 * 判断系统或 Edge 语音控制器是否存在有效会话。
 * @returns 正在合成或播放时返回 true。
 * @author zhenghq
 */
function isSpeechPlaying(): boolean {
  return systemSpeechController.isSpeaking() || edgeSpeechController.isSpeaking()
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

export { speechOperationId, speechSynthesisApi, systemSpeechController, edgeSpeechController, isSpeechPlaying, getCurrentTranslation, getCurrentOriginal, getCurrentSpeechLanguage, syncSpeechButton, syncSourceSpeechButton, stopTextPlayback, stopSpeech, toggleSpeech, startTranslationPlayback, startTextPlayback, toggleSourcePlayback }
