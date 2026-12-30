/**
 * 翻译操作工具条职责实现，由翻译弹窗入口与共享运行时状态驱动。
 * @author zhenghq
 */
import { lastTranslation, manualHistoryLink, selectionClearPending, selectionHistoryLink, selectionLoading, selectionResultsInvalidated, selectionToolbarRetranslation, setTranslationCollapsed, translationCollapsed } from '../application/popupSession'
import { clearSelectionBtn, copyBtn, copyOriginalBtn, favoriteSelectionBtn, footerActionsEl, footerProviderSlotEl, manualClearBtn, manualCountEl, manualProviderSlotEl, manualResultActionsEl, manualSourceActionsEl, manualSourceEndEl, providerBarEl, readOriginalBtn, resultEl, resultSectionLabelEl, retranslateSelectionBtn, selectionProviderSlotEl, selectionResultActionsEl, selectionSourceActionsEl, selectionSourceGroupEl, speakBtn, toggleTranslationBtn } from '../infrastructure/popupDom'
import { t } from '../infrastructure/popupRuntime'
import { historyOpen, historyWriting } from './popupHistory'
import { mode, requestAutoResize } from './popupLayout'
import { closePronunciation, pronunciationCard } from './popupPronunciation'
import { getCurrentOriginal, getCurrentTranslation, syncSourceSpeechButton } from './popupSpeech'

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
  setTranslationCollapsed(!translationCollapsed)
  if (translationCollapsed && pronunciationCard.context === 'translation') closePronunciation()
  placeTranslationToolbars()
  syncSelectionToolbar()
  requestAutoResize()
}

export { isSelectionToolbarVisible, placeTranslationToolbars, syncSelectionToolbar, toggleSelectionTranslation }
