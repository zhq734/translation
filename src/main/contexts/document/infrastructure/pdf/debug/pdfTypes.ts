/**
 * 调试版 PDF 解析类型与常量定义。
 * @author zhenghq
 */

import type { DocumentBoundingBox, DocumentImageBlock } from '../../../../../../shared/contexts/document/domain/documentTypes.ts'

/** PDF.js 文本项的最小结构。 */
export interface PdfTextItem {
  /** 文本内容。 */
  str: string
  /** 操作符列表中记录的实际填充色。 */
  color?: string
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
}

/** PDF 内嵌图片的最小可见尺寸，单位为页面点。 */
export const PDF_MIN_IMAGE_SIZE = 8

/** PDF 内嵌图片的最小可见面积，单位为平方页面点。 */
export const PDF_MIN_IMAGE_AREA = 64

/** 两张图片中较小面积被另一张覆盖的最低比例，用于识别分层叠图。 */
export const PDF_IMAGE_STACK_MIN_OVERLAP_RATIO = 0.3

/** 可参与表格识别的网格线最短长度，单位为页面点。 */
export const PDF_MIN_TABLE_LINE_LENGTH = 8

/** 由细长填充矩形还原边框线时允许的最小短边长度，单位为页面点。 */
export const PDF_MIN_FILLED_LINE_THICKNESS = 0.5

/** 由细长填充矩形还原边框线时允许的最大短边长度，单位为页面点。 */
export const PDF_MAX_FILLED_LINE_THICKNESS = 2

/** 网格线坐标合并与闭合判定的容差，单位为页面点。 */
export const PDF_TABLE_LINE_TOLERANCE = 2

/** 表格网格的最小宽高，单位为页面点。 */
export const PDF_MIN_TABLE_SIZE = 16

/** 接近整页的闭合边框占页面宽高的最小比例，此类边框不是表格。 */
export const PDF_PAGE_FRAME_MIN_RATIO = 0.9

/** PDF 路径中识别轴对齐矩形所需的坐标容差，单位为页面点。 */
export const PDF_PATH_GEOMETRY_TOLERANCE = 0.1
