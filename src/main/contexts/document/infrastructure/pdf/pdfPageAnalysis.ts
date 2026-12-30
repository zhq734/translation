/**
 * PDF 页面内容区域、对齐与题注分析。
 * @author zhenghq
 */

import type { DocumentBlock, DocumentBoundingBox, DocumentFormulaBlock, DocumentTextBlock, DocumentTextAlign } from '../../../../../shared/contexts/document/domain/documentTypes.ts'
import { createDocumentBlockId } from '../../../../../shared/contexts/document/domain/documentTypes.ts'
import { sanitizeDocumentText } from '../documentParserShared.ts'
import type { PdfJsRuntime, PdfLine, PdfParagraph, PdfEmbeddedImageRegion, PdfCaptionKind, PdfGridLine, PdfDetectedGrid } from './pdfTypes.ts'
import { PDF_CAPTION_MAX_TEXT_LENGTH, PDF_CAPTION_OBJECT_MAX_GAP, PDF_CAPTION_FALLBACK_MAX_HEIGHT, PDF_CAPTION_FALLBACK_MIN_HEIGHT, PDF_CAPTION_FALLBACK_GAP, PDF_TABLE_LINE_TOLERANCE, PDF_PAGE_CHROME_MARGIN_RATIO, PDF_DOMINATING_IMAGE_MIN_RATIO } from './pdfTypes.ts'
import { fontSizeFromTransform } from './pdfRuntime.ts'

/**
 * 判断 PDF 页面操作符列表是否包含可见文本、图片或矢量绘制内容。
 * 仅调整变换、保存或恢复状态不会产生可见内容，不能据此把页面当作扫描页。
 * @param operatorList PDF.js 页面操作符列表。
 * @param runtime PDF.js 运行时。
 * @returns 页面是否包含可见内容。
 * @author zhenghq
 */
export function hasVisiblePdfPageContent(
  operatorList: { fnArray: number[] },
  runtime: PdfJsRuntime
): boolean {
  const visibleOperationNames = [
    'showText',
    'showSpacedText',
    'nextLineShowText',
    'nextLineSetSpacingShowText',
    'paintImageXObject',
    'paintInlineImageXObject',
    'paintInlineImageXObjectGroup',
    'paintImageXObjectRepeat',
    'paintImageMaskXObject',
    'paintImageMaskXObjectGroup',
    'paintImageMaskXObjectRepeat',
    'paintSolidColorImageMask',
    'fill',
    'eoFill',
    'fillStroke',
    'eoFillStroke',
    'closeFillStroke',
    'closeEOFillStroke',
    'stroke',
    'closeStroke',
    'shadingFill'
  ]
  const visibleOperations = new Set(visibleOperationNames
    .map((name) => runtime.OPS[name])
    .filter((value): value is number => typeof value === 'number'))
  return operatorList.fnArray.some((operation) => visibleOperations.has(operation))
}

/**
 * 判断视觉行是否位于页眉或页脚区域。
 * @param line PDF 视觉行。
 * @param pageHeight 页面高度。
 * @returns 行中心位于页面外围区域时返回 true。
 * @author zhenghq
 */
function isPdfPageChromeLine(line: PdfLine, pageHeight: number): boolean {
  if (!Number.isFinite(pageHeight) || pageHeight <= 0) return false
  const center = line.bbox.y + line.bbox.height / 2
  const margin = pageHeight * PDF_PAGE_CHROME_MARGIN_RATIO
  return center <= margin || center >= pageHeight - margin
}

/**
 * 判断页面是否具有正文带内的可翻译文本证据。
 * 页眉、页码、水印等外围短文本不能单独证明该页已有完整文本层。
 * @param lines 页面原生文本视觉行。
 * @param pageHeight 页面高度。
 * @returns 正文带内存在文字时返回 true。
 * @author zhenghq
 */
function hasPdfBodyTextEvidence(lines: readonly PdfLine[], pageHeight: number): boolean {
  return lines.some((line) => {
    if (isPdfPageChromeLine(line, pageHeight)) return false
    return line.items.some((item) => /[\p{L}\p{N}]/u.test(item.str))
  })
}

/**
 * 判断页面内是否存在覆盖大部分版心的大图。
 * @param imageRegions 页面内嵌图片区域。
 * @param pageWidth 页面宽度。
 * @param pageHeight 页面高度。
 * @returns 至少一张图片同时覆盖页面宽高一半以上时返回 true。
 * @author zhenghq
 */
