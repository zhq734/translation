/**
 * 设置页入口：装配运行时、事件绑定与初始化流程。
 * @author zhenghq
 */
import './contexts/settings/infrastructure/settingsRuntime'
import { addAiModel, checkAi, clearAiApiKey, closeAiModelOptions, handleAiModelKeydown, isAiModelOpen, markAiFormDirty, openAiModelOptions, refreshAiModels, renderAiModelOptions, saveAiConfig, toggleAiModelOptions, updateAiModelOptionsPlacement } from './contexts/settings/application/settingsAi'
import { clearDocumentTranslationCache, clearDocumentTranslationHotkey, clearManualTranslationHotkey, clearOcrQuickHotkey, clearWebReaderHotkey, handleDocumentTranslationHotkeyKeydown, handleManualTranslationHotkeyKeydown, handleOcrHotkeyKeydown, handleOcrQuickHotkeyKeydown, handleTranslationHotkeyKeydown, handleWebReaderHotkeyKeydown, importDocumentGlossary, saveAutoHide, saveAutoLaunch, saveAutoShowSelectionButton, saveDockIconVisibility, saveDocumentTranslationHotkey, saveDocumentTranslationSettings, saveDoubleClickSelectionButtonEnabled, saveHotkey, saveManualTranslationHotkey, saveOcrSettings, saveProxyBypassRules, saveProxyMode, saveProxyRules, saveSourceLanguage, saveSpeechProvider, saveTargetLanguage, saveThemeMode, saveThemePreset, saveTriggerMode, saveTripleSpaceTranslationEnabled, saveUiLocale, saveWebReaderHotkey, saveWebTranslationSettings } from './contexts/settings/application/settingsGeneral'
import { initialize, renderSettings } from './contexts/settings/application/settingsLifecycle'
import { handleLocaleChanged } from './contexts/settings/application/settingsLocaleSync'
import { clearRealtimeSubtitleDashScopeConfig, clearRealtimeSubtitleDeepgramConfig, clearRealtimeSubtitleGeminiConfig, clearRealtimeSubtitleHotkey, clearRealtimeSubtitleOpenAIRealtimeConfig, clearRealtimeSubtitleWhisperConfig, handleRealtimeSubtitleHotkeyKeydown, openRealtimeSubtitleScreenRecordingSettings, pauseRealtimeSubtitle, resumeRealtimeSubtitle, saveRealtimeSubtitleDashScopeConfig, saveRealtimeSubtitleDeepgramConfig, saveRealtimeSubtitleGeminiConfig, saveRealtimeSubtitleHotkey, saveRealtimeSubtitleOpenAIRealtimeConfig, saveRealtimeSubtitleSettings, saveRealtimeSubtitleWhisperConfig, startRealtimeSubtitle, stopRealtimeSubtitle } from './contexts/settings/application/settingsRealtimeSubtitle'
import { checkBiliIndexConfig, checkDeepLxStatus, checkDingTalkConfig, checkMicrosoftConfig, clearDingTalkClientSecret, copyDockerCommand, openDeployDocument, requestStopService, saveBiliIndexConfig, saveDeepLxConfig, saveDingTalkConfig, saveMicrosoftEnabled } from './contexts/settings/application/settingsTranslationServices'
import { readSettingsTabFromHash, settingsTabButtons } from './contexts/settings/domain/settingsTabs'
import { aiApiKey, aiBaseUrl, aiCheck, aiClearKey, aiEnabled, aiModel, aiModelAdd, aiModelToggle, aiProtocol, aiRefreshModels, aiSave, aiStream, autoLaunch, autoShowSelectionButton, autohide, biliIndexCheck, biliIndexEnabled, biliIndexModel, checkUpdateButton, clearDocumentTranslationCacheButton, deeplxCheck, deeplxSave, dingTalkCheck, dingTalkClearSecret, dingTalkSave, dockerCopy, documentGlossaryFile, documentGlossaryImport, documentGlossarySourceLang, documentGlossaryTargetLang, documentGlossaryTextarea, documentTranslationCacheMaxAgeDays, documentTranslationCacheMaxMb, documentTranslationEnabled, documentTranslationHotkey, documentTranslationHotkeyClear, documentTranslationMaxFileMb, documentTranslationMaxOcrImages, documentTranslationMaxPages, doubleClickSelectionButtonEnabled, hotkey, manualTranslationHotkey, manualTranslationHotkeyClear, microsoftCheck, microsoftEnabled, ocrEnginePreference, ocrHotkey, ocrLang, ocrQuickHotkey, ocrQuickHotkeyClear, ocrScale, ocrTesseractEnabled, openDoc, openDocumentTranslation, openReleaseButton, proxyBypassRules, proxyMode, proxyRules, realtimeSubtitleAsrProvider, realtimeSubtitleAudioSource, realtimeSubtitleClickThrough, realtimeSubtitleDashScopeClear, realtimeSubtitleDashScopeSave, realtimeSubtitleDeepgramClear, realtimeSubtitleDeepgramSave, realtimeSubtitleDisplayMode, realtimeSubtitleFontSize, realtimeSubtitleGeminiClear, realtimeSubtitleGeminiSave, realtimeSubtitleHideAfter, realtimeSubtitleHotkey, realtimeSubtitleHotkeyClear, realtimeSubtitleOpenAIRealtimeClear, realtimeSubtitleOpenAIRealtimeSave, realtimeSubtitleOpenScreenRecording, realtimeSubtitlePause, realtimeSubtitleRecognitionLang, realtimeSubtitleResume, realtimeSubtitleStart, realtimeSubtitleStop, realtimeSubtitleTextColor, realtimeSubtitleWebSocketUrl, realtimeSubtitleWhisperClear, realtimeSubtitleWhisperSave, removeQuarantineButton, reopenShortcutGuideButton, shortcutGuideCloseButton, shortcutGuideConfirmButton, showDockIcon, sourceLang, speechProvider, stopServiceButton, targetLang, themeMode, themePresetCards, triggerMode, tripleSpaceTranslationEnabled, uiLocale, updateActionButton, updateCancelButton, webReaderHotkey, webReaderHotkeyClear, webTranslationConcurrency, webTranslationDefaultMode, webTranslationEnabled, webTranslationImageOcrEnabled, webTranslationImageOcrMaxImages, webTranslationImageOcrMinSize, webTranslationImageOcrOverlay, webTranslationMaxBlocks, webTranslationMaxChars, webTranslationScope } from './contexts/settings/infrastructure/settingsDom'
import { localeRuntime } from './contexts/settings/infrastructure/settingsRuntime'
import { initializeDiagnosticsPanel } from './contexts/settings/presentation/settingsDiagnostics'
import { initializeDocumentTranslationEntry, openDocumentTranslationWorkspace } from './contexts/settings/presentation/settingsDocumentTranslation'
import { initializeLogsPanel } from './contexts/settings/presentation/settingsLogs'
import { componentStates, refreshOptionalComponents, renderOptionalComponents } from './contexts/settings/presentation/settingsOptionalComponents'
import { renderRealtimeSubtitleProviderSettings, renderRealtimeSubtitleStatus } from './contexts/settings/presentation/settingsRealtimeSubtitleView'
import { dismissShortcutGuide, handleShortcutGuideKeydown, openShortcutGuideTarget, showShortcutGuide } from './contexts/settings/presentation/settingsShortcutGuide'
import { renderShortcutRegistrationStates } from './contexts/settings/presentation/settingsStatus'
import { initializeSettingsTabs } from './contexts/settings/presentation/settingsTabsView'
import { initializeWindowTitlebar } from './contexts/settings/presentation/settingsTitlebar'
import { cancelUpdateDownload, checkApplicationUpdate, latestUpdateStatus, openApplicationRelease, removeMacOSQuarantine, renderUpdateStatus, runUpdateAction } from './contexts/settings/presentation/settingsUpdate'

