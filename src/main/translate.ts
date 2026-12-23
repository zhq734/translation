import type {
  BilibiliIndexCheckStatus,
  DingTalkCheckStatus,
  MicrosoftCheckStatus,
  Settings,
  AiTranslationModel,
  TranslationProviderId
} from '../shared/types'
import { getTranslationChannels, TRANSLATION_PROVIDERS } from '../shared/translationProviders'
import type { DingTalkCredentials } from './dingtalkConfig'
import { DingTalkError, toDingTalkCheckStatus } from './dingtalkErrors'
import { resolveDingTalkLanguagePair } from './dingtalkLanguage'
import { DingTalkTokenManager, type DingTalkFetch } from './dingtalkTokenManager'
import { DingTalkTranslationClient } from './dingtalkTranslation'
import { toMicrosoftCheckStatus } from './microsoftErrors'
import { resolveMicrosoftLanguagePair } from './microsoftLanguage'
import { MicrosoftTranslationClient } from './microsoftTranslation'
import { AiTranslationClient } from './aiTranslationClient'
import { AiError, isAiTimeoutError } from './aiErrors'
import {
  BilibiliIndexTranslationClient,
  toBilibiliIndexCheckStatus
} from './bilibiliIndexTranslation'
import { BoundedLruCache } from './boundedLruCache'
import { translateMain } from './messages'
import { splitText } from '../shared/webBlockSplitter'
import type { DocumentTranslationRequestContext } from '../shared/documentTranslation'

const PUBLIC_DEEPLX = 'https://api.deeplx.org/mRZmM06yhhNJw55Vx87G2CuVvw0FYNtaOAkzo5UQVYI/translate'
const GOOGLE_ENDPOINT = 'https://translate.googleapis.com/translate_a/single'
const MYMEMORY_ENDPOINT = 'https://api.mymemory.translated.net/get'
const DINGTALK_CHANNEL = 'dingtalk'
const MICROSOFT_CHANNEL = 'microsoft'
const AI_CHANNEL = 'ai'
const BILIBILI_INDEX_CHANNEL = 'bili-index'
const AI_CHECK_TEXT = 'hello'

const MAX_CHARS = 5000
const GOOGLE_MAX_CHARS = 2000
const MYMEMORY_MAX_CHARS = 500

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

interface DeepLxResponse {
  code?: number
  message?: string
  data?: string
  source_lang?: string
}

interface MyMemoryResponse {
  responseData?: { translatedText?: string; detectedLanguage?: string }
  responseDetails?: string
  quotaFinished?: boolean
  matches?: { source?: string }[]
}

