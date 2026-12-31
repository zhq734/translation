/**
 * PDF 表格网格与列边界检测。
 * @author zhenghq
 */

import type { PdfLine, PdfGridLine, PdfDetectedGrid, PdfDetectedGridRowBand, PdfTableMergedCell, PdfTextColumnCluster } from './pdfTypes.ts'
import { PDF_MIN_TABLE_LINE_LENGTH, PDF_TABLE_LINE_TOLERANCE, PDF_MIN_TABLE_SIZE } from './pdfTypes.ts'
import { fontSizeFromTransform } from './pdfRuntime.ts'
import { mergePdfGridCoordinates, pdfGridBoundaryCovered } from './pdfGridExtraction.ts'
import { pdfLineCenterInsideGrid } from './pdfCodeFrameDetection.ts'
import { textItemBoundingBox } from './pdfTextItems.ts'

/**
 * 根据原始网格线在单元格范围内的缺失情况推断合并单元格。
 * 只有同一条边界在表格其他位置存在时才允许扩展，避免把完全没有分隔线的
 * 单列表格误判成所有行或列合并。
 * @param grid 已识别表格网格。
 * @param rowBands 实际表格行带。
 * @param rawLines 未裁剪、未合并的原始网格线。
 * @returns 互不重叠的合并单元格区域；没有合并时返回空数组。
 * @author zhenghq
 */
export function inferPdfTableMergedCells(
  grid: PdfDetectedGrid,
  rowBands: readonly PdfDetectedGridRowBand[],
  rawLines: readonly PdfGridLine[]
): PdfTableMergedCell[] {
  const rowCount = rowBands.length
  const columnCount = Math.max(0, grid.columns.length - 1)
  if (rowCount < 1 || columnCount < 1) return []
  const verticalLines = rawLines.filter((line) => line.orientation === 'vertical')
  const horizontalLines = rawLines.filter((line) => line.orientation === 'horizontal')
  const occupied = Array.from({ length: rowCount }, () =>
    Array.from({ length: columnCount }, () => false))
  const merged: PdfTableMergedCell[] = []
  for (let rowIndex = 0; rowIndex < rowCount; rowIndex += 1) {
    for (let columnIndex = 0; columnIndex < columnCount; columnIndex += 1) {
      if (occupied[rowIndex]![columnIndex]) continue
      let rowSpan = 1
      let colSpan = 1
      let changed = true
      while (changed) {
        changed = false
        const right = columnIndex + colSpan
        if (right < columnCount) {
          const boundary = grid.columns[right]!
          const rowTop = rowBands[rowIndex]!.top
          const rowBottom = rowBands[rowIndex + rowSpan - 1]!.bottom
          const boundaryExists = verticalLines.some((line) =>
            Math.abs(line.position - boundary) <= PDF_TABLE_LINE_TOLERANCE)
          if (boundaryExists &&
            !pdfGridBoundaryCovered(verticalLines, 'vertical', boundary, rowTop, rowBottom)) {
            colSpan += 1
            changed = true
          }
        }
        const bottom = rowIndex + rowSpan
        if (bottom < rowCount) {
          const boundary = rowBands[bottom]!.top
          const left = grid.columns[columnIndex]!
          const rightEdge = grid.columns[columnIndex + colSpan]!
          const boundaryExists = horizontalLines.some((line) =>
            Math.abs(line.position - boundary) <= PDF_TABLE_LINE_TOLERANCE)
          if (boundaryExists &&
            !pdfGridBoundaryCovered(horizontalLines, 'horizontal', boundary, left, rightEdge)) {
            rowSpan += 1
            changed = true
          }
        }
      }
      if (rowSpan === 1 && colSpan === 1) continue
      for (let rowOffset = 0; rowOffset < rowSpan; rowOffset += 1) {
        for (let columnOffset = 0; columnOffset < colSpan; columnOffset += 1) {
          occupied[rowIndex + rowOffset]![columnIndex + columnOffset] = true
        }
      }
      merged.push({ rowIndex, columnIndex, rowSpan, colSpan })
    }
  }
  return merged
}

/**
 * 修正被表单外框拉长的候选表格底边。
 * 数据表内部列线应在最后一行结束；若底部横线只由左右外框竖线继续支撑，
 * 说明它是表单容器底边而不是表格行线，表格范围应止于内部列线终点。
 * @param grid 候选表格网格。
 * @param lines 页面全部去重线段。
 * @param textLines 页面文本行；最后一行仍有文本时不能裁掉该行。
 * @returns 修正底边后的网格；无需修正时返回原网格。
 * @author zhenghq
 */
