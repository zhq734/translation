import { createHash } from 'node:crypto'
import type {
  DocumentAsset,
  DocumentModel,
  DocumentWarning
} from '../../../../../shared/contexts/document/domain/documentTypes.ts'
import type { DocumentTaskState } from '../../../../../shared/contexts/document/domain/documentTask.ts'
import type {
  DocumentLanguagePair,
  DocumentLanguageResolution
} from '../../../../../shared/contexts/document/domain/documentLanguageDirection.ts'
import type { DocumentCompletionReport } from '../../../../../shared/contexts/document/domain/documentCompletion.ts'
import type { DocumentPartialExportSummary } from '../../../../../shared/contexts/document/domain/documentPartialExport.ts'
import type {
  DocumentExportProgress,
  DocumentRunRequest,
  DocumentSourceResult,
  DocumentWorkspaceSnapshot,
  DocumentWorkspaceTranslationUpdate
} from '../../../../../shared/contexts/document/domain/documentWorkspace.ts'
import type { DocumentParseInput } from '../../infrastructure/documentParserShared.ts'
import type { OcrRecognizeResult } from '../../../../../shared/contexts/ocr/domain/ocrEngine.ts'
import type {
  DocumentGlossary,
  DocumentTranslationCacheEntry,
  DocumentTranslationRequestContext
} from '../../../../../shared/contexts/document/domain/documentTranslation.ts'
import { DocumentPdfExportError } from '../../../../documentPdfExport.ts'

/** 文件头预检读取上限，与文件选择阶段保持一致。 */
export const DOCUMENT_HEAD_BYTES = 8192

/** 任务服务保存对话框结果。 */
export interface DocumentSaveDialogResult {
  /** 用户是否取消保存。 */
  canceled: boolean
  /** 用户选择的保存路径。 */
  filePath?: string
}

/** 当前活动任务的轻量完成历史，保持旧调用结构兼容。 */
export interface DocumentCompletionHistoryEntry {
  /** 任务标识。 */
  jobId: string
  /** 任务代际。 */
  generation: number
  /** 同代际完成报告。 */
  completionReport?: DocumentCompletionReport
}

