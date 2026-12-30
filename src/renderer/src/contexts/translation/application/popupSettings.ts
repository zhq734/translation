/**
 * 弹窗设置同步与重译队列职责实现，由翻译弹窗入口与共享运行时状态驱动。
 * @author zhenghq
 */
import type { Settings } from '../../../../../shared/types'
import { LANGUAGES, langLabel, localizedLanguages } from '../../../../../shared/contexts/core/domain/langs'
import { popupTooltips, sourceLangEl, targetLangEl, translationProviderEl } from '../infrastructure/popupDom'
import { localeRuntime, t } from '../infrastructure/popupRuntime'
import { historyOpen, renderHistoryList } from '../presentation/popupHistory'
import { renderTranslationProviderOptions } from '../presentation/popupLanguageView'
import { renderMode } from '../presentation/popupManualView'
import { pinned, renderDocumentTranslationCapability, renderPinnedState } from '../presentation/popupNavigation'
import { stopSpeech } from '../presentation/popupSpeech'
import { manualSourceLangCode, manualStatus, manualTargetLangCode, queuePopupRetranslation, selectionSourceLangCode, selectionStatus, selectionTargetLangCode, setManualStatus, setSelectionStatus } from './popupSession'

let currentSettings: Settings | null = null

/**
 * 初始化语言选择器、翻译 API 选择器和当前设置。
 * @returns 初始化完成后的 Promise。
 * @author zhenghq
 */
async function initializeSelectors(): Promise<void> {
  const languages = localizedLanguages(localeRuntime.locale)
  const sourceOptions = [{ code: 'auto', label: t('popup.autoDetect') }, ...languages]
  const targetOptions = [{ code: 'auto', label: t('popup.autoBilingual') }, ...languages]
  for (const language of sourceOptions) sourceLangEl.add(new Option(language.label, language.code))
  for (const language of targetOptions) targetLangEl.add(new Option(language.label, language.code))
  const settings = await window.api.getSettings()
  currentSettings = settings
  sourceLangEl.value = settings.sourceLang
  targetLangEl.value = settings.targetLang
  renderTranslationProviderOptions(settings)
  renderMode()
}

let languageRetranslationDepth = 0

/** 保存操作的广播回声；用于屏蔽早于或晚于保存响应的重复通知。 */
const popupSettingsEchoes = new Map<string, number>()

/**
 * 登记一次设置保存的广播回声，同一快照的多个 IPC 分别计数。
 * @param key 翻译偏好标识。
 * @returns 无返回值。
 * @author zhenghq
 */
function expectPopupSettingsEcho(key: string): void {
  popupSettingsEchoes.set(key, (popupSettingsEchoes.get(key) ?? 0) + 1)
}

/**
 * 消费一个已登记的本地设置广播，避免迟到回声覆盖更新的选择。
 * @param key 翻译偏好标识。
 * @returns 是否匹配本地保存。
 * @author zhenghq
 */
function consumePopupSettingsEcho(key: string): boolean {
  const count = popupSettingsEchoes.get(key) ?? 0
  if (!count) return false
  if (count === 1) popupSettingsEchoes.delete(key)
  else popupSettingsEchoes.set(key, count - 1)
  return true
}

/**
 * 生成翻译偏好标识，不包含主题、语音等无关设置。
 * @param settings 含语言与翻译渠道的设置快照。
 * @returns 可用于广播去重的标识。
 * @author zhenghq
 */
function popupTranslationSettingsKey(settings: Pick<Settings, 'sourceLang' | 'targetLang' | 'preferredTranslationProvider'>): string {
  return JSON.stringify([settings.sourceLang, settings.targetLang, settings.preferredTranslationProvider])
}

/**
 * 保存当前完整设置快照。
 * @param value 最新设置。
 * @returns 无返回值。
 * @author zhenghq
 */
function setCurrentSettings(value: Settings): void {
  currentSettings = value
}

/**
 * 开启语言选择器交互保护，避免原生下拉展开时的窗口失焦误关弹窗。
 * @returns 无返回值。
 * @author zhenghq
 */
