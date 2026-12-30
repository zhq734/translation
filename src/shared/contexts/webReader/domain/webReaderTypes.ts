/**
 * 内置网页阅读器与网页翻译相关共享类型。
 * @author zhenghq
 */

import type {
  ExtractedWebTextUnit,
  WebImageCandidate,
  WebImageProgressSummary,
  WebTextExtractionResult,
  WebTranslationScope
} from './webPageTranslation.ts'

/** Renderer 上报给原生 WebContentsView 的窗口内容区矩形。 */
export interface WebViewBounds {
  /** 横坐标。 */
  x: number
  /** 纵坐标。 */
  y: number
  /** 宽度。 */
  width: number
  /** 高度。 */
  height: number
}

/** 内置网页阅读器导航和加载状态。 */
export interface WebReaderState {
  /** 阅读器实例标识。 */
  readerId: string
  /** 当前页面代次。 */
  pageRevision: number
  /** 当前 URL。 */
  url: string
  /** 当前标题。 */
  title: string
  /** 页面是否正在加载。 */
  loading: boolean
  /** 是否可后退。 */
  canGoBack: boolean
  /** 是否可前进。 */
  canGoForward: boolean
  /** 细分错误提示。 */
  error?: string
  /** 页面正文是否在快照后发生变化。 */
  pageUpdated?: boolean
  /** 初始加载增量翻译窗口是否仍在收集文本。 */
  translationWindowActive?: boolean
  /** 当前任务已发现的翻译分段数量。 */
  translationDiscovered?: number
  /** 当前任务已完成的翻译分段数量。 */
  translationDone?: number
  /** 当前任务页面缓存命中数量。 */
  translationCacheHits?: number
  /** 当前页面图片候选数量。 */
  imageCandidates?: number
  /** 已取得译文的图片数量。 */
  imageProcessed?: number
  /** 被跳过的图片数量。 */
  imageSkipped?: number
  /** OCR 或翻译失败的图片数量。 */
  imageFailed?: number
}

/** 网页翻译导出 PDF 的结果。 */
export interface WebPagePdfExportResult {
  /** 导出结果分类。 */
  status: 'saved' | 'cancelled' | 'rejected'
  /** 失败或拒绝时的稳定错误分类。 */
  code?: string
}

/** 携带任务代次的网页文本提取结果。 */
export interface WebTranslationExtractionPayload extends WebTextExtractionResult {
  /** 阅读器实例标识。 */
  readerId: string
  /** 页面代次。 */
  pageRevision: number
  /** 提取阶段收集到的图片候选，未启用图片 OCR 时为空数组。 */
  imageCandidates: WebImageCandidate[]
}

/** 网页翻译启动参数。 */
export interface WebTranslationRunRequest {
  /** 翻译范围；省略时使用设置。 */
  scope?: WebTranslationScope
  /** 本次任务源语言，auto 表示自动检测。 */
  sourceLang?: string
  /** 本次任务目标语言。 */
  targetLang?: string
}

/** 单个网页分段翻译结果。 */
export interface WebTranslationSegmentResult {
  /** 来源文本块标识。 */
  blockId: string
  /** 来源文本单元标识；按段落聚合时使用该段首个单元标识。 */
  unitId: string
  /** 当前翻译分段覆盖的全部文本单元标识。 */
  unitIds: string[]
  /** 分段标识。 */
  segmentId: string
  /** 当前来源段落拆分出的分段总数。 */
  segmentTotal: number
  /** 分段原文。 */
  text: string
  /** 译文。 */
  translation?: string
  /** 失败原因。 */
  error?: string
  /** 翻译通道。 */
  channel?: string
  /** 翻译服务商。 */
  provider?: string
}

/** 网页批量翻译进度。 */
export interface WebTranslationProgressPayload {
  /** 阅读器实例标识。 */
  readerId: string
  /** 页面代次。 */
  pageRevision: number
  /** 任务标识。 */
  jobId: string
  /** 已完成分段数。 */
  done: number
  /** 当前已经发现并接受的分段数。 */
  discovered: number
  /** 当前仍在队列中等待的分段数。 */
  queued: number
  /** 总分段数。 */
  total: number
  /** 失败分段数。 */
  failed: number
  /** 是否取消。 */
  cancelled: boolean
  /** 是否只完成部分网页。 */
  partial: boolean
  /** 增量输入窗口是否已经关闭。 */
  inputClosed: boolean
  /** 页面级缓存命中的文本单元数量。 */
  cacheHits?: number
  /** 本次任务源语言。 */
  sourceLang?: string
  /** 本次任务目标语言。 */
  targetLang?: string
  /** 图片维度进度汇总。 */
  images?: WebImageProgressSummary
}

/** 已聚合的文本单元翻译结果。 */
export interface WebTranslationUnitResult extends ExtractedWebTextUnit {
  /** 完整译文。 */
  translation?: string
  /** 单元失败原因。 */
  error?: string
}

/** 原位写回统计。 */
export interface WebTranslationApplyPayload {
  /** 成功处理数量。 */
  applied: number
  /** 锚点失配数量。 */
  mismatched: number
  /** 无译文等跳过数量。 */
  skipped: number
  /** 对照模式下按设计跳过渲染的块数量。 */
  bilingualSkipped?: number
  /** 对照模式下因翻译失败或锚点失配而未对照的块数量。 */
  unrendered?: number
}

/** 网页批量翻译最终结果。 */
export interface WebTranslationRunPayload {
  /** 阅读器实例标识。 */
  readerId: string
  /** 页面代次。 */
  pageRevision: number
  /** 任务标识。 */
  jobId: string
  /** 完成或失败的分段。 */
  results: WebTranslationSegmentResult[]
  /** 最终进度。 */
  progress: WebTranslationProgressPayload
  /** 是否只完成部分网页。 */
  partial: boolean
  /** 聚合后的文本单元结果。 */
  units: WebTranslationUnitResult[]
  /** 原位写回统计。 */
  apply: WebTranslationApplyPayload
  /** 本次任务源语言。 */
  sourceLang: string
  /** 本次任务目标语言。 */
  targetLang: string
  /** 页面级缓存命中的文本单元数量。 */
  cacheHits?: number
  /** 图片维度进度汇总。 */
  images?: WebImageProgressSummary
}
