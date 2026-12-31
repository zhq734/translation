/**
 * 设置页通用设置保存与表单联动职责实现，由设置页入口与共享运行时状态驱动。
 * @author zhenghq
 */
import type { UiLocale } from '../../../../../shared/i18n/locale'
import type { OcrEnginePreference, Settings, SpeechProvider, ThemeMode, ThemePreset, TriggerMode } from '../../../../../shared/types'
import { isCopyShortcut } from '../../../../../shared/contexts/capture/domain/copyShortcutBehavior'
import { formatKeyboardAccelerator } from '../../../../../shared/contexts/core/domain/keyboardAccelerator'
import { parseDocumentGlossaryTextarea } from '../domain/documentGlossary'
import { autoLaunch, autoShowSelectionButton, autohide, documentGlossaryFile, documentGlossarySourceLang, documentGlossaryTargetLang, documentGlossaryTextarea, documentTranslationCacheMaxAgeDays, documentTranslationCacheMaxMb, documentTranslationEnabled, documentTranslationHotkey, documentTranslationMaxFileMb, documentTranslationMaxOcrImages, documentTranslationMaxPages, doubleClickSelectionButtonEnabled, hotkey, manualTranslationHotkey, ocrEnginePreference, ocrHotkey, ocrLang, ocrQuickHotkey, ocrScale, ocrTesseractEnabled, proxyBypassRules, proxyMode, proxyRules, showDockIcon, sourceLang, speechProvider, speechProviderHint, targetLang, themeMode, triggerHint, triggerMode, tripleSpaceTranslationEnabled, uiLocale, webReaderHotkey, webTranslationConcurrency, webTranslationDefaultMode, webTranslationEnabled, webTranslationImageOcrEnabled, webTranslationImageOcrMaxImages, webTranslationImageOcrMinSize, webTranslationImageOcrOverlay, webTranslationMaxBlocks, webTranslationMaxChars, webTranslationScope } from '../infrastructure/settingsDom'
import { t } from '../infrastructure/settingsRuntime'
import { renderDocumentGlossaryStatus } from '../presentation/settingsGlossaryView'
import { latestOcrStatus } from '../presentation/settingsStatus'
import { flash, portableInfo, save } from './settingsLifecycle'

/** 保存界面语言，失败时回滚到保存前选项。
 * @returns 保存完成后的 Promise。
 * @author zhenghq
 */
async function saveUiLocale(): Promise<void> {
  const nextLocale = uiLocale.value as UiLocale
  const previousLocale = uiLocale.dataset.currentLocale as UiLocale | undefined
  if (await save({ uiLocale: uiLocale.value as UiLocale })) {
    uiLocale.dataset.currentLocale = nextLocale
    return
  }
  uiLocale.value = previousLocale ?? 'auto'
}

/**
 * 根据触发方式显示对应的交互说明。
 * @param mode 当前触发方式。
 * @returns 无返回值。
 * @author zhenghq
 */
function updateTriggerHint(mode: TriggerMode): void {
  const hintKeys: Record<TriggerMode, string> = {
    auto: 'settings.trigger.hint.auto',
    button: 'settings.trigger.hint.button',
    hotkey: 'settings.trigger.hint.hotkey'
  }
  triggerHint.textContent = t(hintKeys[mode])
}

/**
 * 根据代理模式启用或禁用自定义代理输入框。
 * @param mode 当前代理模式。
 * @returns 无返回值。
 * @author zhenghq
 */
function updateProxyFields(mode: string): void {
  const custom = mode === 'custom'
  proxyRules.disabled = !custom
  proxyBypassRules.disabled = !custom
}

/**
 * 根据语音引擎更新离线能力、隐私和失败回退说明。
 * @param provider 当前语音引擎。
 * @returns 无返回值。
 * @author zhenghq
 */
