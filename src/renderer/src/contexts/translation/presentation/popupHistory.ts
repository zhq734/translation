/**
 * 翻译历史面板职责实现，由翻译弹窗入口与共享运行时状态驱动。
 * @author zhenghq
 */
import type { TranslationHistoryEntry } from '../../../../../shared/types'
import { createPopupHistoryRows, searchPopupHistory } from './popupHistoryList'
import { manualHistoryLink, selectionHistoryLink, settleActiveReveal, stopProgressiveReveal } from '../application/popupSession'
import { favoriteSelectionBtn, historyBtn, historyCategories, historyClearUnfavoritedBtn, historyConfirmCancel, historyConfirmEl, historyConfirmMessage, historyCounts, historyEmptyEl, historyListEl, historyMenu, historyMenuAnchor, historyMenuToggle, historySearchEl, historyStatusEl, historyViewEl, popupRootEl } from '../infrastructure/popupDom'
import { localeRuntime, t } from '../infrastructure/popupRuntime'
import { mode, setPopupMode, syncCompactHeightClass } from './popupLayout'
import { renderMode } from './popupManualView'
import { closePronunciation, setPronunciationInteraction, stopPronunciationPlayback } from './popupPronunciation'
import { stopSpeech } from './popupSpeech'
import { flashStatus } from './popupStatus'
import { syncSelectionToolbar } from './popupToolbars'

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
      setPopupMode('selection')
      closeHistory()
      await window.api.retranslateHistoryEntry(entry.id)
    }
  } catch {
    flashStatus(t('popup.historyActionFailed'))
  }
}

export { historyOpen, translationHistory, historyLoadSequence, historyCategoryState, historyCategory, historyConfirmation, historyWriting, historyScroller, saveHistoryScroll, restoreHistoryRowFocus, renderHistoryList, renderHistoryConfirmation, askHistoryRemoval, cancelHistoryRemoval, selectHistoryCategory, updateHistorySearch, loadTranslationHistory, applyHistorySnapshot, toggleTranslationFavorite, openHistory, exitHistoryView, closeHistory, writeHistory, handleHistoryAction }
export type { HistoryCategory, HistoryRemoval, HistoryWrite }
