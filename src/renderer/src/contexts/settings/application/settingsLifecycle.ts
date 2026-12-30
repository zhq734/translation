/**
 * 设置页生命周期与设置渲染职责实现，由设置页入口与共享运行时状态驱动。
 * @author zhenghq
 */
import type { PortableRuntimeInfo } from '../../../../../shared/portable'
import type { Settings } from '../../../../../shared/types'
import { localizedLanguages } from '../../../../../shared/contexts/core/domain/langs'
import { formatDocumentGlossaryEntries } from '../domain/documentGlossary'
import { autoLaunch, autoShowSelectionButton, autohide, biliIndexEnabled, biliIndexModel, deeplxUrl, dingTalkClearSecret, dingTalkClientId, dingTalkClientSecret, dingTalkCorpId, dingTalkEnabled, dingTalkSecretStatus, dockerCmd, documentGlossarySourceLang, documentGlossaryTargetLang, documentGlossaryTextarea, documentTranslationCacheMaxAgeDays, documentTranslationCacheMaxMb, documentTranslationEnabled, documentTranslationHotkey, documentTranslationMaxFileMb, documentTranslationMaxOcrImages, documentTranslationMaxPages, doubleClickSelectionButtonEnabled, hotkey, manualTranslationHotkey, microsoftEnabled, ocrEnginePreference, ocrHotkey, ocrLang, ocrQuickHotkey, ocrScale, ocrTesseractEnabled, portableDataDirectory, portableNotice, proxyBypassRules, proxyMode, proxyRules, realtimeSubtitleAsrProvider, realtimeSubtitleAudioSource, realtimeSubtitleClickThrough, realtimeSubtitleDashScopeApiKey, realtimeSubtitleDashScopeClear, realtimeSubtitleDashScopeModel, realtimeSubtitleDashScopeStatus, realtimeSubtitleDashScopeUrl, realtimeSubtitleDeepgramApiKey, realtimeSubtitleDeepgramClear, realtimeSubtitleDeepgramStatus, realtimeSubtitleDisplayMode, realtimeSubtitleFontSize, realtimeSubtitleGeminiApiKey, realtimeSubtitleGeminiClear, realtimeSubtitleGeminiModel, realtimeSubtitleGeminiStatus, realtimeSubtitleGeminiUrl, realtimeSubtitleHideAfter, realtimeSubtitleHotkey, realtimeSubtitleOpenAIRealtimeApiKey, realtimeSubtitleOpenAIRealtimeClear, realtimeSubtitleOpenAIRealtimeModel, realtimeSubtitleOpenAIRealtimeStatus, realtimeSubtitleOpenAIRealtimeUrl, realtimeSubtitleRecognitionLang, realtimeSubtitleTextColor, realtimeSubtitleWebSocketUrl, realtimeSubtitleWhisperApiKey, realtimeSubtitleWhisperBaseUrl, realtimeSubtitleWhisperClear, realtimeSubtitleWhisperModel, realtimeSubtitleWhisperStatus, savedEl, savedIconEl, savedMessageEl, schemaVersion, showDockIcon, sourceLang, speechProvider, targetLang, themeMode, themePresetCards, triggerMode, tripleSpaceTranslationEnabled, uiLocale, updateStatus, webReaderHotkey, webTranslationConcurrency, webTranslationDefaultMode, webTranslationEnabled, webTranslationImageOcrEnabled, webTranslationImageOcrMaxImages, webTranslationImageOcrMinSize, webTranslationImageOcrOverlay, webTranslationMaxBlocks, webTranslationMaxChars, webTranslationScope } from '../infrastructure/settingsDom'
import { localeRuntime, t } from '../infrastructure/settingsRuntime'
import { renderDocumentGlossaryStatus } from '../presentation/settingsGlossaryView'
import { renderRealtimeSubtitleProviderSettings } from '../presentation/settingsRealtimeSubtitleView'
import { renderShortcutGuideHotkeys, showShortcutGuide } from '../presentation/settingsShortcutGuide'
import { renderOcrStatus, renderShortcutRegistrationStates } from '../presentation/settingsStatus'
import { renderUpdateStatus } from '../presentation/settingsUpdate'
import { renderTranslationChannelOrder } from '../presentation/translationChannelOrder'
import { renderAiSettings } from './settingsAi'
import { updateProxyFields, updateSpeechProviderHint, updateTriggerHint } from './settingsGeneral'

let portableInfo: PortableRuntimeInfo | null = null

let flashTimer: ReturnType<typeof setTimeout> | null = null

let latestSettings: Settings | null = null

/**
 * 短暂显示设置操作反馈气泡。
 * @param message 提示内容。
 * @param state 反馈级别，默认为成功；用于避免依赖文案内容判断样式。
 * @returns 无返回值。
 * @author zhenghq
 */
