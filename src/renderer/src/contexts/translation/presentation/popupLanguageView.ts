/**
 * 语言与翻译渠道视图职责实现，由翻译弹窗入口与共享运行时状态驱动。
 * @author zhenghq
 */
import type { Settings, TranslatePayload } from '../../../../../shared/types'
import { getTranslationChannels, isTranslationChannelAvailable, translationChannelLabel, translationProviderLabel } from '../../../../../shared/contexts/translation/domain/translationProviders'
import { manualChannelId, manualProvider, popupRetranslationRunning, selectionChannelId, selectionProvider } from '../application/popupSession'
import { currentSettings, normalizePopupTranslationPreference } from '../application/popupSettings'
import { ocrEngineBadgeEl, ocrSourceEl, ocrSourceLabelEl, ocrSourceTextEl, sourceLangEl, targetLangEl, translationProviderEl } from '../infrastructure/popupDom'
import { localeRuntime, t } from '../infrastructure/popupRuntime'
import { mode } from './popupLayout'

/** 保留已知通道的原始模型名，避免模型删除后仍展示的译文丢失来源；不缓存本地化前缀。 @author zhenghq */
const popupAiModelNames = new Map<string, string>()

/**
 * 复用共享名称与现有 AI 词条，保留已删除模型的名称以展示尚存的译文来源。
 * @param id 通道或旧 API 标识。
 * @param settings 当前完整设置。
 * @returns 当前界面语言下的通道名称。
 * @author zhenghq
 */
function popupTranslationChannelLabel(id: string, settings: Settings): string {
  const label = translationChannelLabel(id, settings, localeRuntime.locale)
  if (!id.startsWith('ai:')) return label
  const model = settings.aiTranslationModels.find((item) => `ai:${item.id}` === id)
  if (model) popupAiModelNames.set(id, model.name)
  const modelName = popupAiModelNames.get(id)
  const aiLabel = translationProviderLabel('ai', localeRuntime.locale)
  return modelName
    ? `${aiLabel}（${modelName}）`
    : aiLabel
}

/**
 * 根据设置按用户顺序渲染独立模型和 API，自动选项固定置顶。
 * @param settings 当前完整设置。
 * @returns 无返回值。
 * @author zhenghq
 */
function renderTranslationProviderOptions(settings: Settings): void {
  translationProviderEl.replaceChildren()
  translationProviderEl.add(new Option(t('popup.autoSelect'), 'auto'))
  for (const channel of getTranslationChannels(settings)) {
    const available = isTranslationChannelAvailable(channel.id, settings)
    const providerLabel = popupTranslationChannelLabel(channel.id, settings)
    const option = new Option(
      available ? providerLabel : t('popup.providerDisabledLabel', { provider: providerLabel }),
      channel.id
    )
    option.disabled = !available
    translationProviderEl.add(option)
  }
  translationProviderEl.value = normalizePopupTranslationPreference(settings.preferredTranslationProvider, settings)
  if (!translationProviderEl.value) translationProviderEl.value = 'auto'
  renderTranslationProviderResult(
    mode === 'manual' ? manualProvider : selectionProvider,
    mode === 'manual' ? manualChannelId : selectionChannelId
  )
}

/**
 * 显示首选翻译 API 与实际命中的翻译通道。
 * @param actualProvider 本次实际完成翻译的 API。
 * @param channelId 本次实际完成翻译的具体模型通道，优先于旧 API 字段。
 * @returns 无返回值。
 * @author zhenghq
 */
function renderTranslationProviderResult(
  actualProvider?: TranslatePayload['provider'],
  channelId?: TranslatePayload['channelId']
): void {
  if (!currentSettings) return
  const preferredProvider = translationProviderEl.value || 'auto'
  const selectedOption = translationProviderEl.selectedOptions[0]
  if (!selectedOption) return
  const preferredLabel = popupTranslationChannelLabel(preferredProvider, currentSettings)
  const actualChannel = channelId || actualProvider
  if (!actualChannel) {
    selectedOption.textContent = selectedOption.disabled
      ? t('popup.providerDisabledLabel', { provider: preferredLabel })
      : preferredLabel
    translationProviderEl.title = t('popup.providerPreferred', { provider: preferredLabel })
    return
  }
  const actualLabel = popupTranslationChannelLabel(actualChannel, currentSettings)
  // 旧结果只携带 ai 时无法断言命中具体模型，不凭当前首选臆测同类降级。
  const legacyAiResult = !channelId && actualProvider === 'ai' && preferredProvider.startsWith('ai:')
  if (preferredProvider === 'auto') {
    selectedOption.textContent = t('popup.providerAutoActualShort', { provider: actualLabel })
    translationProviderEl.title = t('popup.providerAutoActual', { provider: actualLabel })
  } else if (preferredProvider !== actualChannel && !legacyAiResult) {
    selectedOption.textContent = `${preferredLabel} → ${actualLabel}`
    translationProviderEl.title = t('popup.providerFallbackActual', {
      preferred: preferredLabel,
      actual: actualLabel
    })
  } else {
    selectedOption.textContent = legacyAiResult ? actualLabel : preferredLabel
    translationProviderEl.title = t('popup.providerPreferredActual', {
      provider: legacyAiResult ? actualLabel : preferredLabel
    })
  }
}

