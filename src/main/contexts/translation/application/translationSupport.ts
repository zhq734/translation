/**
 * 翻译运行时与多通道编排共用的类型、常量及纯函数辅助。
 * @author zhenghq
 */
import type {
  AiTranslationModel,
  Settings,
  TranslationProviderId
} from '../../../../shared/types'
import { TRANSLATION_PROVIDERS } from '../../../../shared/contexts/translation/domain/translationProviders'
import type { DingTalkFetch } from '../../ai/infrastructure/dingtalkTokenManager'
import { AiError } from '../../ai/infrastructure/aiErrors'
import type { DocumentTranslationRequestContext } from '../../../../shared/contexts/document/domain/documentTranslation'

export const PUBLIC_DEEPLX = 'https://api.deeplx.org/mRZmM06yhhNJw55Vx87G2CuVvw0FYNtaOAkzo5UQVYI/translate'
export const GOOGLE_ENDPOINT = 'https://translate.googleapis.com/translate_a/single'
export const MYMEMORY_ENDPOINT = 'https://api.mymemory.translated.net/get'
export const DINGTALK_CHANNEL = 'dingtalk'
export const MICROSOFT_CHANNEL = 'microsoft'
export const AI_CHANNEL = 'ai'
export const BILIBILI_INDEX_CHANNEL = 'bili-index'
export const AI_CHECK_TEXT = 'hello'

export const MAX_CHARS = 5000
export const GOOGLE_MAX_CHARS = 2000
export const MYMEMORY_MAX_CHARS = 500

export interface TranslateOutput {
  translation: string
  detectedLang?: string
  provider?: TranslationProviderId
  channel?: string
  /** 本次实际命中的稳定翻译通道标识。 */
  channelId?: string
}

/** 翻译运行时依赖。 */
export interface TranslationRuntimeOptions {
  /** 已应用当前代理配置的网络请求函数。 */
  fetch: DingTalkFetch
  /** 可注入时钟，用于熔断和 Token 生命周期测试。 */
  now?: () => number
  /** 可注入的 AI 请求超时毫秒数，省略时使用客户端默认值。 */
  aiTimeoutMs?: number
}

export interface DeepLxResponse {
  code?: number
  message?: string
  data?: string
  source_lang?: string
}

export interface MyMemoryResponse {
  responseData?: { translatedText?: string; detectedLanguage?: string }
  responseDetails?: string
  quotaFinished?: boolean
  matches?: { source?: string }[]
}

export interface TranslationChannel {
  id: string
  providerId?: TranslationProviderId
  model?: AiTranslationModel
  name: string
  breakerKey: string
  cooldownMs: number
  maxChars: number
  run: () => Promise<TranslateOutput>
}

/**
 * 为网页、文档等非弹窗入口保留原单模型和固定降级顺序，不复制或更改 AI 凭证。
 * @param settings 当前公开设置。
 * @returns 仅使用兼容首模型、保留原提供商首选的设置快照。
 * @author zhenghq
 */
export function legacyTranslationSettings(settings: Settings, preserveExplicitModel = false): Settings {
const explicitModel = preserveExplicitModel && settings.preferredTranslationProvider.startsWith('ai:')
    ? settings.aiTranslationModels.find(({ id }) => `ai:${id}` === settings.preferredTranslationProvider)
    : undefined
const firstModel = explicitModel ?? settings.aiTranslationModels[0]
  return {
    ...settings,
    aiTranslationModels: firstModel ? [firstModel] : [],
    translationChannelOrder: [
      ...(firstModel ? [`ai:${firstModel.id}`] : []),
      ...TRANSLATION_PROVIDERS.filter(({ id }) => id !== 'ai').map(({ id }) => id)
    ],
    preferredTranslationProvider: !preserveExplicitModel && settings.preferredTranslationProvider.startsWith('ai:')
      ? 'ai'
      : settings.preferredTranslationProvider
  }
}

/** 流式翻译增量回调。 */
export interface TranslateStreamOptions {
  /** 收到一个安全译文增量时回调。 */
  onDelta: (delta: string) => void
  /** 可选外部取消信号。 */
  signal?: AbortSignal
  /** 可选的文档术语与相邻语义上下文；仅 AI 通道使用。 */
  context?: DocumentTranslationRequestContext
  /** 是否跳过通用翻译缓存读取；为 true 时新结果仍会写回缓存。 */
  bypassCache?: boolean
}

export interface CachedTranslation extends TranslateOutput {
  provider: TranslationProviderId
  channel: string
}

export interface StructuredTranslationError {
  kind?: string
  retryAfterMs?: number
}

/**
 * 读取翻译通道错误中可供上层重试决策使用的结构化字段。
 * @param error 翻译通道抛出的原始错误。
 * @returns 已校验的错误分类和重试等待时间。
 * @author zhenghq
 */
export function structuredTranslationError(error: unknown): StructuredTranslationError | null {
  if (typeof error !== 'object' || error === null) return null
const source = error as { kind?: unknown; retryAfterMs?: unknown }
const details: StructuredTranslationError = {}
  if (typeof source.kind === 'string' && source.kind) details.kind = source.kind
  if (
    typeof source.retryAfterMs === 'number' &&
    Number.isFinite(source.retryAfterMs) &&
    source.retryAfterMs >= 0
  ) {
    details.retryAfterMs = Math.floor(source.retryAfterMs)
  }
  return details.kind || details.retryAfterMs !== undefined ? details : null
}

