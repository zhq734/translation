/**
 * PDF 解析类型与常量定义。
 * @author zhenghq
 */

import type { DocumentBoundingBox, DocumentImageBlock, DocumentTableBlock } from '../../../../../shared/contexts/document/domain/documentTypes.ts'

/** PDF.js 文本项的最小结构。 */
export interface PdfTextItem {
  /** 文本内容。 */
  str: string
  /** 操作符列表中记录的实际填充色。 */
  color?: string
  /** 同一个 PDF.js 文本项内的实际颜色分段，不改变原始文本几何。 */
  colorRuns?: Array<{ text: string; color: string | undefined }>
  /** 文本方向。 */
  dir?: string
  /** 文本变换矩阵。 */
  transform?: number[]
  /** 文本宽度。 */
  width?: number
  /** 文本高度。 */
  height?: number
  /** PDF.js 字体标识。 */
  fontName?: string
  /** 是否跟随换行。 */
  hasEOL?: boolean
}

/** PDF.js 文本样式。 */
export interface PdfTextStyle {
  /** 字体族。 */
  fontFamily?: string
  /** PDF.js 文本项使用的字体键，用于从 styles 映射中查找样式。 */
  key?: string
  /** PDF.js 字体对象中的规范名称，用于识别粗体、斜体与实际字体。 */
  fontName?: string
  /** 字体是否粗体。 */
  bold?: boolean
  /** 字体是否斜体。 */
  italic?: boolean
  /** 字体上升高度。 */
  ascent?: number
  /** 字体下降高度。 */
  descent?: number
  /** 是否竖排。 */
  vertical?: boolean
  /** PDF.js 字体对象提供的标准字重。 */
  fontWeight?: number
}

/** PDF.js 文本内容。 */
interface PdfTextContent {
  /** 文本项。 */
  items: PdfTextItem[]
  /** 字体样式映射。 */
  styles?: Record<string, PdfTextStyle>
}

/** PDF.js 页面。 */
export interface PdfPage {
  /** 获取页面视口。 */
  getViewport(options: { scale: number }): {
    /** 视口宽度。 */
    width: number
    /** 视口高度。 */
    height: number
    /** 页面坐标到视口坐标的变换矩阵。 */
    transform?: number[]
  }
  /** 获取文本内容。 */
  getTextContent(): Promise<PdfTextContent>
  /** PDF.js 页面共享对象存储，用于读取已加载字体与共享图片对象。 */
  commonObjs?: PdfObjectStore
  /** PDF.js 页面局部对象存储，用于读取页内图片的原始像素。 */
  objs?: PdfObjectStore
  /** 获取操作符列表。 */
  getOperatorList(): Promise<{ fnArray: number[]; argsArray: unknown[][] }>
  /** 开始渲染页面。 */
  render(options: {
    canvasContext: unknown
    viewport: { width: number; height: number }
    background?: string
  }): {
    /** 渲染完成 Promise。 */
    promise: Promise<void>
    /** 取消渲染。 */
    cancel(): void
  }
}

/** PDF.js 对象存储的最小接口。 */
export interface PdfObjectStore {
  /** 获取指定对象；尚未加载时可能抛错。 */
  get(name: string): unknown
  /** 以回调方式等待指定对象加载完成。 */
  get(name: string, callback: (value: unknown) => void): null
  /** 判断对象是否已经加载。 */
  has?(name: string): boolean
}

/** PDF.js 文档。 */
interface PdfDocument {
  /** 页数。 */
  numPages: number
  /** 获取指定页。 */
  getPage(pageNumber: number): Promise<PdfPage>
  /** 释放资源。 */
  destroy(): Promise<void>
}

/** PDF.js 运行时。 */
export interface PdfJsRuntime {
  /** 打开文档。 */
  getDocument(options: Record<string, unknown>): { promise: Promise<PdfDocument> }
  /** 操作符常量。 */
  OPS: Record<string, number>
}

/** PDF 解析选项。 */
export interface ParsePdfOptions {
  /** 可注入的页面栅格化适配器；未提供时扫描页保留 renderPending。 */
  renderPageToImage?: (page: PdfPage, pageIndex: number) => Promise<Uint8Array | null>
  /** 可注入的页面区域裁切适配器，用于提取 PDF 内嵌图片。 */
  renderPageRegionToImage?: (
    page: PdfPage,
    pageIndex: number,
    bbox: DocumentBoundingBox
  ) => Promise<Uint8Array | null>
  /** 可注入的 PDF 内嵌图片对象导出适配器，优先于整页裁切。 */
  renderEmbeddedImageToImage?: (
    page: PdfPage,
    pageIndex: number,
    objectId: string
  ) => Promise<Uint8Array | null>
  /** 登记解析期生成的图片字节，供后续 OCR 读取。 */
  registerAssetBytes?: (assetId: string, bytes: Uint8Array) => void
  /** 取消 PDF 解析与页面栅格化。 */
  signal?: AbortSignal
  /** 最多解析的页面数。 */
  maxPages?: number
  /** 最多登记的图片资源数。 */
  maxImages?: number
  /** 单张图片允许的最大像素数。 */
  maxImagePixels?: number
}

