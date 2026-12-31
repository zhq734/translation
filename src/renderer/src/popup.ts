/**
 * 翻译弹窗入口：装配运行时、事件绑定与初始化流程。
 * @author zhenghq
 */
import './contexts/translation/infrastructure/popupRuntime'
import { clearManualSession, clearSelectionTranslation, handleManualSourceContextMenu, handleManualSourceInput, handleManualSourceKeydown, handleResultPayload, handleTranslateDelta, retranslateSelection, submitManualTranslation } from './contexts/translation/application/popupSession'
import { beginLanguageInteraction, endLanguageInteraction, handleLanguageChange, handleLocaleChanged, handleProviderChange, initializeSelectors, syncSettings } from './contexts/translation/application/popupSettings'
import { clearSelectionBtn, closeBtn, copyBtn, copyOriginalBtn, documentTranslationBtn, favoriteSelectionBtn, historyBtn, historyCategories, historyClearUnfavoritedBtn, historyConfirmCancel, historyConfirmRemove, historyListEl, historyMenuEl, historyMenuToggle, historySearchEl, manualClearBtn, manualModeBtn, manualSourceEl, manualSubmitBtn, originalEl, pinBtn, popupResizeHandleEl, pronunciationCloseBtn, pronunciationVariantsEl, readOriginalBtn, resultEl, retranslateSelectionBtn, settingsBtn, sourceLangEl, speakBtn, targetLangEl, toggleTranslationBtn, translationProviderEl, webReaderBtn } from './contexts/translation/infrastructure/popupDom'
import { localeRuntime } from './contexts/translation/infrastructure/popupRuntime'
import { askHistoryRemoval, cancelHistoryRemoval, closeHistory, handleHistoryAction, historyCategory, historyConfirmation, historyOpen, historyScroller, openHistory, selectHistoryCategory, toggleTranslationFavorite, updateHistorySearch, writeHistory } from './contexts/translation/presentation/popupHistory'
import { enterManualMode, handleManualOpen, handlePopupHidden, handlePopupSizeLocked, handleSelectionOpen, leaveManualMode, mode, movePopupResize, readVisibleWorkspaceOverflow, requestAutoResize, resizePopupWithKeyboard, startPopupResize, stopPopupResize, syncCompactHeightClass } from './contexts/translation/presentation/popupLayout'
import { renderMode } from './contexts/translation/presentation/popupManualView'
import { closePopup, copyCurrentOriginal, copyTranslation, handleKeydown, initializeDocumentTranslationEntry, openDocumentTranslation, openSettings, openWebReader, renderPinnedState, togglePinned } from './contexts/translation/presentation/popupNavigation'
import { closePronunciation, handleOriginalClick, handleOriginalPointerDown, handleOriginalPointerUp, handleTranslationClick, handleTranslationPointerDown, handleTranslationPointerUp, originalClickGate, togglePronunciationPlayback, translationClickGate } from './contexts/translation/presentation/popupPronunciation'
import { syncSpeechButton } from './contexts/translation/presentation/popupSpeech'
import { toggleSelectionTranslation } from './contexts/translation/presentation/popupToolbars'

popupResizeHandleEl.addEventListener('pointerdown', startPopupResize)

popupResizeHandleEl.addEventListener('pointermove', movePopupResize)

popupResizeHandleEl.addEventListener('pointerup', stopPopupResize)

popupResizeHandleEl.addEventListener('pointercancel', stopPopupResize)

popupResizeHandleEl.addEventListener('keydown', resizePopupWithKeyboard)

window.api.onPopupSizeLocked(handlePopupSizeLocked)

window.api.onResult(handleResultPayload)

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

manualSourceEl.addEventListener('input', handleManualSourceInput)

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