/**
 * 判断错误是否为语言守卫对 AI 完整译文的整体否决。
 * @param error 翻译通道抛出的原始错误。
 * @returns 守卫整体否决时返回 true，其余情况返回 false。
 * @author zhenghq
 */
export function isLanguageGuardRejection(error: unknown): boolean {
  return error instanceof AiError && error.languageGuardRejected === true
}

/**
 * 创建保留限流分类和服务端建议等待时间的通道聚合错误。
 * @param message 包含已尝试通道的脱敏错误摘要。
 * @param details 从通道错误中保留的结构化字段。
 * @returns 可供实时字幕重试策略读取的聚合错误。
 * @author zhenghq
 */
export function createChannelAggregateError(
  message: string,
  details: StructuredTranslationError | null
): Error {
const error = new Error(message)
  if (details?.kind) Object.assign(error, { kind: details.kind })
  if (details?.retryAfterMs !== undefined) {
    Object.assign(error, { retryAfterMs: details.retryAfterMs })
  }
  return error
}

/**
 * 将 DeepLX 地址配置拆分为去重后的服务地址列表。
 * @param value 使用中英文逗号分隔的地址配置。
 * @returns 保持配置顺序的非空唯一地址列表。
 * @author zhenghq
 */
export function parseDeepLxUrls(value: string): string[] {
  return [...new Set(value.split(/[,，]/u).map((url) => url.trim()).filter(Boolean))]
}

/**
 * 估算普通翻译结果缓存条目的 UTF-16 内存占用。
 * @param key 翻译上下文缓存键。
 * @param value 成功翻译结果。
 * @returns 用于 LRU 容量保护的近似字节数。
 * @author zhenghq
 */
export function estimateCachedTranslationBytes(key: string, value: CachedTranslation): number {
  return (key.length + value.translation.length + (value.detectedLang?.length ?? 0) + value.provider.length + value.channel.length + (value.channelId?.length ?? 0)) * 2
}

/**
 * 封装翻译结果缓存、通道熔断、钉钉 Token、免订阅微软翻译和多通道自动降级编排。
 * @param options 网络和时钟依赖。
 * @returns 可独立测试和重置的翻译运行时实例。
 * @author zhenghq
 */

/**
 * 创建普通翻译结果缓存键。
 * @param text 待翻译文本。
 * @param source 源语言。
 * @param target 目标语言。
 * @param preferredProvider 用户选择的首选翻译 API。
 * @param aiEnabled 是否启用 AI 通道。
 * @param aiProtocol AI 协议。
 * @param aiBaseUrl AI Base URL。
 * @param aiModel AI 模型名称。
 * @param biliIndexEnabled 是否启用 Bilibili Index-Translate。
 * @param biliIndexModel Bilibili Index-Translate 模型。
 * @param context 可选的文档上下文。
 * @param aiTranslationModels 包含稳定标识、展示名和请求模型的独立模型配置。
 * @param translationChannelOrder 用户通道顺序，调整后隔离旧缓存。
 * @returns 缓存键。
 * @author zhenghq
 */
export function cacheKey(
  text: string,
  source: string,
  target: string,
  preferredProvider: Settings['preferredTranslationProvider'],
  aiEnabled: boolean,
  aiProtocol: Settings['aiProtocol'],
  aiBaseUrl: string,
  aiModel: string,
  biliIndexEnabled: boolean,
  biliIndexModel: Settings['biliIndexTranslateModel'],
  context?: DocumentTranslationRequestContext,
  aiTranslationModels: AiTranslationModel[] = [],
  translationChannelOrder: string[] = []
): string {
  const documentContextKey = context
    ? `doc:${context.glossaryVersion}:${context.glossaryContext}:${context.contextSummary ?? ''}`
    : ''
  const biliIndexKey = biliIndexEnabled ? `bili-index:${biliIndexModel}` : 'bili-index:off'
  return `${preferredProvider}|${source}|${target}|${aiEnabled ? `ai:${aiProtocol}:${aiBaseUrl}:${aiModel}` : 'ai:off'}|${JSON.stringify(aiTranslationModels)}|${JSON.stringify(translationChannelOrder)}|${biliIndexKey}|${documentContextKey}|${text}`
}

/**
 * 将内部语言代码转换为 Google/MyMemory 使用的 ISO 代码。
 * @param code 内部语言代码。
 * @returns 外部接口语言代码。
 * @author zhenghq
 */
export function toIsoLang(code: string): string {
  const normalized = code.toUpperCase()
  return normalized === 'ZH' ? 'zh-CN' : normalized.toLowerCase()
}

/**
 * 规范化外部接口返回的检测语言。
 * @param detected 外部检测语言代码。
 * @returns 应用内部大写语言代码。
 * @author zhenghq
 */
export function normalizeDetected(detected: string): string {
  const normalized = detected.toLowerCase()
  if (normalized.startsWith('zh')) return 'ZH'
  return normalized.split('-')[0].toUpperCase()
}

