import type { Settings } from '../../../../shared/types'
import { legacyTranslationSettings, translate } from '../../../translate'
import type { InputPickerAnchor } from '../../capture/application/inputCompatibilitySession'
import { isTranslationProviderPreference, isTranslationChannelAvailable, translationChannelLabel } from '../../../../shared/contexts/translation/domain/translationProviders'
import { getMainMessageTranslator } from '../../core/application/messages'

/** 外部输入框三击空格翻译依赖。@author zhenghq */
export interface ExternalInputTranslationDependencies {
  capture: () => Promise<{ text: string; bounds: InputPickerAnchor | null }>
  replace: (text: string, isCurrent?: () => boolean) => Promise<void>
  getSettings: () => Settings
  resolveLanguagePair: (text: string, sourceLang: string, targetLang: string) => { sourceLang: string; targetLang: string }
  getDingTalkCredentials: () => Parameters<typeof translate>[2]
  getAiApiKey: () => string | null
  translate: typeof translate
  showPicker: (anchor: InputPickerAnchor, targetLang: string) => void
  updatePicker: (payload: { targetLang: string; loading?: boolean; translation?: string; error?: string; providerLabel?: string }) => void
  warn: (message: string) => void
}

/** 创建外部输入框翻译回调；参数为依赖，返回异步翻译函数。@author zhenghq */
export function createExternalInputTranslation(deps: ExternalInputTranslationDependencies): {
  run: () => Promise<void>
  changeTarget: (targetLang: string) => Promise<void>
  changeProvider: (provider: unknown) => Promise<void>
  dismiss: () => void
} {
  let inFlight = false
  let currentText = ''
  let currentSettings: Settings | null = null
  let generation = 0
  let replacement = Promise.resolve()
  let currentTargetLang = ''
  /** 根据本轮原文重译，过期结果不回填；参数为目标语言，返回完成信号。@author zhenghq */
  const translateTo = async (targetLang: string): Promise<void> => {
    const settings = currentSettings
    if (!settings || !currentText.trim()) return
    const pair = deps.resolveLanguagePair(currentText, settings.sourceLang, targetLang)
    targetLang = pair.targetLang
    currentTargetLang = targetLang
    const request = ++generation
    deps.updatePicker({ targetLang, loading: true,
      providerLabel: translationChannelLabel(settings.preferredTranslationProvider, settings, getMainMessageTranslator()) })
    try {
      const output = await deps.translate(
        currentText,
        { ...legacyTranslationSettings(settings, true), sourceLang: pair.sourceLang, targetLang },
        settings.dingTalkEnabled ? deps.getDingTalkCredentials() : null,
        settings.aiEnabled ? deps.getAiApiKey() : null
      )
      if (request !== generation) return
      if (!output.translation.trim()) throw new Error('Empty translation')
      replacement = replacement.catch(() => {}).then(async () => {
        if (request !== generation) return
        await deps.replace(output.translation, () => request === generation)
        if (request === generation) {
          deps.updatePicker({ targetLang, translation: output.translation })
        }
      })
      await replacement
    } catch (error) {
      if (request !== generation) return
      deps.updatePicker({ targetLang, error: error instanceof Error ? error.message : 'Translation failed' })
      deps.warn(`[triple-space] 外部输入框翻译失败: ${error instanceof Error ? error.message : error}`)
    }
  }
  return {
    changeTarget: translateTo,
    /** 校验并切换本轮翻译通道，保留原文与目标语言；参数为通道标识，返回完成信号。@author zhenghq */
    changeProvider: async (provider) => {
      if (!currentSettings || !isTranslationProviderPreference(provider, currentSettings)) return
      if (provider !== 'auto' && !isTranslationChannelAvailable(provider, currentSettings)) return
      currentSettings = { ...currentSettings, preferredTranslationProvider: provider }
      await translateTo(currentTargetLang)
    },
    /** 关闭会话并丢弃在途结果；无参数，无返回值。@author zhenghq */
    dismiss: () => { generation += 1; currentSettings = null },
    /** 读取当前输入并翻译，完成前不改原文；无参数，返回处理完成信号。@author zhenghq */
    run: async () => {
      if (inFlight) return
      inFlight = true
      try {
        generation += 1
        currentSettings = null
        const request = generation
        const captured = await deps.capture()
        if (request !== generation) return
        const pickerAnchor = captured.bounds
        currentText = captured.text
        if (!currentText.trim()) return
        currentSettings = deps.getSettings()
        const pair = deps.resolveLanguagePair(currentText, currentSettings.sourceLang, currentSettings.targetLang)
        if (pickerAnchor) deps.showPicker(pickerAnchor, pair.targetLang)
        await translateTo(pair.targetLang)
      } catch (error) {
        deps.warn(`[triple-space] 外部输入框翻译失败，保留原文: ${error instanceof Error ? error.message : error}`)
      } finally {
        inFlight = false
      }
    }
  }
}
