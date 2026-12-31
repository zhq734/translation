/**
 * 手动状态与模式渲染职责实现，由翻译弹窗入口与共享运行时状态驱动。
 * @author zhenghq
 */
import { canSubmitManualTranslation } from '../../../../../shared/contexts/popup/domain/manualTranslationBehavior'
import { settleProgressiveText, shouldPreservePartialReveal } from '../../../../../shared/contexts/popup/domain/progressiveReveal'
import { activeManualSubmission, manualChannelId, manualProvider, manualReveal, manualState, manualStatus, selectionChannelId, selectionProvider, selectionReveal, selectionStatus, setManualReveal, startProgressiveReveal } from '../application/popupSession'
import { historyBtn, historyMenuAnchor, historyTitleEl, historyViewEl, languagePickerEl, manualClearBtn, manualCountEl, manualModeBtn, manualResultEl, manualSourceEl, manualStaleEl, manualSubmitBtn, manualViewEl, popupMenu, popupMenuAnchor, popupRootEl, resultEl, selectionViewEl, statusEl, translationProviderEl } from '../infrastructure/popupDom'
import { localeRuntime, t } from '../infrastructure/popupRuntime'
import { historyCategory, historyOpen } from './popupHistory'
import { renderTranslationProviderResult } from './popupLanguageView'
import { mode, requestAutoResize } from './popupLayout'
import { renderTranslationPronunciation } from './popupPronunciation'
import { syncSpeechButton } from './popupSpeech'
import { placeTranslationToolbars } from './popupToolbars'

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
      setManualReveal(settleProgressiveText(manualReveal))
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

export { renderRevealText, renderManualState, renderMode }
