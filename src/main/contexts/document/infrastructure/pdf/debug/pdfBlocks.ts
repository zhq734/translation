/**
 * 调试版 PDF 页面分析、文本块与表格块构建。
 * @author zhenghq
 */

import type { DocumentBoundingBox, DocumentTableBlock, DocumentTableRow, DocumentTextBlock, DocumentTextAlign, DocumentTextRun } from '../../../../../../shared/contexts/document/domain/documentTypes.ts'
import { createDocumentBlockId } from '../../../../../../shared/contexts/document/domain/documentTypes.ts'
import { createTableCellId, createTableRowId, createTextRunId, sanitizeDocumentText } from '../../documentParserShared.ts'
import type { PdfTextItem, PdfTextStyle, PdfPage, PdfLine, PdfDetectedGrid } from './pdfTypes.ts'
import { PDF_TABLE_LINE_TOLERANCE } from './pdfTypes.ts'
import { fontSizeFromTransform } from './pdfRuntime.ts'
import { pdfTextStyle, pdfFontStyleFlags, textItemBoundingBox } from './pdfTextLayout.ts'

/**
 * 估算页面正文内容区左右边界，供居中判定使用，避免整页坐标或少量标题干扰。
 * @param lines 页面内按阅读顺序分组的文本行。
 * @param pageWidth 页面宽度。
 * @returns 正文内容区中心线与左右边界；样本不足时返回 undefined。
 * @author zhenghq
 */