function hasPdfDominatingImage(
  imageRegions: readonly PdfEmbeddedImageRegion[],
  pageWidth: number,
  pageHeight: number
): boolean {
  if (!Number.isFinite(pageWidth) || pageWidth <= 0 ||
    !Number.isFinite(pageHeight) || pageHeight <= 0) return false
  return imageRegions.some((region) =>
    region.bbox.width >= pageWidth * PDF_DOMINATING_IMAGE_MIN_RATIO &&
    region.bbox.height >= pageHeight * PDF_DOMINATING_IMAGE_MIN_RATIO)
}

/**
 * 判断带原生文本的页面是否因文本密度异常低而需要整页 OCR。
 * 只有大图主导页面且正文带内没有文本时才判定为扫描页；正常正文页、
 * 以及原生正文叠加背景大图的页面必须保留原生文本层，避免重复 OCR。
 * @param lines 页面原生文本视觉行。
 * @param imageRegions 页面内嵌图片区域。
 * @param pageWidth 页面宽度。
 * @param pageHeight 页面高度。
 * @returns 需要整页栅格化时返回 true。
 * @author zhenghq
 */
export function shouldRenderLowDensityPdfPage(
  lines: readonly PdfLine[],
  imageRegions: readonly PdfEmbeddedImageRegion[],
  pageWidth: number,
  pageHeight: number
): boolean {
  if (lines.length === 0) return false
  return hasPdfDominatingImage(imageRegions, pageWidth, pageHeight) &&
    !hasPdfBodyTextEvidence(lines, pageHeight)
}

/**
 * 判断段落文本是否具备独立公式的保守特征。
 * 只接受短小、无句末标点且包含等号或关系符号的独立行；普通带等号的说明文字
 * 仍按正文翻译，避免把自然语言误判成公式。
 * @param text 段落文本。
 * @returns 可保守识别为公式时返回 true。
 * @author zhenghq
 */
export function isPdfStandaloneFormulaText(text: string): boolean {
  const normalized = text.trim()
  if (!normalized || normalized.length > 80) return false
  if (/[.!?。！？；;]$/u.test(normalized)) return false
  if (!/[=<>≤≥±×÷∑∫√^_]/u.test(normalized)) return false
  if (!/[\p{L}\p{N}]/u.test(normalized)) return false
  // 公式行允许变量、数字、希腊字母、上下标和常见运算符；出现大段普通英文单词时
  // 仍按正文处理，避免把“Revenue = Cost”这类说明性短语静默排除出翻译。
  const alphaWords = normalized.match(/[A-Za-z]{3,}/gu) ?? []
  return alphaWords.length === 0
}

/**
 * 将已识别为公式的 PDF 段落转换为不可翻译公式区块。
 * 当前不猜测 LaTeX；保留原始文本并交由调用方生成公式未识别告警。
 * @param paragraph 公式段落。
 * @param pageId 页面标识。
 * @param fingerprint 文档指纹。
 * @param readingOrder 页面内阅读顺序。
 * @returns 公式区块。
 * @author zhenghq
 */
export function createPdfFormulaBlock(
  paragraph: PdfParagraph,
  pageId: string,
  fingerprint: string,
  readingOrder: number
): DocumentFormulaBlock {
  return {
    kind: 'formula',
    blockId: createDocumentBlockId(fingerprint, pageId, readingOrder, 'formula'),
    readingOrder,
    translatable: false,
    bbox: { ...paragraph.bbox },
    sourceText: sanitizeDocumentText(paragraph.items.map((item) => item.str).join('').trim())
  }
}

/**
 * 判断视觉行是否完整位于指定网格内部。
 * @param line PDF 视觉行。
 * @param grid 目标网格。
 * @returns 行边界完整落在网格内时返回 true。
 * @author zhenghq
 */
export function pdfLineInsideGrid(line: PdfLine, grid: PdfDetectedGrid): boolean {
  const tolerance = PDF_TABLE_LINE_TOLERANCE
  return line.bbox.x >= grid.bbox.x - tolerance &&
    line.bbox.y >= grid.bbox.y - tolerance &&
    line.bbox.x + line.bbox.width <= grid.bbox.x + grid.bbox.width + tolerance &&
    line.bbox.y + line.bbox.height <= grid.bbox.y + grid.bbox.height + tolerance
}

