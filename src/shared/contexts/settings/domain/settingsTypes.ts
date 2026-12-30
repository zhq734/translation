/**
 * 设置、快捷键与各翻译服务配置相关共享类型。
 * @author zhenghq
 */

import type { UiLocale } from '../../../i18n/locale.ts'
import type { DocumentGlossary } from '../../document/domain/documentTranslation.ts'
import type {
  WebImageOverlayPlacement,
  WebTranslationMode,
  WebTranslationScope
} from '../../webReader/domain/webPageTranslation.ts'
import type {
  RealtimeSubtitleAsrProvider,
  RealtimeSubtitleAudioSource,
  RealtimeSubtitleDisplayMode
} from '../../subtitle/domain/subtitleSession.ts'
import type { OcrEnginePreference } from '../../ocr/domain/ocrTypes.ts'
import type {
  AiProtocol,
  AiTranslationModel,
  ProxyMode,
  SpeechProvider,
  ThemeMode,
  ThemePreset,
  TranslationProviderPreference,
  TriggerMode
} from '../../translation/domain/translationTypes.ts'

export interface Settings {
  /** 设置结构版本，用于自动升级旧配置。 */
  schemaVersion: number
  /** 界面语言偏好，auto 表示跟随系统语言。 */
  uiLocale: UiLocale
  /** 应用彩色主题预设。 */
  themePreset: ThemePreset
  /** 应用主题明暗模式。 */
  themeMode: ThemeMode
  targetLang: string
  sourceLang: string
  hotkey: string
  /** 全局手动翻译快捷键，空字符串表示不注册。 */
  manualTranslationHotkey: string
  /** 全局网页阅读器快捷键，空字符串表示不注册。 */
  webReaderHotkey: string
  /** 全局文档翻译快捷键，空字符串表示不注册。 */
  documentTranslationHotkey: string
  /** 实时字幕采集的音频来源。 */
  realtimeSubtitleAudioSource: RealtimeSubtitleAudioSource
  /** 实时字幕语音识别语言；auto 表示跟随系统。 */
  realtimeSubtitleRecognitionLang: string
  /** 实时字幕 ASR 提供商。 */
  realtimeSubtitleAsrProvider: RealtimeSubtitleAsrProvider
  /** 是否已安全保存 Deepgram API Key。 */
  realtimeSubtitleDeepgramApiKeyConfigured: boolean
  /** Whisper 兼容 OpenAI 转写接口的 Base URL。 */
  realtimeSubtitleWhisperBaseUrl: string
  /** Whisper 转写模型名称。 */
  realtimeSubtitleWhisperModel: string
  /** 是否已安全保存 Whisper API Key；本地无鉴权服务可保持未配置。 */
  realtimeSubtitleWhisperApiKeyConfigured: boolean
  /** WebSocket ASR 服务地址，用于本机 faster-whisper-stream 等流式服务。 */
  realtimeSubtitleWebSocketUrl: string
  /** DashScope 实时语音识别 WebSocket 地址。 */
  realtimeSubtitleDashScopeUrl: string
  /** DashScope 实时语音识别模型。 */
  realtimeSubtitleDashScopeModel: string
  /** 是否已安全保存 DashScope API Key。 */
  realtimeSubtitleDashScopeApiKeyConfigured: boolean
  /** OpenAI Realtime 转写 WebSocket 地址。 */
  realtimeSubtitleOpenAIRealtimeUrl: string
  /** OpenAI Realtime 转写模型。 */
  realtimeSubtitleOpenAIRealtimeModel: string
  /** 是否已安全保存 OpenAI Realtime API Key。 */
  realtimeSubtitleOpenAIRealtimeApiKeyConfigured: boolean
  /** Gemini Live WebSocket 地址；原生翻译渠道使用。 */
  realtimeSubtitleGeminiUrl: string
  /** Gemini Live 模型名称；原生翻译渠道使用。 */
  realtimeSubtitleGeminiModel: string
  /** 是否已安全保存 Gemini API Key。 */
  realtimeSubtitleGeminiApiKeyConfigured: boolean
  /** 实时字幕悬浮窗显示模式。 */
  realtimeSubtitleDisplayMode: RealtimeSubtitleDisplayMode
  /** 实时字幕字号（像素）。 */
  realtimeSubtitleFontSize: number
  /** 无新识别文本时自动隐藏字幕的时长；0 表示不自动隐藏。 */
  realtimeSubtitleHideAfterMs: number
  /** 实时字幕文字颜色。 */
  realtimeSubtitleTextColor: string
  /** 实时字幕窗口是否默认点击穿透。 */
  realtimeSubtitleClickThrough: boolean
  /** 开始或停止实时字幕的全局快捷键，空字符串表示不注册。 */
  realtimeSubtitleHotkey: string
  /** 是否启用文档翻译入口与任务执行。 */
  documentTranslationEnabled: boolean
  /** 单个文档允许的最大字节数。 */
  documentTranslationMaxFileBytes: number
  /** 单个文档允许解析的最大页数。 */
  documentTranslationMaxPages: number
  /** 单个文档最多进入 OCR 的不同图片数量。 */
  documentTranslationMaxOcrImages: number
  /** 文档翻译持久化缓存允许占用的最大字节数。 */
  documentTranslationCacheMaxBytes: number
  /** 文档翻译缓存保留天数。 */
  documentTranslationCacheMaxAgeDays: number
  /** 用户维护的文档翻译术语表；版本随规范化内容确定性变化。 */
  documentGlossary: DocumentGlossary
  autoHideMs: number
  /** 自建 DeepLX 端点列表，支持使用中英文逗号分隔。 */
  deepLxUrl: string
  /** 划词后的触发方式。 */
  triggerMode: TriggerMode
  /** 双击选词后是否显示“译”按钮。 */
  doubleClickSelectionButtonEnabled: boolean
  /** 是否启用三击空格翻译。 */
  tripleSpaceTranslationEnabled: boolean
  /** 是否在 macOS Dock 栏显示应用图标。 */
  showDockIcon: boolean
  /** 是否随系统开机自动启动应用。 */
  autoLaunch: boolean
  /** 翻译网络代理模式。 */
  proxyMode: ProxyMode
  /** Electron 自定义代理规则，例如 http://127.0.0.1:7890。 */
  proxyRules: string
  /** 不经过代理的地址规则，例如 <local>;localhost。 */
  proxyBypassRules: string
  /** 是否启用钉钉翻译通道。 */
  dingTalkEnabled: boolean
  /** 钉钉企业内部应用 CorpId。 */
  dingTalkCorpId: string
  /** 钉钉企业内部应用 ClientId。 */
  dingTalkClientId: string
  /** 是否已经安全保存 ClientSecret。 */
  dingTalkSecretConfigured: boolean
  /** 是否启用免订阅的微软 Bing 在线翻译通道。 */
  microsoftEnabled: boolean
  /** 是否启用默认内置的 Bilibili Index-Translate 通道。 */
  biliIndexTranslateEnabled: boolean
  /** Bilibili Index-Translate 使用的公开模型。 */
  biliIndexTranslateModel: 'index-mt-2b' | 'index-mt-9b' | 'index-mt-35b'
  /** 是否启用 AI 翻译通道。 */
  aiEnabled: boolean
  /** AI 翻译协议类型。 */
  aiProtocol: AiProtocol
  /** AI 服务 Base URL。 */
  aiBaseUrl: string
  /** AI 模型名称，允许手动输入。 */
  aiModel: string
  /** AI 模型实例列表；空数组表示明确删除全部模型。 */
  aiTranslationModels: AiTranslationModel[]
  /** 划词翻译通道的用户排序。 */
  translationChannelOrder: string[]
  /** AI 翻译是否使用流式输出；关闭时一次性返回完整译文。 */
  aiStreamEnabled: boolean
  /** 是否已安全保存 AI API Key。 */
  aiApiKeyConfigured: boolean
  /** 用户在弹窗底部选择的首选翻译 API。 */
  preferredTranslationProvider: TranslationProviderPreference
  /** 译文朗读使用的语音引擎，默认使用系统内置语音。 */
  speechProvider: SpeechProvider
  /** OCR 引擎偏好，auto 表示按平台自动调度。 */
  ocrEnginePreference: OcrEnginePreference
  /** 截图翻译快捷键。 */
  ocrHotkey: string
  /** 快捷 OCR 翻译快捷键：框选松开后自动识别并翻译。 */
  ocrQuickHotkey: string
  /** 是否已查看首次快捷动作引导。 */
  shortcutGuideSeen: boolean
  /** OCR 语言，auto 表示自动。 */
  ocrLang: string
  /** OCR 前图像放大倍率（1~3）。 */
  ocrScale: number
  /** 是否启用 Tesseract 兜底层。 */
  ocrTesseractEnabled: boolean
  /** 是否启用内置网页全文翻译。 */
  webTranslationEnabled: boolean
  /** 网页翻译范围。 */
  webTranslationScope: WebTranslationScope
  /** 网页翻译最大块数。 */
  webTranslationMaxBlocks: number
  /** 网页翻译最大总字符数。 */
  webTranslationMaxChars: number
  /** 网页翻译并发请求数，范围 1 到 8。 */
  webTranslationConcurrency: number
  /** 网页默认显示模式。 */
  webTranslationDefaultMode: WebTranslationMode
  /** 是否启用网页图片 OCR 翻译。 */
  webTranslationImageOcrEnabled: boolean
  /** 单页最多处理的图片数量。 */
  webTranslationImageOcrMaxImages: number
  /** 参与 OCR 的图片最小边长（像素）。 */
  webTranslationImageOcrMinSize: number
  /** 图片译文渲染位置：below 表示图片下方，overlay 表示覆盖在图片上。 */
  webTranslationImageOcrOverlay: WebImageOverlayPlacement
}

