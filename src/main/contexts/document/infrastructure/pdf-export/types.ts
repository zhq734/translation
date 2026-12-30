import type { PDFDocument as PdfDocumentType, PDFFont, PDFImage, PDFPage } from 'pdf-lib'
import type {
  DocumentBlock,
  DocumentModel,
  DocumentPage,
  DocumentTableCell,
  DocumentTextRun,
  DocumentTextStyle,
  DocumentWarning
} from '../../../../../shared/contexts/document/domain/documentTypes.ts'

/** PDF 导出稳定错误分类。 */
export type DocumentPdfExportErrorCode =
  | 'font-missing'
  | 'invalid-document'
  | 'asset-unavailable'
  | 'export-failed'

/** 文档 PDF 导出错误。 */
export class DocumentPdfExportError extends Error {
  /** 可供界面本地化的稳定错误分类。 */
  readonly code: DocumentPdfExportErrorCode

  /**
   * 创建 PDF 导出错误。
   * @param code 稳定错误分类。
   * @param message 内部脱敏错误说明。
   * @author zhenghq
   */
  constructor(code: DocumentPdfExportErrorCode, message: string) {
    super(message)
    this.name = 'DocumentPdfExportError'
    this.code = code
  }
}

/**
 * 创建 PDF 合成取消错误，避免被统一包装成导出失败。
 * @returns 名称为 AbortError 的错误。
 * @author zhenghq
 */
export function createExportAbortError(): Error {
  const error = new Error('PDF export cancelled')
  error.name = 'AbortError'
  return error
}

/**
 * 判断异常是否表示用户取消导出。
 * @param error 待判断的异常。
 * @returns 是否为 AbortError。
 * @author zhenghq
 */
export function isExportAbortError(error: unknown): error is Error {
  return error instanceof Error && error.name === 'AbortError'
}

/** PDF 导出选项。 */
export interface DocumentPdfExportOptions {
  /** 为图片区块追加透明的 OCR 原文文字层，生成可检索的双层 PDF。 */
  includeOcrTextLayer?: boolean
  /** 取消导出时触发的中止信号。 */
  signal?: AbortSignal
  /** 每完成一页后上报的合成进度。 */
  onProgress?: (progress: { completedPages: number; totalPages: number }) => void
}

/** PDF 导出依赖。 */
export interface DocumentPdfExportDependencies {
  /** 读取支持 CJK 的字体字节；没有字体时返回 null。 */
  loadFontBytes(): Promise<Uint8Array | null>
  /** 读取文档资源字节；资源不存在时返回 null。 */
  loadAssetBytes(assetId: string): Promise<Uint8Array | null>
  /** 原始 PDF 字节；提供时保留原页面并只追加 OCR 透明文字层。 */
  sourcePdfBytes?: Uint8Array
}

/** PDF 导出成功结果；告警表示已生成的 PDF 存在可降级内容。 */
export interface DocumentPdfExportResult {
  /** 生成的 PDF 字节。 */
  bytes: Uint8Array
  /** 导出期间产生的可降级告警。 */
  warnings: DocumentWarning[]
}

/** 字体选择结果。 */
export interface ResolvedFonts {
  /** 正文字体。 */
  regular: PDFFont
  /** 粗体字体；没有独立粗体时复用正文字体。 */
  bold: PDFFont
  /** 斜体字体；没有独立斜体时复用正文字体。 */
  italic: PDFFont
  /** 粗斜体字体；没有独立字体时优先复用粗体。 */
  boldItalic: PDFFont
}

/** PDF 绘制上下文。 */
export interface DrawContext {
  /** 当前页面。 */
  page: PDFPage
  /** 正文字体。 */
  regular: PDFFont
  /** 粗体字体。 */
  bold: PDFFont
  /** 斜体字体。 */
  italic: PDFFont
  /** 粗斜体字体。 */
  boldItalic: PDFFont
  /** 已加载图片缓存。 */
  images: Map<string, PDFImage | null>
  /** 已读取图片字节缓存，避免遮罩采样重复访问资源存储。 */
  assetBytes: Map<string, Uint8Array | null>
  /** 已解码图片像素缓存，仅用于图内文字局部背景采样。 */
  maskImages: Map<string, PdfImageMaskImage | null>
  /** 导出期间收集的可降级告警。 */
  warnings: DocumentWarning[]
}

/** 图内文字遮罩采样使用的 RGBA 图片。 */
export interface PdfImageMaskImage {
  /** 图片像素宽度。 */
  width: number
  /** 图片像素高度。 */
  height: number
  /** 按 RGBA 排列的像素数据。 */
  data: Uint8Array | Uint8ClampedArray
}