function flash(message: string, state: 'success' | 'warning' | 'error' = 'success'): void {
  const isError = state === 'error'
  const isWarning = state === 'warning'
  savedEl.dataset.state = isError ? 'error' : isWarning ? 'warning' : 'success'
  savedIconEl.textContent = isError || isWarning ? '!' : '✓'
  savedMessageEl.textContent = message
  savedEl.classList.add('visible')
  if (flashTimer) clearTimeout(flashTimer)
  flashTimer = setTimeout(() => {
    savedEl.classList.remove('visible')
  }, 1800)
}

/**
 * 保存设置补丁并显示结果。
 * @param patch 设置补丁。
 * @returns 保存成功返回 true，失败返回 false。
 * @author zhenghq
 */
async function save(patch: Partial<Settings>): Promise<boolean> {
  try {
    await window.api.setSettings(patch)
    flash(t('settings.saved'))
    return true
  } catch (error) {
    flash(t('settings.saveFailed', { message: (error as Error).message || t('common.unknownError') }), 'error')
    return false
  }
}

/**
 * 同步便携限制与目录提示；状态未知时禁止自启动，不等待其他设置请求。
 * 无参数，使用当前便携状态及最近设置。
 * @returns 无返回值。
 * @author zhenghq
 */
function renderPortableInfo(): void {
  autoLaunch.disabled = portableInfo?.enabled !== false
  if (autoLaunch.disabled) autoLaunch.checked = false
  else if (latestSettings) autoLaunch.checked = latestSettings.autoLaunch
  portableNotice.hidden = !portableInfo?.enabled
  portableDataDirectory.textContent = portableInfo?.dataDirectory ?? ''
}

/**
 * 将完整设置同步到页面控件。
 * @param settings 当前完整设置。
 * @returns 无返回值。
 * @author zhenghq
 */