/**
 * 估算页面正文内容区左右边界，供居中判定使用，避免整页坐标或少量标题干扰。
 * @param lines 页面内按阅读顺序分组的文本行。
 * @param pageWidth 页面宽度。
 * @param gridLines 页面内提取到的水平、垂直网格线。
 * @returns 正文内容区中心线与左右边界；样本不足时返回 undefined。
 * @author zhenghq
 */
export function inferPdfContentArea(
  lines: readonly PdfLine[],
  pageWidth: number,
  gridLines: readonly PdfGridLine[] = []
): { left: number; right: number; center: number } | undefined {
  if (!Number.isFinite(pageWidth) || pageWidth <= 0 || lines.length < 3) return undefined
  const leftCounts = new Map<number, number>()
  for (const line of lines) {
    if (line.bbox.width <= 0) continue
    const left = Math.round(line.bbox.x)
    leftCounts.set(left, (leftCounts.get(left) ?? 0) + 1)
  }
  const mostFrequent = (counts: Map<number, number>): number | undefined => {
    let selected: number | undefined
    let selectedCount = 0
    for (const [value, count] of counts) {
      if (count > selectedCount) {
        selected = value
        selectedCount = count
      }
    }
    return selected
  }
  const left = mostFrequent(leftCounts)
  if (left === undefined) return undefined
  // 真实 PDF 的正文行通常自然换行，右边界不会像左边界那样逐行重合。
  // 以正文行最大右边界作为内容区右边界，既保留原有页边距，也避免短标题只能按自身宽度换行。
  const bodyRightEdges = lines
    .filter((line) => Math.abs(line.bbox.x - left) <= Math.max(3, pageWidth * 0.012))
    .map((line) => line.bbox.x + line.bbox.width)
    .filter((right) => Number.isFinite(right) && right > left && right <= pageWidth)
    .sort((a, b) => a - b)
  const textRight = bodyRightEdges.length >= 3
    ? bodyRightEdges[bodyRightEdges.length - 1]
    : undefined
  const alignmentTolerance = Math.max(3, pageWidth * 0.012)
  const pageEdgeMargin = Math.max(8, pageWidth * 0.02)
  // 目录、表单等页面的可见内容宽度可能由框线而非文字右边缘决定。目录项通常
  // 分成两列且右侧留白很大，只看文本会把正文区误缩到第一列附近。
  // 横线起点允许略早于正文左边界，以兼容缩进正文和带内边距的表格；同时要求
  // 横线覆盖正文区域并达到最小宽度，过滤页眉、页码等局部装饰线。
  const boundaryLineRights = gridLines
    .filter((line) => line.orientation === 'horizontal' &&
      line.start <= left + alignmentTolerance &&
      line.end >= left + pageWidth * 0.25 &&
      line.start >= left - pageWidth * 0.15 &&
      line.end - line.start >= pageWidth * 0.25 &&
      line.end <= pageWidth - pageEdgeMargin)
    .map((line) => line.end)
    .filter((right) => Number.isFinite(right))
    .sort((a, b) => a - b)
  const boundaryRight = boundaryLineRights[boundaryLineRights.length - 1]
  // 正文右侧的独立表格可能从正文列之后才开始，其横线仍能证明实际版心宽度。
  // 仅接受与正文纵向范围有交集的表格边界，避免把页脚宽线误纳入正文区。
  const bodyTop = Math.min(...lines.map((line) => line.bbox.y))
  const bodyBottom = Math.max(...lines.map((line) => line.bbox.y + line.bbox.height))
  const tableLineRights = gridLines
    .filter((line) => line.orientation === 'horizontal' &&
      line.start > left + alignmentTolerance &&
      line.start < pageWidth - pageEdgeMargin &&
      line.end > line.start + pageWidth * 0.08 &&
      line.end <= pageWidth - pageEdgeMargin &&
      line.position >= bodyTop - pageWidth * 0.02 &&
      line.position <= bodyBottom + pageWidth * 0.02)
    .map((line) => line.end)
    .filter((right) => Number.isFinite(right))
    .sort((a, b) => a - b)
  const tableRight = tableLineRights[tableLineRights.length - 1]
  const right = Math.max(textRight ?? left, boundaryRight ?? left, tableRight ?? left)
  if (textRight === undefined && boundaryRight === undefined && tableRight === undefined) return undefined
  if (right - left < pageWidth * 0.25) return undefined
  return { left, right, center: (left + right) / 2 }
}