export function trimPdfFormContainerBottom(
  grid: PdfDetectedGrid,
  lines: readonly PdfGridLine[],
  textLines: readonly PdfLine[] = []
): PdfDetectedGrid {
  const bottom = grid.bbox.y + grid.bbox.height
  if (grid.rows.length < 2) return grid
  const vertical = lines.filter((line) => line.orientation === 'vertical')
  const horizontal = lines.filter((line) => line.orientation === 'horizontal')
  const gridRight = grid.bbox.x + grid.bbox.width
  // PDF 生成器会把同一条内部列线拆成多个首尾相接或不连续的小段。
  // 先按列位置收集全部片段，再取该列真实终点；不能只检查从表头附近
  // 开始的片段，否则会把数据表误裁到第一段内部列线的末尾。
  const interiorPositions = grid.columns.filter((column) =>
    column > grid.bbox.x + PDF_TABLE_LINE_TOLERANCE &&
    column < gridRight - PDF_TABLE_LINE_TOLERANCE)
  const interiorLines = interiorPositions.flatMap((position) => vertical.filter((line) =>
    Math.abs(line.position - position) <= PDF_TABLE_LINE_TOLERANCE &&
    line.end > grid.bbox.y + PDF_TABLE_LINE_TOLERANCE &&
    line.start < bottom - PDF_TABLE_LINE_TOLERANCE))
  if (interiorLines.length === 0) return grid
  const rawInteriorBottom = Math.max(...interiorLines.map((line) => line.end))
  // 原始线段可能因线宽或 PDF 坐标精度比最后一条行线多出不到 1pt。
  // 将终点吸附到最近的真实行边界，避免表格高度出现细微误差。
  const snappedInteriorBottom = grid.rows.reduce((nearest, row) =>
    Math.abs(row - rawInteriorBottom) < Math.abs(nearest - rawInteriorBottom) ? row : nearest,
  grid.rows[0]!)
  const interiorBottom = Math.abs(snappedInteriorBottom - rawInteriorBottom) <=
    PDF_TABLE_LINE_TOLERANCE ? snappedInteriorBottom : rawInteriorBottom
  if (interiorBottom >= bottom - PDF_TABLE_LINE_TOLERANCE) return grid
  const borderLines = vertical.filter((line) =>
    (Math.abs(line.position - grid.bbox.x) <= PDF_TABLE_LINE_TOLERANCE ||
      Math.abs(line.position - (grid.bbox.x + grid.bbox.width)) <= PDF_TABLE_LINE_TOLERANCE) &&
    line.end >= bottom - PDF_TABLE_LINE_TOLERANCE)
  if (borderLines.length < 2) return grid
  // 承诺书、签名和日期常位于表单外框内，仅凭“待裁区域还有文本”不能证明
  // 数据表仍在延续。内部列线之后若还存在完整行线，且该行包含文本，才说明
  // 只是该列在合并单元格中中断，表格仍应保留。承诺书区域只有外框底边，
  // 不会形成内部完整行线，因此仍会按内部列线终点裁剪。
  const hasTextBelowInterior = textLines.some((line) => {
    const centerY = line.bbox.y + line.bbox.height / 2
    return centerY > interiorBottom + PDF_TABLE_LINE_TOLERANCE &&
      centerY < bottom - PDF_TABLE_LINE_TOLERANCE &&
      line.bbox.x + line.bbox.width >= grid.bbox.x - PDF_TABLE_LINE_TOLERANCE &&
      line.bbox.x <= gridRight + PDF_TABLE_LINE_TOLERANCE
  })
  const rowHeights = grid.rows.slice(1).map((row, index) => row - grid.rows[index]!)
    .filter((height) => height > PDF_TABLE_LINE_TOLERANCE)
  const typicalRowHeight = rowHeights.length > 0 ? Math.min(...rowHeights) : PDF_MIN_TABLE_SIZE
  const immediateBottomLimit = interiorBottom +
    Math.max(typicalRowHeight * 1.5, PDF_MIN_TABLE_SIZE) + PDF_TABLE_LINE_TOLERANCE
  const hasCompleteRowBelowInterior = horizontal.some((line) =>
    line.position > interiorBottom + PDF_TABLE_LINE_TOLERANCE &&
    (line.position < bottom - PDF_TABLE_LINE_TOLERANCE || line.position <= immediateBottomLimit) &&
    line.start <= grid.bbox.x + PDF_TABLE_LINE_TOLERANCE &&
    line.end >= gridRight - PDF_TABLE_LINE_TOLERANCE &&
    pdfHorizontalLineHasVerticalSupports(line, vertical))
  if (hasTextBelowInterior && hasCompleteRowBelowInterior) return grid
  const rows = grid.rows.filter((row) => row <= interiorBottom + PDF_TABLE_LINE_TOLERANCE)
  if (rows.length < 2) return grid
  const nextBottom = rows[rows.length - 1]!
  return {
    bbox: { ...grid.bbox, height: nextBottom - grid.bbox.y },
    columns: [...grid.columns],
    rows,
    ...(grid.rowBands
      ? {
          rowBands: grid.rowBands
            .filter((band) => band.bottom <= nextBottom + PDF_TABLE_LINE_TOLERANCE)
            .map((band) => ({ ...band }))
        }
      : {})
  }
}

/**
 * 判断水平网格线两端是否与竖线相接。
 * 表格行线必须在左右边界处闭合，签名区等只覆盖部分页面的横线不能把表格向下扩展。
 * @param line 待校验的水平线。
 * @param verticalLines 页面全部竖直线。
 * @returns 两端都能找到相接竖线时返回 true。
 * @author zhenghq
 */