function renderSettings(settings: Settings): void {
  latestSettings = settings
  uiLocale.value = settings.uiLocale
  uiLocale.dataset.currentLocale = settings.uiLocale
  themeMode.value = settings.themeMode
  for (const card of themePresetCards) {
    card.setAttribute('aria-pressed', String(card.dataset.themePreset === settings.themePreset))
  }
  targetLang.value = settings.targetLang
  sourceLang.value = settings.sourceLang
  triggerMode.value = settings.triggerMode
  tripleSpaceTranslationEnabled.value = String(settings.tripleSpaceTranslationEnabled)
  autoShowSelectionButton.checked = settings.triggerMode === 'button'
  doubleClickSelectionButtonEnabled.checked = settings.doubleClickSelectionButtonEnabled
  hotkey.value = settings.hotkey
  manualTranslationHotkey.value = settings.manualTranslationHotkey
  webReaderHotkey.value = settings.webReaderHotkey
  documentTranslationHotkey.value = settings.documentTranslationHotkey
  documentTranslationEnabled.checked = settings.documentTranslationEnabled
  documentTranslationMaxFileMb.value = String(Math.round(settings.documentTranslationMaxFileBytes / (1024 * 1024)))
  documentTranslationMaxPages.value = String(settings.documentTranslationMaxPages)
  documentTranslationMaxOcrImages.value = String(settings.documentTranslationMaxOcrImages)
  documentTranslationCacheMaxMb.value = String(Math.round(settings.documentTranslationCacheMaxBytes / (1024 * 1024)))
  documentTranslationCacheMaxAgeDays.value = String(settings.documentTranslationCacheMaxAgeDays)
  // 设置广播可能由其它控件触发；术语输入框有焦点时不得覆盖用户正在编辑的草稿。
  if (document.activeElement !== documentGlossaryTextarea) {
    documentGlossaryTextarea.value = formatDocumentGlossaryEntries(settings.documentGlossary.entries)
  }
  if (document.activeElement !== documentGlossarySourceLang) {
    documentGlossarySourceLang.value = settings.documentGlossary.entries[0]?.sourceLang ?? ''
  }
  if (document.activeElement !== documentGlossaryTargetLang) {
    documentGlossaryTargetLang.value = settings.documentGlossary.entries[0]?.targetLang ?? ''
  }
  renderDocumentGlossaryStatus(settings.documentGlossary)
  realtimeSubtitleAudioSource.value = settings.realtimeSubtitleAudioSource
  realtimeSubtitleAsrProvider.value = settings.realtimeSubtitleAsrProvider
  renderRealtimeSubtitleProviderSettings()
  // API Key 永远不回填；页面只展示主进程提供的“已配置/未配置”脱敏状态。
  realtimeSubtitleDeepgramApiKey.value = ''
  realtimeSubtitleDeepgramStatus.textContent = settings.realtimeSubtitleDeepgramApiKeyConfigured
    ? t('settings.realtimeSubtitle.credentials.configured')
    : t('settings.realtimeSubtitle.credentials.notConfigured')
  realtimeSubtitleDeepgramClear.disabled = !settings.realtimeSubtitleDeepgramApiKeyConfigured
  realtimeSubtitleWhisperBaseUrl.value = settings.realtimeSubtitleWhisperBaseUrl
  realtimeSubtitleWhisperModel.value = settings.realtimeSubtitleWhisperModel
  realtimeSubtitleWhisperApiKey.value = ''
  realtimeSubtitleWhisperStatus.textContent = settings.realtimeSubtitleWhisperApiKeyConfigured
    ? t('settings.realtimeSubtitle.credentials.configured')
    : t('settings.realtimeSubtitle.credentials.notConfigured')
  realtimeSubtitleWhisperClear.disabled = !settings.realtimeSubtitleWhisperApiKeyConfigured
  realtimeSubtitleWebSocketUrl.value = settings.realtimeSubtitleWebSocketUrl
  realtimeSubtitleDashScopeUrl.value = settings.realtimeSubtitleDashScopeUrl
  realtimeSubtitleDashScopeModel.value = settings.realtimeSubtitleDashScopeModel
  realtimeSubtitleDashScopeApiKey.value = ''
  realtimeSubtitleDashScopeStatus.textContent = settings.realtimeSubtitleDashScopeApiKeyConfigured
    ? t('settings.realtimeSubtitle.credentials.configured')
    : t('settings.realtimeSubtitle.credentials.notConfigured')
  realtimeSubtitleDashScopeClear.disabled = !settings.realtimeSubtitleDashScopeApiKeyConfigured
  realtimeSubtitleOpenAIRealtimeUrl.value = settings.realtimeSubtitleOpenAIRealtimeUrl
  realtimeSubtitleOpenAIRealtimeModel.value = settings.realtimeSubtitleOpenAIRealtimeModel
  realtimeSubtitleOpenAIRealtimeApiKey.value = ''
  realtimeSubtitleOpenAIRealtimeStatus.textContent = settings.realtimeSubtitleOpenAIRealtimeApiKeyConfigured
    ? t('settings.realtimeSubtitle.credentials.configured')
    : t('settings.realtimeSubtitle.credentials.notConfigured')
  realtimeSubtitleOpenAIRealtimeClear.disabled = !settings.realtimeSubtitleOpenAIRealtimeApiKeyConfigured
  realtimeSubtitleGeminiUrl.value = settings.realtimeSubtitleGeminiUrl
  realtimeSubtitleGeminiModel.value = settings.realtimeSubtitleGeminiModel
  realtimeSubtitleGeminiApiKey.value = ''
  realtimeSubtitleGeminiStatus.textContent = settings.realtimeSubtitleGeminiApiKeyConfigured
    ? t('settings.realtimeSubtitle.credentials.configured')
    : t('settings.realtimeSubtitle.credentials.notConfigured')
  realtimeSubtitleGeminiClear.disabled = !settings.realtimeSubtitleGeminiApiKeyConfigured
  realtimeSubtitleRecognitionLang.value = settings.realtimeSubtitleRecognitionLang
  realtimeSubtitleDisplayMode.value = settings.realtimeSubtitleDisplayMode
  realtimeSubtitleFontSize.value = String(settings.realtimeSubtitleFontSize)
  realtimeSubtitleHideAfter.value = String(settings.realtimeSubtitleHideAfterMs / 1000)
  realtimeSubtitleTextColor.value = settings.realtimeSubtitleTextColor
  realtimeSubtitleClickThrough.checked = settings.realtimeSubtitleClickThrough
  realtimeSubtitleHotkey.value = settings.realtimeSubtitleHotkey
  showDockIcon.checked = settings.showDockIcon
  autoLaunch.checked = settings.autoLaunch
  renderPortableInfo()
  speechProvider.value = settings.speechProvider
  webTranslationEnabled.checked = settings.webTranslationEnabled
  webTranslationScope.value = settings.webTranslationScope
  webTranslationMaxBlocks.value = String(settings.webTranslationMaxBlocks)
  webTranslationMaxChars.value = String(settings.webTranslationMaxChars)
  webTranslationConcurrency.value = String(settings.webTranslationConcurrency)
  webTranslationDefaultMode.value = settings.webTranslationDefaultMode
  webTranslationImageOcrEnabled.checked = settings.webTranslationImageOcrEnabled
  webTranslationImageOcrMaxImages.value = String(settings.webTranslationImageOcrMaxImages)
  webTranslationImageOcrMinSize.value = String(settings.webTranslationImageOcrMinSize)
  webTranslationImageOcrOverlay.value = settings.webTranslationImageOcrOverlay
  deeplxUrl.value = settings.deepLxUrl
  proxyMode.value = settings.proxyMode
  proxyRules.value = settings.proxyRules
  proxyBypassRules.value = settings.proxyBypassRules
  dingTalkEnabled.checked = settings.dingTalkEnabled
  dingTalkCorpId.value = settings.dingTalkCorpId
  dingTalkClientId.value = settings.dingTalkClientId
  dingTalkClientSecret.value = ''
  dingTalkSecretStatus.textContent = settings.dingTalkSecretConfigured
    ? t('settings.dingTalk.secretConfigured')
    : t('settings.dingTalk.secretMissing')
  dingTalkSecretStatus.className = settings.dingTalkSecretConfigured
    ? 'field-hint dingtalk-secret-status configured'
    : 'field-hint dingtalk-secret-status'
  dingTalkClearSecret.disabled = !settings.dingTalkSecretConfigured
  biliIndexEnabled.checked = settings.biliIndexTranslateEnabled
  biliIndexModel.value = settings.biliIndexTranslateModel
  renderAiSettings(settings)
  renderTranslationChannelOrder(settings)
  microsoftEnabled.checked = settings.microsoftEnabled
  ocrEnginePreference.value = settings.ocrEnginePreference
  ocrHotkey.value = settings.ocrHotkey
  ocrQuickHotkey.value = settings.ocrQuickHotkey
  ocrLang.value = settings.ocrLang
  if (![...ocrScale.options].some((option) => option.value === String(settings.ocrScale))) {
    ocrScale.add(new Option(`${settings.ocrScale}×`, String(settings.ocrScale)))
  }
  ocrScale.value = String(settings.ocrScale)
  ocrTesseractEnabled.checked = settings.ocrTesseractEnabled
  schemaVersion.textContent = `${t('settings.schemaVersion')} v${settings.schemaVersion}`

  if (![...autohide.options].some((option) => option.value === String(settings.autoHideMs))) {
    autohide.add(new Option(t('settings.autoHide.custom', { ms: settings.autoHideMs }), String(settings.autoHideMs)))
  }
  autohide.value = String(settings.autoHideMs)
  updateTriggerHint(settings.triggerMode)
  updateSpeechProviderHint(settings.speechProvider)
  updateProxyFields(settings.proxyMode)
  renderShortcutGuideHotkeys(settings)
}