/** 可注册的全局快捷键字段标识。 */
export type GlobalShortcutId = 'hotkey' | 'ocrHotkey' | 'ocrQuickHotkey' | 'manualTranslationHotkey' | 'webReaderHotkey' | 'documentTranslationHotkey' | 'realtimeSubtitleHotkey'

/** 单个全局快捷键的注册状态。 */
export type GlobalShortcutRegistrationStatus = 'registered' | 'occupied' | 'invalid' | 'skipped' | 'failed'

/** 单个全局快捷键的注册结果。 */
export interface GlobalShortcutRegistrationState {
  /** 快捷键字段标识。 */
  id: GlobalShortcutId
  /** 本次尝试注册的快捷键。 */
  accelerator: string
  /** 注册结果状态。 */
  status: GlobalShortcutRegistrationStatus
  /** 面向设置页的失败原因；成功和空值通常为空。 */
  message?: string
}

export interface DingTalkConfigPatch {
  /** 是否启用钉钉翻译。 */
  enabled?: boolean
  /** 钉钉 CorpId。 */
  corpId?: string
  /** 钉钉 ClientId。 */
  clientId?: string
  /** 新 ClientSecret；空字符串表示保留原值。 */
  clientSecret?: string
}

/** Deepgram ASR 配置补丁，用于通过专用 IPC 保存可选新 API Key。 */
export interface DeepgramConfigPatch {
  /** 新 Deepgram API Key；空字符串表示保留旧值。 */
  apiKey?: string
}

