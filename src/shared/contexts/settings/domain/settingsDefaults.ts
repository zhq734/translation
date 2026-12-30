import type { AiProtocol, OcrEnginePreference, ProxyMode, Settings, SpeechProvider, TriggerMode, WebTranslationMode, WebTranslationScope } from '../../../types'
import { DEFAULT_AI_BASE_URL, isAiProtocol, isOcrEnginePreference, normalizeOcrScale } from '../../../types'
import { isTranslationProviderPreference, normalizeTranslationChannelOrder } from '../../translation/domain/translationProviders'
import { isWebImageOverlayPlacement } from '../../webReader/domain/webPageTranslation'
import { normalizeUiLocale } from '../../../i18n/locale'
import { isAudioSource, isDisplayMode, isRealtimeSubtitleAsrProvider } from '../../subtitle/domain/subtitleSession'
import type { DocumentGlossary, DocumentGlossaryEntry } from '../../document/domain/documentTranslation'

/** 判断设置中的模型值是否为 Bilibili Index-Translate 公开模型。 */
const BILIBILI_INDEX_MODELS = ['index-mt-2b', 'index-mt-9b', 'index-mt-35b'] as const

/**
 * 判断未知值是否为 Bilibili Index-Translate 公开模型。
 * @param value 待校验的设置值。
 * @returns 是否为受支持的模型标识。
 * @author zhenghq
 */
function isBilibiliIndexModel(value: unknown): value is Settings['biliIndexTranslateModel'] {
  return typeof value === 'string' &&
    (BILIBILI_INDEX_MODELS as readonly string[]).includes(value)
}

export const SETTINGS_SCHEMA_VERSION = 30

/** Whisper 本地 OpenAI 兼容服务的默认 Base URL。 */
const DEFAULT_WHISPER_BASE_URL = 'http://127.0.0.1:8000/v1'

/** Whisper OpenAI 兼容接口的默认模型名。 */
const DEFAULT_WHISPER_MODEL = 'whisper-1'

/** faster-whisper-stream 的默认 WebSocket ASR 地址。 */
const DEFAULT_WEBSOCKET_ASR_URL = 'ws://127.0.0.1:9092/ws/asr'

/** 阿里云百炼实时语音识别的默认 WebSocket 地址。 */
const DEFAULT_DASHSCOPE_ASR_URL = 'wss://dashscope.aliyuncs.com/api-ws/v1/inference'

/** 阿里云百炼实时语音识别的默认模型。 */
const DEFAULT_DASHSCOPE_ASR_MODEL = 'qwen-audio-3.0-asr-flash-streaming'

/** OpenAI Realtime 转写的默认 WebSocket 地址。 */
const DEFAULT_OPENAI_REALTIME_URL = 'wss://api.openai.com/v1/realtime'

/** OpenAI Realtime 转写的默认模型。 */
const DEFAULT_OPENAI_REALTIME_MODEL = 'gpt-4o-mini-transcribe'

/** Gemini Live 原生语音翻译的默认 WebSocket 地址。 */
const DEFAULT_GEMINI_LIVE_URL =
  'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent'

/** Gemini Live 原生语音翻译的默认模型。 */
const DEFAULT_GEMINI_LIVE_MODEL = 'gemini-3.5-live-translate-preview'

/** 实时字幕 WebSocket 地址允许的最大字符数。 */
const REALTIME_WEBSOCKET_URL_MAX_LENGTH = 4_096

/** 实时字幕模型名允许的最大字符数。 */
const REALTIME_MODEL_MAX_LENGTH = 256

/** 文档翻译设置的最小与最大安全边界。 */
const DOCUMENT_SETTINGS_LIMITS = {
  fileBytesMin: 1024 * 1024,
  fileBytesMax: 2 * 1024 * 1024 * 1024,
  pagesMax: 5000,
  ocrImagesMax: 2000,
  cacheBytesMin: 64 * 1024 * 1024,
  cacheBytesMax: 20 * 1024 * 1024 * 1024,
  cacheAgeDaysMax: 365
} as const

/** 文档术语表允许保存的最大条目数。 */
const DOCUMENT_GLOSSARY_MAX_ENTRIES = 500

/** 单条文档术语源文与译法允许的最大字符数。 */
const DOCUMENT_GLOSSARY_TERM_MAX_LENGTH = 256

/** 文档术语语言标签允许的最大字符数。 */
const DOCUMENT_GLOSSARY_LANGUAGE_MAX_LENGTH = 32

/**
 * 规范化术语表文本字段，移除控制字符并限制长度。
 * @param value 原始术语字段。
 * @param maxLength 最大字符数。
 * @returns 去除首尾空白后的安全文本。
 * @author zhenghq
 */
function normalizeGlossaryField(value: unknown, maxLength: number): string {
  if (typeof value !== 'string') return ''
  return value
    .replace(/[\u0000-\u001f\u007f]/gu, ' ')
    .trim()
    .slice(0, maxLength)
}