/**
 * 按字符数估算页面正文主字号，用于区分标题与普通正文。
 * @param lines 页面内按行分组的文本片段。
 * @returns 正文字号；页面仅有一行且无法判断正文基准时返回 0。
 * @author zhenghq
 */
export function inferPdfBodyFontSize(lines: readonly PdfLine[]): number {
  if (lines.length <= 1) return 0
  const weights = new Map<number, number>()
  for (const line of lines) {
    const item = line.items.find((candidate) => candidate.str.trim().length > 0)
    if (!item) continue
    const fontSize = Math.round(fontSizeFromTransform(item.transform, item.height) * 10) / 10
    if (fontSize <= 0) continue
    const textLength = line.items.reduce((sum, candidate) => sum + candidate.str.replace(/\s/gu, '').length, 0)
    weights.set(fontSize, (weights.get(fontSize) ?? 0) + Math.max(1, textLength))
  }
  let bodyFontSize = 0
  let bodyWeight = -1
  for (const [fontSize, weight] of weights) {
    // 字符数相同时选择较小字号，避免少量大标题覆盖正文基准。
    if (weight > bodyWeight || (weight === bodyWeight && fontSize < bodyFontSize)) {
      bodyFontSize = fontSize
      bodyWeight = weight
    }
  }
  return bodyFontSize
}

/**
 * 根据文本行在页面中的左右留白推断对齐方式，避免把普通左对齐正文误判为居中。
 * @param bbox 文本行边界。
 * @param pageWidth 页面宽度。
 * @param fontSize 当前文本行字号。
 * @param bodyFontSize 页面按字符数估算的正文主字号。
 * @param contentArea 页面正文内容区；无法可靠推断时为空。
 * @returns 推断出的对齐方式；无法可靠判断时返回 undefined。
 * @author zhenghq
 */
export function inferPdfTextAlignment(
  bbox: DocumentBoundingBox,
  pageWidth: number,
  fontSize: number,
  bodyFontSize = 0,
  contentArea?: { left: number; right: number; center: number }
): DocumentTextAlign | undefined {
  if (!Number.isFinite(pageWidth) || pageWidth <= 0 || bbox.width <= 0) return undefined
  const leftGap = Math.max(0, bbox.x)
  // 保留未截断的右边距：文本溢出页面时不能把负值归零后误判为贴右边缘。
  const rawRightGap = pageWidth - bbox.x - bbox.width
  const rightGap = Math.max(0, rawRightGap)
  const centerGap = Math.abs(leftGap - rightGap)
  // 居中标题通常严格落在页面中线上；短正文的左右留白可能碰巧接近，不能使用过宽容差。
  const horizontalTolerance = Math.max(2, pageWidth * 0.008)
  const contentCenterGap = contentArea
    ? Math.abs(bbox.x + bbox.width / 2 - contentArea.center)
    : Number.POSITIVE_INFINITY
  const pageCenterlineGap = Math.abs(bbox.x + bbox.width / 2 - pageWidth / 2)
  // 标题常因字体侧边距或人工排版相对页面中线偏移数点，使用独立的标题容差。
  const headingCenterTolerance = Math.max(3, pageWidth * 0.012)
  const isCentered = centerGap <= horizontalTolerance || contentCenterGap <= horizontalTolerance
  const hasBalancedMargin = Math.min(leftGap, rightGap) > Math.max(2, pageWidth * 0.015)
  const isAlignedToContentLeft = contentArea !== undefined &&
    Math.abs(bbox.x - contentArea.left) <= Math.max(3, pageWidth * 0.012)
  const isAlignedToContentRight = contentArea !== undefined &&
    Math.abs(bbox.x + bbox.width - contentArea.right) <= Math.max(3, pageWidth * 0.012)
  const isOnPageCenter = centerGap <= horizontalTolerance
  const isOnContentCenter = contentCenterGap <= horizontalTolerance
  const contentWidth = contentArea ? contentArea.right - contentArea.left : 0
  // 正文字号且接近正文栏宽的行通常是左对齐正文（可能带首行缩进），
  // 其几何中心会偶然接近内容区中线，不能据此覆盖左对齐。
  const isBodySized = bodyFontSize > 0 && fontSize <= bodyFontSize * 1.1
  const isNearFullContentWidth = contentWidth > 0 && bbox.width >= contentWidth * 0.8
  if (isBodySized && isNearFullContentWidth) return undefined
  const isHeadingSized = bodyFontSize > 0 && fontSize >= Math.max(14, bodyFontSize * 1.2)
  const isHeadingOnCenter = pageCenterlineGap <= headingCenterTolerance ||
    contentCenterGap <= headingCenterTolerance
  if (isHeadingSized && isHeadingOnCenter && hasBalancedMargin) return 'center'
  const isShortCenteredContent = contentArea !== undefined &&
    (isOnPageCenter || isOnContentCenter) && !isAlignedToContentLeft &&
    !isAlignedToContentRight && bbox.width < contentWidth * 0.9
  if (isShortCenteredContent) return 'center'
  if (isCentered && hasBalancedMargin && bodyFontSize > 0) {
    // 普通正文与标题共用字号时没有可靠语义，宁可保持左对齐，也不把短行错误居中。
    if (fontSize >= Math.max(14, bodyFontSize * 1.2)) return 'center'
  }
  if (isCentered && hasBalancedMargin && bodyFontSize <= 0 && fontSize >= 14) {
    // 单行封面等无法估算正文主字号的页面仍允许识别较大的居中标题。
    return 'center'
  }
  // 右对齐页脚通常贴近右侧页边距；双栏右栏正文也可能远离左页边距，
  // 仅凭左右留白比例会把整栏正文误判为右对齐，因此必须使用固定页边距阈值。
  const isNearRightPageEdge = rawRightGap >= 0 && rawRightGap <= Math.max(3, pageWidth * 0.12)
  if (bbox.width < pageWidth * 0.82 && leftGap > pageWidth * 0.12 &&
    rightGap < leftGap * 0.6 && isNearRightPageEdge) return 'right'
  return undefined
}

