/**
 * 翻译弹窗负载与自适应尺寸相关共享类型。
 * @author zhenghq
 */

import type { OcrEngineId, OcrErrorCode } from '../../ocr/domain/ocrTypes.ts'
import type { TranslationOrigin, TranslationProviderId } from '../../translation/domain/translationTypes.ts'

/** 弹窗根据内容自然尺寸请求的自适应尺寸负载。 */
export interface PopupAutoSizeRequest {
  /** 目标宽度（逻辑像素）。 */
  width: number
  /** 目标高度（逻辑像素）。 */
  height: number
}

/** 翻译弹窗语言交互保护域；下拉控件与异步重译必须彼此独立。 */
export type PopupLanguageInteractionScope = 'selector' | 'retranslation'

export interface TranslatePayload {
  ok: boolean
  /** 本次成功译文精确关联的持久化历史记录 ID；存储失败时省略。 */
  historyId?: string
  /** 本次结果属于划词还是手动翻译。 */
  origin?: TranslationOrigin
  /** 当前请求序号，用于 Renderer 丢弃过期结果。 */
  requestId?: number
  loading?: boolean
  /** loading 状态下展示给用户的阶段提示。 */
  loadingMessage?: string
  original?: string
  translation?: string
  detectedLang?: string
  sourceLang?: string
  targetLang?: string
  /** 用户选择的源语言偏好，用于弹窗控件回显。 */
  sourcePreference?: string
  /** 用户选择的目标语言偏好，auto 表示自动中英互译。 */
  targetPreference?: string
  /** 实际完成本次翻译的 API，用于弹窗展示降级结果。 */
  provider?: TranslationProviderId
  /** 实际使用的稳定翻译通道标识。 */
  channelId?: string
  channel?: string
  /** 是否渐进揭示译文；关闭 AI 流式开关时为 false，弹窗一次性显示完整译文。 */
  progressive?: boolean
  /** 实际产出 OCR 原文的引擎，仅 OCR 翻译结果携带。 */
  ocrEngine?: OcrEngineId
  /** 清洗后的 OCR 原文，仅 OCR 翻译结果携带。 */
  ocrText?: string
  /** OCR 引擎返回的原始文本，仅 OCR 翻译结果携带。 */
  ocrRawText?: string
  /** OCR 识别失败时的细分错误分类，仅 OCR 翻译结果携带。 */
  ocrCode?: OcrErrorCode
  error?: string
}

/** 主进程翻译服务的单次翻译结果契约。 */
export interface TranslateOutput {
  /** 翻译后的文本。 */
  translation: string
  /** 自动检测到的源语言。 */
  detectedLang?: string
  /** 实际完成翻译的服务商。 */
  provider?: TranslationProviderId
  /** 展示用通道名称。 */
  channel?: string
  /** 实际使用的稳定翻译通道标识。 */
  channelId?: string
}

/** 流式翻译增量事件负载，用于划词、手动与 OCR 翻译的渐进展示。 */
export interface TranslateDeltaPayload {
  /** 本次增量属于划词、手动还是 OCR 翻译。 */
  origin: TranslationOrigin
  /** 当前请求序号，用于丢弃迟到片段。 */
  requestId: number
  /** 本次新增的安全译文片段。 */
  delta: string
  /** 片段在本次请求中的序号，从 0 开始。 */
  sequence: number
  /** 是否为最终校正片段。 */
  final: boolean
}
