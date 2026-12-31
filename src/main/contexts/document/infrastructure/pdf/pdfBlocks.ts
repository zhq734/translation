/**
 * PDF 文本块与表格块构建。
 * @author zhenghq
 */

import type { DocumentBlock, DocumentBoundingBox, DocumentTableBlock, DocumentTableCell, DocumentTableRow, DocumentTextBlock, DocumentTextRun } from '../../../../../shared/contexts/document/domain/documentTypes.ts'
import { createDocumentBlockId } from '../../../../../shared/contexts/document/domain/documentTypes.ts'
import { createTableCellId, createTableRowId, createTextRunId } from '../documentParserShared.ts'
import type { PdfTextItem, PdfTextStyle, PdfLine, PdfEmbeddedImageRegion, PdfGridLine, PdfDetectedGrid, PdfDetectedGridRowBand } from './pdfTypes.ts'
import { PDF_TABLE_LINE_TOLERANCE } from './pdfTypes.ts'
import { pdfGridRowBands } from './pdfGridExtraction.ts'
import { inferPdfTableMergedCells } from './pdfTableGridDetection.ts'
import { createPdfItemRuns, pdfTextStyle, textItemBoundingBox } from './pdfTextItems.ts'
import { parsePdfTableOfContentsLine, needsPdfLineSeparator } from './pdfParagraphs.ts'
import { inferPdfTextAlignment, inferPdfTableCellTextAlignment, detectPdfFigureOrTableCaption } from './pdfPageAnalysis.ts'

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
 * @param lineHeight 段落行高。
 * @param contentArea 页面正文内容区。
 * @param role 文本语义角色；代码框文本使用 code，避免译文丢失换行。
 * @param codeFrame 代码框原始边界；仅代码文本块需要携带。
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
  contentArea?: { left: number; right: number; center: number },
  role: DocumentTextBlock['role'] = 'paragraph',
  codeFrame?: DocumentBoundingBox
): DocumentTextBlock {
  const blockId = createDocumentBlockId(fingerprint, pageId, readingOrder, 'text')
  const itemRuns: DocumentTextRun[] = []
  for (const item of items) {
    const fontStyle = item.fontName ? styles[item.fontName] : undefined
    const style = pdfTextStyle(item, {
      ...fontStyle,
      ...(item.fontName ? { key: item.fontName } : {})
    })
    itemRuns.push(...createPdfItemRuns(item,
      lineHeight === undefined ? style : { ...style, lineHeight }, blockId, itemRuns.length))
  }
  const resolvedRole = role === 'paragraph' &&
    detectPdfFigureOrTableCaption(items.map((item) => item.str).join(''))
    ? 'caption'
    : role
  const tocEntry = resolvedRole === 'code'
    ? undefined
    : parsePdfTableOfContentsLine(items.map((item) => item.str).join(''))
  const runs: DocumentTextRun[] = tocEntry
    ? [
        {
          runId: createTextRunId(blockId, 0),
          text: tocEntry.title,
          ...(itemRuns[0]?.style ? { style: { ...itemRuns[0].style } } : {})
        },
        {
          runId: createTextRunId(blockId, 1),
          text: tocEntry.leader,
          ...(itemRuns[0]?.style ? { style: { ...itemRuns[0].style } } : {}),
          protected: true
        },
        {
          runId: createTextRunId(blockId, 2),
          text: tocEntry.pageNumber,
          ...(itemRuns[0]?.style ? { style: { ...itemRuns[0].style } } : {}),
          protected: true
        }
      ]
    : itemRuns
  const primaryFontSize = runs[0]?.style?.fontSize ?? 0
  const textAlign = inferPdfTextAlignment(bbox, pageWidth, primaryFontSize, bodyFontSize, contentArea)
  return {
    kind: 'text',
    blockId,
    readingOrder,
    translatable: true,
    role: resolvedRole,
    bbox,
    ...(textAlign ? { textAlign } : {}),
    runs,
    ...(tocEntry ? { toc: { pageNumber: tocEntry.pageNumber } } : {}),
    ...(codeFrame ? { codeFrame } : {})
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
 * @param imageRegions 页面内嵌图片区域。
 * @param rawGridLines 未合并的原始网格线，用于识别合并单元格边界。
 * @param contentArea 页面正文内容区。
 * @returns 表格区块、未落入网格的文本行及实际输出的真实行带。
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
  imageRegions: readonly PdfEmbeddedImageRegion[],
  rawGridLines: readonly PdfGridLine[],
  contentArea?: { left: number; right: number; center: number }
): {
  table: DocumentTableBlock
  remainingLines: PdfLine[]
  rowBands: PdfDetectedGridRowBand[]
} {
  const tableId = createDocumentBlockId(fingerprint, pageId, 0, 'table')
  const rowBands = pdfGridRowBands(grid)
  const rowCount = Math.max(1, rowBands.length)
  const columnCount = Math.max(1, grid.columns.length - 1)
  const mergedCells = inferPdfTableMergedCells(grid, rowBands, rawGridLines)
  const cellOwner = Array.from({ length: rowCount }, (_, rowIndex) =>
    Array.from({ length: columnCount }, (_, columnIndex) => ({ rowIndex, columnIndex })))
  for (const mergedCell of mergedCells) {
    for (let rowOffset = 0; rowOffset < mergedCell.rowSpan; rowOffset += 1) {
      for (let columnOffset = 0; columnOffset < mergedCell.colSpan; columnOffset += 1) {
        cellOwner[mergedCell.rowIndex + rowOffset]![mergedCell.columnIndex + columnOffset] = {
          rowIndex: mergedCell.rowIndex,
          columnIndex: mergedCell.columnIndex
        }
      }
    }
  }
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
      // 长首列文本可能越过列边界伸入下一列。按左边界归属能保留单元格的
      // 原始列语义；只有左边界落在容差之外时才用中心点兜底。
      const leftColumnIndex = grid.columns.findIndex((left, index) =>
        index < grid.columns.length - 1 &&
        itemBbox.x >= left - PDF_TABLE_LINE_TOLERANCE &&
        itemBbox.x < grid.columns[index + 1]! - PDF_TABLE_LINE_TOLERANCE)
      const centerColumnIndex = leftColumnIndex >= 0
        ? leftColumnIndex
        : grid.columns.findIndex((left, index) =>
        index < grid.columns.length - 1 &&
        centerX >= left - PDF_TABLE_LINE_TOLERANCE &&
        centerX < grid.columns[index + 1]! - PDF_TABLE_LINE_TOLERANCE)
      const rowIndex = rowBands.findIndex((band) =>
        centerY >= band.top - PDF_TABLE_LINE_TOLERANCE &&
        centerY <= band.bottom + PDF_TABLE_LINE_TOLERANCE)
      if (centerColumnIndex < 0 || rowIndex < 0) continue
      const owner = cellOwner[rowIndex]![centerColumnIndex]!
      cellItems[owner.rowIndex]![owner.columnIndex]!.push({ item, bbox: itemBbox })
      matchedItem = true
    }
    // 只要行内有文本项落入网格，整行就由表格接管，避免同一单元格文本重复输出。
    if (!matchedItem && pdfTextItemInsideRegion(line.items[0] ?? { str: '' }, line.bbox, grid.bbox)) {
      remainingLines.push(line)
    }
  }

  // 表头扩展会产生带真实空白间隔的稀疏行带，必须只输出含文本或图片的
  // 真实行，否则译文表格会出现额外空行并拉大表头间距。普通闭合网格的
  // 空行可能承载图片或表单结构，仍需完整保留，避免破坏原始行列。
  const imageRowIndexes = new Set<number>()
  for (const region of imageRegions) {
    const imageCell = pdfTableCellIndexForRegion(grid, region, rowBands)
    if (imageCell) imageRowIndexes.add(imageCell.rowIndex)
  }
  const sourceRowIndexes = cellItems.flatMap((cells, sourceRowIndex) =>
    !grid.rowBands ||
    cells.some((entries) => entries.length > 0) ||
    imageRowIndexes.has(sourceRowIndex)
      ? [sourceRowIndex]
      : [])
  // 合并单元格可能只占据一个物理行，但文本或图片位于其覆盖区内的其他行。
  // 稀疏行带裁剪时必须保留所有合并区域的起始行，否则第二行会被提前丢弃。
  for (const mergedCell of mergedCells) {
    if (!sourceRowIndexes.includes(mergedCell.rowIndex)) sourceRowIndexes.push(mergedCell.rowIndex)
  }
  sourceRowIndexes.sort((left, right) => left - right)
  const outputRowBands = sourceRowIndexes.map((sourceRowIndex) => ({
    ...rowBands[sourceRowIndex]!
  }))
  const lineByItem = new Map<PdfTextItem, PdfLine>()
  for (const line of lines) {
    for (const item of line.items) lineByItem.set(item, line)
  }
  const rows: DocumentTableRow[] = sourceRowIndexes.map((sourceRowIndex, rowIndex) => {
    const cells: DocumentTableCell[] = []
    for (let cellIndex = 0; cellIndex < columnCount; cellIndex += 1) {
      const owner = cellOwner[sourceRowIndex]![cellIndex]!
      if (owner.rowIndex !== sourceRowIndex || owner.columnIndex !== cellIndex) continue
      const mergedCell = mergedCells.find((candidate) =>
        candidate.rowIndex === owner.rowIndex && candidate.columnIndex === owner.columnIndex)
      const sourceSpanRows = mergedCell?.rowSpan ?? 1
      const sourceSpanColumns = mergedCell?.colSpan ?? 1
      const outputSpanRows = sourceRowIndexes.filter((candidate) =>
        candidate >= sourceRowIndex && candidate < sourceRowIndex + sourceSpanRows).length
      const cellId = createTableCellId(fingerprint, pageId, tableId, rowIndex, cellIndex)
      const cellLeft = grid.columns[cellIndex]!
      const cellRight = grid.columns[cellIndex + sourceSpanColumns]!
      const cellTop = rowBands[sourceRowIndex]!.top
      const lastSourceRow = sourceRowIndex + sourceSpanRows - 1
      const cellBottom = rowBands[lastSourceRow]!.bottom
      const sortedEntries = [...cellItems[sourceRowIndex]![cellIndex]!].sort((left, right) =>
        left.bbox.y - right.bbox.y || left.bbox.x - right.bbox.x)
      const childBlocks: DocumentTextBlock[] = []
      if (sortedEntries.length > 0) {
        const pageNumberSplit = findPdfTableCellPageNumberSplit(
          sortedEntries,
          lineByItem,
          cellRight
        )
        if (pageNumberSplit === undefined) {
          childBlocks.push(createPdfTableCellTextBlock(
            sortedEntries,
            cellId,
            0,
            lineByItem,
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
        } else {
          childBlocks.push(
            createPdfTableCellTextBlock(
              sortedEntries.slice(0, pageNumberSplit),
              cellId,
              0,
              lineByItem,
              pageWidth,
              bodyFontSize,
              styles,
              lineHeights,
              contentArea,
              cellLeft,
              cellRight,
              cellTop,
              cellBottom
            ),
            createPdfTableCellTextBlock(
              sortedEntries.slice(pageNumberSplit),
              cellId,
              1,
              lineByItem,
              pageWidth,
              bodyFontSize,
              styles,
              lineHeights,
              contentArea,
              cellLeft,
              cellRight,
              cellTop,
              cellBottom,
              true,
              false
            )
          )
        }
      }
      cells.push({
        cellId,
        rowSpan: Math.max(1, outputSpanRows),
        colSpan: sourceSpanColumns,
        blocks: childBlocks
      })
    }
    return {
      rowId: createTableRowId(tableId, rowIndex),
      cells
    }
  })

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
      headerRows: rows.length > 1 ? 1 : 0
    },
    remainingLines,
    rowBands: outputRowBands
  }
}

