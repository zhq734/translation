import { cleanOcrText } from '../../../../shared/contexts/ocr/domain/ocrText'
import { scoreOcrText, isMostlyNoise } from '../../../../shared/contexts/ocr/domain/ocrScoring'
import { resolveLanguagePair } from '../../../../shared/contexts/selection/domain/selectionBehavior'
import type { OcrRecognizeResult } from '../../../../shared/contexts/ocr/domain/ocrEngine'
import type { TranslateOutput } from '../../../translate'
import type { Settings, TranslationProviderId } from '../../../../shared/types'
import type { DingTalkCredentials } from '../../ai/infrastructure/dingtalkConfig'

/** OCR 翻译管道已识别文本的中间态负载。 */
export type OcrRecognizedResult = Pick<
  OcrTranslateResult,
  'ocrText' | 'ocrRawText' | 'ocrScore' | 'ocrEngine'
>

/** OCR 翻译结果：合并翻译输出与 OCR 元信息。 */
export interface OcrTranslateResult {
  /** 翻译结果文本；噪声/空时为空字符串。 */
  translation?: string
  /** 检测到的语言。 */
  detectedLang?: string
  /** 实际使用的翻译通道。 */
  provider?: TranslationProviderId
  /** 实际使用的翻译子通道。 */
  channel?: string
  /** 实际命中的稳定翻译通道标识。 */
  channelId?: string
  /** 清洗后的 OCR 原文；噪声/空时仍返回清洗结果。 */
  ocrText: string
  /** OCR 引擎返回的原始文本，用于弹窗展示和排查识别质量。 */
  ocrRawText: string
  /** OCR 文本质量分。 */
  ocrScore: number
  /** 实际产出 OCR 结果的引擎。 */
  ocrEngine: OcrRecognizeResult['engine']
  /**
   * OCR/翻译的细分错误分类：
   * - 'empty'：未识别到文字
   * - 'noise'：识别为噪声，未进入翻译
   * - 'cancelled'：请求已取消
   * 无错误时为 undefined。
   */
  ocrCode?: 'empty' | 'noise' | 'cancelled'
  /** 翻译失败时的错误描述。 */
  error?: string
}

/** OCR 翻译管道可注入依赖（仅需 translate 函数，便于测试）。 */
export interface OcrTranslateDeps {
  /**
   * 翻译函数，复用现有 TranslationRuntime。
   * @param text 待翻译文本。
   * @param settings 当前设置快照。
   * @param dingTalkCredentials 钉钉凭证（可选）。
   * @param aiApiKey AI 密钥（可选）。
   * @param onDelta 翻译流式安全增量回调（可选）。
   * @returns 翻译结果。
   * @author zhenghq
   */
  translate(
    text: string,
    settings?: Settings,
    dingTalkCredentials?: DingTalkCredentials | null,
    aiApiKey?: string | null,
    onDelta?: (delta: string) => void,
    signal?: AbortSignal
  ): Promise<TranslateOutput>
  /**
   * 有效 OCR 文本完成清洗与质量门禁后、调用翻译前的可选回调。
   * 用于先展示原文，再继续异步等待译文，避免两个阶段串行阻塞界面。
   * @param recognized 已识别并完成质量门禁的 OCR 文本与元信息。
   * @returns 无返回值。
   * @author zhenghq
   */
  onRecognized?(recognized: OcrRecognizedResult): void
  /**
   * 翻译实现产生安全增量文本时回调，供界面在最终结果到达前渐进展示。
   * @param delta 本次新增的译文片段。
   * @returns 无返回值。
   * @author zhenghq
   */
  onDelta?(delta: string): void
  /** 取消信号（可选）。 */
  signal?: AbortSignal
}

/**
 * OCR 翻译管道：将 OCR 识别结果清洗、质量评分后接入 TranslationRuntime 翻译管道。
 * 噪声或空文本不进入翻译，直接返回含错误码的结果对象（不 throw）。
 * 翻译失败时也返回含 error 字段的结果对象。
 * @param ocrResult OCR 识别结果。
 * @param settings 当前设置快照。
 * @param deps 可注入依赖（translate 函数）。
 * @returns OCR 翻译结果对象。
 * @author zhenghq
 */
export async function translateOcrResult(
  ocrResult: OcrRecognizeResult,
  settings: Settings,
  deps: OcrTranslateDeps
): Promise<OcrTranslateResult> {
  // 清洗 OCR 原文
  const cleaned = cleanOcrText(ocrResult.text ?? '')
  const score = scoreOcrText(cleaned)
  const base = {
    ocrText: cleaned,
    ocrRawText: ocrResult.text ?? '',
    ocrScore: score,
    ocrEngine: ocrResult.engine
  }

  // 空结果
  if (!cleaned) {
    return { ...base, ocrCode: 'empty' }
  }

  // 噪声检测
  if (isMostlyNoise(cleaned)) {
    return { ...base, ocrCode: 'noise' }
  }

  // 检查取消
  if (deps.signal?.aborted) {
    return { ...base, ocrCode: 'cancelled' }
  }

  // 原文已经可用时立即交给界面，翻译继续在后续异步执行；空文本与噪声在上方已拦截。
  deps.onRecognized?.(base)

  // 接入 TranslationRuntime
  try {
    const pair = resolveLanguagePair(cleaned, settings.sourceLang, settings.targetLang)
    const requestSettings = {
      ...settings,
      sourceLang: pair.sourceLang,
      targetLang: pair.targetLang
    }
    const translateResult = await deps.translate(
      cleaned,
      requestSettings,
      null,
      null,
      deps.onDelta,
      deps.signal
    )
    return {
      ...base,
      translation: translateResult.translation,
      detectedLang: translateResult.detectedLang,
      provider: translateResult.provider,
      channel: translateResult.channel,
      channelId: translateResult.channelId
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return { ...base, error: message }
  }
}