/** 图内文字遮罩采样矩形。 */
export interface PdfImageMaskRect {
  /** 左边界。 */
  left: number
  /** 上边界。 */
  top: number
  /** 右边界。 */
  right: number
  /** 下边界。 */
  bottom: number
}

/** 文档页面排版器；负责按页底自动创建新页并维护纵向游标。 */
export interface PageComposer {
  /** 当前 PDF 页面。 */
  page: PDFPage
  /** 当前页面模型，用于获取页面尺寸、标识与底色。 */
  pageModel: DocumentPage
  /** 页面顶部内容边距。 */
  readonly contentTop: number
  /** 页面底部内容边距。 */
  readonly contentBottom: number
  /** 当前流式排版游标，表示下一块内容可使用的页面顶部坐标。 */
  cursor: number
  /** 当前页面已绘制区块的原始底部坐标。 */
  sourceBottom: number
  /** 当前页最近一个占用普通流的区块原始顶部坐标。 */
  flowSourceTop: number
  /** 当前页最近一个占用普通流的区块实际顶部坐标。 */
  flowActualTop: number
  /** 当前页最近一个占用普通流的区块原始底部坐标。 */
  flowSourceBottom: number
  /** 当前页最近一个占用普通流的区块实际底部坐标。 */
  flowActualBottom: number
  /** 当前页最近一个占用普通流的区块在原始页面中的横向位置。 */
  flowLeft: number
  /** 当前页最近一个占用普通流的区块在原始页面中的宽度。 */
  flowWidth: number
  /** 上一个已绘制区块，用于沿用 PDF 原始段间距。 */
  previousBlock?: DocumentBlock
  /** 是否已有文本块在当前页序列中跨页续排。 */
  flowContinuationActive: boolean
  /** 当前源页面在流式排版中创建的全部物理页面，用于续绘跨页结构线。 */
  flowPages: PDFPage[]
  /** 已跨页的文本区块原始范围，用于识别哪些结构线需要续绘。 */
  continuationTextBlocks: DocumentBlock[]
  /** 已跨页文本在续页上的实际底部坐标，用于闭合结构竖线。 */
  continuationActualBottom: number
  /** 跨页正文之后的首个尾注是否已开始排版。 */
  continuationTailStarted: boolean
  /** 续页第一条细装饰线的原始顶部坐标；用于后续装饰线保留源间距。 */
  continuationDecorationSourceTop?: number
  /** 续页第一条细装饰线的实际顶部坐标。 */
  continuationDecorationActualTop?: number
  /** 续页最后一条结构水平线的实际顶部坐标，用于闭合结构竖线。 */
  continuationStructuralBottom?: number
}

/** 表格单元格在占用矩阵中的实际排版位置。 */
export interface TableCellPlacement {
  /** 原始单元格。 */
  cell: DocumentTableCell
  /** 从零开始的物理行索引。 */
  rowIndex: number
  /** 从零开始的物理列索引。 */
  columnIndex: number
  /** 实际占用的行数。 */
  rowSpan: number
  /** 实际占用的列数。 */
  colSpan: number
}

/** 视觉文本行中保留原样式的文本片段。 */
export interface FlowTextFragment {
  /** 原始文本片段，用于合并同一 run 的连续内容。 */
  run: DocumentTextRun
  /** 当前排版行中的文本。 */
  text: string
  /** 合并区块、单元格与 run 后的最终样式。 */
  style: DocumentTextStyle
  /** 当前片段使用的字体。 */
  font: PDFFont
  /** 当前片段字号。 */
  fontSize: number
  /** 当前片段行高。 */
  lineHeight: number
  /** 当前片段实际文本宽度。 */
  width: number
}

/** 文本流中的一个视觉文本行。 */
export interface FlowTextLine {
  /** 该行按绘制顺序排列的文本片段。 */
  fragments: FlowTextFragment[]
  /** 整行文本总宽度，用于统一对齐。 */
  width: number
  /** 整行高度。 */
  height: number
  /** 整行最大字号，用于让混合字号片段共享基线。 */
  maxFontSize: number
}

/** CJK 字符探测表达式。 */
export const CJK_TEXT_PATTERN = /[\u2e80-\u2fff\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uac00-\ud7af]/u

/** PDF 结构框线统一线宽；预览侧同样把 1pt 以上框线渲染为结构线。 */
export const PDF_STRUCTURAL_LINE_THICKNESS = 1.5

/** 跨页尾注在续页上的最大首段间距，避免继承旧页正文到签名的整段留白。 */
export const PDF_CONTINUATION_TAIL_GAP_MAX = 12
