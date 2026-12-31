/**
 * 弹窗导航与窗口操作职责实现，由翻译弹窗入口与共享运行时状态驱动。
 * @author zhenghq
 */
import type { DocumentPlatformCapability } from '../../../../../shared/types'
import { settleActiveReveal, stopProgressiveReveal } from '../application/popupSession'
import { documentTranslationBtn, pinBtn, popupMenu } from '../infrastructure/popupDom'
import { t } from '../infrastructure/popupRuntime'
import { cancelHistoryRemoval, closeHistory, historyConfirmation, historyOpen } from './popupHistory'
import { closePronunciation, stopPronunciationPlayback } from './popupPronunciation'
import { getCurrentOriginal, getCurrentTranslation, stopSpeech } from './popupSpeech'
import { flashStatus } from './popupStatus'

let pinned = false

let documentTranslationCapability: DocumentPlatformCapability | null = null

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

export { pinned, documentTranslationCapability, copyCurrentOriginal, copyTranslation, renderPinnedState, togglePinned, openSettings, openWebReader, renderDocumentTranslationCapability, openDocumentTranslation, initializeDocumentTranslationEntry, closePopup, handleKeydown }
