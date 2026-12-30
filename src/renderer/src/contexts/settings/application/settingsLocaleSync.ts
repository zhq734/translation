/**
 * 设置页界面语言同步职责实现，由设置页入口与共享运行时状态驱动。
 * @author zhenghq
 */
import type { Locale } from '../../../../../shared/i18n/locale'
import type { SpeechProvider, TriggerMode } from '../../../../../shared/types'
import { savedEl, speechProvider, triggerMode } from '../infrastructure/settingsDom'
import { t } from '../infrastructure/settingsRuntime'
import { diagnosticsInitialized, refreshDiagnosticsSummary, restoreDiagnosticsCollapsedState } from '../presentation/settingsDiagnostics'
import { renderDocumentTranslationCapability } from '../presentation/settingsDocumentTranslation'
import { logsInitialized, logsPaused, logsTogglePauseButton } from '../presentation/settingsLogs'
import { renderOptionalComponents } from '../presentation/settingsOptionalComponents'
import { latestRealtimeSubtitleStatus, renderRealtimeSubtitleStatus } from '../presentation/settingsRealtimeSubtitleView'
import { latestOcrStatus, latestShortcutRegistrationStates, renderOcrStatus, renderShortcutRegistrationStates } from '../presentation/settingsStatus'
import { latestUpdateStatus, renderUpdateStatus } from '../presentation/settingsUpdate'
import { updateSpeechProviderHint, updateTriggerHint } from './settingsGeneral'
import { latestSettings, populateLanguageSelects, renderSettings } from './settingsLifecycle'

/**
 * 界面语言切换后刷新所有动态文案，同时保留表单值、当前 Tab、滚动位置与面板展开状态。
 * @param locale 切换后的界面语言。
 * @returns 无返回值。
 * @author zhenghq
 */
function handleLocaleChanged(locale: Locale): void {
  // 语言名称与提示属于词条内容，按新语言重渲染并恢复当前表单值。
  if (latestSettings) {
    renderSettings(latestSettings)
  } else {
    populateLanguageSelects()
  }
  updateTriggerHint(triggerMode.value as TriggerMode)
  updateSpeechProviderHint(speechProvider.value as SpeechProvider)
  renderDocumentTranslationCapability()
  renderOptionalComponents()

  // 更新区与 OCR 状态由主进程消息驱动，使用缓存状态按新语言重渲染。
  if (latestUpdateStatus) renderUpdateStatus(latestUpdateStatus)
  if (latestOcrStatus) renderOcrStatus(latestOcrStatus)
  renderShortcutRegistrationStates(latestShortcutRegistrationStates)
  if (latestRealtimeSubtitleStatus) renderRealtimeSubtitleStatus(latestRealtimeSubtitleStatus, true)

  if (logsInitialized) {
    logsTogglePauseButton.textContent = logsPaused ? t('settings.logs.resume') : t('settings.logs.pause')
  }
  if (diagnosticsInitialized) {
    restoreDiagnosticsCollapsedState()
    void refreshDiagnosticsSummary()
  }

  // 保存反馈与状态提示属于动态文本，切换后清空，避免残留旧语言。
  savedEl.classList.remove('visible')
}

export { handleLocaleChanged }