/**
 * 根据图片与单元格的最大重叠面积确定其所属的表格行列。
 * @param grid 已识别的表格网格。
 * @param region 页面内嵌图片区域。
 * @returns 图片所属的行列索引；图片未与网格有效重叠时返回 undefined。
 * @author zhenghq
 */
export function pdfTableCellIndexForRegion(
  grid: PdfDetectedGrid,
  region: PdfEmbeddedImageRegion,
  rowBands: readonly PdfDetectedGridRowBand[] = pdfGridRowBands(grid)
): { rowIndex: number; cellIndex: number } | undefined {
  const left = region.bbox.x
  const right = region.bbox.x + region.bbox.width
  const top = region.bbox.y
  const bottom = region.bbox.y + region.bbox.height
  const centerX = left + region.bbox.width / 2
  const centerY = top + region.bbox.height / 2
  const imageArea = Math.max(1, region.bbox.width * region.bbox.height)
  let best: { rowIndex: number; cellIndex: number; overlap: number } | undefined
  for (let rowIndex = 0; rowIndex < rowBands.length; rowIndex += 1) {
    const cellTop = rowBands[rowIndex]!.top
    const cellBottom = rowBands[rowIndex]!.bottom
    for (let cellIndex = 0; cellIndex < grid.columns.length - 1; cellIndex += 1) {
      const cellLeft = grid.columns[cellIndex]!
      const cellRight = grid.columns[cellIndex + 1]!
      const overlapWidth = Math.max(0, Math.min(right, cellRight) - Math.max(left, cellLeft))
      const overlapHeight = Math.max(0, Math.min(bottom, cellBottom) - Math.max(top, cellTop))
      const overlap = overlapWidth * overlapHeight
      const centerInside = centerX >= cellLeft - PDF_TABLE_LINE_TOLERANCE &&
        centerX <= cellRight + PDF_TABLE_LINE_TOLERANCE &&
        centerY >= cellTop - PDF_TABLE_LINE_TOLERANCE &&
        centerY <= cellBottom + PDF_TABLE_LINE_TOLERANCE
      // 页眉 logo 可能只与表格顶边接触 1～2pt。仅有正面积不足以证明图片
      // 属于单元格，必须让中心点落入单元格，或至少 60% 的图片面积被覆盖。
      if ((centerInside || overlap / imageArea >= 0.6) &&
        (!best || overlap > best.overlap)) {
        best = { rowIndex, cellIndex, overlap }
      }
    }
  }
  return best ? { rowIndex: best.rowIndex, cellIndex: best.cellIndex } : undefined
}

