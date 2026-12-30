import type {
  DocumentModel,
  DocumentTextStyle
} from '../../../../../shared/contexts/document/domain/documentTypes.ts'
import type { DocumentTaskState } from '../../../../../shared/contexts/document/domain/documentTask.ts'
import type { OcrRecognizeResult } from '../../../../../shared/contexts/ocr/domain/ocrEngine.ts'
import type {
  WebTranslationBatch,
  WebTranslationSegment
} from '../../../../../shared/contexts/webReader/domain/webBlockSplitter.ts'
import type { DocumentParseInput } from '../../infrastructure/documentParserShared.ts'
import type {
  DocumentLanguagePair,
  DocumentLanguageResolution
} from '../../../../../shared/contexts/document/domain/documentLanguageDirection.ts'
import type { DocumentCompletionReport } from '../../../../../shared/contexts/document/domain/documentCompletion.ts'
import type { DocumentRunMode } from '../../../../../shared/contexts/document/domain/documentWorkspace.ts'
import type {
  DocumentGlossary,
  DocumentTranslationCacheEntry,
  DocumentTranslationRequestContext
} from '../../../../../shared/contexts/document/domain/documentTranslation.ts'

/** 文档跨目标合并后单个请求的最大字符数，与页面翻译保持同一安全上限。 */
export const DOCUMENT_TRANSLATION_MERGED_BATCH_MAX_CHARS = 1800

/** 文档翻译默认并发数，与页面翻译默认值保持一致。 */
export const DOCUMENT_TRANSLATION_DEFAULT_CONCURRENCY = 3

/** 文档翻译允许的最大并发数。 */
export const DOCUMENT_TRANSLATION_MAX_CONCURRENCY = 8

/** 文档 OCR 默认并发数；识别本身较重，默认低于翻译并发。 */
export const DOCUMENT_OCR_DEFAULT_CONCURRENCY = 2

/** 文档 OCR 允许的最大并发数，避免多个原生引擎同时抢占过多资源。 */
export const DOCUMENT_OCR_MAX_CONCURRENCY = 4

/** 单个批次最多覆盖的文档目标数；与页面翻译一样由字符上限优先控制请求大小。 */
export const DOCUMENT_TRANSLATION_MAX_TARGETS_PER_BATCH = 50

/** 流式译文整页快照的最小发布间隔，避免每个 token 都复制并发送整份文档。 */
export const DOCUMENT_TRANSLATION_PUBLISH_INTERVAL_MS = 80

/** 表格行内单元格之间使用的内部标记前缀，避免译文错位写入其他单元格。 */
export const DOCUMENT_TABLE_CELL_MARKER_PREFIX = 'ST-DOC-CELL'

/** 装饰性页眉小图允许占页面宽高的最大比例。 */
export const DOCUMENT_DECORATIVE_IMAGE_MAX_PAGE_RATIO = 0.08

/** 装饰性页眉小图允许距离页面顶部的最小和最大比例。 */
export const DOCUMENT_DECORATIVE_IMAGE_TOP_MIN_RATIO = 0.01
export const DOCUMENT_DECORATIVE_IMAGE_TOP_MAX_RATIO = 0.12

/** 相同装饰图布局至少重复出现的页数，避免误跳过普通正文截图。 */
export const DOCUMENT_DECORATIVE_IMAGE_MIN_REPEAT_PAGES = 3

/** 未注入模型指纹依赖时使用的稳定默认值，便于测试与离线运行生成可复验报告。 */
export const DOCUMENT_TRANSLATION_DEFAULT_MODEL_FINGERPRINT = 'document-translation-model'

/** 单个翻译请求允许携带的相邻上下文最大字符数。 */
export const DOCUMENT_TRANSLATION_REQUEST_CONTEXT_MAX_CHARS = 240

/** 文档流水线结果。 */
export interface DocumentPipelineResult {
  /** 源文档模型。 */
  source: DocumentModel
  /** 翻译后的文档模型。 */
  translation: DocumentModel
  /** 最终任务状态。 */
  task: DocumentTaskState
  /** 翻译失败且仍可重新请求的目标标识。 */
  failedTargetIds?: string[]
  /** 包含失败、未完成与疑似未翻译目标的完整可重试集合。 */
  retryableTargetIds?: string[]
  /** 本次直接从成功缓存恢复、未请求翻译提供方的目标标识。 */
  cacheHitTargetIds?: string[]
  /** 基于完整文档目标生成的完成报告。 */
  completionReport?: DocumentCompletionReport
  /** 用户选择的原始源语言偏好。 */
  sourcePreference?: string
  /** 用户选择的原始目标语言偏好。 */
  targetPreference?: string
  /** 本次任务冻结并在全部请求中复用的实际语言对。 */
  languagePair?: DocumentLanguagePair
  /** 本次任务冻结的完整语言解析结果，重试必须原样复用。 */
  languageResolution?: DocumentLanguageResolution
  /** 本次流水线运行模式；OCR 原文模式不会执行翻译。 */
  runMode?: DocumentRunMode
}