function pdfHorizontalLineHasVerticalSupports(
  line: PdfGridLine,
  verticalLines: readonly PdfGridLine[]
): boolean {
  const hasSupportAt = (x: number): boolean => verticalLines.some((vertical) =>
    Math.abs(vertical.position - x) <= PDF_TABLE_LINE_TOLERANCE &&
    vertical.start <= line.position + PDF_TABLE_LINE_TOLERANCE &&
    vertical.end >= line.position - PDF_TABLE_LINE_TOLERANCE)
  return hasSupportAt(line.start) && hasSupportAt(line.end)
}

/**
 * 判断局部水平线两端是否由贯穿候选表格上下边界的竖线支撑。
 * 该约束只用于内部局部行线，防止页面外框把表格内部横线错误吸收成自己的行带。
 * @param line 待校验的局部水平线。
 * @param top 候选表格顶边。
 * @param bottom 候选表格底边。
 * @param verticalLines 页面全部竖直线。
 * @returns 两端都有贯穿候选表格的竖线支撑时返回 true。
 * @author zhenghq
 */
function pdfLocalHorizontalLineHasSpanningSupports(
  line: PdfGridLine,
  top: number,
  bottom: number,
  verticalLines: readonly PdfGridLine[]
): boolean {
  const hasSupportAt = (x: number): boolean => verticalLines.some((vertical) =>
    Math.abs(vertical.position - x) <= PDF_TABLE_LINE_TOLERANCE &&
    vertical.start <= top + PDF_TABLE_LINE_TOLERANCE &&
    vertical.end >= bottom - PDF_TABLE_LINE_TOLERANCE)
  return hasSupportAt(line.start) && hasSupportAt(line.end)
}

/**
 * 判断候选表格的内部列线是否具有有效表格跨度。
 * 表单外框左右竖线会一直延伸到容器底部，即使内部列线早已结束，
 * 也能为容器底线提供端点支撑；因此不能只凭左右边框判定底边闭合。
 * 合并单元格会让列线只覆盖部分行，但该列线必须覆盖候选首个行带，
 * 或在候选底边结束；从表头下方开始且提前结束的线仍按表单容器线排除。
 * @param columns 候选表格的列边界。
 * @param left 候选表格左边界。
 * @param right 候选表格右边界。
 * @param top 候选表格顶边。
 * @param firstRowBottom 候选首个行带的底边。
 * @param bottom 候选表格底边。
 * @param verticalLines 页面全部竖直线。
 * @returns 无内部列线或至少一条内部列线具有表格跨度时返回 true。
 * @author zhenghq
 */
function pdfGridInteriorColumnHasTableSpan(
  columns: readonly number[],
  left: number,
  right: number,
  top: number,
  firstRowBottom: number,
  bottom: number,
  verticalLines: readonly PdfGridLine[]
): boolean {
  const interiorColumns = columns.filter((column) =>
    column > left + PDF_TABLE_LINE_TOLERANCE &&
    column < right - PDF_TABLE_LINE_TOLERANCE)
  if (interiorColumns.length === 0) return true
  return interiorColumns.some((column) => verticalLines.some((line) =>
    Math.abs(line.position - column) <= PDF_TABLE_LINE_TOLERANCE &&
    (line.end >= bottom - PDF_TABLE_LINE_TOLERANCE ||
      (line.start <= top + PDF_TABLE_LINE_TOLERANCE &&
        line.end >= firstRowBottom - PDF_TABLE_LINE_TOLERANCE))))
}

/**
 * 从闭合横纵网格中提取表格边界与行列分隔线。
 * 仅有一条横线或网格未闭合时返回空数组，避免把普通边框识别为表格。
 * 表头分隔线可能只覆盖部分列，因此同时从横线端点和贯穿竖线恢复列边界。
 * @param lines 去重后的页面线段。
 * @param textLines 页面文本行，用于避免裁掉仍有数据的最后一行。
 * @returns 所有候选表格网格，调用方负责排除页面外框并过滤嵌套网格。
 * @author zhenghq
 */