/**
 * 在表格中按物理行列查找包含该位置的单元格；跨行或跨列单元格会覆盖多个位置。
 * @param table 目标表格。
 * @param rowIndex 物理行索引。
 * @param cellIndex 物理列索引。
 * @returns 包含该位置的单元格；坐标超出表格结构时返回 undefined。
 * @author zhenghq
 */
function pdfTableCellAtPosition(
  table: DocumentTableBlock,
  rowIndex: number,
  cellIndex: number
): DocumentTableCell | undefined {
  if (rowIndex < 0 || cellIndex < 0) return undefined
  const rowCount = table.rows.length
  const columnCount = Math.max(1, ...table.rows.map((row) =>
    row.cells.reduce((sum, cell) => sum + Math.max(1, cell.colSpan), 0)))
  if (rowIndex >= rowCount || cellIndex >= columnCount) return undefined
  const occupied = Array.from({ length: rowCount }, () =>
    Array.from({ length: columnCount }, () => false))
  for (let currentRow = 0; currentRow < rowCount; currentRow += 1) {
    let currentColumn = 0
    for (const cell of table.rows[currentRow]!.cells) {
      while (currentColumn < columnCount && occupied[currentRow]![currentColumn]) {
        currentColumn += 1
      }
      if (currentColumn >= columnCount) break
      const colSpan = Math.max(1, Math.min(cell.colSpan, columnCount - currentColumn))
      const rowSpan = Math.max(1, Math.min(cell.rowSpan, rowCount - currentRow))
      const containsTarget = rowIndex >= currentRow && rowIndex < currentRow + rowSpan &&
        cellIndex >= currentColumn && cellIndex < currentColumn + colSpan
      if (containsTarget) return cell
      for (let rowOffset = 0; rowOffset < rowSpan; rowOffset += 1) {
        for (let columnOffset = 0; columnOffset < colSpan; columnOffset += 1) {
          occupied[currentRow + rowOffset]![currentColumn + columnOffset] = true
        }
      }
      currentColumn += colSpan
    }
  }
  return undefined
}