/**
 * 将语言偏好回显到选择器，避免实际语言覆盖 auto 选项。
 * @param payload 翻译状态或结果负载。
 * @returns 无返回值。
 * @author zhenghq
 */
function syncLanguageSelectors(payload: TranslatePayload): void {
  if (popupRetranslationRunning) return
  if (payload.sourcePreference) sourceLangEl.value = payload.sourcePreference
  if (payload.targetPreference) targetLangEl.value = payload.targetPreference
}

/**
 * 渲染划词翻译结果，并在手动模式下只更新隐藏的划词会话内容。
 * @param payload 划词翻译状态或结果负载。
 * @returns 无返回值。
 * @author zhenghq
 */

/**
 * 返回 OCR 引擎的中文显示名称。
 * @param engine OCR 引擎标识。
 * @returns 中文名称。
 * @author zhenghq
 */
function ocrEngineLabel(engine: string | undefined): string {
  if (engine === 'system') return t('popup.ocrSystem')
  if (engine === 'paddle') return 'PaddleOCR'
  if (engine === 'tesseract') return 'Tesseract'
  return 'OCR'
}

/**
 * 返回 OCR 原始识别文本；没有原始文本时回退清洗后的 OCR 文本。
 * @param payload 翻译结果负载。
 * @returns OCR 原始文本。
 * @author zhenghq
 */
function getOcrRawText(payload: TranslatePayload): string {
  return payload.ocrRawText ?? payload.ocrText ?? ''
}

/**
 * 重置 OCR 内容区域的辅助状态。
 * @returns 无返回值。
 * @author zhenghq
 */
function resetOcrSourceState(): void {
  ocrSourceLabelEl.hidden = false
  ocrSourceTextEl.removeAttribute('role')
  ocrSourceTextEl.removeAttribute('aria-labelledby')
}

/**
 * 渲染 OCR 内容区域：有 OCR 文本或错误时展示，无时隐藏。
 * @param payload 翻译结果负载。
 * @returns 无返回值。
 * @author zhenghq
 */
function renderOcrSource(payload: TranslatePayload): void {
  resetOcrSourceState()
  const hasOcr = Boolean(payload.ocrText || payload.ocrRawText || payload.ocrEngine || payload.ocrCode)
  if (!hasOcr) {
    ocrSourceEl.hidden = true
    ocrSourceTextEl.textContent = ''
    ocrEngineBadgeEl.hidden = true
    ocrEngineBadgeEl.textContent = ''
    return
  }
  ocrSourceEl.hidden = false
  if (payload.ocrCode === 'empty') {
    ocrSourceTextEl.textContent = t('popup.ocrEmpty')
    ocrSourceTextEl.className = 'original ocr-source-text ocr-empty'
  } else if (payload.ocrCode === 'noise') {
    ocrSourceTextEl.textContent = t('popup.ocrNoise')
    ocrSourceTextEl.className = 'original ocr-source-text ocr-noise'
  } else if (payload.ocrCode === 'permission') {
    ocrSourceTextEl.textContent = t('popup.ocrPermission')
    ocrSourceTextEl.className = 'original ocr-source-text ocr-error'
  } else if (payload.ocrCode === 'no-clipboard-image') {
    ocrSourceTextEl.textContent = t('popup.ocrNoClipboardImage')
    ocrSourceTextEl.className = 'original ocr-source-text ocr-error'
  } else if (payload.ocrCode === 'timeout') {
    ocrSourceTextEl.textContent = t('popup.ocrTimeout')
    ocrSourceTextEl.className = 'original ocr-source-text ocr-error'
  } else if (payload.ocrCode === 'engine-unavailable') {
    ocrSourceTextEl.textContent = t('popup.ocrEngineUnavailable')
    ocrSourceTextEl.className = 'original ocr-source-text ocr-error'
  } else if (payload.ocrText || payload.ocrRawText) {
    const ocrText = getOcrRawText(payload)
    ocrSourceTextEl.textContent = ocrText
    ocrSourceTextEl.className = 'original ocr-source-text'
  } else {
    ocrSourceEl.hidden = true
    return
  }
  if (payload.ocrEngine) {
    ocrEngineBadgeEl.textContent = ocrEngineLabel(payload.ocrEngine)
    ocrEngineBadgeEl.hidden = false
  } else {
    ocrEngineBadgeEl.hidden = true
  }
}

/**
 * 渲染 OCR 识别中的状态，确保截图后立即展示可见反馈。
 * @param payload OCR loading 负载。
 * @returns 无返回值。
 * @author zhenghq
 */
function renderOcrLoading(payload: TranslatePayload): void {
  // 识别完成后原文已经可用：保留正常原文样式，只让译文区域继续显示翻译中。
  if (payload.ocrText || payload.ocrRawText) {
    renderOcrSource(payload)
    return
  }
  resetOcrSourceState()
  ocrSourceEl.hidden = false
  ocrSourceTextEl.textContent = payload.original ?? t('popup.ocrRecognizing')
  ocrSourceTextEl.className = 'original ocr-source-text ocr-loading'
  ocrEngineBadgeEl.textContent = 'OCR'
  ocrEngineBadgeEl.hidden = false
}

export { popupAiModelNames, popupTranslationChannelLabel, renderTranslationProviderOptions, renderTranslationProviderResult, syncLanguageSelectors, ocrEngineLabel, getOcrRawText, resetOcrSourceState, renderOcrSource, renderOcrLoading }