void initializeWindowTitlebar()

initializeSettingsTabs()

themeMode.addEventListener('change', saveThemeMode)

uiLocale.addEventListener('change', () => void saveUiLocale())

window.api.onSettingsChanged((settings) => {
  uiLocale.value = settings.uiLocale
  uiLocale.dataset.currentLocale = settings.uiLocale
})

window.api.onShortcutRegistrationChanged((states) => renderShortcutRegistrationStates(states))

for (const card of themePresetCards) card.addEventListener('click', () => saveThemePreset(card))

targetLang.addEventListener('change', saveTargetLanguage)

sourceLang.addEventListener('change', saveSourceLanguage)

triggerMode.addEventListener('change', saveTriggerMode)

tripleSpaceTranslationEnabled.addEventListener('change', saveTripleSpaceTranslationEnabled)

autoShowSelectionButton.addEventListener('change', saveAutoShowSelectionButton)

doubleClickSelectionButtonEnabled.addEventListener('change', saveDoubleClickSelectionButtonEnabled)

hotkey.addEventListener('change', saveHotkey)

hotkey.addEventListener('keydown', handleTranslationHotkeyKeydown)

manualTranslationHotkey.addEventListener('change', saveManualTranslationHotkey)

manualTranslationHotkey.addEventListener('keydown', handleManualTranslationHotkeyKeydown)