/**
 * 按当前界面语言重建源语言、目标语言与 OCR 语言下拉选项。
 * 重建前记录已选值，重建后恢复，避免语言切换丢失用户选择。
 * @returns 无返回值。
 * @author zhenghq
 */
function populateLanguageSelects(): void {
  const previousTarget = targetLang.value
  const previousSource = sourceLang.value
  const previousOcr = ocrLang.value
  const languages = localizedLanguages(localeRuntime.locale)

  targetLang.textContent = ''
  targetLang.add(new Option(t('settings.targetLang.auto'), 'auto'))
  for (const language of languages) targetLang.add(new Option(language.label, language.code))
  if (previousTarget) targetLang.value = previousTarget

  sourceLang.textContent = ''
  sourceLang.add(new Option(t('settings.sourceLang.auto'), 'auto'))
  for (const language of languages) sourceLang.add(new Option(language.label, language.code))
  if (previousSource) sourceLang.value = previousSource

  ocrLang.textContent = ''
  for (const language of languages) ocrLang.add(new Option(language.label, language.code))
  if (previousOcr) ocrLang.value = previousOcr
}

/**
 * 初始化设置页语言选项、当前设置和 Docker 命令。
 * @returns 初始化完成后的 Promise。
 * @author zhenghq
 */
async function initialize(): Promise<void> {
  populateLanguageSelects()

  const portableInfoReady = window.api.getPortableInfo().then((runtimeInfo) => {
    portableInfo = runtimeInfo
    renderPortableInfo()
  })
  const [
    settings,
    shortcutStates,
    ocrStatus,
    dockerCommand,
    updateStatus
  ] = await Promise.all([
    window.api.getSettings(),
    window.api.getShortcutRegistrationStates(),
    window.api.getOcrStatus(),
    window.api.getDockerCommand(1189),
    window.api.getUpdateStatus(),
    portableInfoReady
  ])
  renderSettings(settings)
  renderShortcutRegistrationStates(shortcutStates)
  renderOcrStatus(ocrStatus)
  dockerCmd.value = dockerCommand
  renderUpdateStatus(updateStatus)
  if (!settings.shortcutGuideSeen) showShortcutGuide()
}

export { portableInfo, flashTimer, latestSettings, flash, save, renderPortableInfo, renderSettings, populateLanguageSelects, initialize }