/**
 * 计算术语表内容的稳定短指纹，用于隔离不同术语版本的翻译缓存。
 * @param entries 已规范化的术语条目。
 * @returns 稳定的小写十六进制版本号。
 * @author zhenghq
 */
function documentGlossaryVersion(entries: readonly DocumentGlossaryEntry[]): string {
  // 空术语表使用稳定语义版本，避免默认设置因序列化细节产生无意义的变化。
  if (entries.length === 0) return 'glossary-v1'
  const serialized = JSON.stringify(entries)
  let first = 2166136261
  let second = 2246822519
  for (let index = 0; index < serialized.length; index += 1) {
    const code = serialized.charCodeAt(index)
    first ^= code
    first = Math.imul(first, 16777619)
    second ^= code + index
    second = Math.imul(second, 3266489917)
  }
  return `glossary-${(first >>> 0).toString(16).padStart(8, '0')}${(second >>> 0).toString(16).padStart(8, '0')}`
}

/**
 * 将未知术语表规范化为去重、限量且版本可信的安全结构。
 * @param value 设置中保存的未知术语表。
 * @returns 可直接注入文档翻译管线的术语表。
 * @author zhenghq
 */
export function normalizeDocumentGlossary(value: unknown): DocumentGlossary {
  const candidate = value && typeof value === 'object'
    ? value as { entries?: unknown }
    : undefined
  const rawEntries = Array.isArray(candidate?.entries) ? candidate.entries : []
  const seen = new Set<string>()
  const entries: DocumentGlossaryEntry[] = []
  for (const rawEntry of rawEntries) {
    if (entries.length >= DOCUMENT_GLOSSARY_MAX_ENTRIES) break
    if (!rawEntry || typeof rawEntry !== 'object') continue
    const raw = rawEntry as Partial<DocumentGlossaryEntry>
    const source = normalizeGlossaryField(raw.source, DOCUMENT_GLOSSARY_TERM_MAX_LENGTH)
    const target = normalizeGlossaryField(raw.target, DOCUMENT_GLOSSARY_TERM_MAX_LENGTH)
    if (!source || !target) continue
    const sourceLang = normalizeGlossaryField(
      raw.sourceLang,
      DOCUMENT_GLOSSARY_LANGUAGE_MAX_LENGTH
    ).toUpperCase()
    const targetLang = normalizeGlossaryField(
      raw.targetLang,
      DOCUMENT_GLOSSARY_LANGUAGE_MAX_LENGTH
    ).toUpperCase()
    const entry: DocumentGlossaryEntry = {
      source,
      target,
      ...(sourceLang ? { sourceLang } : {}),
      ...(targetLang ? { targetLang } : {})
    }
    const identity = JSON.stringify(entry)
    if (seen.has(identity)) continue
    seen.add(identity)
    entries.push(entry)
  }
  return {
    version: documentGlossaryVersion(entries),
    entries
  }
}