function updateSpeechProviderHint(provider: SpeechProvider): void {
  speechProviderHint.textContent = t(
    provider === 'edge' ? 'settings.speech.hint.edge' : 'settings.speech.hint.system'
  )
}

/** 保存用户选择的主题模式。
 * @returns 无返回值。
 * @author zhenghq
 */
function saveThemeMode(): void {
  void save({ themeMode: themeMode.value as ThemeMode })
}

/** 保存用户选择的主题预设。
 * @param card 被激活的主题卡片。
 * @returns 无返回值。
 * @author zhenghq
 */
function saveThemePreset(card: HTMLButtonElement): void {
  const preset = card.dataset.themePreset
  if (!preset) return
  void save({ themePreset: preset as ThemePreset })
}

/**
 * 保存目标语言。
 * @returns 无返回值。
 * @author zhenghq
 */
function saveTargetLanguage(): void {
  void save({ targetLang: targetLang.value })
}

/**
 * 保存源语言。
 * @returns 无返回值。
 * @author zhenghq
 */
function saveSourceLanguage(): void {
  void save({ sourceLang: sourceLang.value })
}

/**
 * 保存划词触发方式并更新说明。
 * @returns 无返回值。
 * @author zhenghq
 */
function saveTriggerMode(): void {
  const value = triggerMode.value as TriggerMode
  autoShowSelectionButton.checked = value === 'button'
  updateTriggerHint(value)
  void save({ triggerMode: value })
}

/** 保存三击空格翻译开关；参数为无，返回值为无。@author zhenghq */
function saveTripleSpaceTranslationEnabled(): void {
  void save({ tripleSpaceTranslationEnabled: tripleSpaceTranslationEnabled.value === 'true' })
}

/**
 * 保存划词后是否自动显示“译”按钮，并与触发方式保持一致。
 * @returns 无返回值。
 * @author zhenghq
 */
function saveAutoShowSelectionButton(): void {
  const value: TriggerMode = autoShowSelectionButton.checked ? 'button' : 'hotkey'
  triggerMode.value = value
  updateTriggerHint(value)
  void save({ triggerMode: autoShowSelectionButton.checked ? 'button' : 'hotkey' })
}

/**
 * 保存双击选词后是否显示“译”按钮。
 * @returns 无返回值。
 * @author zhenghq
 */
function saveDoubleClickSelectionButtonEnabled(): void {
  void save({
    doubleClickSelectionButtonEnabled: doubleClickSelectionButtonEnabled.checked
  })
}

/**
 * 保存全局快捷键。
 * @returns 无返回值。
 * @author zhenghq
 */
function saveHotkey(): void {
  const accelerator = hotkey.value.trim()
  if (isCopyShortcut(accelerator)) {
    flash(t('error.copyShortcutAsTranslationHotkey'), 'warning')
    hotkey.focus()
    hotkey.select()
    return
  }
  void save({ hotkey: accelerator })
}

/**
 * 记录翻译快捷键的键盘按下事件并立即保存。
 * @param event 用户按下快捷键产生的键盘事件。
 * @returns 无返回值。
 * @author zhenghq
 */
function handleTranslationHotkeyKeydown(event: KeyboardEvent): void {
  event.preventDefault()
  event.stopPropagation()
  const accelerator = formatKeyboardAccelerator(event, navigator.platform)
  if (!accelerator) return
  hotkey.value = accelerator
  saveHotkey()
}

/**
 * 保存手动翻译全局快捷键。
 * @returns 无返回值。
 * @author zhenghq
 */
function saveManualTranslationHotkey(): void {
  void save({ manualTranslationHotkey: manualTranslationHotkey.value.trim() })
}

/**
 * 保存网页阅读器全局快捷键。
 * @returns 无返回值。
 * @author zhenghq
 */
function saveWebReaderHotkey(): void {
  void save({ webReaderHotkey: webReaderHotkey.value.trim() })
}

/**
 * 保存文档翻译全局快捷键。
 * @returns 无返回值。
 * @author zhenghq
 */