/** 文档工作台任务服务依赖。 */
export interface DocumentWorkspaceTaskServiceDependencies {
  /** 判断路径是否已由当前文档窗口批准。 */
  isApprovedPath(path: string): boolean
  /** 推送运行中进度快照。 */
  sendProgress(snapshot: DocumentWorkspaceSnapshot): void
  /** 推送可立即原位合并的单个译文区块。 */
  sendTranslationUpdate?(update: DocumentWorkspaceTranslationUpdate): void
  /** 推送最终完成、部分完成、取消或失败快照。 */
  sendCompleted(snapshot: DocumentWorkspaceSnapshot): void
  /** 解析完整文档；后两个参数用于登记资源字节和传递取消信号，最后一个参数携带页数预算。 */
  parse(
    input: DocumentParseInput,
    registerAssetBytes?: (assetId: string, bytes: Uint8Array) => void,
    signal?: AbortSignal,
    options?: { maxPages?: number }
  ): Promise<DocumentModel>
  /** 翻译单段文本，显式接收任务级语言对、增量回调和受控上下文。 */
  translate(
    text: string,
    signal: AbortSignal,
    request: DocumentRunRequest,
    languagePair: DocumentLanguagePair,
    onDelta?: (delta: string) => void,
    context?: DocumentTranslationRequestContext
  ): Promise<string>
  /** 识别图片文字。 */
  recognizeImage(bytes: Uint8Array, signal: AbortSignal): Promise<OcrRecognizeResult>
  /** 读取解析器未直接缓存的资源字节。 */
  loadAssetBytes?(asset: DocumentAsset, input: DocumentParseInput): Promise<Uint8Array | null>
  /** 读取可嵌入 PDF 的 CJK 字体。 */
  loadFontBytes(): Promise<Uint8Array | null>
  /**
   * 将文档模型导出为 PDF；部分导出时携带回退摘要，双层导出时追加透明 OCR 文字层。
   * @param model 待导出的文档模型。
   * @param dependencies 字体与资源读取依赖。
   * @param options 部分导出摘要、文字层、取消信号与页级进度。
   * @returns 已生成的 PDF 字节与可降级告警。
   * @author zhenghq
   */
  exportPdf(model: DocumentModel, dependencies: {
    loadFontBytes(): Promise<Uint8Array | null>
    loadAssetBytes(assetId: string): Promise<Uint8Array | null>
    /** 原始 PDF 字节；仅 OCR 原文导出 PDF 时提供。 */
    sourcePdfBytes?: Uint8Array
  }, options: {
    /** 部分导出的原文回退摘要。 */
    partialExport?: DocumentPartialExportSummary
    /** 是否追加透明 OCR 原文文字层。 */
    textLayer?: boolean
    /** 是否仅导出 OCR 原文 PDF。 */
    sourceOnly?: boolean
    /** 取消导出时触发的中止信号。 */
    signal?: AbortSignal
    /** 合成阶段页级进度回调。 */
    onProgress?: (progress: { completedPages: number; totalPages: number }) => void
  }): Promise<DocumentPdfExportResult>
  /** 推送导出阶段进度。 */
  sendExportProgress?(progress: DocumentExportProgress): void
  /** 在系统文件管理器中定位本会话已成功导出的文件。 */
  openExportFolder?(filePath: string): Promise<void>
  /** 显示 PDF 保存对话框。 */
  showSaveDialog(suggestedName: string): Promise<DocumentSaveDialogResult>
  /** 将 PDF 字节写入用户选择的位置。 */
  writeFile(path: string, bytes: Uint8Array): Promise<void>
  /** 将已完成的临时 PDF 原子替换为目标文件。 */
  rename(source: string, target: string): Promise<void>
  /** 清理写入或替换失败时遗留的临时文件。 */
  unlink(path: string): Promise<void>
  /**
   * 读取页面翻译使用的并发数，供文档批量翻译复用同一用户配置。
   * @returns 页面翻译并发数。
   * @author zhenghq
   */
  getTranslationConcurrency?(): number
  /**
   * 读取文档 OCR 并发数。
   * @returns 文档 OCR 并发数。
   * @author zhenghq
   */
  getOcrConcurrency?(): number
  /**
   * 读取当前翻译提供方与模型的稳定指纹，用于完成报告绑定。
   * @returns 不含凭据的模型指纹。
   * @author zhenghq
   */
  getModelFingerprint?(): string
  /** 读取当前设置允许的最大文件字节数。 */
  maxFileBytes?(): number
  /** 读取当前设置允许的最大页数或章节数。 */
  maxPages?(): number
  /** 读取当前设置允许 OCR 的最大图片数。 */
  maxOcrImages?(): number
  /** 读取当前启用的文档术语表。 */
  glossary?(): DocumentGlossary | undefined
  /** 读取文档翻译缓存；缓存不可用时返回 null 或抛出异常。 */
  readTranslationCache?(key: string): Promise<unknown | null>
  /** 写入成功的文档翻译缓存。 */
  writeTranslationCache?(key: string, value: DocumentTranslationCacheEntry): Promise<void>
  /** 读取解析器版本，用于翻译缓存隔离。 */
  getParserVersion?(): string
  /**
   * 保存完成或部分完成任务的完整历史快照。
   * @param snapshot 当前终态工作台快照。
   * @returns 写入完成后的 Promise。
   * @author zhenghq
   */
  saveHistory?(snapshot: DocumentWorkspaceSnapshot): Promise<void>
  /**
   * 在 PDF 原子写入成功后更新同任务同代际的导出状态。
   * @param jobId 任务标识。
   * @param generation 任务代际。
   * @param status 已保存导出状态。
   * @returns 更新完成后的 Promise。
   * @author zhenghq
   */
  updateHistoryExportStatus?(
    jobId: string,
    generation: number,
    status: 'saved'
  ): Promise<void>
}