manualTranslationHotkeyClear.addEventListener('click', clearManualTranslationHotkey)

webReaderHotkey.addEventListener('change', saveWebReaderHotkey)

webReaderHotkey.addEventListener('keydown', handleWebReaderHotkeyKeydown)

webReaderHotkeyClear.addEventListener('click', clearWebReaderHotkey)

documentTranslationHotkey.addEventListener('change', saveDocumentTranslationHotkey)

documentTranslationHotkey.addEventListener('keydown', handleDocumentTranslationHotkeyKeydown)

documentTranslationHotkeyClear.addEventListener('click', clearDocumentTranslationHotkey)

documentTranslationEnabled.addEventListener('change', saveDocumentTranslationSettings)

documentTranslationMaxFileMb.addEventListener('change', saveDocumentTranslationSettings)

documentTranslationMaxPages.addEventListener('change', saveDocumentTranslationSettings)

documentTranslationMaxOcrImages.addEventListener('change', saveDocumentTranslationSettings)

documentTranslationCacheMaxMb.addEventListener('change', saveDocumentTranslationSettings)

documentTranslationCacheMaxAgeDays.addEventListener('change', saveDocumentTranslationSettings)

documentGlossaryTextarea.addEventListener('change', saveDocumentTranslationSettings)

documentGlossarySourceLang.addEventListener('change', saveDocumentTranslationSettings)

documentGlossaryTargetLang.addEventListener('change', saveDocumentTranslationSettings)

documentGlossaryImport.addEventListener('click', () => documentGlossaryFile.click())

documentGlossaryFile.addEventListener('change', () => {
  const [file] = documentGlossaryFile.files ?? []
  if (file) void importDocumentGlossary(file)
})

clearDocumentTranslationCacheButton.addEventListener('click', () => {
  void clearDocumentTranslationCache()
})

realtimeSubtitleAudioSource.addEventListener('change', saveRealtimeSubtitleSettings)

realtimeSubtitleAsrProvider.addEventListener('change', saveRealtimeSubtitleSettings)

realtimeSubtitleAsrProvider.addEventListener('change', renderRealtimeSubtitleProviderSettings)

realtimeSubtitleDeepgramSave.addEventListener('click', () => void saveRealtimeSubtitleDeepgramConfig())

realtimeSubtitleDeepgramClear.addEventListener('click', () => void clearRealtimeSubtitleDeepgramConfig())

realtimeSubtitleWhisperSave.addEventListener('click', () => void saveRealtimeSubtitleWhisperConfig())

realtimeSubtitleWhisperClear.addEventListener('click', () => void clearRealtimeSubtitleWhisperConfig())

realtimeSubtitleWebSocketUrl.addEventListener('change', saveRealtimeSubtitleSettings)

realtimeSubtitleDashScopeSave.addEventListener('click', () => void saveRealtimeSubtitleDashScopeConfig())

realtimeSubtitleDashScopeClear.addEventListener('click', () => void clearRealtimeSubtitleDashScopeConfig())

realtimeSubtitleOpenAIRealtimeSave.addEventListener('click', () => void saveRealtimeSubtitleOpenAIRealtimeConfig())

realtimeSubtitleOpenAIRealtimeClear.addEventListener('click', () => void clearRealtimeSubtitleOpenAIRealtimeConfig())

realtimeSubtitleGeminiSave.addEventListener('click', () => void saveRealtimeSubtitleGeminiConfig())

realtimeSubtitleGeminiClear.addEventListener('click', () => void clearRealtimeSubtitleGeminiConfig())

realtimeSubtitleRecognitionLang.addEventListener('change', saveRealtimeSubtitleSettings)

realtimeSubtitleDisplayMode.addEventListener('change', saveRealtimeSubtitleSettings)

realtimeSubtitleFontSize.addEventListener('change', saveRealtimeSubtitleSettings)

realtimeSubtitleHideAfter.addEventListener('change', saveRealtimeSubtitleSettings)

realtimeSubtitleTextColor.addEventListener('change', saveRealtimeSubtitleSettings)

realtimeSubtitleClickThrough.addEventListener('change', saveRealtimeSubtitleSettings)

realtimeSubtitleHotkey.addEventListener('change', saveRealtimeSubtitleHotkey)