function saveDocumentTranslationHotkey(): void {
  void save({ documentTranslationHotkey: documentTranslationHotkey.value.trim() })
}

/**
 * 保存文档翻译开关、资源上限与持久化缓存策略。
 * @returns 无返回值。
 * @author zhenghq
 */
function saveDocumentTranslationSettings(): void {
  const glossary = parseDocumentGlossaryTextarea(
    documentGlossaryTextarea.value,
    documentGlossarySourceLang.value,
    documentGlossaryTargetLang.value
  )
  const saved = save({
    documentTranslationEnabled: documentTranslationEnabled.checked,
    documentTranslationMaxFileBytes: Number(documentTranslationMaxFileMb.value) * 1024 * 1024,
    documentTranslationMaxPages: Number(documentTranslationMaxPages.value),
    documentTranslationMaxOcrImages: Number(documentTranslationMaxOcrImages.value),
    documentTranslationCacheMaxBytes: Number(documentTranslationCacheMaxMb.value) * 1024 * 1024,
    documentTranslationCacheMaxAgeDays: Number(documentTranslationCacheMaxAgeDays.value),
    documentGlossary: glossary
  })
  void saved.then((ok) => {
    if (ok) renderDocumentGlossaryStatus(glossary)
  })
}

/**
 * 从本地文本、CSV、TSV 或 JSON 文件导入术语表并保存。
 * @param file 用户选择的文件。
 * @returns 导入完成后的 Promise。
 * @author zhenghq
 */
async function importDocumentGlossary(file: File): Promise<void> {
  try {
    const text = await file.text()
    documentGlossaryTextarea.value = text
    const glossary = parseDocumentGlossaryTextarea(
      text,
      documentGlossarySourceLang.value,
      documentGlossaryTargetLang.value
    )
    renderDocumentGlossaryStatus(glossary)
    await save({ documentGlossary: glossary })
    renderDocumentGlossaryStatus(glossary)
  } catch (error) {
    flash(t('settings.document.glossaryImportFailed', {
      message: (error as Error).message || t('common.unknownError')
    }), 'error')
  } finally {
    documentGlossaryFile.value = ''
  }
}

/**
 * 确认后仅清空文档翻译缓存。
 * @returns 清空完成后的 Promise。
 * @author zhenghq
 */
async function clearDocumentTranslationCache(): Promise<void> {
  if (!window.confirm(t('settings.document.cacheClearConfirm'))) return
  try {
    await window.api.clearDocumentTranslationCache()
    flash(t('settings.document.cacheCleared'))
  } catch (error) {
    flash(t('settings.document.cacheClearFailed', {
      message: (error as Error).message || t('common.unknownError')
    }), 'error')
  }
}

/**
 * 将键盘事件录入为手动翻译快捷键并立即保存。
 * @param event 用户按下的键盘事件。
 * @returns 无返回值。
 * @author zhenghq
 */
function handleManualTranslationHotkeyKeydown(event: KeyboardEvent): void {
  event.preventDefault()
  event.stopPropagation()
  const accelerator = formatKeyboardAccelerator(event, navigator.platform)
  if (!accelerator) return
  manualTranslationHotkey.value = accelerator
  saveManualTranslationHotkey()
}

/**
 * 将键盘事件录入为网页阅读器快捷键并立即保存。
 * @param event 用户按下的键盘事件。
 * @returns 无返回值。
 * @author zhenghq
 */
function handleWebReaderHotkeyKeydown(event: KeyboardEvent): void {
  event.preventDefault()
  event.stopPropagation()
  const accelerator = formatKeyboardAccelerator(event, navigator.platform)
  if (!accelerator) return
  webReaderHotkey.value = accelerator
  saveWebReaderHotkey()
}

/**
 * 将键盘事件录入为文档翻译快捷键并立即保存。
 * @param event 用户按下的键盘事件。
 * @returns 无返回值。
 * @author zhenghq
 */