/**
 * 根据单元格边界推断单元格内文本对齐，避免短单元格文本被整页中心线误判。
 * @param bbox 单元格文本边界。
 * @param cellLeft 单元格左边界。
 * @param cellRight 单元格右边界。
 * @param fontSize 文本字号。
 * @param text 单元格完整文本，用于排除铺满单元格的长正文误判。
 * @returns 推断出的单元格对齐方式；无法可靠判断时返回 undefined。
 * @author zhenghq
 */
export function inferPdfTableCellTextAlignment(
  bbox: DocumentBoundingBox,
  cellLeft: number,
  cellRight: number,
  fontSize: number,
  text = ''
): DocumentTextAlign | undefined {
  const cellWidth = cellRight - cellLeft
  if (!Number.isFinite(cellWidth) || cellWidth <= 0 || bbox.width <= 0) return undefined
  const tolerance = Math.max(2, Math.min(6, fontSize * 0.45))
  const textCenter = bbox.x + bbox.width / 2
  const cellCenter = cellLeft + cellWidth / 2
  const textRight = bbox.x + bbox.width
  const leftGap = bbox.x - cellLeft
  const rightGap = cellRight - textRight
  const normalizedText = text.replace(/\s+/gu, '')
  // 长正文铺满单元格时，左右几何关系只说明内容占满宽度，不能作为居中或右对齐证据。
  // 短右对齐文本不受影响，因为长正文判断同时要求文本长度和横向占比达到阈值。
  const isLongFullWidthText = normalizedText.length >= 20 && bbox.width >= cellWidth * 0.7
  // 短文本同时接近单元格中心和右边界时，左右留白是否均衡比单侧距离更可靠。
  // 必须先判断居中，否则居中文本因字体侧边距贴近右边界时会被误判为右对齐。
  if (!isLongFullWidthText && Math.abs(textCenter - cellCenter) <= tolerance &&
    Math.abs(leftGap - rightGap) <= tolerance * 2) return 'center'
  if (!isLongFullWidthText && Math.abs(textRight - cellRight) <= tolerance) return 'right'
  if (!isLongFullWidthText && Math.abs(textCenter - cellCenter) <= tolerance) return 'center'
  return undefined
}

/**
 * 判断题注正文是否以“引用图表”的动词开头，避免把 “Table 1 shows...” 误判为表注。
 * @param text 题注编号后的剩余文本。
 * @returns 看起来是正文引用时返回 true。
 * @author zhenghq
 */