export function detectPdfTableGrids(
  lines: readonly PdfGridLine[],
  textLines: readonly PdfLine[] = []
): PdfDetectedGrid[] {
  const horizontal = lines.filter((line) => line.orientation === 'horizontal')
  const vertical = lines.filter((line) => line.orientation === 'vertical')
  if (horizontal.length < 2 || vertical.length < 2) return []
  const grids: PdfDetectedGrid[] = []
  for (const top of horizontal) {
    for (const bottom of horizontal) {
      if (bottom.position <= top.position + PDF_TABLE_LINE_TOLERANCE) continue
      const left = Math.min(top.start, bottom.start)
      const right = Math.max(top.end, bottom.end)
      const rowLines = horizontal.filter((line) =>
        line.position >= top.position - PDF_TABLE_LINE_TOLERANCE &&
        line.position <= bottom.position + PDF_TABLE_LINE_TOLERANCE &&
        pdfHorizontalLineHasVerticalSupports(line, vertical) &&
        // 上下外框必须覆盖候选表格的完整宽度；内部横线可以只覆盖部分列，
        // 用于表达跨行合并单元格形成的 T 形边界。局部线两端仍须由竖线支撑，
        // 以免把签名线、装饰线等普通横线误当成表格行线。
        ((line.start <= left + PDF_TABLE_LINE_TOLERANCE &&
          line.end >= right - PDF_TABLE_LINE_TOLERANCE) ||
          (line.start >= left - PDF_TABLE_LINE_TOLERANCE &&
            line.end <= right + PDF_TABLE_LINE_TOLERANCE &&
            line.end - line.start > PDF_TABLE_LINE_TOLERANCE &&
            pdfLocalHorizontalLineHasSpanningSupports(
              line,
              top.position,
              bottom.position,
              vertical
            ))))
      if (rowLines.length < 2) continue
      const columnLines = vertical.filter((line) =>
        line.position >= left - PDF_TABLE_LINE_TOLERANCE &&
        line.position <= right + PDF_TABLE_LINE_TOLERANCE &&
        line.start <= bottom.position + PDF_TABLE_LINE_TOLERANCE &&
        line.end >= top.position - PDF_TABLE_LINE_TOLERANCE)
      const borderColumnLines = columnLines.filter((line) =>
        line.start <= top.position + PDF_TABLE_LINE_TOLERANCE &&
        line.end >= bottom.position - PDF_TABLE_LINE_TOLERANCE)
      if (borderColumnLines.length < 2) continue
      const columns = mergePdfGridCoordinates([
        left,
        right,
        ...borderColumnLines.map((line) => line.position),
        ...columnLines
          .filter((line) => !borderColumnLines.includes(line))
          .map((line) => line.position)
      ])
      const rows = mergePdfGridCoordinates(rowLines.map((line) => line.position))
      if (columns.length < 2 || rows.length < 2) continue
      const topPosition = rows[0]!
      const bottomPosition = rows[rows.length - 1]!
      const firstRowBottom = rows[1]!
      if (!pdfGridInteriorColumnHasTableSpan(
        columns,
        left,
        right,
        topPosition,
        firstRowBottom,
        bottomPosition,
        vertical
      )) continue
      const bbox = {
        x: left,
        y: topPosition,
        width: right - left,
        height: bottomPosition - topPosition
      }
      if (bbox.width < PDF_MIN_TABLE_SIZE || bbox.height < PDF_MIN_TABLE_SIZE) continue
      const duplicate = grids.some((grid) =>
        Math.abs(grid.bbox.x - bbox.x) <= PDF_TABLE_LINE_TOLERANCE &&
        Math.abs(grid.bbox.y - bbox.y) <= PDF_TABLE_LINE_TOLERANCE &&
        Math.abs(grid.bbox.width - bbox.width) <= PDF_TABLE_LINE_TOLERANCE &&
        Math.abs(grid.bbox.height - bbox.height) <= PDF_TABLE_LINE_TOLERANCE)
      if (duplicate) continue
      grids.push({ bbox, columns, rows })
    }
  }
  // 表单外框裁剪必须等共享边界的候选合并后再执行。否则表头候选会被先裁成
  // 单行网格，后续无法再与同一表格的正文候选组成完整区域。
  return grids
}

/**
 * 按页面纵坐标把原始水平线段归入同一行边界。
 * 网页表格常为每个单元格单独绘制一段底边，合并线段前必须保留这些分段端点。
 * @param lines 页面原始水平线段。
 * @param grid 待精修的单列网格。
 * @returns 位于网格范围内、按纵坐标分组后的水平线段。
 * @author zhenghq
 */
function groupPdfGridRowSegments(
  lines: readonly PdfGridLine[],
  grid: PdfDetectedGrid
): PdfGridLine[][] {
  const bottom = grid.bbox.y + grid.bbox.height
  const groups: PdfGridLine[][] = []
  const horizontal = lines.filter((line) =>
    line.orientation === 'horizontal' &&
    line.position >= grid.bbox.y - PDF_TABLE_LINE_TOLERANCE &&
    line.position <= bottom + PDF_TABLE_LINE_TOLERANCE &&
    line.end >= grid.bbox.x - PDF_TABLE_LINE_TOLERANCE &&
    line.start <= grid.bbox.x + grid.bbox.width + PDF_TABLE_LINE_TOLERANCE)
    .sort((left, right) => left.position - right.position)
  for (const line of horizontal) {
    const group = groups.find((candidate) =>
      Math.abs(candidate[0]!.position - line.position) <= PDF_TABLE_LINE_TOLERANCE)
    if (group) group.push(line)
    else groups.push([line])
  }
  return groups
}

/**
 * 从网页表格每个单元格的分段横线端点恢复列边界。
 * 只有端点至少在两个不同行边界重复出现时才采用，避免把装饰线端点误当成列线。
 * @param rawLines 未合并的页面原始线段。
 * @param grid 待精修的单列网格。
 * @returns 恢复后的列边界；没有可靠分段端点时返回空数组。
 * @author zhenghq
 */
