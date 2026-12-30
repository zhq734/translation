/**
 * 弹窗元素引用职责实现，由翻译弹窗入口与共享运行时状态驱动。
 * @author zhenghq
 */
import { bindPopupMenu } from '../presentation/popupMenu'
import { bindPopupTooltips } from '../presentation/popupTooltip'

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

export { languagePickerEl, popupMenuAnchor, sourceLangEl, targetLangEl, selectionViewEl, manualViewEl, historyViewEl, historyTitleEl, historyListEl, historySearchEl, historyEmptyEl, historyStatusEl, historyMenuAnchor, historyMenuToggle, historyMenuEl, historyConfirmEl, historyConfirmMessage, historyConfirmCancel, historyConfirmRemove, historyCategories, historyCounts, historyClearUnfavoritedBtn, historyBtn, historyMenu, sourceSectionHeadEl, sourceSectionLabelEl, resultEl, originalEl, readOriginalBtn, sourcePlayIcons, sourceStopIcon, selectionSourceActionsEl, selectionSourceGroupEl, copyOriginalBtn, clearSelectionBtn, favoriteSelectionBtn, resultSectionLabelEl, selectionProviderSlotEl, selectionResultActionsEl, retranslateSelectionBtn, toggleTranslationBtn, providerBarEl, footerProviderSlotEl, footerActionsEl, pronunciationCardEl, popupRootEl, popupResizeHandleEl, pronunciationWordEl, pronunciationVariantsEl, pronunciationCloseBtn, statusEl, translationProviderEl, copyBtn, manualModeBtn, speakBtn, speakPlayIcons, speakStopIcon, speakLabelEl, manualSourceEl, manualSourceActionsEl, manualSourceEndEl, manualProviderSlotEl, manualResultActionsEl, manualClearBtn, manualCountEl, manualSubmitBtn, manualResultEl, manualStaleEl, ocrSourceEl, ocrSourceLabelEl, ocrSourceTextEl, ocrEngineBadgeEl, pinBtn, webReaderBtn, documentTranslationBtn, settingsBtn, closeBtn, popupMenu, popupTooltips }