function pdfCaptionTailStartsReference(text: string): boolean {
  return /^(?:shows?|illustrates?|presents?|describes?|depicts?|summari[sz]es?|lists?|compares?|reports?|contains?|indicates?|is|are|was|were)\b/iu.test(text) ||
    /^(?:展示|显示|说明|列出|描述|总结|汇总|给出|表明|证明|呈现|描绘|表示)/u.test(text)
}

/**
 * 识别 PDF 中的图注或表注，并区分其应归属图表类型。
 * 仅接受位于文本开头、带稳定编号的短题注；正文中的 “Table 1 shows...” 会保留为普通段落。
 * @param text 待识别文本。
 * @returns 图表题注类型；不是题注时返回 undefined。
 * @author zhenghq
 */
export function detectPdfFigureOrTableCaption(text: string): PdfCaptionKind | undefined {
  const normalized = text.replace(/\s+/gu, ' ').trim()
  if (!normalized || normalized.length > PDF_CAPTION_MAX_TEXT_LENGTH) return undefined
  const englishMatch = /^(?:(?:extended\s+data|supplementary)\s+)?(fig(?:ure)?\.?|table)\s*([A-Z]?\d+[A-Z]?|[IVXLC]+)(?=$|[\s.:：|—–-])(.*)$/iu
    .exec(normalized)
  const chineseMatch = /^(图|表)\s*([0-9一二三四五六七八九十百]+(?:[-–—][0-9一二三四五六七八九十百]+)?)(?=$|[\s:：.．|—–-])(.*)$/u
    .exec(normalized)
  const match = englishMatch ?? chineseMatch
  if (!match) return undefined
  const label = match[1]!.toLowerCase()
  const tail = match[3]!.trim()
  // 无标点直接接正文动词时通常是“表 1 显示……”之类的引用，不是题注。
  if (tail && !/^[.:：|—–-]/u.test(tail) && pdfCaptionTailStartsReference(tail)) {
    return undefined
  }
  return label === 'table' || label.charCodeAt(0) === 0x8868 ? 'table' : 'figure'
}

/**
 * 判断图表对象是否位于题注附近，避免已有图片或表格被重复回退截图。
 * @param captionBox 题注边界。
 * @param objectBox 图表对象边界。
 * @returns 对象与题注纵向邻近且横向重叠时返回 true。
 * @author zhenghq
 */
function pdfCaptionObjectIsNearby(
  captionBox: DocumentBoundingBox,
  objectBox: DocumentBoundingBox
): boolean {
  const captionBottom = captionBox.y + captionBox.height
  const objectBottom = objectBox.y + objectBox.height
  const verticalGap = objectBottom <= captionBox.y
    ? captionBox.y - objectBottom
    : objectBox.y >= captionBottom
      ? objectBox.y - captionBottom
      : 0
  if (verticalGap > PDF_CAPTION_OBJECT_MAX_GAP) return false
  const horizontalOverlap = Math.min(captionBox.x + captionBox.width, objectBox.x + objectBox.width) -
    Math.max(captionBox.x, objectBox.x)
  return horizontalOverlap >= -32
}

/**
 * 计算两个边界框的重叠面积占较小区域的比例。
 * @param left 第一个边界框。
 * @param right 第二个边界框。
 * @returns 0 到 1 的重叠比例。
 * @author zhenghq
 */
function pdfBoundingBoxOverlapRatio(
  left: DocumentBoundingBox,
  right: DocumentBoundingBox
): number {
  const overlapWidth = Math.max(0, Math.min(left.x + left.width, right.x + right.width) -
    Math.max(left.x, right.x))
  const overlapHeight = Math.max(0, Math.min(left.y + left.height, right.y + right.height) -
    Math.max(left.y, right.y))
  const smallerArea = Math.min(left.width * left.height, right.width * right.height)
  return smallerArea > 0 ? overlapWidth * overlapHeight / smallerArea : 0
}

/**
 * 根据题注类型和相邻正文位置，推导题注附近漏检图表的安全裁切区域。
 * @param captionBox 题注边界。
 * @param kind 题注对应的图表类型。
 * @param textBoxes 页面内其他文本边界，用于限制截图不侵入正文。
 * @param pageWidth 页面宽度。
 * @param pageHeight 页面高度。
 * @param contentArea 页面正文内容区。
 * @returns 可裁切的页面区域；无法安全推导时返回 undefined。
 * @author zhenghq
 */