function inferPdfGridColumnsFromRowSegments(
  rawLines: readonly PdfGridLine[],
  grid: PdfDetectedGrid
): number[] {
  const endpointClusters: Array<{ position: number; rows: Set<number> }> = []
  let segmentedRowCount = 0
  for (const segments of groupPdfGridRowSegments(rawLines, grid)) {
    const rowEndpoints = mergePdfGridCoordinates(segments.flatMap((segment) => [
      Math.max(grid.bbox.x, segment.start),
      Math.min(grid.bbox.x + grid.bbox.width, segment.end)
    ])).filter((position) =>
      position >= grid.bbox.x - PDF_TABLE_LINE_TOLERANCE &&
      position <= grid.bbox.x + grid.bbox.width + PDF_TABLE_LINE_TOLERANCE)
    if (rowEndpoints.length < 3) continue
    segmentedRowCount += 1
    const rowIndex = segmentedRowCount
    for (const position of rowEndpoints) {
      const cluster = endpointClusters.find((candidate) =>
        Math.abs(candidate.position - position) <= PDF_TABLE_LINE_TOLERANCE)
      if (cluster) {
        cluster.rows.add(rowIndex)
      } else {
        endpointClusters.push({ position, rows: new Set([rowIndex]) })
      }
    }
  }
  if (segmentedRowCount < 2) return []
  const columns = mergePdfGridCoordinates([
    grid.bbox.x,
    grid.bbox.x + grid.bbox.width,
    ...endpointClusters
      .filter((cluster) => cluster.rows.size >= 2)
      .map((cluster) => cluster.position)
  ])
  return columns.length >= 3 ? columns : []
}

/**
 * 从表格内部的局部分隔竖线恢复列边界。
 * 合并单元格会让真实列线只覆盖部分行；竖线位置与覆盖行上下横线的端点共同
 * 证明该边界存在，不能仅因竖线未贯穿整个表格就把整张表识别成单列。
 * @param rawLines 未合并的页面原始线段。
 * @param grid 待精修的单列网格。
 * @returns 恢复后的列边界；没有可靠局部分隔线时返回空数组。
 * @author zhenghq
 */
function inferPdfGridColumnsFromPartialVerticals(
  rawLines: readonly PdfGridLine[],
  grid: PdfDetectedGrid
): number[] {
  const left = grid.bbox.x
  const right = left + grid.bbox.width
  const top = grid.bbox.y
  const bottom = top + grid.bbox.height
  const horizontalLines = rawLines.filter((line) => line.orientation === 'horizontal')
  const columns = rawLines.flatMap((line) => {
    if (line.orientation !== 'vertical') return []
    if (line.position <= left + PDF_TABLE_LINE_TOLERANCE ||
      line.position >= right - PDF_TABLE_LINE_TOLERANCE) return []
    if (line.end <= top + PDF_TABLE_LINE_TOLERANCE ||
      line.start >= bottom - PDF_TABLE_LINE_TOLERANCE) return []
    const start = Math.max(top, line.start)
    const end = Math.min(bottom, line.end)
    const supportedAtStart = horizontalLines.some((horizontal) =>
      Math.abs(horizontal.position - start) <= PDF_TABLE_LINE_TOLERANCE &&
      horizontal.start <= line.position + PDF_TABLE_LINE_TOLERANCE &&
      horizontal.end >= line.position - PDF_TABLE_LINE_TOLERANCE)
    const supportedAtEnd = horizontalLines.some((horizontal) =>
      Math.abs(horizontal.position - end) <= PDF_TABLE_LINE_TOLERANCE &&
      horizontal.start <= line.position + PDF_TABLE_LINE_TOLERANCE &&
      horizontal.end >= line.position - PDF_TABLE_LINE_TOLERANCE)
    return supportedAtStart && supportedAtEnd ? [line.position] : []
  })
  if (columns.length === 0) return []
  return mergePdfGridCoordinates([left, right, ...columns])
}

/**
 * 从表格内原始文本项中收集至少两行重复出现的左起点。
 * 同一行内相邻文本项可能是长文本被 PDF.js 拆出的片段，因此只有
 * 与上一片段存在真实列间距时才建立新起点，避免把单词内部拆成列。
 * @param grid 待分析的表格网格。
 * @param textLines 页面全部视觉文本行。
 * @param pageHeight 页面高度。
 * @returns 稳定的文本列起点，以及每行可用的文本片段范围。
 * @author zhenghq
 */
function pdfStableTextColumnStarts(
  grid: PdfDetectedGrid,
  textLines: readonly PdfLine[],
  pageHeight: number
): {
  starts: number[]
  rows: Array<{ starts: number[]; clusters: PdfTextColumnCluster[] }>
} {
  const startClusters: Array<{ position: number; rows: Set<number> }> = []
  const rows: Array<{ starts: number[]; clusters: PdfTextColumnCluster[] }> = []
  const left = grid.bbox.x + PDF_TABLE_LINE_TOLERANCE
  const right = grid.bbox.x + grid.bbox.width - PDF_TABLE_LINE_TOLERANCE
  for (const line of textLines) {
    if (!pdfLineCenterInsideGrid(line, grid)) continue
    const clusters = pdfTextLineColumnClusters(line, pageHeight).filter((cluster) =>
      cluster.start >= left && cluster.start <= right)
    const itemStarts = pdfTextItemColumnStarts(line, pageHeight).filter((start) =>
      start >= left && start <= right)
    if (clusters.length === 0) continue
    const rowIndex = rows.length
    rows.push({ starts: clusters.map((cluster) => cluster.start), clusters })
    for (const position of mergePdfGridCoordinates([...clusters.map((cluster) => cluster.start), ...itemStarts])) {
      const existing = startClusters.find((candidate) =>
        Math.abs(candidate.position - position) <= Math.max(4, PDF_TABLE_LINE_TOLERANCE * 2))
      if (existing) existing.rows.add(rowIndex)
      else startClusters.push({ position, rows: new Set([rowIndex]) })
    }
  }
  return {
    starts: mergePdfGridCoordinates(startClusters
      .filter((cluster) => cluster.rows.size >= 2)
      .map((cluster) => cluster.position)),
    rows
  }
}

