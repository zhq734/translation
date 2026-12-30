/**
 * 设置页OCR 与快捷键状态渲染职责实现，由设置页入口与共享运行时状态驱动。
 * @author zhenghq
 */
import type { GlobalShortcutId, GlobalShortcutRegistrationState, OcrStatus } from '../../../../../shared/types'
import { ocrEnginePreference, ocrModelLicense, ocrModelName, ocrModelStatus, ocrModelVersion, ocrTesseractEnabled, ocrWin7Hint, shortcutRegistrationStatus } from '../infrastructure/settingsDom'
import { localeRuntime, t } from '../infrastructure/settingsRuntime'

let latestOcrStatus: OcrStatus | null = null

/** 最近一次快捷键注册结果，用于语言切换后重新渲染提示。 */
let latestShortcutRegistrationStates: GlobalShortcutRegistrationState[] = []

/**
 * 将全局快捷键注册结果渲染为设置页状态提示。
 * @param states 主进程返回的注册状态列表。
 * @returns 无返回值。
 * @author zhenghq
 */
function renderShortcutRegistrationStates(states: GlobalShortcutRegistrationState[]): void {
  latestShortcutRegistrationStates = states
  const failed = states.find((state) => state.status === 'occupied' || state.status === 'invalid' || state.status === 'failed')
  if (!failed) {
    shortcutRegistrationStatus.textContent = ''
    shortcutRegistrationStatus.className = 'field-hint'
    return
  }
  const labels: Record<GlobalShortcutId, string> = {
    hotkey: t('settings.trigger.globalHotkey'),
    ocrHotkey: t('settings.ocr.hotkey'),
    ocrQuickHotkey: t('settings.ocr.quickHotkey'),
    manualTranslationHotkey: t('settings.trigger.manualHotkey'),
    webReaderHotkey: t('settings.trigger.webReaderHotkey'),
    documentTranslationHotkey: t('settings.trigger.documentHotkey'),
    realtimeSubtitleHotkey: t('settings.realtimeSubtitle.hotkey')
  }
  const reason = failed.status === 'occupied'
    ? t('error.shortcutOccupied')
    : failed.status === 'invalid'
      ? t('error.shortcutInvalid')
      : (failed.message || t('common.unknownError'))
  shortcutRegistrationStatus.textContent = t('settings.trigger.hotkeyRegistrationFailed', {
    message: `${labels[failed.id]}（${failed.accelerator}）：${reason}`
  })
  shortcutRegistrationStatus.className = 'field-hint error'
}

/**
 * 将 OCR 引擎与模型资产状态渲染到设置页。
 * @param status 主进程返回的 OCR 状态。
 * @returns 无返回值。
 * @author zhenghq
 */
function renderOcrStatus(status: OcrStatus): void {
  latestOcrStatus = status
  const win7 = status.win7Compatibility === true
  ocrWin7Hint.hidden = !win7
  ocrEnginePreference.disabled = win7
  ocrTesseractEnabled.disabled = win7
  if (win7) {
    ocrEnginePreference.value = 'tesseract'
    ocrTesseractEnabled.checked = true
  }
  ocrModelName.textContent = status.modelName
  ocrModelVersion.textContent = status.modelVersion
  ocrModelLicense.textContent = status.license
  const enabledEngines = [
    status.systemAvailable ? t('settings.ocr.engineSystemShort') : '',
    status.paddleAvailable ? 'PaddleOCR' : '',
    status.tesseractAvailable ? 'Tesseract' : ''
  ].filter(Boolean)
  ocrModelStatus.textContent = t('settings.ocr.availableEngines', {
    message: status.message,
    engines: enabledEngines.join(localeRuntime.locale === 'zh-CN' ? '、' : ', ') || t('settings.ocr.noEngines')
  })
  ocrModelStatus.className = status.paddleAvailable || status.systemAvailable || status.tesseractAvailable
    ? 'status ocr-model-status online'
    : 'status ocr-model-status offline'
}

export { latestOcrStatus, latestShortcutRegistrationStates, renderShortcutRegistrationStates, renderOcrStatus }