export const DEFAULT_SETTINGS: Settings = {
  schemaVersion: SETTINGS_SCHEMA_VERSION,
  uiLocale: 'auto',
  themePreset: 'sky',
  themeMode: 'system',
  targetLang: 'auto',
  sourceLang: 'auto',
  hotkey: 'Alt+T',
  manualTranslationHotkey: 'Alt+M',
  webReaderHotkey: 'Alt+P',
  documentTranslationHotkey: 'Alt+D',
  realtimeSubtitleAudioSource: 'system',
  realtimeSubtitleRecognitionLang: 'auto',
  realtimeSubtitleAsrProvider: 'deepgram',
  realtimeSubtitleDeepgramApiKeyConfigured: false,
  realtimeSubtitleWhisperBaseUrl: DEFAULT_WHISPER_BASE_URL,
  realtimeSubtitleWhisperModel: DEFAULT_WHISPER_MODEL,
  realtimeSubtitleWhisperApiKeyConfigured: false,
  realtimeSubtitleWebSocketUrl: DEFAULT_WEBSOCKET_ASR_URL,
  realtimeSubtitleDashScopeUrl: DEFAULT_DASHSCOPE_ASR_URL,
  realtimeSubtitleDashScopeModel: DEFAULT_DASHSCOPE_ASR_MODEL,
  realtimeSubtitleDashScopeApiKeyConfigured: false,
  realtimeSubtitleOpenAIRealtimeUrl: DEFAULT_OPENAI_REALTIME_URL,
  realtimeSubtitleOpenAIRealtimeModel: DEFAULT_OPENAI_REALTIME_MODEL,
  realtimeSubtitleOpenAIRealtimeApiKeyConfigured: false,
  realtimeSubtitleGeminiUrl: DEFAULT_GEMINI_LIVE_URL,
  realtimeSubtitleGeminiModel: DEFAULT_GEMINI_LIVE_MODEL,
  realtimeSubtitleGeminiApiKeyConfigured: false,
  realtimeSubtitleDisplayMode: 'bilingual',
  realtimeSubtitleFontSize: 20,
  realtimeSubtitleHideAfterMs: 8000,
  realtimeSubtitleTextColor: '#ffffff',
  realtimeSubtitleClickThrough: true,
  realtimeSubtitleHotkey: 'Alt+L',
  documentTranslationEnabled: true,
  documentTranslationMaxFileBytes: 100 * 1024 * 1024,
  documentTranslationMaxPages: 500,
  documentTranslationMaxOcrImages: 200,
  documentTranslationCacheMaxBytes: 1024 * 1024 * 1024,
  documentTranslationCacheMaxAgeDays: 30,
  documentGlossary: normalizeDocumentGlossary(undefined),
  autoHideMs: 0,
  deepLxUrl: '',
  triggerMode: 'button',
  doubleClickSelectionButtonEnabled: true,
  tripleSpaceTranslationEnabled: true,
  showDockIcon: false,
  autoLaunch: false,
  proxyMode: 'system',
  proxyRules: '',
  proxyBypassRules: '<local>;localhost;127.0.0.1',
  dingTalkEnabled: false,
  dingTalkCorpId: '',
  dingTalkClientId: '',
  dingTalkSecretConfigured: false,
  microsoftEnabled: true,
  biliIndexTranslateEnabled: true,
  biliIndexTranslateModel: 'index-mt-9b',
  aiEnabled: false,
  aiProtocol: 'ollama',
  aiBaseUrl: DEFAULT_AI_BASE_URL,
  aiModel: '',
  aiTranslationModels: [],
  translationChannelOrder: [],
  aiStreamEnabled: true,
  aiApiKeyConfigured: false,
  preferredTranslationProvider: 'auto',
  speechProvider: 'system',
  ocrEnginePreference: 'system',
  ocrHotkey: 'Alt+O',
  ocrQuickHotkey: 'Alt+S',
  shortcutGuideSeen: false,
  ocrLang: 'auto',
  ocrScale: 1,
  ocrTesseractEnabled: false,
  webTranslationEnabled: true,
  webTranslationScope: 'all',
  webTranslationMaxBlocks: 1000,
  webTranslationMaxChars: 500000,
  webTranslationConcurrency: 3,
  webTranslationDefaultMode: 'target',
  webTranslationImageOcrEnabled: true,
  webTranslationImageOcrMaxImages: 30,
  webTranslationImageOcrMinSize: 64,
  webTranslationImageOcrOverlay: 'below'
}

/** 判断主题预设是否为当前版本支持的值。
 * @param value 待校验的主题预设。
 * @returns 是否为合法主题预设。
 * @author zhenghq
 */
function isThemePreset(value: unknown): value is Settings['themePreset'] {
  return value === 'sakura' || value === 'emerald' || value === 'sky' || value === 'navy' || value === 'platinum-black'
}

/** 判断主题模式是否为当前版本支持的值。
 * @param value 待校验的主题模式。
 * @returns 是否为合法主题模式。
 * @author zhenghq
 */
function isThemeMode(value: unknown): value is Settings['themeMode'] {
  return value === 'system' || value === 'light' || value === 'dark'
}

type LegacySettings = Partial<Settings> & {
  /** 第二版及更早版本使用的自动触发开关。 */
  autoTrigger?: boolean
}

/** 规范化 AI 模型列表并按模型名去重。 @param value 未知模型列表。 @returns 可安全持久化的模型列表。 @author zhenghq */
export function normalizeAiTranslationModels(value: unknown): Settings['aiTranslationModels'] {
  if (!Array.isArray(value)) return []
  const seenModels = new Set<string>()
  const seenIds = new Set<string>()
  return value.flatMap((entry) => {
    if (!entry || typeof entry !== 'object') return []
    const item = entry as Record<string, unknown>
    const model = typeof item.model === 'string' ? item.model.trim() : ''
    const id = typeof item.id === 'string' ? item.id.trim() : ''
    const name = typeof item.name === 'string' ? item.name.trim() : ''
    if (!id || !model || seenModels.has(model.toLocaleLowerCase()) || seenIds.has(id)) return []
    seenModels.add(model.toLocaleLowerCase())
    seenIds.add(id)
    return [{ id, name: name || model, model }]
  })
}

/**
 * 判断触发方式是否为当前版本支持的值。
 * @param value 待校验的触发方式。
 * @returns 是否为合法触发方式。
 * @author zhenghq
 */
function isTriggerMode(value: unknown): value is TriggerMode {
  return value === 'auto' || value === 'button' || value === 'hotkey'
}

/**
 * 判断代理方式是否为当前版本支持的值。
 * @param value 待校验的代理方式。
 * @returns 是否为合法代理方式。
 * @author zhenghq
 */