export function inferPdfContentArea(
  lines: readonly PdfLine[],
  pageWidth: number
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
  if (bodyRightEdges.length < 3) return undefined
  const right = bodyRightEdges[bodyRightEdges.length - 1]!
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
 * 将 PDF 文本行转换为统一文本区块。
 * @param items 同一行文本项。
 * @param pageId 页面标识。
 * @param fingerprint 文档指纹。
 * @param readingOrder 阅读顺序。
 * @param bbox 行边界。
 * @param pageWidth 页面宽度，用于推断对齐方式。
 * @param bodyFontSize 页面正文主字号。
 * @param styles PDF.js 字体样式映射。
 * @returns 文本区块。
 * @author zhenghq
 */
export function createPdfTextBlock(
  items: PdfTextItem[],
  pageId: string,
  fingerprint: string,
  readingOrder: number,
  bbox: DocumentBoundingBox,
  pageWidth: number,
  bodyFontSize: number,
  styles: Record<string, PdfTextStyle>,
  lineHeight?: number,
  contentArea?: { left: number; right: number; center: number }
): DocumentTextBlock {
  const blockId = createDocumentBlockId(fingerprint, pageId, readingOrder, 'text')
  const runs: DocumentTextRun[] = items.map((item, index) => {
    const fontStyle = item.fontName ? styles[item.fontName] : undefined
    const style = pdfTextStyle(item, {
      ...fontStyle,
      ...(item.fontName ? { key: item.fontName } : {})
    })
    return {
      runId: createTextRunId(blockId, index),
      text: sanitizeDocumentText(item.str),
      style: lineHeight === undefined ? style : { ...style, lineHeight }
    }
  })
  const primaryFontSize = runs[0]?.style?.fontSize ?? 0
  const textAlign = inferPdfTextAlignment(bbox, pageWidth, primaryFontSize, bodyFontSize, contentArea)
  return {
    kind: 'text',
    blockId,
    readingOrder,
    translatable: true,
    role: 'paragraph',
    bbox,
    ...(textAlign ? { textAlign } : {}),
    runs
  }
}

/**
 * 判断文本项是否位于指定矩形区域内。
 * @param item PDF 文本项。
 * @param bbox 文本项页面边界。
 * @param region 目标矩形区域。
 * @returns 文本中心是否落在区域内。
 * @author zhenghq
 */
function pdfTextItemInsideRegion(
  item: PdfTextItem,
  bbox: DocumentBoundingBox,
  region: DocumentBoundingBox
): boolean {
  if (!item.str.trim()) return false
  const centerX = bbox.x + bbox.width / 2
  const centerY = bbox.y + bbox.height / 2
  return centerX >= region.x - PDF_TABLE_LINE_TOLERANCE &&
    centerX <= region.x + region.width + PDF_TABLE_LINE_TOLERANCE &&
    centerY >= region.y - PDF_TABLE_LINE_TOLERANCE &&
    centerY <= region.y + region.height + PDF_TABLE_LINE_TOLERANCE
}

/**
 * 将 PDF 网格及其内部文本转换为统一表格区块。
 * @param grid 已识别的闭合网格。
 * @param lines 页面文本行。
 * @param pageId 页面标识。
 * @param fingerprint 文档指纹。
 * @param pageHeight 页面高度。
 * @param pageWidth 页面宽度。
 * @param bodyFontSize 页面正文主字号。
 * @param styles 字体样式映射。
 * @param lineHeights 文本行行高映射。
 * @param contentArea 页面正文内容区。
 * @returns 表格区块与未落入网格的文本行。
 * @author zhenghq
 */
export function createPdfTableBlock(
  grid: PdfDetectedGrid,
  lines: readonly PdfLine[],
  pageId: string,
  fingerprint: string,
  pageHeight: number,
  pageWidth: number,
  bodyFontSize: number,
  styles: Record<string, PdfTextStyle>,
  lineHeights: ReadonlyMap<PdfLine, number>,
  contentArea?: { left: number; right: number; center: number }
): { table: DocumentTableBlock; remainingLines: PdfLine[] } {
  const tableId = createDocumentBlockId(fingerprint, pageId, 0, 'table')
  const rowCount = Math.max(1, grid.rows.length - 1)
  const columnCount = Math.max(1, grid.columns.length - 1)
  const cellItems = Array.from({ length: rowCount }, () =>
    Array.from({ length: columnCount }, () => [] as Array<{ item: PdfTextItem; bbox: DocumentBoundingBox }>)
  )
  const remainingLines: PdfLine[] = []

  for (const line of lines) {
    const intersectsGrid = line.bbox.x + line.bbox.width >= grid.bbox.x - PDF_TABLE_LINE_TOLERANCE &&
      line.bbox.x <= grid.bbox.x + grid.bbox.width + PDF_TABLE_LINE_TOLERANCE &&
      line.bbox.y + line.bbox.height >= grid.bbox.y - PDF_TABLE_LINE_TOLERANCE &&
      line.bbox.y <= grid.bbox.y + grid.bbox.height + PDF_TABLE_LINE_TOLERANCE
    if (!intersectsGrid) {
      remainingLines.push(line)
      continue
    }
    let matchedItem = false
    for (const item of line.items) {
      const itemBbox = textItemBoundingBox(item, pageHeight)
      if (!pdfTextItemInsideRegion(item, itemBbox, grid.bbox)) continue
      const centerX = itemBbox.x + itemBbox.width / 2
      const centerY = itemBbox.y + itemBbox.height / 2
      const columnIndex = grid.columns.findIndex((left, index) =>
        index < grid.columns.length - 1 &&
        centerX >= left - PDF_TABLE_LINE_TOLERANCE &&
        centerX <= grid.columns[index + 1]! + PDF_TABLE_LINE_TOLERANCE)
      const rowIndex = grid.rows.findIndex((top, index) =>
        index < grid.rows.length - 1 &&
        centerY >= top - PDF_TABLE_LINE_TOLERANCE &&
        centerY <= grid.rows[index + 1]! + PDF_TABLE_LINE_TOLERANCE)
      if (columnIndex < 0 || rowIndex < 0) continue
      cellItems[rowIndex]![columnIndex]!.push({ item, bbox: itemBbox })
      matchedItem = true
    }
    // 只要行内有文本项落入网格，整行就由表格接管，避免同一单元格文本重复输出。
    if (!matchedItem && pdfTextItemInsideRegion(line.items[0] ?? { str: '' }, line.bbox, grid.bbox)) {
      remainingLines.push(line)
    }
  }

  const rows: DocumentTableRow[] = cellItems.map((cells, rowIndex) => ({
    rowId: createTableRowId(tableId, rowIndex),
    cells: cells.map((entries, cellIndex) => {
      const cellId = createTableCellId(fingerprint, pageId, tableId, rowIndex, cellIndex)
      const cellLeft = grid.columns[cellIndex]!
      const cellRight = grid.columns[cellIndex + 1]!
      const cellTop = grid.rows[rowIndex]!
      const cellBottom = grid.rows[rowIndex + 1]!
      const sortedEntries = [...entries].sort((left, right) =>
        left.bbox.y - right.bbox.y || left.bbox.x - right.bbox.x)
      const childBlocks: DocumentTextBlock[] = []
      let currentEntries: typeof sortedEntries = []
      let currentLine: PdfLine | undefined
      for (const entry of sortedEntries) {
        const sourceLine = lines.find((line) => line.items.includes(entry.item))
        if (currentLine && sourceLine !== currentLine) {
          childBlocks.push(createPdfTableCellTextBlock(
            currentEntries,
            cellId,
            childBlocks.length,
            currentLine,
            pageWidth,
            bodyFontSize,
            styles,
            lineHeights,
            contentArea,
            cellLeft,
            cellRight,
            cellTop,
            cellBottom
          ))
          currentEntries = []
        }
        currentEntries.push(entry)
        currentLine = sourceLine
      }
      if (currentEntries.length > 0 && currentLine) {
        childBlocks.push(createPdfTableCellTextBlock(
          currentEntries,
          cellId,
          childBlocks.length,
          currentLine,
          pageWidth,
          bodyFontSize,
          styles,
          lineHeights,
          contentArea,
          cellLeft,
          cellRight,
          cellTop,
          cellBottom
        ))
      }
      return { cellId, rowSpan: 1, colSpan: 1, blocks: childBlocks }
    })
  }))

  return {
    table: {
      kind: 'table',
      blockId: tableId,
      readingOrder: 0,
      translatable: true,
      bbox: grid.bbox,
      rows,
      columnWidths: grid.columns.slice(1).map((right, index) =>
        Math.round((right - grid.columns[index]!) * 100) / 100),
      headerRows: rowCount > 1 ? 1 : 0
    },
    remainingLines
  }
}

/**
 * 根据所属单元格与单元格内顺序生成文本区块标识。
 * @param cellId 单元格稳定标识。
 * @param readingOrder 单元格内阅读顺序。
 * @returns 单元格内唯一的文本区块标识。
 * @author zhenghq
 */
export function createPdfTableCellBlockId(cellId: string, readingOrder: number): string {
  return `${cellId}-block-${readingOrder}`
}

/**
 * 从单元格内的文本片段创建文本区块，并保留其原始对齐、字号与行高。
 * @param entries 单元格内的文本项及边界。
 * @param cellId 单元格标识。
 * @param readingOrder 单元格内阅读顺序。
 * @param line 文本项所属的原始行。
 * @param pageWidth 页面宽度。
 * @param bodyFontSize 页面正文主字号。
 * @param styles 字体样式映射。
 * @param lineHeights 行高映射。
 * @param contentArea 页面正文内容区。
 * @param cellLeft 单元格左边界。
 * @param cellRight 单元格右边界。
 * @param cellTop 单元格上边界。
 * @param cellBottom 单元格下边界。
 * @returns 单元格文本区块。
 * @author zhenghq
 */
function createPdfTableCellTextBlock(
  entries: ReadonlyArray<{ item: PdfTextItem; bbox: DocumentBoundingBox }>,
  cellId: string,
  readingOrder: number,
  line: PdfLine,
  pageWidth: number,
  bodyFontSize: number,
  styles: Record<string, PdfTextStyle>,
  lineHeights: ReadonlyMap<PdfLine, number>,
  contentArea: { left: number; right: number; center: number } | undefined,
  cellLeft: number,
  cellRight: number,
  cellTop: number,
  cellBottom: number
): DocumentTextBlock {
  const blockId = createPdfTableCellBlockId(cellId, readingOrder)
  const lineHeight = lineHeights.get(line)
  const runs: DocumentTextRun[] = entries.map(({ item }, index) => {
    const fontStyle = item.fontName ? styles[item.fontName] : undefined
    const style = pdfTextStyle(item, {
      ...fontStyle,
      ...(item.fontName ? { key: item.fontName } : {})
    })
    return {
      runId: createTextRunId(blockId, index),
      text: sanitizeDocumentText(item.str),
      style: lineHeight === undefined ? style : { ...style, lineHeight }
    }
  })
  const bbox = {
    x: Math.max(cellLeft, Math.min(...entries.map((entry) => entry.bbox.x))),
    y: Math.max(cellTop, Math.min(...entries.map((entry) => entry.bbox.y))),
    width: Math.max(1, Math.min(cellRight, Math.max(...entries.map((entry) => entry.bbox.x + entry.bbox.width))) -
      Math.max(cellLeft, Math.min(...entries.map((entry) => entry.bbox.x)))),
    height: Math.max(1, Math.min(cellBottom, Math.max(...entries.map((entry) => entry.bbox.y + entry.bbox.height))) -
      Math.max(cellTop, Math.min(...entries.map((entry) => entry.bbox.y))))
  }
  const primaryFontSize = runs[0]?.style?.fontSize ?? 0
  const textAlign = inferPdfTextAlignment(bbox, pageWidth, primaryFontSize, bodyFontSize, contentArea)
  return {
    kind: 'text',
    blockId,
    readingOrder,
    translatable: true,
    role: 'paragraph',
    bbox,
    ...(textAlign ? { textAlign } : {}),
    runs
  }
}

/**
 * 读取 PDF.js 已加载字体对象的粗细与斜体信息并合并到文本样式映射。
 * @param page PDF.js 页面。
 * @param items 页面文本项。
 * @param styles PDF.js 返回的字体样式映射。
 * @returns 补齐字体名称、粗细与斜体后的新样式映射。
 * @author zhenghq
 */
export function enrichPdfFontStyles(
  page: PdfPage,
  items: readonly PdfTextItem[],
  styles: Record<string, PdfTextStyle>
): Record<string, PdfTextStyle> {
  const result: Record<string, PdfTextStyle> = {}
  for (const [key, style] of Object.entries(styles)) {
    let font: unknown
    try {
      font = page.commonObjs?.get(key)
    } catch {
      font = undefined
    }
    const candidate = font && typeof font === 'object'
      ? font as {
        name?: unknown
        bold?: unknown
        italic?: unknown
        loadedName?: unknown
        cssFontInfo?: { fontWeight?: unknown; italicAngle?: unknown }
      }
      : undefined
    const fontName = typeof candidate?.name === 'string' && candidate.name.trim()
      ? candidate.name
      : typeof candidate?.loadedName === 'string' && candidate.loadedName.trim()
        ? candidate.loadedName
        : typeof style.fontFamily === 'string' ? style.fontFamily : key
    const cssWeight = candidate?.cssFontInfo?.fontWeight
    const cssItalicAngle = candidate?.cssFontInfo?.italicAngle
    const fontWeight = cssWeight === 'bold' || cssWeight === '700' ||
      (typeof cssWeight === 'number' && cssWeight >= 600) ? 700 : undefined
    const flags = pdfFontStyleFlags(key, {
      ...style,
      fontName,
      ...(fontWeight ? { fontWeight } : {}),
      ...(typeof candidate?.bold === 'boolean' ? { bold: candidate.bold } : {}),
      ...(typeof candidate?.italic === 'boolean' ? { italic: candidate.italic } : {}),
      ...(typeof cssItalicAngle === 'number' && cssItalicAngle !== 0 ? { italic: true } : {})
    } as PdfTextStyle)
    result[key] = {
      ...style,
      key,
      fontName,
      ...(flags.fontWeight ? { fontWeight: flags.fontWeight } : {}),
      ...(flags.italic ? { italic: true } : {})
    }
  }
  // 某些 PDF.js 版本只在文本项中暴露字体键；仍按名称补全，保证粗斜体可恢复。
  for (const item of items) {
    if (!item.fontName || result[item.fontName]) continue
    const flags = pdfFontStyleFlags(item.fontName, undefined)
    result[item.fontName] = {
      key: item.fontName,
      fontName: item.fontName,
      ...(flags.fontWeight ? { fontWeight: flags.fontWeight } : {}),
      ...(flags.italic ? { italic: true } : {})
    }
  }
  return result
}