/** 单行聚合后的文本片段。 */
export interface PdfLine {
  /** 文本项。 */
  items: PdfTextItem[]
  /** 行边界。 */
  bbox: DocumentBoundingBox
  /** PDF 页面坐标系中的原始文本基线。 */
  baseline: number
}

/** 按语义段落聚合后的 PDF 文本片段。 */
export interface PdfParagraph extends PdfLine {
  /** 段落内视觉行统一使用的行高。 */
  lineHeight?: number
  /** 段落是否位于已识别的代码框内。 */
  codeFrame?: boolean
  /** 段落所属代码框在候选列表中的索引。 */
  codeFrameIndex?: number
}

/** PDF 仿射变换矩阵，顺序与 Canvas 的 a、b、c、d、e、f 一致。 */
export type PdfMatrix = [number, number, number, number, number, number]

/** 页面内嵌图片的裁切区域。 */
export interface PdfEmbeddedImageRegion {
  /** 页面视图坐标。 */
  bbox: DocumentBoundingBox
  /** PDF.js 图片对象标识；内联图片没有可复用对象标识时省略。 */
  objectId?: string
}

/** 图片叠放分组所需的页面级最小信息。 */
export interface PdfImageStackCandidate {
  /** 顶层图片区块。 */
  block: DocumentImageBlock
  /** 图片在原始区块数组中的索引，用于恢复 PDF 绘制顺序。 */
  sourceIndex: number
}

/** PDF 图表题注的语义类型。 */
export type PdfCaptionKind = 'figure' | 'table'

/** 可作为图表题注识别的最大文本长度，避免把包含题注字样的长正文误判为题注。 */
export const PDF_CAPTION_MAX_TEXT_LENGTH = 320

/** 图表对象与题注之间允许的最大纵向距离，单位为页面点。 */
export const PDF_CAPTION_OBJECT_MAX_GAP = 260

/** 题注漏检回退截图的最大高度，单位为页面点。 */
export const PDF_CAPTION_FALLBACK_MAX_HEIGHT = 420

/** 题注漏检回退截图的最小高度，单位为页面点。 */
export const PDF_CAPTION_FALLBACK_MIN_HEIGHT = 24

/** 题注与图表对象之间的视觉留白，单位为页面点。 */
export const PDF_CAPTION_FALLBACK_GAP = 8

/** 已识别表格及其原始网格，用于把内嵌图片定位到对应单元格。 */
export interface PdfTableGridTarget {
  /** 表格区块。 */
  table: DocumentTableBlock
  /** 表格原始网格。 */
  grid: PdfDetectedGrid
  /** 实际输出到表格区块的真实行带，顺序与表格行一致。 */
  rowBands: PdfDetectedGridRowBand[]
}

/** 从 PDF 操作符重建出的水平或垂直线段，坐标为页面视图坐标。 */
export interface PdfGridLine {
  /** 线段方向。 */
  orientation: 'horizontal' | 'vertical'
  /** 线段起点坐标。 */
  start: number
  /** 线段终点坐标。 */
  end: number
  /** 与线段方向垂直的位置。 */
  position: number
  /** 原始描边颜色。 */
  color?: string
  /** 原始线宽。 */
  thickness?: number
}

/** 由闭合矢量网格推导出的表格区域。 */
export interface PdfDetectedGrid {
  /** 表格外边界。 */
  bbox: DocumentBoundingBox
  /** 去重并排序后的列边界。 */
  columns: number[]
  /** 去重并排序后的行边界。 */
  rows: number[]
  /** 可选的稀疏行带；用于表头与数据区之间保留原始空白间隔的表格。 */
  rowBands?: PdfDetectedGridRowBand[]
}

/** 表格中一个真实数据行或表头行的纵向范围。 */
export interface PdfDetectedGridRowBand {
  /** 行带上边界。 */
  top: number
  /** 行带下边界。 */
  bottom: number
}