function handleDocumentTranslationHotkeyKeydown(event: KeyboardEvent): void {
  event.preventDefault()
  event.stopPropagation()
  const accelerator = formatKeyboardAccelerator(event, navigator.platform)
  if (!accelerator) return
  documentTranslationHotkey.value = accelerator
  saveDocumentTranslationHotkey()
}

/**
 * 清空手动翻译快捷键并立即保存空值。
 * @returns 无返回值。
 * @author zhenghq
 */
function clearManualTranslationHotkey(): void {
  manualTranslationHotkey.value = ''
  saveManualTranslationHotkey()
}

/**
 * 清空网页阅读器快捷键并立即保存空值。
 * @returns 无返回值。
 * @author zhenghq
 */
function clearWebReaderHotkey(): void {
  webReaderHotkey.value = ''
  saveWebReaderHotkey()
}

/**
 * 清空文档翻译快捷键并立即保存空值。
 * @returns 无返回值。
 * @author zhenghq
 */
function clearDocumentTranslationHotkey(): void {
  documentTranslationHotkey.value = ''
  saveDocumentTranslationHotkey()
}

/**
 * 保存弹窗自动隐藏时长。
 * @returns 无返回值。
 * @author zhenghq
 */
function saveAutoHide(): void {
  void save({ autoHideMs: Number(autohide.value) })
}

/**
 * 保存 macOS Dock 栏图标显示状态。
 * @returns 无返回值。
 * @author zhenghq
 */
function saveDockIconVisibility(): void {
  void save({ showDockIcon: showDockIcon.checked })
}

/**
 * 保存开机自启动开关。
 * @returns 无返回值。
 * @author zhenghq
 */
function saveAutoLaunch(): void {
  if (portableInfo?.enabled !== false) return
  void save({ autoLaunch: autoLaunch.checked })
}

/**
 * 保存译文朗读使用的语音引擎并更新隐私说明。
 * @returns 无返回值。
 * @author zhenghq
 */
function saveSpeechProvider(): void {
  const provider = speechProvider.value as SpeechProvider
  updateSpeechProviderHint(provider)
  void save({ speechProvider: provider })
}

/**
 * 保存网页全文翻译开关、范围、上限和默认显示模式。
 * @returns 无返回值。
 * @author zhenghq
 */
function saveWebTranslationSettings(): void {
  void save({
    webTranslationEnabled: webTranslationEnabled.checked,
    webTranslationScope: webTranslationScope.value as Settings['webTranslationScope'],
    webTranslationMaxBlocks: Number(webTranslationMaxBlocks.value),
    webTranslationMaxChars: Number(webTranslationMaxChars.value),
    webTranslationConcurrency: Number(webTranslationConcurrency.value),
    webTranslationDefaultMode: webTranslationDefaultMode.value as Settings['webTranslationDefaultMode'],
    webTranslationImageOcrEnabled: webTranslationImageOcrEnabled.checked,
    webTranslationImageOcrMaxImages: Number(webTranslationImageOcrMaxImages.value),
    webTranslationImageOcrMinSize: Number(webTranslationImageOcrMinSize.value),
    webTranslationImageOcrOverlay: webTranslationImageOcrOverlay.value as Settings['webTranslationImageOcrOverlay']
  })
}

/**
 * 保存 OCR 引擎偏好、快捷键、语言、放大倍率和兜底开关。
 * @returns 无返回值。
 * @author zhenghq
 */