function isProxyMode(value: unknown): value is ProxyMode {
  return value === 'system' || value === 'direct' || value === 'custom'
}

/**
 * 判断语音引擎是否为当前版本支持的值。
 * @param value 待校验的语音引擎。
 * @returns 是否为合法语音引擎。
 * @author zhenghq
 */
function isSpeechProvider(value: unknown): value is SpeechProvider {
  return value === 'system' || value === 'edge'
}

/**
 * 判断网页翻译范围是否合法。
 * @param value 待校验的值。
 * @returns 是否为合法网页翻译范围。
 * @author zhenghq
 */
function isWebTranslationScope(value: unknown): value is WebTranslationScope {
  return value === 'body' || value === 'all'
}

/**
 * 判断网页默认显示模式是否合法。
 * @param value 待校验的值。
 * @returns 是否为合法网页显示模式。
 * @author zhenghq
 */
function isWebTranslationMode(value: unknown): value is WebTranslationMode {
  return value === 'source' || value === 'target' || value === 'bilingual'
}

/**
 * 规范化网页翻译数值上限。
 * @param value 待规范化的值。
 * @param fallback 非有限数值的默认值。
 * @param maximum 允许的最大值。
 * @returns 处于一到最大值之间的整数。
 * @author zhenghq
 */
function normalizeWebLimit(value: unknown, fallback: number, maximum: number, minimum = 1): number {
  const numeric = Number(value)
  if (!Number.isFinite(numeric)) return fallback
  return Math.min(maximum, Math.max(minimum, Math.floor(numeric)))
}

/**
 * 规范化文档翻译整数限制；缺失、非数值或负数回退默认值，合法数值裁剪到安全范围。
 * @param value 待规范化的值。
 * @param fallback 缺失或非法时使用的默认值。
 * @param minimum 允许的最小值。
 * @param maximum 允许的最大值。
 * @returns 安全范围内的整数。
 * @author zhenghq
 */
function normalizeDocumentInteger(
  value: unknown,
  fallback: number,
  minimum: number,
  maximum: number
): number {
  if (value === undefined || value === null || value === '') return fallback
  const numeric = Number(value)
  if (!Number.isFinite(numeric) || numeric < 0) return fallback
  return Math.min(maximum, Math.max(minimum, Math.floor(numeric)))
}

/**
 * 规范化 AI Base URL：去除首尾空白和末尾斜杠。
 * @param baseUrl 原始 Base URL。
 * @returns 规范化后的 Base URL。
 * @author zhenghq
 */
function normalizeAiBaseUrl(baseUrl: string): string {
  return baseUrl.replace(/\/+$/u, "")
}

/**
 * 规范化可清空的全局快捷键设置。
 * @param value 磁盘中的原始值。
 * @param fallback 字段缺失时使用的默认快捷键。
 * @returns 去除首尾空白后的快捷键；显式空值保留为空，非法类型回退默认值。
 * @author zhenghq
 */
function normalizeShortcutSetting(value: unknown, fallback: string): string {
  if (value === undefined) return fallback
  if (typeof value !== 'string') return fallback
  return value.trim()
}

/**
 * 规范化实时字幕字号，限制在 12 到 40 像素之间。
 * @param value 原始字号。
 * @returns 规范化后的整数像素字号。
 * @author zhenghq
 */
function normalizeSubtitleFontSize(value: unknown): number {
  if (value === undefined || value === null || value === '') {
    return DEFAULT_SETTINGS.realtimeSubtitleFontSize
  }
  const numeric = Number(value)
  if (!Number.isFinite(numeric)) return DEFAULT_SETTINGS.realtimeSubtitleFontSize
  return Math.min(40, Math.max(12, Math.round(numeric)))
}

/**
 * 规范化实时字幕自动隐藏时长。
 * @param value 原始毫秒数。
 * @returns 0 到 120000 之间的整数毫秒数；缺失或非法值回退默认值。
 * @author zhenghq
 */
function normalizeSubtitleHideAfterMs(value: unknown): number {
  if (value === undefined || value === null || value === '') {
    return DEFAULT_SETTINGS.realtimeSubtitleHideAfterMs
  }
  const numeric = Number(value)
  if (!Number.isFinite(numeric) || numeric < 0) {
    return DEFAULT_SETTINGS.realtimeSubtitleHideAfterMs
  }
  return Math.min(120_000, Math.floor(numeric))
}

/**
 * 规范化字幕文字颜色，只接受六位十六进制颜色。
 * @param value 原始颜色值。
 * @returns 合法的小写颜色值或默认白色。
 * @author zhenghq
 */
function normalizeSubtitleTextColor(value: unknown): string {
  return typeof value === 'string' && /^#[0-9a-f]{6}$/iu.test(value)
    ? value.toLowerCase()
    : DEFAULT_SETTINGS.realtimeSubtitleTextColor
}