/**
 * 判断候选列边界是否有足够的文本或分段横线支持。
 * 左右外框、文本起点和分段线端点会分别提供证据；只有真实边界才应保留，
 * 否则局部横线端点会在长文本中间生成没有内容的窄列。
 * @param position 候选边界。
 * @param grid 表格网格。
 * @param textStarts 稳定文本起点。
 * @param segmentColumns 分段横线恢复的列边界。
 * @returns 候选边界有支持时返回 true。
 * @author zhenghq
 */
function pdfGridColumnBoundaryIsSupported(
  position: number,
  grid: PdfDetectedGrid,
  textStarts: readonly number[],
  segmentColumns: readonly number[]
): boolean {
  const left = grid.bbox.x
  const right = grid.bbox.x + grid.bbox.width
  if (Math.abs(position - left) <= PDF_TABLE_LINE_TOLERANCE ||
    Math.abs(position - right) <= PDF_TABLE_LINE_TOLERANCE) return true
  const tolerance = Math.max(4, PDF_TABLE_LINE_TOLERANCE * 2)
  if (textStarts.some((start) => Math.abs(start - position) <= tolerance)) return true
  return segmentColumns.some((column) => Math.abs(column - position) <= tolerance)
}

/**
 * 合并文本起点与分段线端点，并过滤无文本支持的伪列边界。
 * 对于长首列文本，边界必须靠近下一列起点而不是落在首列内容内部；
 * 对分段横线表格，端点与下一列文本起点应形成同一列边界。
 * @param grid 待精修网格。
 * @param textLines 页面全部视觉文本行。
 * @param pageHeight 页面高度。
 * @param segmentColumns 分段横线恢复的边界。
 * @returns 可用于表格的列边界；证据不足时返回空数组。
 * @author zhenghq
 */
function inferPdfGridColumnsFromEvidence(
  grid: PdfDetectedGrid,
  textLines: readonly PdfLine[],
  pageHeight: number,
  segmentColumns: readonly number[]
): number[] {
  const textEvidence = pdfStableTextColumnStarts(grid, textLines, pageHeight)
  const left = grid.bbox.x
  const right = grid.bbox.x + grid.bbox.width
  const textColumns = inferPdfGridColumnsFromText(grid, textLines, pageHeight)
  const textBoundaries = textColumns.length >= 2
    ? textColumns.slice(1, -1)
    : textEvidence.starts.slice(1).map((start, index, starts) => {
        const previous = index === 0 ? textEvidence.starts[0]! : starts[index - 1]!
        return Math.min(start - Math.max(4, PDF_TABLE_LINE_TOLERANCE * 2),
          (previous + start) / 2 + Math.max(8, (start - previous) * 0.35))
      })
  const candidates = mergePdfGridCoordinates([
    left,
    right,
    ...textBoundaries,
    ...segmentColumns.filter((column) =>
      column > left + PDF_TABLE_LINE_TOLERANCE &&
      column < right - PDF_TABLE_LINE_TOLERANCE)
  ]).filter((position) => pdfGridColumnBoundaryIsSupported(
    position,
    grid,
    textEvidence.starts,
    segmentColumns
  ))
  // 分段横线端点通常与下一列文本起点重合，此时保留端点作为真实列边界。
  const merged = mergePdfGridCoordinates([
    left,
    right,
    ...candidates.filter((position) =>
      position > left + PDF_TABLE_LINE_TOLERANCE &&
      position < right - PDF_TABLE_LINE_TOLERANCE)
  ])
  if (merged.length < 3) return []
  const minimumWidth = Math.max(PDF_TABLE_LINE_TOLERANCE * 2, grid.bbox.width * 0.04)
  const valid = merged.every((position, index) =>
    index === 0 || position - merged[index - 1]! >= minimumWidth)
  return valid ? merged : []
}

/**
 * 将同一视觉行中横向连续的文本项聚合为单元格内容片段。
 * 同时保留片段左右边界，供列分隔线优先放在单元格真实空白区域中。
 * @param line PDF 视觉行。
 * @param pageHeight 页面高度。
 * @returns 按左边界排序的文本片段。
 * @author zhenghq
 */
export function pdfTextLineColumnClusters(line: PdfLine, pageHeight: number): PdfTextColumnCluster[] {
  const items = line.items
    .filter((item) => item.str.trim().length > 0)
    .map((item) => ({ item, bbox: textItemBoundingBox(item, pageHeight) }))
    .sort((left, right) => left.bbox.x - right.bbox.x)
  const clusters: PdfTextColumnCluster[] = []
  let current: PdfTextColumnCluster | undefined
  for (const entry of items) {
    const fontSize = fontSizeFromTransform(entry.item.transform, entry.item.height)
    const allowedGap = Math.max(PDF_MIN_TABLE_LINE_LENGTH, fontSize * 1.8)
    const right = entry.bbox.x + entry.bbox.width
    if (!current || entry.bbox.x - current.end > allowedGap) {
      current = { start: entry.bbox.x, end: right }
      clusters.push(current)
    } else {
      current.end = Math.max(current.end, right)
    }
  }
  return clusters
}