function createPdfCaptionFallbackBoundingBox(
  captionBox: DocumentBoundingBox,
  kind: PdfCaptionKind,
  textBoxes: readonly DocumentBoundingBox[],
  pageWidth: number,
  pageHeight: number,
  contentArea?: { left: number; right: number; center: number }
): DocumentBoundingBox | undefined {
  if (!Number.isFinite(pageWidth) || pageWidth <= 0 ||
    !Number.isFinite(pageHeight) || pageHeight <= 0) return undefined
  const captionBottom = captionBox.y + captionBox.height
  let top: number
  let bottom: number
  if (kind === 'figure') {
    bottom = captionBox.y - PDF_CAPTION_FALLBACK_GAP
    const previous = textBoxes
      .filter((box) => box.y + box.height <= captionBox.y - 2)
      .sort((left, right) => right.y + right.height - (left.y + left.height))[0]
    top = previous
      ? previous.y + previous.height + PDF_CAPTION_FALLBACK_GAP
      : bottom - PDF_CAPTION_FALLBACK_MAX_HEIGHT
    top = Math.max(top, bottom - PDF_CAPTION_FALLBACK_MAX_HEIGHT, 0)
  } else {
    top = captionBottom + PDF_CAPTION_FALLBACK_GAP
    const next = textBoxes
      .filter((box) => box.y >= captionBottom + 2)
      .sort((left, right) => left.y - right.y)[0]
    bottom = next ? next.y - PDF_CAPTION_FALLBACK_GAP : top + PDF_CAPTION_FALLBACK_MAX_HEIGHT
    bottom = Math.min(bottom, top + PDF_CAPTION_FALLBACK_MAX_HEIGHT, pageHeight)
  }
  if (bottom - top < PDF_CAPTION_FALLBACK_MIN_HEIGHT) return undefined
  const contentLeft = contentArea?.left ?? pageWidth * 0.04
  const contentRight = contentArea?.right ?? pageWidth * 0.96
  const left = Math.max(4, contentLeft - 6)
  const right = Math.min(pageWidth - 4, contentRight + 6)
  if (right - left < PDF_CAPTION_FALLBACK_MIN_HEIGHT) return undefined
  return { x: left, y: top, width: right - left, height: bottom - top }
}

/**
 * 为题注存在但图片/表格对象漏检的区域生成回退裁切区域。
 * @param blocks 当前页已解析出的区块。
 * @param imageRegions 已从 PDF 操作符提取的图片区域。
 * @param pageWidth 页面宽度。
 * @param pageHeight 页面高度。
 * @param contentArea 页面正文内容区。
 * @returns 不重复且不覆盖已有图表对象的回退图片区域。
 * @author zhenghq
 */
export function createPdfCaptionFallbackRegions(
  blocks: readonly DocumentBlock[],
  imageRegions: readonly PdfEmbeddedImageRegion[],
  pageWidth: number,
  pageHeight: number,
  contentArea?: { left: number; right: number; center: number }
): PdfEmbeddedImageRegion[] {
  const captionBlocks = blocks.filter((block): block is DocumentTextBlock =>
    block.kind === 'text' && block.role === 'caption' && block.bbox !== undefined)
  if (captionBlocks.length === 0) return []
  const textBoxes = blocks
    .filter((block): block is DocumentTextBlock =>
      block.kind === 'text' && block.role !== 'caption' && block.bbox !== undefined)
    .map((block) => block.bbox!)
  const existingObjectBoxes = [
    ...imageRegions.map((region) => region.bbox),
    ...blocks
      .filter((block) => block.kind === 'table' && block.bbox !== undefined)
      .map((block) => block.bbox!)
  ]
  const accepted: DocumentBoundingBox[] = []
  for (const caption of captionBlocks) {
    const captionText = caption.runs.map((run) => run.text).join('')
    const kind = detectPdfFigureOrTableCaption(captionText)
    if (!kind) continue
    const captionBox = caption.bbox!
    if (existingObjectBoxes.some((box) => pdfCaptionObjectIsNearby(captionBox, box))) continue
    const bbox = createPdfCaptionFallbackBoundingBox(
      captionBox,
      kind,
      textBoxes,
      pageWidth,
      pageHeight,
      contentArea
    )
    if (!bbox) continue
    if ([...existingObjectBoxes, ...accepted].some((box) =>
      pdfBoundingBoxOverlapRatio(bbox, box) >= 0.5)) continue
    accepted.push(bbox)
  }
  return accepted.map((bbox) => ({ bbox }))
}