function beginLanguageInteraction(): void {
  window.api.setPopupLanguageInteraction(true, 'selector')
}

/**
 * 结束语言选择器交互保护，恢复正常的外部点击关闭语义。
 * @returns 无返回值。
 * @author zhenghq
 */
function endLanguageInteraction(): void {
  window.api.setPopupLanguageInteraction(false, 'selector')
}

/**
 * 在语言重译开始前延长保护，覆盖下拉收起与翻译请求之间的异步间隙。
 * @returns 无返回值。
 * @author zhenghq
 */
function beginLanguageRetranslation(): void {
  if (languageRetranslationDepth++ === 0) window.api.setPopupLanguageInteraction(true, 'retranslation')
}

/**
 * 在语言重译结束或失败后解除保护。
 * @returns 无返回值。
 * @author zhenghq
 */
function endLanguageRetranslation(): void {
  languageRetranslationDepth = Math.max(0, languageRetranslationDepth - 1)
  if (languageRetranslationDepth === 0) window.api.setPopupLanguageInteraction(false, 'retranslation')
}

/**
 * 处理语言下拉变化：先结束原生控件保护，再进入独立的重译保护。
 *
 * 原生 select 可能在 change 后立即派发 focusout；若不先结束 selector 域，
 * 该 focusout 会迟到并错误解除重译保护。两个域独立后，任何事件顺序都不会
 * 提前关闭正在重译的弹窗。
 * @returns 无返回值。
 * @author zhenghq
 */
function handleLanguageChange(): void {
  endLanguageInteraction()
  void retranslateWithCurrentLanguages()
}

/**
 * 处理翻译渠道下拉变化：先结束原生控件保护，再进入独立的渠道变更流程。
 *
 * 原生 select 在渠道切换时同样可能让窗口短暂失焦；若不先结束 selector 域，
 * 迟到的 focusout 会与渠道变更流程的保护互相干扰。两个域独立后，任何事件
 * 顺序都不会提前关闭正在切换渠道的弹窗。
 * @returns 无返回值。
 * @author zhenghq
 */
function handleProviderChange(): void {
  endLanguageInteraction()
  void changeTranslationProvider()
}

/**
 * 保存语言变化，并对当前来源的有效原文自动重译。
 * @returns 最新语言设置保存及重译完成后的 Promise。
 * @author zhenghq
 */
async function retranslateWithCurrentLanguages(): Promise<void> {
  beginLanguageRetranslation()
  try {
    await queuePopupRetranslation()
  } finally {
    endLanguageRetranslation()
  }
}

/**
 * 保存翻译 API 变化，复用语言切换队列避免广播及加载态丢失重译。
 * @returns 最新翻译 API 保存及重译完成后的 Promise。
 * @author zhenghq
 */
async function changeTranslationProvider(): Promise<void> {
  beginLanguageRetranslation()
  try {
    await queuePopupRetranslation()
  } finally {
    endLanguageRetranslation()
  }
}

/**
 * 将旧 AI 首选映射到首模型，已删除的模型通道安全回退到自动。
 * @param preference 待回显的通道首选。
 * @param settings 当前完整设置。
 * @returns 可在下拉框中安全回显的首选。
 * @author zhenghq
 */
function normalizePopupTranslationPreference(
  preference: Settings['preferredTranslationProvider'],
  settings: Settings
): Settings['preferredTranslationProvider'] {
  if (preference === 'auto') return preference
  if (preference === 'ai') {
    const firstModel = settings.aiTranslationModels?.[0]
    return firstModel ? `ai:${firstModel.id}` : 'auto'
  }
  if (preference.startsWith('ai:')) {
    return settings.aiTranslationModels?.some((model) => `ai:${model.id}` === preference) ? preference : 'auto'
  }
  return preference
}

/**
 * 同步外部设置；本地保存的广播仅同步非翻译设置，避免重复请求或回滚新选择。
 * @param settings 主进程广播的最新设置。
 * @returns 无返回值。
 * @author zhenghq
 */
