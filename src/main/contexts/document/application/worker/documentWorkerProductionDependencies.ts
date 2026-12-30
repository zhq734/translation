/**
 * 文档 worker 生产执行器依赖契约。
 * @author zhenghq
 */
import type { DocumentLanguageResolution } from '../../../../../shared/contexts/document/domain/documentLanguageDirection.ts'
import type {
  DocumentGlossary,
  DocumentTranslationCacheEntry
} from '../../../../../shared/contexts/document/domain/documentTranslation.ts'
import type { DocumentModel, DocumentWarning } from '../../../../../shared/contexts/document/domain/documentTypes.ts'
import type { DocumentPartialExportSummary } from '../../../../../shared/contexts/document/domain/documentPartialExport.ts'
import type { OcrRecognizeResult } from '../../../../../shared/contexts/ocr/domain/ocrEngine.ts'
import type { DocumentParseInput } from '../../infrastructure/documentParserShared.ts'

export interface DocumentWorkerProductionDependencies {
  /**
   * 读取并解析已校验文档；输入中的路径只在本进程内使用。
   * @param input 已校验的解析输入。
   * @param signal 取消信号。
   * @param registerAssetBytes 解析器生成资源字节时的登记回调，供重试与导出复用。
   * @returns 统一文档模型。
   * @author zhenghq
   */
  parse(
    input: DocumentParseInput,
    signal: AbortSignal,
    registerAssetBytes?: (assetId: string, bytes: Uint8Array) => void
  ): Promise<DocumentModel>
  /** 读取文档资源字节。 */
  loadAssetBytes(asset: DocumentModel['assets'][number]): Promise<Uint8Array | null>
  /** 识别图片文字。 */
  recognizeImage(bytes: Uint8Array, signal: AbortSignal): Promise<OcrRecognizeResult>
  /** 使用冻结语言对翻译单段文本。 */
  translate(
    text: string,
    signal: AbortSignal,
    languagePair: DocumentLanguageResolution['languagePair'],
    onDelta: ((delta: string) => void) | undefined,
    context: {
      /** 当前任务标识。 */
      jobId: string
      /** 当前任务代际。 */
      generation: number
      /** 是否跳过通用翻译缓存。 */
      bypassCache?: boolean
    }
  ): Promise<string>
  /** 读取可嵌入 PDF 的字体字节。 */
  loadFontBytes(): Promise<Uint8Array | null>
  /**
   * 将完整或部分导出模型写入 PDF 字节。
   * @param model 待导出的译文或源文档模型。
   * @param dependencies 字体、资源与原始 PDF 读取依赖。
   * @param options 导出布局、源模型、文字层、取消信号与页级进度。
   * @returns PDF 字节与可降级告警。
   * @author zhenghq
   */
  exportPdf(model: DocumentModel, dependencies: {
    /** 读取字体字节。 */
    loadFontBytes(): Promise<Uint8Array | null>
    /** 按资源标识读取图片字节。 */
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
  }): Promise<{
    /** PDF 字节。 */
    bytes: Uint8Array
    /** 可降级告警。 */
    warnings: DocumentWarning[]
  }>
  /** 获取当前翻译提供方与模型的稳定指纹。 */
  getModelFingerprint?(): string
  /** 获取页面翻译并发数。 */
  getTranslationConcurrency?(): number
  /**
   * 获取文档 OCR 并发数。
   * @returns 文档 OCR 并发数。
   * @author zhenghq
   */
  getOcrConcurrency?(): number
  /**
   * 获取单次任务允许 OCR 的不同图片数；未提供时使用共享默认预算。
   * @returns OCR 图片数上限。
   * @author zhenghq
   */
  getMaxOcrImages?(): number
  /**
   * 获取允许读取的最大文件字节数；未提供时使用共享默认预算。
   * @returns 文件字节数上限。
   * @author zhenghq
   */
  getMaxFileBytes?(): number
  /** 读取当前文档术语表；未配置时不做术语约束。 */
  getGlossary?(): DocumentGlossary | undefined
  /** 读取文档翻译缓存；缺省时关闭缓存读取。 */
  readTranslationCache?(
    jobId: string,
    generation: number,
    key: string
  ): Promise<DocumentTranslationCacheEntry | null>
  /** 写入完整成功目标的翻译缓存；缺省时关闭缓存写入。 */
  writeTranslationCache?(
    jobId: string,
    generation: number,
    key: string,
    value: DocumentTranslationCacheEntry
  ): Promise<void>
  /** 读取解析器版本，用于文档缓存隔离。 */
  getParserVersion?(): string
}