interface TranslationChannel {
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

interface CachedTranslation extends TranslateOutput {
  provider: TranslationProviderId
  channel: string
}

interface StructuredTranslationError {
  kind?: string
  retryAfterMs?: number
}

/**
 * 读取翻译通道错误中可供上层重试决策使用的结构化字段。
 * @param error 翻译通道抛出的原始错误。
 * @returns 已校验的错误分类和重试等待时间。
 * @author zhenghq
 */
function structuredTranslationError(error: unknown): StructuredTranslationError | null {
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
function isLanguageGuardRejection(error: unknown): boolean {
  return error instanceof AiError && error.languageGuardRejected === true
}

/**
 * 创建保留限流分类和服务端建议等待时间的通道聚合错误。
 * @param message 包含已尝试通道的脱敏错误摘要。
 * @param details 从通道错误中保留的结构化字段。
 * @returns 可供实时字幕重试策略读取的聚合错误。
 * @author zhenghq
 */
function createChannelAggregateError(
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
function estimateCachedTranslationBytes(key: string, value: CachedTranslation): number {
  return (key.length + value.translation.length + (value.detectedLang?.length ?? 0) + value.provider.length + value.channel.length + (value.channelId?.length ?? 0)) * 2
}

/**
 * 封装翻译结果缓存、通道熔断、钉钉 Token、免订阅微软翻译和多通道自动降级编排。
 * @param options 网络和时钟依赖。
 * @returns 可独立测试和重置的翻译运行时实例。
 * @author zhenghq
 */
export class TranslationRuntime {
  private readonly cache = new BoundedLruCache<string, CachedTranslation>({
    maxEntries: 50_000,
    maxBytes: 50 * 1024 * 1024,
    sizeOf: estimateCachedTranslationBytes
  })
  private readonly breaker = new Map<string, number>()
  private readonly now: () => number
  private readonly dingTalkClient: DingTalkTranslationClient
  private readonly microsoftClient: MicrosoftTranslationClient
  private readonly aiClient: AiTranslationClient
  private readonly bilibiliIndexClient: BilibiliIndexTranslationClient
  private deepLxRoundRobinIndex = 0

  constructor(private readonly options: TranslationRuntimeOptions) {
    this.now = options.now ?? Date.now
    const tokenManager = new DingTalkTokenManager({ fetch: options.fetch, now: this.now })
    this.dingTalkClient = new DingTalkTranslationClient({
      fetch: options.fetch,
      tokenManager
    })
    this.microsoftClient = new MicrosoftTranslationClient({ fetch: options.fetch, now: this.now })
    this.aiClient = new AiTranslationClient({ fetch: options.fetch, timeoutMs: options.aiTimeoutMs })
    this.bilibiliIndexClient = new BilibiliIndexTranslationClient({ fetch: options.fetch })
  }

  /**
   * 按用户首选 API、默认顺序执行翻译并自动降级。
   * @param text 待翻译文本。
   * @param settings 当前公开设置快照。
   * @param dingTalkCredentials 主进程解密后的钉钉凭证快照。
   * @param aiApiKey 主进程解密后的 AI API Key。
   * @returns 首个成功通道的统一翻译结果。
   * @author zhenghq
   */
  async translate(
    text: string,
    settings: Settings,
    dingTalkCredentials: DingTalkCredentials | null = null,
    aiApiKey: string | null = null
  ): Promise<TranslateOutput> {
    if (text.length > MAX_CHARS) {
      return this.translateSegments(text, settings, dingTalkCredentials, aiApiKey)
    }
    const input = text
    const key = this.cacheKey(
      input,
      settings.sourceLang,
      settings.targetLang,
      settings.preferredTranslationProvider,
      settings.aiEnabled,
      settings.aiProtocol,
      settings.aiBaseUrl,
      settings.aiModel,
      settings.biliIndexTranslateEnabled,
      settings.biliIndexTranslateModel,
      undefined,
      settings.aiTranslationModels,
      settings.translationChannelOrder
    )
    const hit = this.cache.get(key)
    if (hit) return { ...hit, channel: hit.provider === 'ai' ? `${translateMain('translate.channel.cached')}: ${hit.channel}` : translateMain('translate.channel.cached') }

    const channels = this.createChannels(
      input,
      settings,
      dingTalkCredentials,
      aiApiKey
    )
    let lastError = translateMain('translate.error.allChannelsFailed')
    for (const channel of channels) {
      if (input.length > channel.maxChars) {
        console.warn(`[translate] 跳过 ${channel.name}（输入超过 ${channel.maxChars} 字符）`)
        continue
      }
      if (this.isTripped(channel.breakerKey)) {
        console.warn(`[translate] 跳过 ${channel.name}（熔断中）`)
        continue
      }
      try {
        const output = await channel.run()
        this.resetBreaker(channel.breakerKey)
        const successful: CachedTranslation = {
          ...output,
          channel: channel.name,
          provider: channel.providerId ?? channel.id as TranslationProviderId,
          channelId: channel.id
        }
        if (settings.preferredTranslationProvider === 'auto' ||
            settings.preferredTranslationProvider === channel.id ||
            (settings.preferredTranslationProvider === 'ai' && channel.id === `ai:${settings.aiTranslationModels[0]?.id}`)) {
          this.cache.set(key, successful)
        }
        console.log(`[translate] 成功，通道 = ${channel.name}`)
        return successful
      } catch (error) {
        const message = error instanceof Error ? error.message : translateMain('translate.error.unknown')
        lastError = `${channel.name}: ${message}`
        this.trip(channel.breakerKey, channel.cooldownMs)
        console.warn(`[translate] ${lastError}`)
      }
    }
    throw new Error(lastError)
  }

  /**
   * 按多通道顺序执行翻译，AI 通道使用真实流式回调；其它通道返回完整结果。
   * 首个安全片段出现前允许继续降级，出现后失败则保留已展示内容并停止降级；
   * 语言守卫在流式结束时对完整译文的整体否决属于内容质量错误，即使已展示片段也继续降级替换。
   * @param text 待翻译文本。
   * @param settings 当前公开设置快照。
   * @param dingTalkCredentials 主进程解密后的钉钉凭证快照。
   * @param aiApiKey 主进程解密后的 AI API Key。
   * @param options 增量回调与取消信号。
   * @returns 首个成功通道的统一翻译结果。
   * @author zhenghq
   */
  async translateStream(
    text: string,
    settings: Settings,
    dingTalkCredentials: DingTalkCredentials | null,
    aiApiKey: string | null,
    options: TranslateStreamOptions,
  ): Promise<TranslateOutput> {
    options.signal?.throwIfAborted()
    if (text.length > MAX_CHARS) {
      return this.translateSegments(text, settings, dingTalkCredentials, aiApiKey, options)
    }
    const input = text
    const key = this.cacheKey(
      input,
      settings.sourceLang,
      settings.targetLang,
      settings.preferredTranslationProvider,
      settings.aiEnabled,
      settings.aiProtocol,
      settings.aiBaseUrl,
      settings.aiModel,
      settings.biliIndexTranslateEnabled,
      settings.biliIndexTranslateModel,
      options.context,
      settings.aiTranslationModels,
      settings.translationChannelOrder
    )
    const hit = options.bypassCache ? undefined : this.cache.get(key)
    if (hit) return { ...hit, channel: hit.provider === 'ai' ? `${translateMain('translate.channel.cached')}: ${hit.channel}` : translateMain('translate.channel.cached') }

    const channels = this.createChannels(
      input,
      settings,
      dingTalkCredentials,
      aiApiKey
    )
    let lastError = translateMain('translate.error.allChannelsFailed')
    let structuredError: StructuredTranslationError | null = null
    let aiAlreadyVisible = false
    for (const channel of channels) {
      options.signal?.throwIfAborted()
      // 已展示模型的片段不能与另一个模型的增量拼接；原超时/语言守卫仍可降级到完整结果通道。
      if (aiAlreadyVisible && channel.providerId === 'ai') continue
      if (input.length > channel.maxChars) continue
      if (this.isTripped(channel.breakerKey)) continue
      let visibleDeltaCount = 0
      try {
        const output = channel.providerId === 'ai'
          ? (settings.aiStreamEnabled === false
            ? await this.aiChannel(text, settings, aiApiKey, channel.model)
            : await this.aiStreamChannel(text, settings, aiApiKey, (delta) => {
              visibleDeltaCount += 1
              aiAlreadyVisible = true
              options.onDelta(delta)
            }, options.signal, options.context, channel.model))
          : await channel.run()
        options.signal?.throwIfAborted()
        this.resetBreaker(channel.breakerKey)
        const successful: CachedTranslation = {
          ...output,
          channel: channel.name,
          provider: channel.providerId ?? channel.id as TranslationProviderId,
          channelId: channel.id
        }
        if (settings.preferredTranslationProvider === 'auto' ||
            settings.preferredTranslationProvider === channel.id ||
            (settings.preferredTranslationProvider === 'ai' && channel.id === `ai:${settings.aiTranslationModels[0]?.id}`)) {
          this.cache.set(key, successful)
        }
        return successful
      } catch (error) {
        options.signal?.throwIfAborted()
        const message = error instanceof Error ? error.message : translateMain('translate.error.unknown')
        lastError = `${channel.name}: ${message}`
        const details = structuredTranslationError(error)
        if (
          details &&
          (!structuredError ||
            (details.kind === 'rate-limit' && structuredError.kind !== 'rate-limit') ||
            (details.kind === 'rate-limit' &&
              details.retryAfterMs !== undefined &&
              details.retryAfterMs > (structuredError.retryAfterMs ?? -1)))
        ) {
          structuredError = details
        }
        this.trip(channel.breakerKey, channel.cooldownMs)
        // 超时意味着通道卡住（上游无响应或流中断），即使已展示部分增量也应切换
        // 后续通道继续翻译；其它错误保持“保留已展示内容、停止降级”的原有策略。
        if (
          visibleDeltaCount > 0
          && !isLanguageGuardRejection(error)
          && !isAiTimeoutError(error)
        ) throw error
      }
    }
    throw createChannelAggregateError(lastError, structuredError)
  }

  /**
   * 顺序翻译长文本各段，复用单段缓存、降级和取消策略，完成后按原顺序合并。
   * @param text 完整原文。
   * @param settings 当前语言与通道设置。
   * @param dingTalkCredentials 主进程解密后的钉钉凭证。
   * @param aiApiKey 主进程解密后的 AI 密钥。
   * @param options 可选的分段结果回调、文档上下文及取消信号。
   * @returns 所有分段均成功后的完整译文及最后一段的通道信息。
   * @author zhenghq
   */
  private async translateSegments(
    text: string,
    settings: Settings,
    dingTalkCredentials: DingTalkCredentials | null,
    aiApiKey: string | null,
    options?: TranslateStreamOptions
  ): Promise<TranslateOutput> {
    const translations: string[] = []
    let output: TranslateOutput = { translation: '' }
    for (const part of splitText(text, MAX_CHARS)) {
      options?.signal?.throwIfAborted()
      output = options
        // 单段完成前不外发 AI 草稿，避免通道降级或最终净化后与其它段混拼。
        ? await this.translateStream(part, settings, dingTalkCredentials, aiApiKey, { ...options, onDelta: () => {} })
        : await this.translate(part, settings, dingTalkCredentials, aiApiKey)
      options?.signal?.throwIfAborted()
      const delta = `${translations.length ? '\n' : ''}${output.translation}`
      translations.push(output.translation)
      options?.onDelta(delta)
    }
    options?.signal?.throwIfAborted()
    return { ...output, translation: translations.join('\n') }
  }

  /**
   * 不经过普通翻译缓存检测钉钉 Token 和文本翻译链路。
   * @param credentials 当前主进程凭证快照。
   * @returns 设置页可展示的结构化脱敏状态。
   * @author zhenghq
   */
  async checkDingTalk(credentials: DingTalkCredentials | null): Promise<DingTalkCheckStatus> {
    if (!credentials) {
      return toDingTalkCheckStatus(new DingTalkError('configuration', translateMain('translate.check.dingtalkIncomplete')))
    }
    try {
      await this.dingTalkClient.translate(translateMain('translate.check.sampleText'), {
        supported: true,
        sourceLanguage: 'zh',
        targetLanguage: 'en'
      }, credentials)
      return { ok: true, code: 'available', message: translateMain('translate.check.dingtalkAvailable') }
    } catch (error) {
      return toDingTalkCheckStatus(error)
    }
  }

  /**
   * 不经过普通翻译结果缓存检测免订阅微软文本翻译链路。
   * @returns 设置页可展示的结构化脱敏状态。
   * @author zhenghq
   */
  async checkMicrosoft(): Promise<MicrosoftCheckStatus> {
    try {
      await this.microsoftClient.translate(translateMain('translate.check.sampleText'), {
        supported: true,
        sourceLanguage: 'zh-Hans',
        targetLanguage: 'en'
      })
      return { ok: true, code: 'available', message: translateMain('translate.check.microsoftAvailable') }
    } catch (error) {
      return toMicrosoftCheckStatus(error)
    }
  }

  /**
   * 不经过普通翻译缓存检测 Bilibili Index-Translate 文本翻译链路。
   * @returns 设置页可展示的结构化脱敏状态。
   * @author zhenghq
   */
  async checkBilibiliIndex(): Promise<BilibiliIndexCheckStatus> {
    try {
      await this.bilibiliIndexClient.translate({
        text: translateMain('translate.check.sampleText'),
        sourceLang: 'ZH',
        targetLang: 'EN',
        model: 'index-mt-9b'
      })
      return { ok: true, code: 'available', message: translateMain('translate.check.biliIndexAvailable') }
    } catch (error) {
      return toBilibiliIndexCheckStatus(error)
    }
  }

  /**
   * 在微软启用状态变化后清理结果缓存、网页鉴权和微软熔断状态。
   * @returns 无返回值。
   * @author zhenghq
   */
  resetMicrosoftRuntime(): void {
    this.cache.clear()
    this.microsoftClient.reset()
    this.resetBreaker(MICROSOFT_CHANNEL)
  }

  /**
   * 在 Bilibili Index-Translate 启用状态或模型变化后清理结果缓存和熔断状态。
   * @returns 无返回值。
   * @author zhenghq
   */
  resetBilibiliIndexRuntime(): void {
    this.cache.clear()
    for (const key of this.breaker.keys()) {
      if (key.startsWith(`${BILIBILI_INDEX_CHANNEL}:`)) this.breaker.delete(key)
    }
  }

  /**
   * 在钉钉配置变化后清理全部结果缓存、Token/Promise 和钉钉熔断状态。
   * @returns 无返回值。
   * @author zhenghq
   */
  resetDingTalkRuntime(): void {
    this.cache.clear()
    this.dingTalkClient.reset()
    this.resetBreaker(DINGTALK_CHANNEL)
  }

  /**
   * 在 DeepLX 地址变化后清理缓存、轮询位置及全部自建地址熔断。
   * @returns 无返回值。
   * @author zhenghq
   */
  resetDeepLxRuntime(): void {
    this.cache.clear()
    this.deepLxRoundRobinIndex = 0
    for (const key of this.breaker.keys()) {
      if (key.startsWith('deeplx-self:')) this.breaker.delete(key)
    }
  }

  /**
   * 根据配置和语言对构建本次翻译通道列表。
   * @param text 已截断的待翻译文本。
   * @param settings 当前公开设置。
   * @param dingTalkCredentials 当前主进程钉钉凭证快照。
   * @param aiApiKey 当前主进程 AI API Key 快照。
   * @returns 按优先级排列的翻译通道。
   * @author zhenghq
   */
  private createChannels(
    text: string,
    settings: Settings,
    dingTalkCredentials: DingTalkCredentials | null,
    aiApiKey: string | null,
  ): TranslationChannel[] {
    const channels: TranslationChannel[] = []
    if (settings.aiEnabled && settings.aiBaseUrl.trim()) {
      for (const model of settings.aiTranslationModels) {
        if (!model.model.trim()) continue
        channels.push({
          id: `ai:${model.id}`,
          providerId: 'ai',
          name: `${translateMain('translate.channel.ai')} (${model.name === model.model ? model.model : `${model.name}: ${model.model}`})`,
          breakerKey: `ai:${JSON.stringify([model.id, settings.aiProtocol, settings.aiBaseUrl, model.model])}`,
          cooldownMs: 60_000,
          maxChars: MAX_CHARS,
          model,
          run: () => this.aiChannel(text, settings, aiApiKey, model)
        })
      }
    }
    if (settings.biliIndexTranslateEnabled) {
      const model = settings.biliIndexTranslateModel
      channels.push({
        id: 'bili-index',
        name: translateMain('translate.channel.biliIndex'),
        breakerKey: `${BILIBILI_INDEX_CHANNEL}:${model}`,
        cooldownMs: 60_000,
        maxChars: MAX_CHARS,
        run: () => this.bilibiliIndexChannel(text, settings, model)
      })
    }
    if (settings.dingTalkEnabled &&
        settings.dingTalkCorpId &&
        settings.dingTalkClientId &&
        settings.dingTalkSecretConfigured &&
        dingTalkCredentials) {
      const pair = resolveDingTalkLanguagePair(text, settings.sourceLang, settings.targetLang)
      if (pair.supported) {
        channels.push({
          id: 'dingtalk',
          name: translateMain('translate.channel.dingtalk'),
          breakerKey: DINGTALK_CHANNEL,
          cooldownMs: 60_000,
          maxChars: MAX_CHARS,
          run: () => this.dingTalkClient.translate(text, pair, dingTalkCredentials)
        })
      }
    }

    if (settings.microsoftEnabled) {
      const pair = resolveMicrosoftLanguagePair(settings.sourceLang, settings.targetLang)
      if (pair.supported) {
        channels.push({
          id: 'microsoft',
          name: translateMain('translate.channel.microsoft'),
          breakerKey: MICROSOFT_CHANNEL,
          cooldownMs: 60_000,
          maxChars: MAX_CHARS,
          run: () => this.microsoftClient.translate(text, pair)
        })
      }
    }

    const selfHosts = parseDeepLxUrls(settings.deepLxUrl)
    if (selfHosts.length > 0) {
      const start = this.deepLxRoundRobinIndex % selfHosts.length
      this.deepLxRoundRobinIndex = (this.deepLxRoundRobinIndex + 1) % selfHosts.length
      const orderedHosts = [...selfHosts.slice(start), ...selfHosts.slice(0, start)]
      orderedHosts.forEach((selfHost, index) => {
      channels.push({
        id: 'deeplx-self',
        name: selfHosts.length === 1
          ? translateMain('translate.channel.selfHostedDeepLx')
          : translateMain('translate.channel.selfHostedDeepLxIndexed', { index: index + 1 }),
        breakerKey: `deeplx-self:${selfHost}`,
        cooldownMs: 15_000,
        maxChars: MAX_CHARS,
        run: () => this.deepLxChannel(selfHost, text, settings, 2500)
      })
      })
    }
    channels.push({
      id: 'deeplx-public',
      name: translateMain('translate.channel.publicDeepLx'),
      breakerKey: 'deeplx-public',
      cooldownMs: 120_000,
      maxChars: MAX_CHARS,
      run: () => this.deepLxChannel(PUBLIC_DEEPLX, text, settings, 3000)
    })
    channels.push({
      id: 'google',
      name: 'Google',
      breakerKey: 'Google',
      cooldownMs: 60_000,
      maxChars: GOOGLE_MAX_CHARS,
      run: () => this.googleChannel(text, settings)
    })
    channels.push({
      id: 'mymemory',
      name: 'MyMemory',
      breakerKey: 'MyMemory',
      cooldownMs: 60_000,
      maxChars: MYMEMORY_MAX_CHARS,
      run: () => this.myMemoryChannel(text, settings)
    })
    const orderedChannels = getTranslationChannels(settings)
    const rank = new Map(orderedChannels.map(({ id }, index) => [id, index]))
    channels.sort((a, b) => (rank.get(a.id) ?? rank.get(a.providerId ?? a.id) ?? orderedChannels.length) -
      (rank.get(b.id) ?? rank.get(b.providerId ?? b.id) ?? orderedChannels.length))
    const preferred = settings.preferredTranslationProvider
    if (preferred === 'auto') return channels
    const preferredId = preferred === 'ai' && settings.aiTranslationModels[0]
      ? `ai:${settings.aiTranslationModels[0].id}`
      : preferred
    const preferredChannels = channels.filter((channel) => channel.id === preferredId)
    if (!preferredChannels.length || channels[0] === preferredChannels[0]) return channels
    return [...preferredChannels, ...channels.filter((channel) => !preferredChannels.includes(channel))]
  }

  /**
   * 执行 AI 翻译请求，主进程从安全存储读取 API Key。
   * @param text 待翻译文本。
   * @param settings 当前公开设置。
   * @param apiKey 主进程解密后的 AI API Key。
   * @param model 当前通道的独立模型配置，省略时使用兼容首模型。
   * @returns AI 翻译结果。
   * @author zhenghq
   */
  private async aiChannel(text: string, settings: Settings, apiKey: string | null, model?: AiTranslationModel): Promise<TranslateOutput> {
    const translation = await this.aiClient.translate({
      protocol: settings.aiProtocol,
      baseUrl: settings.aiBaseUrl,
      model: model?.model ?? settings.aiModel,
      apiKey,
      text,
      sourceLang: settings.sourceLang,
      targetLang: settings.targetLang
    })
    return { translation, provider: 'ai' }
  }

  /**
   * 执行 Bilibili Index-Translate 翻译请求。
   * @param text 待翻译文本。
   * @param settings 当前公开设置。
   * @param model 已校验的 Index-Translate 模型。
   * @returns Index-Translate 翻译结果。
   * @author zhenghq
   */
  private async bilibiliIndexChannel(
    text: string,
    settings: Settings,
    model: Settings['biliIndexTranslateModel']
  ): Promise<TranslateOutput> {
    const translation = await this.bilibiliIndexClient.translate({
      text,
      sourceLang: settings.sourceLang,
      targetLang: settings.targetLang,
      model
    })
    return { translation, provider: 'bili-index' }
  }

  /**
   * 执行 AI 流式翻译请求并返回最终清洗译文。
   * @param text 待翻译文本。
   * @param settings 当前公开设置。
   * @param apiKey 主进程解密后的 AI API Key。
   * @param onDelta 安全增量回调。
   * @param signal 可选外部取消信号。
   * @param context 可选文档术语和相邻上下文。
   * @param model 当前通道的独立模型配置。
   * @returns AI 翻译结果。
   * @author zhenghq
   */
  private async aiStreamChannel(
    text: string,
    settings: Settings,
    apiKey: string | null,
    onDelta: (delta: string) => void,
    signal?: AbortSignal,
    context?: DocumentTranslationRequestContext,
    model?: AiTranslationModel
  ): Promise<TranslateOutput> {
    const translation = await this.aiClient.stream({
      protocol: settings.aiProtocol,
      baseUrl: settings.aiBaseUrl,
      model: model?.model ?? settings.aiModel,
      apiKey,
      text,
      sourceLang: settings.sourceLang,
      targetLang: settings.targetLang,
      context
    }, { onDelta, signal })
    return { translation, provider: 'ai' }
  }

  /**
   * 在 AI 配置变化后清理全部结果缓存、AI 模型缓存和 AI 熔断状态。
 * @returns 无返回值。
 * @author zhenghq
   */
  resetAiRuntime(): void {
    this.cache.clear()
    for (const key of this.breaker.keys()) {
      if (key === AI_CHANNEL || key.startsWith('ai:')) this.breaker.delete(key)
    }
  }

  /**
   * 在可选翻译通道配置变化后清理结果缓存。
   * @returns 无返回值。
   * @author zhenghq
   */
  resetTranslationCache(): void {
    this.cache.clear()
  }

  /**
   * 使用已配置代理的翻译网络会话发送带超时请求。
   * @param url 请求地址。
   * @param init 请求参数。
   * @param timeoutMs 超时时间（毫秒）。
   * @returns 网络响应。
   * @author zhenghq
   */
  private fetchWithTimeout(url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    return this.options.fetch(url, { ...init, signal: controller.signal })
      .finally(() => clearTimeout(timer))
  }

  /**
   * 执行公共或自建 DeepLX 翻译。
   * @param baseUrl DeepLX 翻译地址。
   * @param text 待翻译文本。
   * @param settings 当前语言设置。
   * @param timeoutMs 请求超时时间。
   * @returns DeepLX 翻译结果。
   * @author zhenghq
   */
  private async deepLxChannel(
    baseUrl: string,
    text: string,
    settings: Settings,
    timeoutMs: number
  ): Promise<TranslateOutput> {
    const response = await this.fetchWithTimeout(baseUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text,
        source_lang: settings.sourceLang,
        target_lang: settings.targetLang
      })
    }, timeoutMs)
    const json = (await response.json()) as DeepLxResponse
    if (json.code === 200 && json.data) {
      return { translation: json.data, detectedLang: json.source_lang || undefined }
    }
    throw new Error(json.code === 429
      ? translateMain('translate.deepLx.rateLimited')
      : json.message || `HTTP ${response.status}`)
  }