/**
 * 从同一视觉行中读取每个原始文本项的左边界，并按列间距拆分为候选起点。
 * 与按覆盖范围聚类不同，这里不丢弃被长文本覆盖的后续文本项，用于识别
 * 首列长文本与下一列起点重叠的真实表格。
 * @param line PDF 视觉行。
 * @param pageHeight 页面高度。
 * @returns 至少两个文本项时才返回按左边界排序的起点。
 * @author zhenghq
 */
function pdfTextItemColumnStarts(line: PdfLine, pageHeight: number): number[] {
  const items = line.items
    .filter((item) => item.str.trim().length > 0)
    .map((item) => ({ item, bbox: textItemBoundingBox(item, pageHeight) }))
    .sort((left, right) => left.bbox.x - right.bbox.x)
  if (items.length < 2) return []
  const starts: number[] = []
  let previous: (typeof items)[number] | undefined
  for (const entry of items) {
    if (!previous) {
      starts.push(entry.bbox.x)
    } else {
      const fontSize = Math.max(
        fontSizeFromTransform(previous.item.transform, previous.item.height),
        fontSizeFromTransform(entry.item.transform, entry.item.height)
      )
      const previousRight = previous.bbox.x + previous.bbox.width
      // 同一单元格中的单词通常连续；只有出现明显间距或起点回退到前一项
      // 覆盖范围内部时才说明 PDF.js 已切换到下一个单元格。
      if (entry.bbox.x - previousRight > Math.max(4, fontSize * 0.35) ||
        entry.bbox.x < previous.bbox.x + previous.bbox.width - fontSize * 0.5) {
        starts.push(entry.bbox.x)
      }
    }
    previous = entry
  }
  return starts.length >= 2 ? mergePdfGridCoordinates(starts) : []
}

/**
 * 将同一视觉行中横向连续的文本项聚合为单元格内容片段。
 * @param line PDF 视觉行。
 * @param pageHeight 页面高度。
 * @returns 每个片段最左侧的文本起点。
 * @author zhenghq
 */
function pdfTextLineColumnStarts(line: PdfLine, pageHeight: number): number[] {
  return pdfTextLineColumnClusters(line, pageHeight).map((cluster) => cluster.start)
}

/**
 * 从多行文本的稳定左起点推断无内部竖线表格的列边界。
 * 只有同一文本起点至少在两个视觉行出现时才视为一列，随后优先使用跨行
 * 稳定的单元格空白中点作为分隔线；长首列文本覆盖下一列起点时，则回退到
 * 原始文本项左边界，避免把首列内容拆到下一列。
 * @param grid 待精修的单列网格。
 * @param textLines 页面全部文本行。
 * @param pageHeight 页面高度。
 * @returns 推断出的列边界；证据不足时返回空数组。
 * @author zhenghq
 */