realtimeSubtitleHotkey.addEventListener('keydown', handleRealtimeSubtitleHotkeyKeydown)

realtimeSubtitleHotkeyClear.addEventListener('click', clearRealtimeSubtitleHotkey)

realtimeSubtitleStart.addEventListener('click', () => void startRealtimeSubtitle())

realtimeSubtitlePause.addEventListener('click', () => void pauseRealtimeSubtitle())

realtimeSubtitleResume.addEventListener('click', () => void resumeRealtimeSubtitle())

realtimeSubtitleStop.addEventListener('click', () => void stopRealtimeSubtitle())

realtimeSubtitleOpenScreenRecording.addEventListener('click', () => void openRealtimeSubtitleScreenRecordingSettings())

autohide.addEventListener('change', saveAutoHide)

showDockIcon.addEventListener('change', saveDockIconVisibility)

autoLaunch.addEventListener('change', saveAutoLaunch)

speechProvider.addEventListener('change', saveSpeechProvider)

webTranslationEnabled.addEventListener('change', saveWebTranslationSettings)

webTranslationScope.addEventListener('change', saveWebTranslationSettings)

webTranslationMaxBlocks.addEventListener('change', saveWebTranslationSettings)

webTranslationMaxChars.addEventListener('change', saveWebTranslationSettings)

webTranslationConcurrency.addEventListener('change', saveWebTranslationSettings)

webTranslationDefaultMode.addEventListener('change', saveWebTranslationSettings)

webTranslationImageOcrEnabled.addEventListener('change', saveWebTranslationSettings)

webTranslationImageOcrMaxImages.addEventListener('change', saveWebTranslationSettings)

webTranslationImageOcrMinSize.addEventListener('change', saveWebTranslationSettings)

webTranslationImageOcrOverlay.addEventListener('change', saveWebTranslationSettings)

ocrEnginePreference.addEventListener('change', saveOcrSettings)

ocrHotkey.addEventListener('change', saveOcrSettings)

ocrHotkey.addEventListener('keydown', handleOcrHotkeyKeydown)

ocrQuickHotkey.addEventListener('change', saveOcrSettings)

ocrQuickHotkey.addEventListener('keydown', handleOcrQuickHotkeyKeydown)

ocrQuickHotkeyClear.addEventListener('click', clearOcrQuickHotkey)

ocrLang.addEventListener('change', saveOcrSettings)

ocrScale.addEventListener('change', saveOcrSettings)

ocrTesseractEnabled.addEventListener('change', saveOcrSettings)

proxyMode.addEventListener('change', saveProxyMode)

proxyRules.addEventListener('change', saveProxyRules)

proxyBypassRules.addEventListener('change', saveProxyBypassRules)

dingTalkSave.addEventListener('click', () => void saveDingTalkConfig())

dingTalkClearSecret.addEventListener('click', () => void clearDingTalkClientSecret())

dingTalkCheck.addEventListener('click', () => void checkDingTalkConfig())

biliIndexEnabled.addEventListener('change', () => void saveBiliIndexConfig())

biliIndexModel.addEventListener('change', () => void saveBiliIndexConfig())

biliIndexCheck.addEventListener('click', () => void checkBiliIndexConfig())

aiSave.addEventListener('click', () => void saveAiConfig())

aiRefreshModels.addEventListener('click', () => void refreshAiModels())

aiCheck.addEventListener('click', () => void checkAi())

aiClearKey.addEventListener('click', () => void clearAiApiKey())

aiModelAdd.addEventListener('click', () => {
  if (!aiModel.value.trim()) {
    aiModel.focus()
    return
  }
  if (addAiModel(aiModel.value)) {
    aiModel.focus()
    closeAiModelOptions()
  }
})

// 任一可编辑 AI 字段变化后都视为未保存草稿；在保存成功前，设置广播不得回填旧值。
aiEnabled.addEventListener('change', markAiFormDirty)

aiStream.addEventListener('change', markAiFormDirty)

aiProtocol.addEventListener('change', markAiFormDirty)

aiBaseUrl.addEventListener('input', markAiFormDirty)

aiApiKey.addEventListener('input', markAiFormDirty)

// 模型组合框交互：点击箭头展开、输入实时过滤、键盘导航、点击外部收起
aiModelToggle.addEventListener('mousedown', (event) => event.preventDefault())

aiModelToggle.addEventListener('click', toggleAiModelOptions)

aiModel.addEventListener('input', () => {
  markAiFormDirty()
  if (!isAiModelOpen()) return
  renderAiModelOptions()
  updateAiModelOptionsPlacement()
})