/**
 * 规范化 Whisper 兼容服务地址，只允许 HTTP 或 HTTPS。
 * @param value 原始地址。
 * @returns 去除尾部斜杠的合法地址或默认本地地址。
 * @author zhenghq
 */
function normalizeWhisperBaseUrl(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) return DEFAULT_WHISPER_BASE_URL
  try {
    const url = new URL(value.trim())
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return DEFAULT_WHISPER_BASE_URL
    return value.trim().replace(/\/+$/u, '')
  } catch {
    return DEFAULT_WHISPER_BASE_URL
  }
}

/**
 * 规范化 Whisper 模型名称。
 * @param value 原始模型名称。
 * @returns 去除首尾空白的模型名或默认值。
 * @author zhenghq
 */
function normalizeWhisperModel(value: unknown): string {
  return typeof value === 'string' && value.trim()
    ? value.trim()
    : DEFAULT_WHISPER_MODEL
}

/**
 * 规范化实时字幕 WebSocket 地址，限制协议、主机、长度与敏感 URL 部件。
 * @param value 原始地址。
 * @param fallback 地址非法时使用的安全默认值。
 * @returns 去除首尾空白的合法地址或默认值。
 * @author zhenghq
 */
function normalizeRealtimeWebSocketUrl(value: unknown, fallback: string): string {
  if (typeof value !== 'string') return fallback
  const trimmed = value.trim()
  if (!trimmed || trimmed.length > REALTIME_WEBSOCKET_URL_MAX_LENGTH) return fallback
  if (/[\u0000-\u001f\u007f]/u.test(trimmed)) return fallback
  try {
    const url = new URL(trimmed)
    if (url.protocol !== 'ws:' && url.protocol !== 'wss:') return fallback
    if (!url.hostname || !url.host) return fallback
    if (url.username || url.password || url.hash) return fallback
    if (url.protocol === 'ws:') {
      const loopbackHosts = new Set(['localhost', '127.0.0.1', '::1', '[::1]'])
      if (!loopbackHosts.has(url.hostname.toLowerCase())) return fallback
    }
    return trimmed
  } catch {
    return fallback
  }
}

/**
 * 规范化实时字幕模型名称，限制空值、控制字符与长度。
 * @param value 原始模型名称。
 * @param fallback 模型名非法时使用的默认值。
 * @returns 去除首尾空白的合法模型名或默认值。
 * @author zhenghq
 */
function normalizeRealtimeModel(value: unknown, fallback: string): string {
  if (typeof value !== 'string') return fallback
  const trimmed = value.trim()
  if (!trimmed || trimmed.length > REALTIME_MODEL_MAX_LENGTH) return fallback
  if (/[\u0000-\u001f\u007f]/u.test(trimmed)) return fallback
  return trimmed
}

/**
 * 规范化读取或待保存的设置，兼容旧版配置并同步 AI 首模型和通道顺序。
 * @param rawSettings 读取到的旧版设置或合并补丁后的设置。
 * @returns 当前版本的完整设置。
 * @author zhenghq
 */