  /**
   * 执行 Google 非官方翻译接口请求。
   * @param text 待翻译文本。
   * @param settings 当前语言设置。
   * @returns Google 翻译结果。
   * @author zhenghq
   */
  private async googleChannel(text: string, settings: Settings): Promise<TranslateOutput> {
    const target = this.toIsoLang(settings.targetLang)
    const source = settings.sourceLang === 'auto' ? 'auto' : this.toIsoLang(settings.sourceLang)
    const url = `${GOOGLE_ENDPOINT}?client=gtx&sl=${source}&tl=${target}&dt=t&q=${encodeURIComponent(text)}`
    const response = await this.fetchWithTimeout(url, { method: 'GET' }, 3500)
    const contentType = response.headers.get('content-type') || ''
    if (!contentType.includes('json')) throw new Error(translateMain('translate.google.blocked'))

    const data = (await response.json()) as unknown[]
    const segments = Array.isArray(data?.[0]) ? (data[0] as unknown[][]) : []
    const translation = segments
      .map((segment) => (segment?.[0] ? String(segment[0]) : ''))
      .join('')
      .trim()
    if (!translation) throw new Error(translateMain('translate.google.empty'))
    const detected = data?.[2] ? String(data[2]) : ''
    return { translation, detectedLang: this.normalizeDetected(detected) }
  }