/** Whisper ASR 配置补丁，用于保存本地或云端 OpenAI 兼容转写服务配置。 */
export interface WhisperConfigPatch {
  /** OpenAI 兼容服务 Base URL。 */
  baseUrl?: string
  /** 转写模型名称。 */
  model?: string
  /** 新 API Key；空字符串表示保留旧值。 */
  apiKey?: string
}

/** DashScope 实时 ASR 配置补丁；空 API Key 表示保留旧值。 */
export interface DashScopeConfigPatch {
  /** DashScope WebSocket 地址。 */
  url?: string
  /** 实时识别模型名称。 */
  model?: string
  /** 新 DashScope API Key；空字符串表示保留旧值。 */
  apiKey?: string
}

/** OpenAI Realtime 转写配置补丁；空 API Key 表示保留旧值。 */
export interface OpenAIRealtimeConfigPatch {
  /** OpenAI Realtime WebSocket 地址。 */
  url?: string
  /** 实时转写模型名称。 */
  model?: string
  /** 新 OpenAI API Key；空字符串表示保留旧值。 */
  apiKey?: string
}

/** Gemini Live 原生翻译配置补丁；空 API Key 表示保留旧值。 */
export interface GeminiLiveConfigPatch {
  /** Gemini Live WebSocket 地址。 */
  url?: string
  /** Gemini Live 模型名称。 */
  model?: string
  /** 新 Gemini API Key；空字符串表示保留旧值。 */
  apiKey?: string
}

