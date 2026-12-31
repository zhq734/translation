/**
 * 翻译、AI 与翻译历史相关共享类型。
 * @author zhenghq
 */

import type { OcrEngineId } from '../../ocr/domain/ocrTypes.ts'

/** 划词后的弹窗触发方式。 */
export type TriggerMode = 'auto' | 'button' | 'hotkey'

/** 翻译请求的来源，用于隔离划词与手动输入状态。 */
export type TranslationOrigin = 'selection' | 'manual' | 'ocr'

/** 应用内置的彩色主题预设。 */
export type ThemePreset = 'sakura' | 'emerald' | 'sky' | 'navy' | 'platinum-black'

/** 应用主题的明暗模式。 */
export type ThemeMode = 'system' | 'light' | 'dark'

/** 手动翻译请求负载。 */
export interface ManualTranslateRequest {
  /** 待翻译的原文。 */
  text: string
  /** 源语言偏好。 */
  sourceLang: string
  /** 目标语言偏好。 */
  targetLang: string
}

/** 翻译请求使用的代理方式。 */
export type ProxyMode = 'system' | 'direct' | 'custom'

/** 译文朗读使用的语音引擎。 */
export type SpeechProvider = 'system' | 'edge'

/** 可供用户指定为首选项的翻译 API。 */
export type TranslationProviderId =
  | 'dingtalk'
  | 'microsoft'
  | 'ai'
  | 'bili-index'
  | 'deeplx-self'
  | 'deeplx-public'
  | 'google'
  | 'mymemory'

/** 翻译 API 选择偏好，auto 表示沿用默认降级顺序。 */
export type TranslationProviderPreference = 'auto' | TranslationProviderId | `ai:${string}`

/** 独立的 AI 翻译模型实例。 */
export interface AiTranslationModel {
  /** 稳定模型实例标识。 */
  id: string
  /** 面向用户展示的模型名称。 */
  name: string
  /** 实际请求使用的模型名。 */
  model: string
}

/** AI 翻译支持的协议类型。 */
export type AiProtocol = 'ollama' | 'openai' | 'claude-code'

/** 默认 Ollama 本地服务地址。 */
export const DEFAULT_AI_BASE_URL = 'http://127.0.0.1:11434'

/**
 * 判断未知值是否为支持的 AI 协议。
 * @param value 待校验的协议值。
 * @returns 是否为合法 AI 协议。
 * @author zhenghq
 */
export function isAiProtocol(value: unknown): value is AiProtocol {
  return value === 'ollama' || value === 'openai' || value === 'claude-code'
}

/** AI 配置检测状态分类，与钉钉/微软保持兼容。 */
export type AiCheckCode =
  | 'available'
  | 'incomplete'
  | 'storage-unavailable'
  | 'authentication'
  | 'permission'
  | 'rate-limit'
  | 'not-found'
  | 'network'
  | 'timeout'
  | 'service'

/** AI 配置检测结果。 */
export interface AiCheckStatus {
  /** 检测是否通过。 */
  ok: boolean
  /** 脱敏后的状态分类。 */
  code: AiCheckCode
  /** 面向用户的提示。 */
  message: string
}

/** AI 模型列表加载状态。 */
export type AiModelListState = 'loading' | 'success' | 'error' | 'unsupported'

/** AI 模型列表加载结果。 */
export interface AiModelListResult {
  /** 当前加载状态。 */
  state: AiModelListState
  /** 已发现的模型名称列表。 */
  models: string[]
  /** 失败或不支持时的脱敏提示。 */
  message?: string
}

/** 可持久化的统一翻译历史记录，仅包含文本与元数据，不包含截图或图片字节。 */
export interface TranslationHistoryEntry {
  /** 稳定记录标识，用于收藏、删除与重新翻译。 */
  id: string
  /** 成功翻译时提交的原文。 */
  sourceText: string
  /** 成功翻译得到的译文。 */
  translatedText: string
  /** 实际或用户选择的源语言。 */
  sourceLang: string
  /** 实际或用户选择的目标语言。 */
  targetLang: string
  /** 成功完成翻译的 API。 */
  provider?: TranslationProviderId
  /** 翻译入口来源。 */
  origin: TranslationOrigin
  /** 记录创建或最近一次重复翻译的时间。 */
  createdAt: number
  /** 是否由用户收藏。 */
  favorite: boolean
  /** OCR 翻译实际使用的识别引擎。 */
  ocrEngine?: OcrEngineId
}

/** Edge 语音分段诊断信息，不包含文本或音标。 */
export interface EdgeSpeechChunkContext {
  /** 原文、译文或单词。 */
  target: 'source' | 'translation' | 'word'
  /** 当前片段序号，从 1 开始。 */
  chunkIndex: number
  /** 本次播放的片段总数。 */
  chunkCount: number
}

/** Edge 在线语音合成结果。 */
export interface EdgeSpeechResult {
  /** 是否成功生成音频。 */
  ok: boolean
  /** 临时音频数据，成功时存在。 */
  audio?: Uint8Array
  /** 音频 MIME 类型。 */
  mimeType?: string
  /** 脱敏后的失败原因。 */
  error?: string
}