/**
 * 将图片区块按页面坐标插入表格单元格，并保持单元格内阅读顺序。
 * @param table 目标表格。
 * @param rowIndex 目标行索引。
 * @param cellIndex 目标列索引。
 * @param block 待插入的图片区块。
 * @returns 成功插入时返回 true。
 * @author zhenghq
 */
export function appendPdfTableCellBlock(
  table: DocumentTableBlock,
  rowIndex: number,
  cellIndex: number,
  block: DocumentBlock
): boolean {
  const cell = pdfTableCellAtPosition(table, rowIndex, cellIndex)
  if (!cell) return false
  cell.blocks.push(block)
  cell.blocks.sort((left, right) => {
    const leftY = left.bbox?.y ?? Number.POSITIVE_INFINITY
    const rightY = right.bbox?.y ?? Number.POSITIVE_INFINITY
    if (leftY !== rightY) return leftY - rightY
    return (left.bbox?.x ?? Number.POSITIVE_INFINITY) -
      (right.bbox?.x ?? Number.POSITIVE_INFINITY)
  })
  return true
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
 * @param lineByItem 文本项到原始视觉行的映射，用于逐行保留行高与换行分隔。
 * @param pageWidth 页面宽度。
 * @param bodyFontSize 页面正文主字号。
 * @param styles 字体样式映射。
 * @param lineHeights 行高映射。
 * @param contentArea 页面正文内容区。
 * @param cellLeft 单元格左边界。
 * @param cellRight 单元格右边界。
 * @param cellTop 单元格上边界。
 * @param cellBottom 单元格下边界。
 * @param forceRightAlign 是否强制右对齐。
 * @param protectRuns 是否保护文本片段，受保护片段不参与翻译和手改。
 * @returns 单元格文本区块。
 * @author zhenghq
 */
function createPdfTableCellTextBlock(
  entries: ReadonlyArray<{ item: PdfTextItem; bbox: DocumentBoundingBox }>,
  cellId: string,
  readingOrder: number,
  lineByItem: ReadonlyMap<PdfTextItem, PdfLine>,
  pageWidth: number,
  bodyFontSize: number,
  styles: Record<string, PdfTextStyle>,
  lineHeights: ReadonlyMap<PdfLine, number>,
  contentArea: { left: number; right: number; center: number } | undefined,
  cellLeft: number,
  cellRight: number,
  cellTop: number,
  cellBottom: number,
  forceRightAlign = false,
  protectRuns = false
): DocumentTextBlock {
  const blockId = createPdfTableCellBlockId(cellId, readingOrder)
  const runs: DocumentTextRun[] = []
  let previousLine: PdfLine | undefined
  let currentLineText = ''
  for (const { item } of entries) {
    const line = lineByItem.get(item)
    if (line && previousLine && line !== previousLine) {
      const separator = needsPdfLineSeparator(currentLineText, item.str) ? ' ' : ''
      if (separator && runs.length > 0) {
        runs[runs.length - 1]!.text = `${runs[runs.length - 1]!.text}${separator}`
      }
      currentLineText = ''
    }
    if (!previousLine) previousLine = line
    currentLineText += item.str
    const fontStyle = item.fontName ? styles[item.fontName] : undefined
    const style = pdfTextStyle(item, {
      ...fontStyle,
      ...(item.fontName ? { key: item.fontName } : {})
    })
    const lineHeight = line ? lineHeights.get(line) : undefined
    runs.push(...createPdfItemRuns(item,
      lineHeight === undefined ? style : { ...style, lineHeight }, blockId, runs.length).map(run => ({
      ...run,
      ...(protectRuns ? { protected: true } : {})
    })))
  }
  const bbox = {
    x: Math.max(cellLeft, Math.min(...entries.map((entry) => entry.bbox.x))),
    y: Math.max(cellTop, Math.min(...entries.map((entry) => entry.bbox.y))),
    width: Math.max(1, Math.min(cellRight, Math.max(...entries.map((entry) => entry.bbox.x + entry.bbox.width))) -
      Math.max(cellLeft, Math.min(...entries.map((entry) => entry.bbox.x)))),
    height: Math.max(1, Math.min(cellBottom, Math.max(...entries.map((entry) => entry.bbox.y + entry.bbox.height))) -
      Math.max(cellTop, Math.min(...entries.map((entry) => entry.bbox.y))))
  }
  const primaryFontSize = runs[0]?.style?.fontSize ?? 0
  const text = runs.map((run) => run.text).join('')
  const textAlign = forceRightAlign
    ? 'right' as const
    : inferPdfTableCellTextAlignment(bbox, cellLeft, cellRight, primaryFontSize, text)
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
 * 判断表格单元格文本项之间是否足以证明正文和页码属于两个独立文本块。
 * @param entries 单元格内按阅读顺序排列的文本项。
 * @param lineByItem 文本项到原始视觉行的映射。
 * @param cellRight 单元格右边界。
 * @returns 需要拆分时返回页码起始索引；否则返回 undefined。
 * @author zhenghq
 */
function findPdfTableCellPageNumberSplit(
  entries: ReadonlyArray<{ item: PdfTextItem; bbox: DocumentBoundingBox }>,
  lineByItem: ReadonlyMap<PdfTextItem, PdfLine>,
  cellRight: number
): number | undefined {
  if (entries.length < 2) return undefined
  for (let index = entries.length - 1; index > 0; index -= 1) {
    const pageNumberText = entries.slice(index).map((entry) => entry.item.str).join('').trim()
    if (!/^\d+\s*[页⻚]$/u.test(pageNumberText)) continue
    // 表格中的页码拆分只适用于“实质正文 + 页码”。只有破折号、分隔线或空白时，
    // 页数本身就是单元格内容，不能拆成正文与页码，否则会破坏翻译和手改。
    const textBeforePageNumber = entries.slice(0, index)
      .map((entry) => entry.item.str)
      .join('')
    if (!/[\p{L}\p{N}]/u.test(textBeforePageNumber)) continue
    // 正文和页数只有存在明显视觉间距时才是同一单元格内的两个独立文本块；
    // 紧邻文本属于正文句子的一部分，拆块会让用户无法按原语义整块编辑。
    const previousBeforePageNumber = entries[index - 1]!
    const textPageGap = entries[index]!.bbox.x -
      (previousBeforePageNumber.bbox.x + previousBeforePageNumber.bbox.width)
    if (textPageGap < 24) continue
    const pageNumber = entries[index]!
    const pageNumberLine = lineByItem.get(pageNumber.item)
    if (!pageNumberLine) continue
    // 页码后缀必须完整位于同一视觉行；跨行的数字和“页”不是页码。
    if (entries.slice(index).some((entry) => lineByItem.get(entry.item) !== pageNumberLine)) continue
    // “程序鉴别材料-一般交存60页 / 文档鉴别材料-一般交存17页”这类多行正文
    // 每行都可能以页数结尾。若前一行也以页数结尾，当前项属于正文材料页数，
    // 不能按单元格页码保护，否则会破坏正文的翻译与重排。
    const earlierLineTexts = new Map<PdfLine, string>()
    for (const entry of entries.slice(0, index)) {
      const line = lineByItem.get(entry.item)
      if (!line || line === pageNumberLine) continue
      earlierLineTexts.set(line, `${earlierLineTexts.get(line) ?? ''}${entry.item.str}`)
    }
    if ([...earlierLineTexts.values()].some((text) => /\d+\s*[页⻚]\s*$/u.test(text))) continue
    // 页码本身也可能被 PDF.js 拆成数字和“页”两个相邻片段，因此从右侧
    // 页码片段向左查找真正的大间隙，不能只比较紧邻的前一个文本项。
    let splitIndex = index
    let previous = entries[splitIndex - 1]
    while (previous && lineByItem.get(previous.item) === pageNumberLine) {
      const current = entries[splitIndex]!
      const gap = current.bbox.x - (previous.bbox.x + previous.bbox.width)
      if (gap >= Math.max(24, (current.item.height ?? 0) * 2.5)) break
      splitIndex -= 1
      previous = entries[splitIndex - 1]
    }
    if (!previous) continue
    const gap = entries[splitIndex]!.bbox.x - (previous.bbox.x + previous.bbox.width)
    const fontSize = Math.max(
      previous.item.height ?? 0,
      pageNumber.item.height ?? 0,
      previous.item.transform?.[0] ?? 0,
      pageNumber.item.transform?.[0] ?? 0
    )
    // 页码可能被拆成数字和“页”多个片段，必须使用整段后缀的最右边界判断是否贴右。
    const pageNumberRight = Math.max(...entries.slice(index).map((entry) =>
      entry.bbox.x + entry.bbox.width))
    if (gap < Math.max(24, fontSize * 2.5)) continue
    if (Math.abs(pageNumberRight - cellRight) > Math.max(6, fontSize * 0.8)) continue
    return splitIndex
  }
  return undefined
}