/** AI 配置补丁，用于通过专用 IPC 保存公共字段及可选新 API Key。 */
export interface AiConfigPatch {
  /** 是否启用 AI 翻译通道。 */
  enabled?: boolean
  /** AI 翻译协议类型。 */
  protocol?: AiProtocol
  /** AI 服务 Base URL。 */
  baseUrl?: string
  /** AI 模型名称。 */
  model?: string
  /** 多模型配置；空数组表示删除全部模型。 */
  models?: AiTranslationModel[]
  /** 是否使用流式输出。 */
  stream?: boolean
  /** 新 API Key；空字符串表示保留旧值。 */
  apiKey?: string
}

export type DingTalkCheckCode =
  | 'available'
  | 'incomplete'
  | 'storage-unavailable'
  | 'authentication'
  | 'permission'
  | 'rate-limit'
  | 'parameter'
  | 'network'
  | 'service'

export interface DingTalkCheckStatus {
  /** 检测是否通过。 */
  ok: boolean
  /** 脱敏后的状态分类。 */
  code: DingTalkCheckCode
  /** 面向用户的提示。 */
  message: string
}

export type MicrosoftCheckCode = DingTalkCheckCode

export interface MicrosoftCheckStatus {
  /** 检测是否通过。 */
  ok: boolean
  /** 脱敏后的状态分类。 */
  code: MicrosoftCheckCode
  /** 面向用户的提示。 */
  message: string
}

/** Bilibili Index-Translate 可用性检测状态，复用脱敏分类。 */
export type BilibiliIndexCheckStatus = DingTalkCheckStatus

export interface DeepLxStatus {
  url: string
  online: boolean
  message?: string
}

/** 自建 DeepLX 多地址配置补丁。 */
export interface DeepLxConfigPatch {
  /** 中英文逗号分隔的 DeepLX 服务地址。 */
  url?: string
}

/**
 * 主进程结构化日志条目，用于设置窗口日志查看界面展示。
 * @author zhenghq
 */
export interface LogEntry {
  /** 日志产生时间（ISO 字符串）。 */
  ts: string
  /** 日志级别，对应 console 方法名。 */
  level: 'log' | 'info' | 'warn' | 'error'
  /** 日志来源模块标签。 */
  scope: string
  /** 序列化后的日志内容（已截断）。 */
  message: string
}

/** 取词诊断摘要，供设置页展示。 */
export interface CaptureDiagnosticsSummary {
  /** 按日期索引的聚合桶。 */
  days: Record<string, {
    /** 当日总取词次数。 */
    total: number
    /** 按入口分组的计数。 */
    byEntry: Record<string, number>
    /** 按命中级别分组的计数。 */
    byLevel: Record<string, number>
    /** 按失败原因分组的计数。 */
    byReason: Record<string, number>
    /** 失败前台应用 Top 5。 */
    topApps: { app: string; count: number }[]
  }>
}
