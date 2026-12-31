import { createTranslator, type Locale, type Translator } from '../../../i18n/index'
import type {
  AiTranslationModel,
  Settings,
  TranslationProviderId,
  TranslationProviderPreference
} from '../../../types'

export interface TranslationProviderDefinition {
  /** 稳定的翻译 API 标识。 */
  id: TranslationProviderId
  /** 英文兜底名称；界面展示请使用 translationProviderLabel。 */
  label: string
}

/** 弹窗中可供选择的翻译 API，顺序与默认降级顺序一致。 */
export const TRANSLATION_PROVIDERS: readonly TranslationProviderDefinition[] = [
  { id: 'ai', label: 'AI Translation' },
  { id: 'bili-index', label: 'Bilibili Index-Translate' },
  { id: 'dingtalk', label: 'DingTalk' },
  { id: 'microsoft', label: 'Microsoft Translator' },
  { id: 'deeplx-self', label: 'Self-hosted DeepLX' },
  { id: 'deeplx-public', label: 'Public DeepLX' },
  { id: 'google', label: 'Google Translate' },
  { id: 'mymemory', label: 'MyMemory' }
]

/**
 * 解析翻译 API 名称的词条 key。
 * @param providerId 翻译 API 标识。
 * @returns 对应的语义化词条 key。
 * @author zhenghq
 */
function providerKey(providerId: TranslationProviderId): string {
  return `provider.${providerId}`
}

/**
 * 判断未知值是否为支持的翻译 API 偏好。
 * @param value 待校验的设置值。
 * @returns 是否可以安全写入翻译 API 偏好。
 * @author zhenghq
 */
export function isTranslationProviderPreference(
  value: unknown,
  settings?: Settings
): value is TranslationProviderPreference {
  if (value === 'auto' || TRANSLATION_PROVIDERS.some((provider) => provider.id === value)) return true
  if (typeof value !== 'string' || !value.startsWith('ai:') || !value.slice(3)) return false
  return !settings || settings.aiTranslationModels.some((model) => `ai:${model.id}` === value)
}

export interface TranslationChannel { id: string; providerId: TranslationProviderId; model?: AiTranslationModel }

/** 获取按用户顺序排列的完整通道列表。 @param settings 当前设置。 @returns 包含未启用项的通道列表。 @author zhenghq */
export function getTranslationChannels(settings: Settings): TranslationChannel[] {
  const channels: TranslationChannel[] = settings.aiTranslationModels.length
    ? settings.aiTranslationModels.map((model) => ({ id: `ai:${model.id}`, providerId: 'ai', model }))
    : [{ id: 'ai', providerId: 'ai' }]
  channels.push(...TRANSLATION_PROVIDERS.filter((item) => item.id !== 'ai').map(({ id }) => ({ id, providerId: id })))
  const order = normalizeTranslationChannelOrder(settings.translationChannelOrder, settings)
  const rank = new Map(order.map((id, index) => [id, index]))
  return channels.sort((a, b) => (rank.get(a.id) ?? order.length) - (rank.get(b.id) ?? order.length))
}

/** 过滤未知/重复项并补齐所有通道。 @param value 存储顺序。 @param settings 当前设置。 @returns 规范化后的通道 ID 顺序。 @author zhenghq */
export function normalizeTranslationChannelOrder(value: unknown, settings: Settings): string[] {
  const ids = [ ...settings.aiTranslationModels.map((model) => `ai:${model.id}`), ...TRANSLATION_PROVIDERS.filter((p) => p.id !== 'ai').map((p) => p.id) ]
  if (!settings.aiTranslationModels.length) ids.unshift('ai')
  const allowed = new Set(ids)
  const result: string[] = []
  if (Array.isArray(value)) for (const id of value) if (typeof id === 'string' && allowed.has(id) && !result.includes(id)) result.push(id)
  return [...result, ...ids.filter((id) => !result.includes(id))]
}

/** 获取通道本地化名称。 @param id 通道 ID。 @param settings 当前设置。 @param locale 语言或翻译器。 @returns 展示名称。 @author zhenghq */
export function translationChannelLabel(id: string, settings: Settings, locale: Locale | Translator = 'en-US'): string {
  const model = settings.aiTranslationModels.find((item) => `ai:${item.id}` === id)
  return model?.name ?? translationProviderLabel(id as TranslationProviderPreference, locale)
}

/** 判断通道是否具备运行配置。 @param id 通道 ID。 @param settings 当前设置。 @returns 是否可用。 @author zhenghq */
export function isTranslationChannelAvailable(id: string, settings: Settings): boolean {
  const model = settings.aiTranslationModels.find((item) => `ai:${item.id}` === id)
  if (model) return settings.aiEnabled && Boolean(settings.aiBaseUrl.trim()) && Boolean(model.model.trim())
  if (id === 'ai') return false
  return TRANSLATION_PROVIDERS.some((provider) => provider.id === id) && isTranslationProviderAvailable(id as TranslationProviderId, settings)
}

/**
 * 获取翻译 API 的展示名称。
 * @param providerId 翻译 API 标识或自动选择偏好。
 * @param locale 当前界面语言或翻译器。
 * @returns 面向用户展示的本地化名称。
 * @author zhenghq
 */
export function translationProviderLabel(
  providerId: TranslationProviderPreference,
  locale: Locale | Translator = 'en-US'
): string {
  const translator: Translator = typeof locale === 'string' ? createTranslator(locale) : locale
  if (providerId === 'auto') return translator.t('provider.auto')
  if (providerId.startsWith('ai:')) return providerId
  const key = providerKey(providerId as TranslationProviderId)
  if (translator.has(key)) return translator.t(key)
  return TRANSLATION_PROVIDERS.find((provider) => provider.id === providerId)?.label ?? providerId
}

/**
 * 判断翻译 API 是否已具备当前设置所需的基础配置。
 * @param providerId 翻译 API 标识。
 * @param settings 当前完整设置。
 * @returns 是否允许用户选择该 API。
 * @author zhenghq
 */
export function isTranslationProviderAvailable(
  providerId: TranslationProviderId,
  settings: Settings
): boolean {
  if (providerId === 'dingtalk') {
    return settings.dingTalkEnabled &&
      Boolean(settings.dingTalkCorpId) &&
      Boolean(settings.dingTalkClientId) &&
      settings.dingTalkSecretConfigured
  }
  if (providerId === 'ai') {
    return settings.aiEnabled &&
      Boolean(settings.aiBaseUrl.trim()) &&
      settings.aiTranslationModels.length > 0 &&
      Boolean(settings.aiModel.trim())
  }
  if (providerId === 'bili-index') return settings.biliIndexTranslateEnabled
  if (providerId === 'microsoft') return settings.microsoftEnabled
  if (providerId === 'deeplx-self') return Boolean(settings.deepLxUrl.trim())
  return true
}