/** 文档流水线可注入依赖。 */
export interface DocumentPipelineDeps {
  /** 解析文档。 */
  parse(input: DocumentParseInput): Promise<DocumentModel>
  /** 读取文档资源字节。 */
  loadAssetBytes(asset: DocumentModel['assets'][number]): Promise<Uint8Array | null>
  /** 识别图片文字。 */
  recognizeImage(bytes: Uint8Array, signal: AbortSignal): Promise<OcrRecognizeResult>
  /** 翻译单段文本，显式接收任务级语言对，并通过 onDelta 推送当前片段的增量译文。 */
  translate(
    text: string,
    signal: AbortSignal,
    languagePair: DocumentLanguagePair,
    onDelta?: (delta: string) => void,
    context?: DocumentTranslationRequestContext
  ): Promise<string>
  /** 任务状态变化回调。 */
  onProgress(state: DocumentTaskState): void
  /** 可选的部分译文发布回调，用于界面流式展示。 */
  publishTranslation?(translation: DocumentModel): void
  /**
   * 可选的语言方向冻结回调；翻译首帧发布前会同步调用。
   * @param languageResolution 本任务冻结的语言方向。
   * @returns 无返回值。
   * @author zhenghq
   */
  publishLanguageResolution?(languageResolution: DocumentLanguageResolution): void
  /** 可选页面栅格化适配器，用于扫描 PDF。 */
  renderPage?: (pageIndex: number) => Promise<Uint8Array | null>
  /** 可选翻译并发数，未提供时使用默认值并限制在 1 到 8 之间。 */
  concurrency?: number
  /** 可选 OCR 并发数，未提供时使用默认值并限制在 1 到 4 之间。 */
  ocrConcurrency?: number
  /** 单次任务允许 OCR 的不同图片数；相同内容哈希只占用一个名额。 */
  maxOcrImages?: number
  /**
   * 读取当前翻译提供方与模型的稳定指纹，用于完成报告绑定。
   * @returns 不含凭据的模型指纹。
   * @author zhenghq
   */
  getModelFingerprint?(): string
  /** 可选文档术语表；仅将当前目标命中的条目发送给提供方。 */
  glossary?: DocumentGlossary
  /** 读取文档翻译缓存；实现可来自持久化层或测试内存。 */
  readTranslationCache?(key: string): Promise<unknown | null>
  /** 写入完整成功目标的翻译缓存；失败和部分结果不得调用。 */
  writeTranslationCache?(key: string, value: DocumentTranslationCacheEntry): Promise<void>
  /** 读取解析器版本，用于文档缓存隔离。 */
  getParserVersion?(): string
  /** 是否跳过文档级缓存读取；为 true 时成功结果仍会写回缓存。 */
  bypassCache?: boolean
}

/** 强制重译单个已完成目标时的行为选项。 */
export interface RetryDocumentTranslationPipelineOptions {
  /**
   * 失败时是否保留翻译模型中的旧译文。
   * 启用后不发布流式残片、不回写原文，也不把强制重译失败计入可重试目标。
   */
  preserveTranslationOnFailure?: boolean
}

/** 文本目标在页面区块树中的定位路径；表格描述符定位到单元格后继续使用区块索引。 */
export type DocumentBlockPath = Array<number | { row: number; cell: number }>

/**
 * 将区块路径序列化为稳定、可读且不碰撞的字符串键。
 * 表格单元格描述符（对象）不能直接 join，否则会退化成 `[object Object]`，
 * 导致不同单元格之间产生相同键；这里把单元格统一格式化为 `r{row}c{cell}`。
 * @param path 区块路径。
 * @returns 可安全用作 targetId / 映射键的字符串。
 * @author zhenghq
 */
export function serializeBlockPath(path: DocumentBlockPath): string {
  return path.map((segment) =>
    typeof segment === 'number' ? String(segment) : `r${segment.row}c${segment.cell}`
  ).join('.')
}

/** 可翻译目标类型。 */
export type TranslationTargetKind = 'text-block' | 'table-row' | 'ocr-region'

/** 文本块内参与同一个大段翻译的连续 run。 */
export interface TranslationRunRange {
  /** 参与本次翻译的首个 run 标识。 */
  runId: string
  /** 参与本次翻译的全部 run 标识，按原文顺序排列。 */
  runIds: string[]
  /** 参与翻译 run 拼接后的原文。 */
  text: string
  /** 首个 run 的样式，用于写回聚合译文。 */
  style?: DocumentTextStyle
}