  /**
   * 执行 MyMemory 免费兜底翻译请求。
   * @param text 待翻译文本。
   * @param settings 当前语言设置。
   * @returns MyMemory 翻译结果。
   * @author zhenghq
   */
  private async myMemoryChannel(text: string, settings: Settings): Promise<TranslateOutput> {
    const target = this.toIsoLang(settings.targetLang)
    const source = settings.sourceLang === 'auto' ? 'Autodetect' : this.toIsoLang(settings.sourceLang)
    const url = `${MYMEMORY_ENDPOINT}?q=${encodeURIComponent(text)}&langpair=${encodeURIComponent(
      `${source}|${target}`
    )}&mt=1`
    const response = await this.fetchWithTimeout(url, { method: 'GET' }, 6000)
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    const data = (await response.json()) as MyMemoryResponse
    if (data.quotaFinished) throw new Error(translateMain('translate.myMemory.quotaExceeded'))
    const translation = data.responseData?.translatedText?.trim()
    if (!translation) throw new Error(data.responseDetails || translateMain('translate.myMemory.noResult'))
    const detected = data.responseData?.detectedLanguage || data.matches?.[0]?.source
    return {
      translation,
      detectedLang: detected ? this.normalizeDetected(detected) : undefined
    }
  }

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
  private cacheKey(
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
  private toIsoLang(code: string): string {
    const normalized = code.toUpperCase()
    return normalized === 'ZH' ? 'zh-CN' : normalized.toLowerCase()
  }

  /**
   * 规范化外部接口返回的检测语言。
   * @param detected 外部检测语言代码。
   * @returns 应用内部大写语言代码。
   * @author zhenghq
   */
  private normalizeDetected(detected: string): string {
    const normalized = detected.toLowerCase()
    if (normalized.startsWith('zh')) return 'ZH'
    return normalized.split('-')[0].toUpperCase()
  }

  /**
   * 判断通道当前是否处于熔断冷却期。
   * @param name 通道名称。
   * @returns 是否应跳过该通道。
   * @author zhenghq
   */
  private isTripped(name: string): boolean {
    const until = this.breaker.get(name)
    return until != null && this.now() < until
  }

  /**
   * 将失败通道置于指定时长的熔断冷却期。
   * @param name 通道名称。
   * @param cooldownMs 冷却毫秒数。
   * @returns 无返回值。
   * @author zhenghq
   */
  private trip(name: string, cooldownMs: number): void {
    this.breaker.set(name, this.now() + cooldownMs)
  }

  /**
   * 清除指定通道的熔断状态。
   * @param name 通道名称。
   * @returns 无返回值。
   * @author zhenghq
   */
  private resetBreaker(name: string): void {
    this.breaker.delete(name)
  }
}

let defaultRuntime = new TranslationRuntime({
  fetch: (input, init) => globalThis.fetch(input, init)
})

/**
 * 配置主进程当前代理网络会话，避免共享 Settings 或渲染进程接触凭证。
 * @param fetch 当前已应用代理的网络请求函数。
 * @returns 无返回值。
 * @author zhenghq
 */
export function configureTranslationFetch(fetch: DingTalkFetch): void {
  defaultRuntime = new TranslationRuntime({ fetch })
}

/**
 * 使用应用默认翻译运行时执行多通道翻译。
 * @param text 待翻译文本。
 * @param settings 当前公开设置快照。
 * @param dingTalkCredentials 主进程解密后的钉钉凭证快照。
 * @param aiApiKey 主进程解密后的 AI API Key。
 * @returns 翻译结果。
 * @author zhenghq
 */
export function translate(
  text: string,
  settings: Settings,
  dingTalkCredentials: DingTalkCredentials | null = null,
  aiApiKey: string | null = null
): Promise<TranslateOutput> {
  return defaultRuntime.translate(text, settings, dingTalkCredentials, aiApiKey)
}

/**
 * 使用应用默认翻译运行时执行流式翻译。
 * @param text 待翻译文本。
 * @param settings 当前公开设置快照。
 * @param dingTalkCredentials 主进程解密后的钉钉凭证快照。
 * @param aiApiKey 主进程解密后的 AI API Key。
 * @param options 增量回调与取消信号。
 * @returns 翻译结果。
 * @author zhenghq
 */
export function translateStream(
  text: string,
  settings: Settings,
  dingTalkCredentials: DingTalkCredentials | null,
  aiApiKey: string | null,
  options: TranslateStreamOptions,
): Promise<TranslateOutput> {
  return defaultRuntime.translateStream(text, settings, dingTalkCredentials, aiApiKey, options)
}

/**
 * 清理默认翻译运行时中的 DeepLX 缓存、轮询位置和自建地址熔断状态。
 * @returns 无返回值。
 * @author zhenghq
 */
export function resetDeepLxTranslationRuntime(): void {
  defaultRuntime.resetDeepLxRuntime()
}

/**
 * 使用默认运行时执行不污染普通翻译缓存的钉钉配置检测。
 * @param credentials 当前主进程凭证快照。
 * @returns 结构化脱敏检测状态。
 * @author zhenghq
 */
export function checkDingTalk(credentials: DingTalkCredentials | null): Promise<DingTalkCheckStatus> {
  return defaultRuntime.checkDingTalk(credentials)
}

/**
 * 清理默认翻译运行时中的结果缓存、钉钉 Token/Promise 和熔断状态。
 * @returns 无返回值。
 * @author zhenghq
 */
export function resetDingTalkTranslationRuntime(): void {
  defaultRuntime.resetDingTalkRuntime()
}

/**
 * 使用默认运行时执行不污染普通翻译结果缓存的免订阅微软可用性检测。
 * @returns 结构化脱敏检测状态。
 * @author zhenghq
 */
export function checkMicrosoft(): Promise<MicrosoftCheckStatus> {
  return defaultRuntime.checkMicrosoft()
}

/**
 * 清理默认翻译运行时中的结果缓存和微软熔断状态。
 * @returns 无返回值。
 * @author zhenghq
 */
export function resetMicrosoftTranslationRuntime(): void {
  defaultRuntime.resetMicrosoftRuntime()
}

/**
 * 使用默认运行时执行不污染普通翻译结果缓存的 Bilibili Index-Translate 可用性检测。
 * @returns 结构化脱敏检测状态。
 * @author zhenghq
 */
export function checkBilibiliIndex(): Promise<BilibiliIndexCheckStatus> {
  return defaultRuntime.checkBilibiliIndex()
}

/**
 * 清理默认翻译运行时中的 Bilibili Index-Translate 缓存和熔断状态。
 * @returns 无返回值。
 * @author zhenghq
 */
export function resetBilibiliIndexTranslationRuntime(): void {
  defaultRuntime.resetBilibiliIndexRuntime()
}

/**
 * 清理默认翻译运行时中的结果缓存和 AI 熔断状态。
 * @returns 无返回值。
 * @author zhenghq
 */
export function resetAiTranslationRuntime(): void {
  defaultRuntime.resetAiRuntime()
}