function syncSettings(settings: Settings): void {
  const previousSettings = currentSettings
  const ownEcho = consumePopupSettingsEcho(popupTranslationSettingsKey(settings))
  settings = {
    ...settings,
    preferredTranslationProvider: normalizePopupTranslationPreference(settings.preferredTranslationProvider, settings)
  }
  const speechProviderChanged = currentSettings?.speechProvider !== settings.speechProvider
  if (speechProviderChanged) stopSpeech()
  if (ownEcho) {
    currentSettings = {
      ...settings,
      sourceLang: sourceLangEl.value,
      targetLang: targetLangEl.value,
      preferredTranslationProvider: normalizePopupTranslationPreference(
        translationProviderEl.value as Settings['preferredTranslationProvider'], settings
      )
    }
    renderTranslationProviderOptions(currentSettings)
    renderMode()
    return
  }
  currentSettings = settings
  sourceLangEl.value = settings.sourceLang
  targetLangEl.value = settings.targetLang
  renderTranslationProviderOptions(settings)
  const translationSettingsChanged = previousSettings
    && popupTranslationSettingsKey(previousSettings) !== popupTranslationSettingsKey(settings)
  if (translationSettingsChanged) void retranslateWithCurrentLanguages()
  renderMode()
}

/**
 * 界面语言切换后刷新动态文案，同时保留译文、草稿与选择状态。
 * @returns 无返回值。
 * @author zhenghq
 */
function handleLocaleChanged(): void {
  popupTooltips.hide()
  const sourceValue = sourceLangEl.value
  const targetValue = targetLangEl.value
  const providerValue = translationProviderEl.value
  sourceLangEl.replaceChildren()
  targetLangEl.replaceChildren()
  sourceLangEl.add(new Option(t('popup.autoDetect'), 'auto'))
  targetLangEl.add(new Option(t('popup.autoBilingual'), 'auto'))
  for (const language of LANGUAGES) {
    const label = langLabel(language.code, localeRuntime.locale)
    sourceLangEl.add(new Option(label, language.code))
    targetLangEl.add(new Option(label, language.code))
  }
  sourceLangEl.value = sourceValue || 'auto'
  targetLangEl.value = targetValue || 'auto'
  if (currentSettings) renderTranslationProviderOptions(currentSettings)
  if (providerValue) translationProviderEl.value = providerValue
  if (selectionSourceLangCode || selectionTargetLangCode) {
    const sourceName = selectionSourceLangCode === 'auto' || !selectionSourceLangCode
      ? t('popup.autoDetect')
      : langLabel(selectionSourceLangCode, localeRuntime.locale)
    setSelectionStatus(selectionTargetLangCode
      ? `${sourceName} → ${langLabel(selectionTargetLangCode, localeRuntime.locale)}`
      : selectionStatus)
  }
  if (manualSourceLangCode || manualTargetLangCode) {
    const sourceName = manualSourceLangCode === 'auto' || !manualSourceLangCode
      ? t('popup.autoDetect')
      : langLabel(manualSourceLangCode, localeRuntime.locale)
    setManualStatus(manualTargetLangCode
      ? `${sourceName} → ${langLabel(manualTargetLangCode, localeRuntime.locale)}`
      : manualStatus)
  }
  renderMode()
  if (historyOpen) renderHistoryList()
  renderPinnedState(pinned)
  renderDocumentTranslationCapability()
}

export { currentSettings, initializeSelectors, languageRetranslationDepth, popupSettingsEchoes, expectPopupSettingsEcho, consumePopupSettingsEcho, popupTranslationSettingsKey, setCurrentSettings, beginLanguageInteraction, endLanguageInteraction, beginLanguageRetranslation, endLanguageRetranslation, handleLanguageChange, handleProviderChange, retranslateWithCurrentLanguages, changeTranslationProvider, normalizePopupTranslationPreference, syncSettings, handleLocaleChanged }