/** 表格行内一个待翻译单元格。 */
export interface TranslationTableCellRange {
  /** 单元格在所属行中的索引。 */
  cellIndex: number
  /** 单元格文本区块路径。 */
  blockPath: DocumentBlockPath
  /** 单元格内参与翻译的文本块与 run 区间。 */
  blocks: Array<{ blockPath: DocumentBlockPath; runs: TranslationRunRange[] }>
  /** 单元格完整原文。 */
  text: string
}

/** 跨文本、OCR 与表格统一调度的翻译目标。 */
export interface TranslationTarget {
  /** 稳定目标标识，用于分段与回填。 */
  targetId: string
  /** 目标类型。 */
  kind: TranslationTargetKind
  /** 目标所属页面索引。 */
  pageIndex: number
  /** 目标在页面区块树中的路径。 */
  path: DocumentBlockPath
  /** 文本 run 标识；OCR 目标不使用。 */
  runId?: string
  /** 文本块聚合目标覆盖的 run 标识；单 run 目标省略。 */
  runIds?: string[]
  /** 文本块聚合目标使用的首个 run 样式。 */
  runStyle?: DocumentTextStyle
  /** 表格行目标内的单元格映射。 */
  cells?: TranslationTableCellRange[]
  /** 表格行在所属表格中的索引；写回时不能从区块路径推断。 */
  tableRowIndex?: number
  /** OCR 区域稳定标识；文本目标不使用。 */
  regionId?: string
  /** 待翻译原文，包含首尾空白。 */
  text: string
  /** 是否禁止与其他目标合并在同一批次；PDF 表格行必须逐行请求。 */
  isolateBatch?: boolean
  /** 首部空白，合并翻译后需要恢复。 */
  leadingWhitespace: string
  /** 尾部空白，合并翻译后需要恢复。 */
  trailingWhitespace: string
}

/** 文档批量翻译分段，附带目标与目标内分段信息。 */
export interface DocumentBatchSegment extends WebTranslationSegment {
  /** 所属翻译目标。 */
  target: TranslationTarget
  /** 目标内分段序号。 */
  pieceIndex: number
  /** 目标内分段总数。 */
  pieceTotal: number
}

/** 文档批量翻译工作项，保留批次与来源分段的一一对应关系。 */
export interface DocumentTranslationBatch {
  /** 共享合并协议构造的批次。 */
  batch: WebTranslationBatch
  /** 当前批次覆盖的文档分段。 */
  segments: DocumentBatchSegment[]
  /** 是否为包含分段标记的合并请求。 */
  merged: boolean
}

/** 单个翻译目标的完成进度。 */
export interface TargetTranslationState {
  /** 目标原文。 */
  target: TranslationTarget
  /** 已完成的译文片段。 */
  pieces: Array<string | undefined>
  /** 已完成片段数。 */
  completed: number
  /** 目标全部分段数。 */
  pieceTotal: number
  /** 是否已有任一片段失败。 */
  failed: boolean
  /** 目标是否已经成功或失败收尾，避免并发分段重复计数。 */
  finished: boolean
  /** 目标成功收尾后的完整译文。 */
  translation?: string
  /** 目标失败时保留的稳定原因。 */
  failureReason?: string
}

/** 单个分段应用后的目标级状态变化。 */
export interface SegmentApplicationResult {
  /** 当前分段是否让目标完成收尾。 */
  finished: boolean
  /** 目标是否失败并保留原文。 */
  failed: boolean
  /** 目标完成时恢复首尾空白后的译文。 */
  translation?: string
  /** 表格行译文无法可靠拆回单元格，需要调用方逐单元格回退。 */
  needsTableRowFallback?: boolean
}

/** 合并批次中已经能够可靠识别的流式分段。 */
export interface StreamedMergedSegment {
  /** 分段在批次中的顺序。 */
  index: number
  /** 当前已可展示的译文。 */
  translation: string
}

/** 文档译文流式发布器。 */
export interface DocumentTranslationPublisher {
  /**
   * 在翻译阶段开始时立即发布原文占位，不消耗首个流式增量窗口。
   * @returns 无返回值。
   * @author zhenghq
   */
  publishInitial(): void
  /**
   * 请求发布当前译文快照；首个快照立即发布，后续请求在节流窗口内合并。
   * @returns 无返回值。
   * @author zhenghq
   */
  request(): void
  /**
   * 立即发布尚未发送的最新快照。
   * @returns 无返回值。
   * @author zhenghq
   */
  flush(): void
  /**
   * 丢弃尚未发送的流式快照，用于失败或取消后不再向界面推送旧状态。
   * @returns 无返回值。
   * @author zhenghq
   */
  cancel(): void
}