export function normalizeSettings(rawSettings: LegacySettings = {}): Settings {
  const schemaVersion = Number(rawSettings.schemaVersion ?? 1)
  const merged = { ...DEFAULT_SETTINGS, ...rawSettings }
  // 仅在缺少模型列表时迁移旧模型；显式空列表不能回退到兼容字段。
  const legacyModel = rawSettings.aiTranslationModels === undefined ? String(rawSettings.aiModel || '').trim() : ''
  const models = legacyModel
    ? [{ id: `legacy-${legacyModel}`, name: legacyModel, model: legacyModel }]
    : normalizeAiTranslationModels(rawSettings.aiTranslationModels)
  const channelSettings = { ...merged, aiTranslationModels: models }
  let triggerMode: TriggerMode = isTriggerMode(rawSettings.triggerMode)
    ? rawSettings.triggerMode
    : rawSettings.autoTrigger
      ? 'auto'
      : 'button'

  // 第四版统一把第三版及更早配置迁移到按钮模式，后续版本升级保留用户选择。
  if (schemaVersion < 4) triggerMode = 'button'

  // 第十五版扩大网页翻译默认容量；仅迁移缺失字段和可确认的旧默认值，保留用户自定义限制。
  const webTranslationMaxBlocks = schemaVersion < 15 &&
    (rawSettings.webTranslationMaxBlocks === undefined || Number(rawSettings.webTranslationMaxBlocks) === 300)
    ? DEFAULT_SETTINGS.webTranslationMaxBlocks
    : normalizeWebLimit(merged.webTranslationMaxBlocks, DEFAULT_SETTINGS.webTranslationMaxBlocks, 5000)
  const webTranslationMaxChars = schemaVersion < 15 &&
    (rawSettings.webTranslationMaxChars === undefined || Number(rawSettings.webTranslationMaxChars) === 200000)
    ? DEFAULT_SETTINGS.webTranslationMaxChars
    : normalizeWebLimit(merged.webTranslationMaxChars, DEFAULT_SETTINGS.webTranslationMaxChars, 2000000)
  const webTranslationConcurrency = Number.isFinite(Number(merged.webTranslationConcurrency))
    ? Math.min(8, Math.max(1, Math.floor(Number(merged.webTranslationConcurrency))))
    : DEFAULT_SETTINGS.webTranslationConcurrency

  return {
    schemaVersion: SETTINGS_SCHEMA_VERSION,
    // 第二十版新增界面语言设置；缺失或非法值统一回退到跟随系统。
    uiLocale: normalizeUiLocale(rawSettings.uiLocale),
    themePreset: isThemePreset(rawSettings.themePreset) ? rawSettings.themePreset : DEFAULT_SETTINGS.themePreset,
    themeMode: isThemeMode(rawSettings.themeMode) ? rawSettings.themeMode : DEFAULT_SETTINGS.themeMode,
    targetLang: schemaVersion < 2 ? 'auto' : String(merged.targetLang || 'auto'),
    sourceLang: String(merged.sourceLang || 'auto'),
    hotkey: String(merged.hotkey || ''),
    // 新增两个独立全局快捷键：缺失时补默认值，显式清空必须原样保留。
    manualTranslationHotkey: normalizeShortcutSetting(
      rawSettings.manualTranslationHotkey,
      DEFAULT_SETTINGS.manualTranslationHotkey
    ),
    webReaderHotkey: normalizeShortcutSetting(
      rawSettings.webReaderHotkey,
      DEFAULT_SETTINGS.webReaderHotkey
    ),
    documentTranslationHotkey: normalizeShortcutSetting(
      rawSettings.documentTranslationHotkey,
      DEFAULT_SETTINGS.documentTranslationHotkey
    ),
    // 第二十五版新增实时字幕设置；非法值回退默认，显式关闭与清空快捷键必须保留。
    realtimeSubtitleAudioSource: isAudioSource(rawSettings.realtimeSubtitleAudioSource)
      ? rawSettings.realtimeSubtitleAudioSource
      : DEFAULT_SETTINGS.realtimeSubtitleAudioSource,
    realtimeSubtitleRecognitionLang: normalizeShortcutSetting(
      rawSettings.realtimeSubtitleRecognitionLang,
      DEFAULT_SETTINGS.realtimeSubtitleRecognitionLang
    ) || DEFAULT_SETTINGS.realtimeSubtitleRecognitionLang,
    // 未知 provider 回退到 Deepgram，避免把内部扩展值泄露给界面。
    realtimeSubtitleAsrProvider: isRealtimeSubtitleAsrProvider(rawSettings.realtimeSubtitleAsrProvider)
      ? rawSettings.realtimeSubtitleAsrProvider
      : DEFAULT_SETTINGS.realtimeSubtitleAsrProvider,
    realtimeSubtitleDeepgramApiKeyConfigured:
      rawSettings.realtimeSubtitleDeepgramApiKeyConfigured === true,
    realtimeSubtitleWhisperBaseUrl: normalizeWhisperBaseUrl(rawSettings.realtimeSubtitleWhisperBaseUrl),
    realtimeSubtitleWhisperModel: normalizeWhisperModel(rawSettings.realtimeSubtitleWhisperModel),
    realtimeSubtitleWhisperApiKeyConfigured:
      rawSettings.realtimeSubtitleWhisperApiKeyConfigured === true,
    // 第二十八版新增 WebSocket ASR 地址；只接受安全 ws/wss，非法值回退本地默认地址。
    realtimeSubtitleWebSocketUrl: normalizeRealtimeWebSocketUrl(
      rawSettings.realtimeSubtitleWebSocketUrl,
      DEFAULT_WEBSOCKET_ASR_URL
    ),
    // 第二十九版新增 DashScope 与 OpenAI Realtime 的独立 ASR 配置。
    realtimeSubtitleDashScopeUrl: normalizeRealtimeWebSocketUrl(
      rawSettings.realtimeSubtitleDashScopeUrl,
      DEFAULT_DASHSCOPE_ASR_URL
    ),
    realtimeSubtitleDashScopeModel: normalizeRealtimeModel(
      rawSettings.realtimeSubtitleDashScopeModel,
      DEFAULT_DASHSCOPE_ASR_MODEL
    ),
    realtimeSubtitleDashScopeApiKeyConfigured:
      rawSettings.realtimeSubtitleDashScopeApiKeyConfigured === true,
    realtimeSubtitleOpenAIRealtimeUrl: normalizeRealtimeWebSocketUrl(
      rawSettings.realtimeSubtitleOpenAIRealtimeUrl,
      DEFAULT_OPENAI_REALTIME_URL
    ),
    realtimeSubtitleOpenAIRealtimeModel: normalizeRealtimeModel(
      rawSettings.realtimeSubtitleOpenAIRealtimeModel,
      DEFAULT_OPENAI_REALTIME_MODEL
    ),
    realtimeSubtitleOpenAIRealtimeApiKeyConfigured:
      rawSettings.realtimeSubtitleOpenAIRealtimeApiKeyConfigured === true,
    // Gemini 同会话翻译与 OpenAI Realtime 使用相同的安全地址、模型校验规则。
    realtimeSubtitleGeminiUrl: normalizeRealtimeWebSocketUrl(
      rawSettings.realtimeSubtitleGeminiUrl,
      DEFAULT_GEMINI_LIVE_URL
    ),
    realtimeSubtitleGeminiModel: normalizeRealtimeModel(
      rawSettings.realtimeSubtitleGeminiModel,
      DEFAULT_GEMINI_LIVE_MODEL
    ),
    realtimeSubtitleGeminiApiKeyConfigured:
      rawSettings.realtimeSubtitleGeminiApiKeyConfigured === true,
    realtimeSubtitleDisplayMode: isDisplayMode(rawSettings.realtimeSubtitleDisplayMode)
      ? rawSettings.realtimeSubtitleDisplayMode
      : DEFAULT_SETTINGS.realtimeSubtitleDisplayMode,
    realtimeSubtitleFontSize: normalizeSubtitleFontSize(rawSettings.realtimeSubtitleFontSize),
    realtimeSubtitleHideAfterMs: normalizeSubtitleHideAfterMs(
      rawSettings.realtimeSubtitleHideAfterMs
    ),
    realtimeSubtitleTextColor: normalizeSubtitleTextColor(rawSettings.realtimeSubtitleTextColor),
    realtimeSubtitleClickThrough: rawSettings.realtimeSubtitleClickThrough !== false,
    realtimeSubtitleHotkey: normalizeShortcutSetting(
      rawSettings.realtimeSubtitleHotkey,
      DEFAULT_SETTINGS.realtimeSubtitleHotkey
    ),
    // 第二十一版新增文档翻译设置；缺失时启用，显式关闭必须保留。
    documentTranslationEnabled: rawSettings.documentTranslationEnabled !== false,
    documentTranslationMaxFileBytes: normalizeDocumentInteger(
      rawSettings.documentTranslationMaxFileBytes,
      DEFAULT_SETTINGS.documentTranslationMaxFileBytes,
      DOCUMENT_SETTINGS_LIMITS.fileBytesMin,
      DOCUMENT_SETTINGS_LIMITS.fileBytesMax
    ),
    documentTranslationMaxPages: normalizeDocumentInteger(
      rawSettings.documentTranslationMaxPages,
      DEFAULT_SETTINGS.documentTranslationMaxPages,
      1,
      DOCUMENT_SETTINGS_LIMITS.pagesMax
    ),
    documentTranslationMaxOcrImages: normalizeDocumentInteger(
      rawSettings.documentTranslationMaxOcrImages,
      DEFAULT_SETTINGS.documentTranslationMaxOcrImages,
      1,
      DOCUMENT_SETTINGS_LIMITS.ocrImagesMax
    ),
    documentTranslationCacheMaxBytes: normalizeDocumentInteger(
      rawSettings.documentTranslationCacheMaxBytes,
      DEFAULT_SETTINGS.documentTranslationCacheMaxBytes,
      DOCUMENT_SETTINGS_LIMITS.cacheBytesMin,
      DOCUMENT_SETTINGS_LIMITS.cacheBytesMax
    ),
    documentTranslationCacheMaxAgeDays: normalizeDocumentInteger(
      rawSettings.documentTranslationCacheMaxAgeDays,
      DEFAULT_SETTINGS.documentTranslationCacheMaxAgeDays,
      1,
      DOCUMENT_SETTINGS_LIMITS.cacheAgeDaysMax
    ),
    // 第三十版新增文档术语表；版本由规范化内容重新计算，禁止沿用可伪造的旧版本。
    documentGlossary: normalizeDocumentGlossary(rawSettings.documentGlossary),
    autoHideMs: schemaVersion < 2 ? 0 : Math.max(0, Number(merged.autoHideMs) || 0),
    deepLxUrl: String(merged.deepLxUrl || '').trim(),
    triggerMode,
    doubleClickSelectionButtonEnabled: merged.doubleClickSelectionButtonEnabled !== false,
    tripleSpaceTranslationEnabled: merged.tripleSpaceTranslationEnabled !== false,
    showDockIcon: rawSettings.showDockIcon === true,
    autoLaunch: rawSettings.autoLaunch === true,
    proxyMode: isProxyMode(rawSettings.proxyMode) ? rawSettings.proxyMode : 'system',
    proxyRules: String(merged.proxyRules || '').trim(),
    proxyBypassRules: String(merged.proxyBypassRules || '').trim(),
    dingTalkEnabled: rawSettings.dingTalkEnabled === true,
    dingTalkCorpId: String(merged.dingTalkCorpId || '').trim(),
    dingTalkClientId: String(merged.dingTalkClientId || '').trim(),
    dingTalkSecretConfigured: rawSettings.dingTalkSecretConfigured === true,
    // 微软通道默认启用；明确布尔值保留用户选择，缺失或非法值回退默认启用。
    microsoftEnabled: typeof rawSettings.microsoftEnabled === 'boolean'
      ? rawSettings.microsoftEnabled
      : DEFAULT_SETTINGS.microsoftEnabled,
    // 第二十四版默认内置 Bilibili Index-Translate；仅显式关闭才停用，未知模型回退到 9B。
    biliIndexTranslateEnabled: rawSettings.biliIndexTranslateEnabled !== false,
    biliIndexTranslateModel: isBilibiliIndexModel(rawSettings.biliIndexTranslateModel)
      ? rawSettings.biliIndexTranslateModel
      : DEFAULT_SETTINGS.biliIndexTranslateModel,
    preferredTranslationProvider: rawSettings.preferredTranslationProvider === 'ai' && models.length
      ? `ai:${models[0].id}`
      : isTranslationProviderPreference(
      rawSettings.preferredTranslationProvider,
      channelSettings
    )
      ? rawSettings.preferredTranslationProvider
      : 'auto',
    aiEnabled: rawSettings.aiEnabled === true,
    aiProtocol: isAiProtocol(rawSettings.aiProtocol) ? rawSettings.aiProtocol : 'ollama',
    aiBaseUrl: normalizeAiBaseUrl(rawSettings.aiBaseUrl === undefined ? DEFAULT_AI_BASE_URL : String(merged.aiBaseUrl || "").trim()),
    aiModel: models[0]?.model ?? '',
    aiTranslationModels: models,
    translationChannelOrder: normalizeTranslationChannelOrder(rawSettings.translationChannelOrder, channelSettings),
    // 流式输出默认开启；仅显式关闭才切换为一次性返回完整译文。
    aiStreamEnabled: rawSettings.aiStreamEnabled !== false,
    aiApiKeyConfigured: rawSettings.aiApiKeyConfigured === true,
    speechProvider: isSpeechProvider(rawSettings.speechProvider)
      ? rawSettings.speechProvider
      : 'system',
    ocrEnginePreference: isOcrEnginePreference(merged.ocrEnginePreference)
      ? merged.ocrEnginePreference
      : 'system',
    ocrHotkey: String(merged.ocrHotkey || '').trim(),
    // 第二十二版新增快捷 OCR 快捷键；缺失时补默认值，显式清空必须原样保留。
    ocrQuickHotkey: normalizeShortcutSetting(
      rawSettings.ocrQuickHotkey,
      DEFAULT_SETTINGS.ocrQuickHotkey
    ),
    // 第二十三版新增首次快捷动作引导状态；旧配置迁移后必须再次展示引导。
    shortcutGuideSeen: schemaVersion >= 23 && rawSettings.shortcutGuideSeen === true,
    ocrLang: String(merged.ocrLang || 'auto').trim(),
    ocrScale: normalizeOcrScale(merged.ocrScale),
    ocrTesseractEnabled: merged.ocrTesseractEnabled === true,
    webTranslationEnabled: merged.webTranslationEnabled !== false,
    // 第十四版将网页翻译默认范围扩展为全部可见文本，修复导航、按钮和标签遗漏。
    webTranslationScope: schemaVersion < 14
      ? 'all'
      : isWebTranslationScope(merged.webTranslationScope) ? merged.webTranslationScope : 'all',
    webTranslationMaxBlocks,
    webTranslationMaxChars,
    webTranslationConcurrency,
    // 第十八版把“对照”作为合法模式；更早版本的 bilingual 来自已废弃的侧栏双语语义，迁移为 target。
    webTranslationDefaultMode: schemaVersion < 18 && merged.webTranslationDefaultMode === 'bilingual'
      ? 'target'
      : isWebTranslationMode(merged.webTranslationDefaultMode) ? merged.webTranslationDefaultMode : 'target',
    // 第十九版新增图片 OCR；仅缺失时使用默认值，用户显式关闭必须保留。
    webTranslationImageOcrEnabled: merged.webTranslationImageOcrEnabled !== false,
    webTranslationImageOcrMaxImages: normalizeWebLimit(
      merged.webTranslationImageOcrMaxImages,
      DEFAULT_SETTINGS.webTranslationImageOcrMaxImages,
      200
    ),
    webTranslationImageOcrMinSize: normalizeWebLimit(
      merged.webTranslationImageOcrMinSize,
      DEFAULT_SETTINGS.webTranslationImageOcrMinSize,
      1024,
      16
    ),
    webTranslationImageOcrOverlay: isWebImageOverlayPlacement(merged.webTranslationImageOcrOverlay)
      ? merged.webTranslationImageOcrOverlay
      : 'below'
  }
}