/** PDF 内嵌图片的最小可见尺寸，单位为页面点。 */
export const PDF_MIN_IMAGE_SIZE = 8

/** PDF 内嵌图片的最小可见面积，单位为平方页面点。 */
export const PDF_MIN_IMAGE_AREA = 64

/** 两张图片中较小面积被另一张覆盖的最低比例，用于识别分层叠图。 */
export const PDF_IMAGE_STACK_MIN_OVERLAP_RATIO = 0.3

/** 图内原生文字至少需要覆盖图片并集的比例，避免把图外正文误归入覆盖组。 */
export const PDF_IMAGE_OVERLAY_MIN_TEXT_OVERLAP_RATIO = 0.5

/** 可参与表格识别的网格线最短长度，单位为页面点。 */
export const PDF_MIN_TABLE_LINE_LENGTH = 8

/** 由细长填充矩形还原边框线时允许的最小短边长度，单位为页面点。 */
export const PDF_MIN_FILLED_LINE_THICKNESS = 0.5

/** 由细长填充矩形还原边框线时允许的最大短边长度，单位为页面点。 */
export const PDF_MAX_FILLED_LINE_THICKNESS = 2

/** 网格线坐标合并与闭合判定的容差，单位为页面点。 */
export const PDF_TABLE_LINE_TOLERANCE = 2

/** 同一视觉行内允许视为并排短标签（导航/统计条）的最大文本长度。 */
export const PDF_FLOW_ROW_LABEL_MAX_LENGTH = 16

/** 表格网格的最小宽高，单位为页面点。 */
export const PDF_MIN_TABLE_SIZE = 16

/** 接近整页的闭合边框占页面宽高的最小比例，此类边框不是表格。 */
export const PDF_PAGE_FRAME_MIN_RATIO = 0.9

/** PDF 路径中识别轴对齐矩形所需的坐标容差，单位为页面点。 */
export const PDF_PATH_GEOMETRY_TOLERANCE = 0.1

/** 页眉、页脚等页面外围文本的纵向范围占页面高度比例。 */
export const PDF_PAGE_CHROME_MARGIN_RATIO = 0.08

/** 大图在页面宽高两个方向上的最小覆盖比例，用于识别扫描页或海报式页面。 */
export const PDF_DOMINATING_IMAGE_MIN_RATIO = 0.5

/** 解析阶段识别出的表格合并单元格。 */
export interface PdfTableMergedCell {
  /** 合并区域左上角物理行。 */
  rowIndex: number
  /** 合并区域左上角物理列。 */
  columnIndex: number
  /** 合并区域行数。 */
  rowSpan: number
  /** 合并区域列数。 */
  colSpan: number
}

/** 同一视觉行中横向连续的一段文本及其页面边界。 */
export interface PdfTextColumnCluster {
  /** 片段最左边界。 */
  start: number
  /** 片段最右边界。 */
  end: number
}

/** 由稳定水平行线聚类得到的候选表格区域。 */
export interface PdfRowLineCluster {
  /** 行线中心纵坐标。 */
  position: number
  /** 行线左边界。 */
  left: number
  /** 行线右边界。 */
  right: number
  /** 同一条边界上的原始线段数量。 */
  segmentCount: number
}

/** 开放容器识别结果。 */
export interface PdfOpenContainerRegions {
  /** 仅覆盖连续代码文本的网格，用于建立代码语义。 */
  codeRegions: PdfDetectedGrid[]
  /** 覆盖完整左右边线的网格，仅用于裁剪容器边框和局部横线。 */
  clipRegions: PdfDetectedGrid[]
}

/** PDF 视觉行内按有效字符数加权的样式候选，供主导样式与段落样式比较复用。 */
export interface PdfLineStyleCandidate {
  /** 文本项。 */
  item: PdfTextItem
  /** 文本项在原行中的索引，用于权重相同时保持稳定顺序。 */
  index: number
  /** 去除行首标记与句末标点后的有效字符数。 */
  weight: number
}

/** PDF 目录行中拆分出的标题、引导点与页码。 */
export interface PdfTableOfContentsEntry {
  /** 可翻译的目录标题。 */
  title: string
  /** 原样保留的引导点。 */
  leader: string
  /** 原样保留的目录页码。 */
  pageNumber: string
}

/** PDF 页面中用于恢复阅读顺序的保守双栏分区。 */
export interface PdfColumnLayout {
  /** 栏间分隔线；全宽区块跨越该线时作为跨栏内容。 */
  splitX: number
  /** 左栏右边界。 */
  leftRight: number
  /** 右栏左边界。 */
  rightLeft: number
}