function saveOcrSettings(): void {
  const accelerator = ocrHotkey.value.trim()
  const quickAccelerator = ocrQuickHotkey.value.trim()
  if (isCopyShortcut(accelerator)) {
    flash(t('error.copyShortcutAsOcrHotkey'), 'warning')
    ocrHotkey.focus()
    ocrHotkey.select()
    return
  }
  if (isCopyShortcut(quickAccelerator)) {
    flash(t('error.copyShortcutAsOcrHotkey'), 'warning')
    ocrQuickHotkey.focus()
    ocrQuickHotkey.select()
    return
  }
  const win7 = latestOcrStatus?.win7Compatibility === true
  void save({
    ocrEnginePreference: win7 ? 'tesseract' : ocrEnginePreference.value as OcrEnginePreference,
    ocrHotkey: accelerator,
    ocrQuickHotkey: quickAccelerator,
    ocrLang: ocrLang.value,
    ocrScale: Number(ocrScale.value),
    ocrTesseractEnabled: win7 ? true : ocrTesseractEnabled.checked
  })
}

/**
 * 记录 OCR 快捷键的键盘按下事件并立即保存。
 * @param event 用户按下快捷键产生的键盘事件。
 * @returns 无返回值。
 * @author zhenghq
 */
function handleOcrHotkeyKeydown(event: KeyboardEvent): void {
  event.preventDefault()
  event.stopPropagation()
  const accelerator = formatKeyboardAccelerator(event, navigator.platform)
  if (!accelerator) return
  ocrHotkey.value = accelerator
  saveOcrSettings()
}

/**
 * 记录快捷 OCR 快捷键的键盘按下事件并立即保存。
 * @param event 用户按下快捷键产生的键盘事件。
 * @returns 无返回值。
 * @author zhenghq
 */
function handleOcrQuickHotkeyKeydown(event: KeyboardEvent): void {
  event.preventDefault()
  event.stopPropagation()
  const accelerator = formatKeyboardAccelerator(event, navigator.platform)
  if (!accelerator) return
  ocrQuickHotkey.value = accelerator
  saveOcrSettings()
}

/**
 * 清空快捷 OCR 快捷键并立即保存空值。
 * @returns 无返回值。
 * @author zhenghq
 */
function clearOcrQuickHotkey(): void {
  ocrQuickHotkey.value = ''
  saveOcrSettings()
}

/**
 * 保存代理模式并更新自定义输入框状态。
 * @returns 无返回值。
 * @author zhenghq
 */
function saveProxyMode(): void {
  updateProxyFields(proxyMode.value)
  void save({ proxyMode: proxyMode.value as Settings['proxyMode'] })
}

/**
 * 保存自定义代理规则。
 * @returns 无返回值。
 * @author zhenghq
 */
function saveProxyRules(): void {
  void save({ proxyRules: proxyRules.value.trim() })
}

/**
 * 保存代理绕过规则。
 * @returns 无返回值。
 * @author zhenghq
 */
function saveProxyBypassRules(): void {
  void save({ proxyBypassRules: proxyBypassRules.value.trim() })
}

export { saveUiLocale, updateTriggerHint, updateProxyFields, updateSpeechProviderHint, saveThemeMode, saveThemePreset, saveTargetLanguage, saveSourceLanguage, saveTriggerMode, saveTripleSpaceTranslationEnabled, saveAutoShowSelectionButton, saveDoubleClickSelectionButtonEnabled, saveHotkey, handleTranslationHotkeyKeydown, saveManualTranslationHotkey, saveWebReaderHotkey, saveDocumentTranslationHotkey, saveDocumentTranslationSettings, importDocumentGlossary, clearDocumentTranslationCache, handleManualTranslationHotkeyKeydown, handleWebReaderHotkeyKeydown, handleDocumentTranslationHotkeyKeydown, clearManualTranslationHotkey, clearWebReaderHotkey, clearDocumentTranslationHotkey, saveAutoHide, saveDockIconVisibility, saveAutoLaunch, saveSpeechProvider, saveWebTranslationSettings, saveOcrSettings, handleOcrHotkeyKeydown, handleOcrQuickHotkeyKeydown, clearOcrQuickHotkey, saveProxyMode, saveProxyRules, saveProxyBypassRules }
