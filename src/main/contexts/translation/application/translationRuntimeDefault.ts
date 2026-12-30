/**
 * 默认翻译运行时实例与对外翻译入口。
 * @author zhenghq
 */
import type {
  BilibiliIndexCheckStatus,
  DingTalkCheckStatus,
  MicrosoftCheckStatus,
  Settings
} from '../../../../shared/types'
import type { DingTalkCredentials } from '../../ai/infrastructure/dingtalkConfig'
import type { DingTalkFetch } from '../../ai/infrastructure/dingtalkTokenManager'
import { TranslationRuntime } from './translationRuntime'
import type { TranslateOutput, TranslateStreamOptions } from './translationSupport'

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