/** 文档 PDF 导出器返回的字节与可降级告警。 */
export interface DocumentPdfExportResult {
  /** 已生成的 PDF 字节。 */
  bytes: Uint8Array
  /** 导出期间产生的可降级告警。 */
  warnings: DocumentWarning[]
}

/** 单个运行中任务的内部状态。 */
export interface ActiveDocumentJob {
  /** 任务标识。 */
  jobId: string
  /** 请求代际。 */
  generation: number
  /** 原始运行请求。 */
  request: DocumentRunRequest
  /** 取消控制器。 */
  controller: AbortController
  /** 文件解析输入。 */
  input: DocumentParseInput
  /** 当前任务状态。 */
  task: DocumentTaskState
  /** 已解析源文档。 */
  source?: DocumentModel
  /** 翻译后的文档。 */
  translation?: DocumentModel
  /** 首次运行冻结的语言偏好与实际方向；重试必须原样复用。 */
  languageResolution?: DocumentLanguageResolution
  /** 最近一次翻译阶段失败、可再次请求的目标标识。 */
  failedTargetIds: string[]
  /** 失败、未完成与疑似未翻译目标组成的完整重试集合。 */
  retryableTargetIds: string[]
  /** 最近一次运行中直接从成功缓存恢复的目标标识。 */
  cacheHitTargetIds: string[]
  /** 当前代际是否为强制重译已完成目标；失败时必须保留旧译文。 */
  preserveTranslationOnFailure: boolean
  /** 最近一次终态对应的完整完成报告。 */
  completionReport?: DocumentCompletionReport
  /** 资源字节缓存。 */
  assetBytes: Map<string, Uint8Array>
  /** HTML 源文净化预览缓存，避免流式更新期间重复净化同一文件。 */
  sanitizedHtmlSource?: Uint8Array
  /** 取消后是否允许迟到结果覆盖终态。 */
  cancelled: boolean
  /** 完成事件是否已经发送。 */
  settled: boolean
  /** 最近一次已经接受并发送的工作台快照。 */
  lastSnapshot?: DocumentWorkspaceSnapshot
  /** 当前代际是否已经尝试保存完整历史快照。 */
  historySaved: boolean
  /** 当前正在执行的 PDF 导出取消控制器。 */
  exportController?: AbortController
  /** 当前代际最近一次成功写入的导出路径；只供主进程打开目录使用。 */
  lastExportPath?: string
  /** 当前导出已经发送的最大百分比，保证进度不回退。 */
  exportPercent: number
  /** 当前导出已发送的最大完成页数，保证页数不回退。 */
  exportCompletedPages: number
}

/**
 * 计算文件内容 SHA-256。
 * @param bytes 完整文件字节。
 * @returns 小写十六进制摘要。
 * @author zhenghq
 */
export function hashBytes(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex')
}

/**
 * 将内部错误映射为稳定错误分类，避免把路径或正文带到界面。
 * @param error 捕获的异常。
 * @param fallback 无法分类时使用的错误码。
 * @returns 稳定错误分类。
 * @author zhenghq
 */
export function errorCode(error: unknown, fallback: string): string {
  if (error instanceof DocumentPdfExportError) return error.code
  if (error && typeof error === 'object' && 'code' in error && typeof error.code === 'string') {
    return error.code
  }
  return fallback
}

/**
 * 判断任务状态是否已经进入不可回退的终态。
 * @param status 当前任务状态。
 * @returns completed、partial、cancelled 或 failed 时返回 true。
 * @author zhenghq
 */
export function isTerminalDocumentTaskStatus(status: DocumentTaskState['status']): boolean {
  return status === 'completed' || status === 'partial' ||
    status === 'cancelled' || status === 'failed'
}