export function inferPdfGridColumnsFromText(
  grid: PdfDetectedGrid,
  textLines: readonly PdfLine[],
  pageHeight: number
): number[] {
  const starts: Array<{ position: number; rows: Set<number> }> = []
  const itemStarts: Array<{ position: number; rows: Set<number> }> = []
  let multiItemRowCount = 0
  for (const line of textLines) {
    if (!pdfLineCenterInsideGrid(line, grid)) continue
    const lineClusters = pdfTextLineColumnClusters(line, pageHeight).filter((cluster) =>
      cluster.start > grid.bbox.x + PDF_TABLE_LINE_TOLERANCE &&
      cluster.start < grid.bbox.x + grid.bbox.width - PDF_TABLE_LINE_TOLERANCE)
    const lineItemStarts = pdfTextItemColumnStarts(line, pageHeight).filter((start) =>
      start > grid.bbox.x + PDF_TABLE_LINE_TOLERANCE &&
      start < grid.bbox.x + grid.bbox.width - PDF_TABLE_LINE_TOLERANCE)
    const lineStarts = lineClusters.map((cluster) => cluster.start)
    if (lineStarts.length < 2 && lineItemStarts.length < 2) continue
    multiItemRowCount += 1
    const rowIndex = multiItemRowCount
    for (const position of lineStarts) {
      const cluster = starts.find((candidate) =>
        Math.abs(candidate.position - position) <= Math.max(4, PDF_TABLE_LINE_TOLERANCE * 2))
      if (cluster) cluster.rows.add(rowIndex)
      else starts.push({ position, rows: new Set([rowIndex]) })
    }
    for (const position of lineItemStarts) {
      const cluster = itemStarts.find((candidate) =>
        Math.abs(candidate.position - position) <= Math.max(4, PDF_TABLE_LINE_TOLERANCE * 2))
      if (cluster) cluster.rows.add(rowIndex)
      else itemStarts.push({ position, rows: new Set([rowIndex]) })
    }
  }
  if (multiItemRowCount < 2) return []
  const stableClusterStarts = mergePdfGridCoordinates(starts
    .filter((start) => start.rows.size >= 2)
    .map((start) => start.position))
  // 长首列文本可能覆盖下一列起点，使文本簇合并而少识别一列。
  // 原始文本项起点仍能稳定区分单元格，因此在簇不足时优先使用该项证据。
  const stableItemStarts = mergePdfGridCoordinates(itemStarts
    .filter((start) => start.rows.size >= 2)
    .map((start) => start.position))
  // 两列文本簇可能把首列长文本与第二列粘连；只有三列及以上簇才足以
  // 排除这种覆盖关系，否则使用仍保留三列起点的原始文本项证据。
  const columnStarts = stableClusterStarts.length >= 3
    ? stableClusterStarts
    : stableItemStarts
  if (columnStarts.length < 2) return []
  // 列分隔线应落在两列文本之间的真实空白区域，而不是两个文本起点之间的中点。
  // 长首列文本可能一直延伸到下一列起点附近，使用中点会把同一单元格拆成两列。
  const boundaryCandidates: Array<{ position: number; rows: Set<number> }> = []
  let boundaryRowIndex = 0
  for (const line of textLines) {
    if (!pdfLineCenterInsideGrid(line, grid)) continue
    const lineClusters = pdfTextLineColumnClusters(line, pageHeight).filter((cluster) =>
      cluster.start > grid.bbox.x + PDF_TABLE_LINE_TOLERANCE &&
      cluster.start < grid.bbox.x + grid.bbox.width - PDF_TABLE_LINE_TOLERANCE)
    if (lineClusters.length < 2) continue
    boundaryRowIndex += 1
    for (let index = 0; index < lineClusters.length - 1; index += 1) {
      const left = lineClusters[index]!
      const right = lineClusters[index + 1]!
      if (right.start - left.end <= PDF_TABLE_LINE_TOLERANCE) continue
      const position = (left.end + right.start) / 2
      const cluster = boundaryCandidates.find((candidate) =>
        Math.abs(candidate.position - position) <= Math.max(4, PDF_TABLE_LINE_TOLERANCE * 2))
      if (cluster) cluster.rows.add(boundaryRowIndex)
      else boundaryCandidates.push({ position, rows: new Set([boundaryRowIndex]) })
    }
  }
  const stableBoundaries = mergePdfGridCoordinates(boundaryCandidates
    .filter((boundary) => boundary.rows.size >= 2)
    .map((boundary) => boundary.position))
  const left = grid.bbox.x
  const right = grid.bbox.x + grid.bbox.width
  const boundaries = [left]
  for (let index = 0; index < columnStarts.length - 1; index += 1) {
    const nextStart = columnStarts[index + 1]!
    const textBoundary = stableBoundaries
      .filter((position) => position > columnStarts[index]! && position < nextStart)
      .sort((first, second) => Math.abs(second - nextStart) - Math.abs(first - nextStart))[0]
    boundaries.push(textBoundary ?? nextStart)
  }
  boundaries.push(right)
  const minimumWidth = grid.bbox.width / columnStarts.length * 0.66
  for (let index = 1; index < boundaries.length - 1; index += 1) {
    boundaries[index] = Math.max(boundaries[index]!, boundaries[index - 1]! + minimumWidth)
  }
  for (let index = boundaries.length - 2; index > 0; index -= 1) {
    boundaries[index] = Math.min(boundaries[index]!, boundaries[index + 1]! - minimumWidth)
  }
  const columns = mergePdfGridCoordinates(boundaries)
  const valid = columns.length === columnStarts.length + 1 && columns.every((column, index) =>
    index === 0 || column - columns[index - 1]! > PDF_TABLE_LINE_TOLERANCE)
  return valid ? columns : []
}

/**
 * 使用原始分段横线或稳定文本起点精修单列表格候选的列边界。
 * 网页转出的 PDF 常缺少贯穿竖线，若只依赖合并后的网格会把多个单元格挤成一列。
 * @param grid 已识别的候选网格。
 * @param rawLines 未合并的页面原始线段。
 * @param textLines 页面全部文本行。
 * @param pageHeight 页面高度。
 * @returns 列边界更完整的网格；无法可靠恢复时返回原网格。
 * @author zhenghq
 */
export function refinePdfSingleColumnGrid(
  grid: PdfDetectedGrid,
  rawLines: readonly PdfGridLine[],
  textLines: readonly PdfLine[],
  pageHeight: number
): PdfDetectedGrid {
  const partialVerticalColumns = inferPdfGridColumnsFromPartialVerticals(rawLines, grid)
  if (partialVerticalColumns.length >= 3) {
    return { ...grid, columns: partialVerticalColumns }
  }
  if (grid.rows.length < 3) return grid
  const segmentColumns = inferPdfGridColumnsFromRowSegments(rawLines, grid)
  // 分段横线的端点本身就是单元格边界；普通网格检测可能已把同一区域拆成
  // 多个多列候选，此时仍需用原始端点恢复真实列数，不能提前跳过精修。
  if (segmentColumns.length >= 3) return { ...grid, columns: segmentColumns }
  if (grid.columns.length !== 2) return grid
  // 分段横线端点和稳定文本起点必须交叉校验：端点描述真实单元格边界，
  // 文本起点证明该列确实存在内容，二者单独使用都会产生伪列或粘连。
  const columns = inferPdfGridColumnsFromEvidence(
    grid,
    textLines,
    pageHeight,
    segmentColumns
  )
  return columns.length >= 3 ? { ...grid, columns } : grid
}