aiModel.addEventListener('focus', () => openAiModelOptions())

aiModel.addEventListener('click', () => {
  // Esc 收起后再次点击输入框应能重新展开
  if (!isAiModelOpen()) openAiModelOptions()
})

aiModel.addEventListener('keydown', handleAiModelKeydown)

aiModel.addEventListener('blur', closeAiModelOptions)

document.addEventListener('pointerdown', (event) => {
  // 设置窗口可能是后台可见窗口，且其矩形与其它应用划词区域重叠。主进程
  // 全局钩子无法区分真实点击与矩形重叠；只有事件送达本页面才能安全恢复
  // 设置页的键盘输入能力。
  window.api.notifySettingsWindowPointerDown()
  const target = event.target as Node | null
  if (target && aiModel.parentElement?.contains(target)) return
  closeAiModelOptions()
})

// 面板滚动或窗口尺寸变化时重新计算下拉方向与高度
document.addEventListener(
  'scroll',
  () => {
    if (isAiModelOpen()) updateAiModelOptionsPlacement()
  },
  true
)

window.addEventListener('resize', () => {
  if (isAiModelOpen()) updateAiModelOptionsPlacement()
})

microsoftEnabled.addEventListener('change', () => void saveMicrosoftEnabled())

microsoftCheck.addEventListener('click', () => void checkMicrosoftConfig())

deeplxSave.addEventListener('click', () => void saveDeepLxConfig())

deeplxCheck.addEventListener('click', () => void checkDeepLxStatus())

dockerCopy.addEventListener('click', () => void copyDockerCommand())

openDoc.addEventListener('click', openDeployDocument)

openDocumentTranslation.addEventListener('click', openDocumentTranslationWorkspace)

stopServiceButton.addEventListener('click', requestStopService)

checkUpdateButton.addEventListener('click', () => void checkApplicationUpdate())

updateActionButton.addEventListener('click', () => void runUpdateAction())

updateCancelButton.addEventListener('click', () => void cancelUpdateDownload())

openReleaseButton.addEventListener('click', () => void openApplicationRelease())

removeQuarantineButton.addEventListener('click', () => void removeMacOSQuarantine())

window.api.onSettingsChanged((settings) => {
  renderSettings(settings)
  if (latestUpdateStatus) renderUpdateStatus(latestUpdateStatus)
})

window.api.onRealtimeSubtitleUpdate(renderRealtimeSubtitleStatus)

window.api.onUpdateStatusChanged(renderUpdateStatus)

window.api.onShortcutGuideOpen(showShortcutGuide)

reopenShortcutGuideButton.addEventListener('click', showShortcutGuide)

shortcutGuideCloseButton.addEventListener('click', () => void dismissShortcutGuide())

shortcutGuideConfirmButton.addEventListener('click', () => void dismissShortcutGuide())

for (const button of document.querySelectorAll<HTMLButtonElement>('[data-settings-tab][data-settings-focus]')) {
  button.addEventListener('click', () => openShortcutGuideTarget(button))
}

document.addEventListener('keydown', handleShortcutGuideKeydown)

void initialize()

void window.api.getRealtimeSubtitleStatus().then(renderRealtimeSubtitleStatus)

// 切换到日志 Tab 时懒初始化：打开瞬间补历史，之后接增量推送
for (const button of settingsTabButtons) {
  button.addEventListener('click', () => {
    if (button.dataset.tab === 'logs') void initializeLogsPanel()
  })
}

// 通过 URL 查询参数直达日志 Tab 时同样需要初始化
if (readSettingsTabFromHash() === 'logs') void initializeLogsPanel()

// 切换到日志 Tab 时懒初始化诊断面板
for (const button of settingsTabButtons) {
  button.addEventListener('click', () => {
    if (button.dataset.tab === 'logs') void initializeDiagnosticsPanel()
  })
}

if (readSettingsTabFromHash() === 'logs') void initializeDiagnosticsPanel()

localeRuntime.onLocaleChanged(handleLocaleChanged)

void initializeDocumentTranslationEntry()

const unsubscribeComponentProgress = window.api.onOptionalComponentProgress(progress => {
  const status = componentStates.get(progress.id)
  if (status) { componentStates.set(progress.id, { ...status, ...progress }); renderOptionalComponents() }
  else void refreshOptionalComponents()
})

window.addEventListener('beforeunload', unsubscribeComponentProgress, { once: true })

void refreshOptionalComponents()
