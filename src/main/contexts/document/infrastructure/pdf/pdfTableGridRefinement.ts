/**
 * PDF 文本行表格网格识别与相邻网格合并。
 * @author zhenghq
 */

import type { PdfLine, PdfEmbeddedImageRegion, PdfGridLine, PdfDetectedGrid, PdfRowLineCluster } from './pdfTypes.ts'
import { PDF_TABLE_LINE_TOLERANCE, PDF_MIN_TABLE_SIZE, PDF_PAGE_FRAME_MIN_RATIO } from './pdfTypes.ts'
import { mergePdfGridCoordinates, pdfGridRowBands } from './pdfGridExtraction.ts'
import { pdfTextLineColumnClusters, inferPdfGridColumnsFromText } from './pdfTableGridDetection.ts'
import { pdfGridContainedBy } from './pdfCodeFrameDetection.ts'

/**
 * 将原始水平线段按纵坐标聚类，并保留每行的实际横向范围。
 * 网页表格常逐单元格绘制横线，不能先按最长线段合并，否则会丢失列边界证据。
 * @param rawLines 页面原始线段。
 * @returns 按纵坐标排序的行线聚类。
 * @author zhenghq
 */
function groupPdfRawHorizontalRowLines(rawLines: readonly PdfGridLine[]): PdfRowLineCluster[] {
  const groups: Array<{ positions: number[]; lines: PdfGridLine[] }> = []
  for (const line of rawLines.filter((candidate) => candidate.orientation === 'horizontal')) {
    const group = groups.find((candidate) =>
      Math.abs(candidate.positions[0]! - line.position) <= PDF_TABLE_LINE_TOLERANCE)
    if (group) {
      group.positions.push(line.position)
      group.lines.push(line)
    } else {
      groups.push({ positions: [line.position], lines: [line] })
    }
  }
  return groups.map((group) => ({
    position: group.positions.reduce((sum, position) => sum + position, 0) / group.positions.length,
    left: Math.min(...group.lines.map((line) => line.start)),
    right: Math.max(...group.lines.map((line) => line.end)),
    segmentCount: group.lines.length
  })).sort((left, right) => left.position - right.position)
}

/**
 * 判断一组水平行线是否具有表格所需的规则纵向间距。
 * 至少需要三行边界和两个高度接近的行高，避免把章节分隔线组合成表格。
 * @param rows 按纵坐标排序的行线聚类。
 * @returns 行距稳定时返回 true。
 * @author zhenghq
 */
function pdfRowLineClustersAreRegular(rows: readonly PdfRowLineCluster[]): boolean {
  if (rows.length < 3) return false
  const gaps = rows.slice(1).map((row, index) => row.position - rows[index]!.position)
    .filter((gap) => gap > PDF_TABLE_LINE_TOLERANCE)
  if (gaps.length < 2) return false
  const average = gaps.reduce((sum, gap) => sum + gap, 0) / gaps.length
  if (average < PDF_MIN_TABLE_SIZE) return false
  const maximumDeviation = Math.max(...gaps.map((gap) => Math.abs(gap - average)))
  return maximumDeviation <= Math.max(PDF_TABLE_LINE_TOLERANCE * 2, average * 0.3)
}

/**
 * 从稳定水平行线与稳定文本列恢复没有竖线的网页表格。
 * 仅在有规则行线、至少三个多列文本行和两个稳定列起点时生成候选，
 * 避免把普通段落、代码块或章节分隔线误判为表格。
 * @param rawLines 页面原始线段。
 * @param textLines 页面全部文本行。
 * @param pageWidth 页面宽度。
 * @param pageHeight 页面高度。
 * @returns 根据文本行证据恢复的候选网格。
 * @author zhenghq
 */
export function detectPdfTextRowTableGrids(
  rawLines: readonly PdfGridLine[],
  textLines: readonly PdfLine[],
  pageWidth: number,
  pageHeight: number
): PdfDetectedGrid[] {
  const rowLines = groupPdfRawHorizontalRowLines(rawLines)
  if (rowLines.length < 3) return []
  // 同一张网页表格的横线通常连续且等距。按连续区段一次性生成候选，
  // 避免枚举所有子区间后让同一表格产生大量重叠候选并重复占行。
  const groups: PdfRowLineCluster[][] = []
  for (const row of rowLines) {
    const previousGroup = groups[groups.length - 1]
    const previous = previousGroup?.[previousGroup.length - 1]
    if (previous && Math.abs(row.position - previous.position) <= PDF_MIN_TABLE_SIZE * 3) {
      previousGroup!.push(row)
    } else {
      groups.push([row])
    }
  }
  const candidates: PdfDetectedGrid[] = []
  for (const rows of groups) {
    if (!pdfRowLineClustersAreRegular(rows)) continue
    const left = Math.min(...rows.map((row) => row.left))
    const right = Math.max(...rows.map((row) => row.right))
    if (right - left < PDF_MIN_TABLE_SIZE) continue
    const top = rows[0]!.position
    const lastLine = rows[rows.length - 1]!.position
    const textRows = textLines.filter((line) => {
      const centerY = line.bbox.y + line.bbox.height / 2
      return centerY >= top - PDF_TABLE_LINE_TOLERANCE && centerY <= lastLine + PDF_TABLE_LINE_TOLERANCE &&
        line.bbox.x + line.bbox.width >= left - PDF_TABLE_LINE_TOLERANCE &&
        line.bbox.x <= right + PDF_TABLE_LINE_TOLERANCE
    })
    const multiColumnRows = textRows.filter((line) =>
      pdfTextLineColumnClusters(line, pageHeight).filter((cluster) =>
        cluster.start >= left - PDF_TABLE_LINE_TOLERANCE &&
        cluster.start <= right + PDF_TABLE_LINE_TOLERANCE).length >= 2)
    if (multiColumnRows.length < 3) continue
    const candidate: PdfDetectedGrid = {
      bbox: { x: left, y: top, width: right - left, height: lastLine - top },
      columns: [left, right],
      rows: rows.map((row) => row.position)
    }
    const columns = inferPdfGridColumnsFromText(candidate, textLines, pageHeight)
    if (columns.length < 3) continue
    // 行线通常位于每行单元格底边。只有最后一行文本实际越过末条线时才补虚拟底边，
    // 否则会生成没有内容的额外行，导致表格底部多出一条黑线。
    const textBottom = textRows.length > 0
      ? Math.max(...textRows.map((line) => line.bbox.y + line.bbox.height))
      : lastLine
    const bottom = textBottom > lastLine + PDF_TABLE_LINE_TOLERANCE
      ? Math.min(pageHeight, textBottom + PDF_TABLE_LINE_TOLERANCE)
      : lastLine
    const grid: PdfDetectedGrid = {
      bbox: { x: left, y: top, width: right - left, height: Math.min(pageHeight, bottom) - top },
      columns,
      rows: mergePdfGridCoordinates(rows.map((row) => row.position))
    }
    if (grid.bbox.width >= pageWidth * PDF_PAGE_FRAME_MIN_RATIO &&
      grid.bbox.height >= pageHeight * PDF_PAGE_FRAME_MIN_RATIO) continue
    candidates.push(grid)
  }
  return candidates
}

/**
 * 判断两个候选网格是否存在明显面积重叠。
 * 用于避免缺少竖线证据的文本行候选覆盖已经由闭合网格确认的正文表格。
 * @param left 左侧候选网格。
 * @param right 右侧候选网格。
 * @returns 两个网格的交集达到较小网格面积的 25% 时返回 true。
 * @author zhenghq
 */
export function pdfGridsHaveSubstantialOverlap(
  left: PdfDetectedGrid,
  right: PdfDetectedGrid
): boolean {
  const overlapWidth = Math.max(0,
    Math.min(left.bbox.x + left.bbox.width, right.bbox.x + right.bbox.width) -
      Math.max(left.bbox.x, right.bbox.x))
  const overlapHeight = Math.max(0,
    Math.min(left.bbox.y + left.bbox.height, right.bbox.y + right.bbox.height) -
      Math.max(left.bbox.y, right.bbox.y))
  const overlap = overlapWidth * overlapHeight
  const smallerArea = Math.min(
    left.bbox.width * left.bbox.height,
    right.bbox.width * right.bbox.height
  )
  return smallerArea > 0 && overlap / smallerArea >= 0.25
}

/**
 * 移除被精修后的多列网格覆盖的同边界单列候选。
 * 单列候选可能先被代码框规则选中，并把同一区域的多列表格一起过滤掉，
 * 因此必须在代码框判定前优先保留列数更多的候选。
 * @param grids 页面候选网格。
 * @returns 已去除冗余单列候选的网格数组。
 * @author zhenghq
 */
export function preferPdfMultiColumnGrids(grids: readonly PdfDetectedGrid[]): PdfDetectedGrid[] {
  return grids.filter((grid) => !(grid.columns.length === 2 && grids.some((candidate) =>
    candidate !== grid &&
    candidate.columns.length > grid.columns.length &&
    pdfGridContainedBy(grid, candidate))))
}

/**
 * 判断两个候选网格是否共享一致的左右边界。
 * @param left 左侧候选网格。
 * @param right 右侧候选网格。
 * @returns 左右边界均在表格线容差内时返回 true。
 * @author zhenghq
 */
function pdfTableGridsShareHorizontalBounds(
  left: PdfDetectedGrid,
  right: PdfDetectedGrid
): boolean {
  return Math.abs(left.bbox.x - right.bbox.x) <= PDF_TABLE_LINE_TOLERANCE &&
    Math.abs(
      left.bbox.x + left.bbox.width - right.bbox.x - right.bbox.width
    ) <= PDF_TABLE_LINE_TOLERANCE
}

/**
 * 判断两个候选网格是否在纵向上相邻、重叠或仅存在微小间隙。
 * 只允许很短的间隙，避免把页面中宽度相同但语义独立的上下表格误合并。
 * @param top 上方候选网格。
 * @param bottom 下方候选网格。
 * @returns 纵向间距不超过容差时返回 true。
 * @author zhenghq
 */
function pdfTableGridsAreVerticallyAdjacent(
  top: PdfDetectedGrid,
  bottom: PdfDetectedGrid
): boolean {
  const topBottom = top.bbox.y + top.bbox.height
  const bottomTop = bottom.bbox.y
  return bottomTop - topBottom <= PDF_TABLE_LINE_TOLERANCE * 2
}

/**
 * 合并共享左右边界且纵向相邻的表格候选。
 * 部分 PDF 会把表头和数据区绘制成两个闭合网格，并让左右外框在接缝处
 * 短暂断开；不合并会让表头单独成为表格，数据区和外框线残留为普通文本或形状。
 * @param grids 已排除代码框的候选网格。
 * @returns 合并后的表格候选。
 * @author zhenghq
 */
export function mergeAdjacentPdfTableGrids(
  grids: readonly PdfDetectedGrid[]
): PdfDetectedGrid[] {
  const sorted = [...grids].sort((left, right) =>
    left.bbox.y - right.bbox.y || left.bbox.x - right.bbox.x)
  const groups: PdfDetectedGrid[][] = []
  for (const grid of sorted) {
    const group = groups.find((candidateGroup) => candidateGroup.some((candidate) =>
      pdfTableGridsShareHorizontalBounds(candidate, grid) &&
      (pdfTableGridsAreVerticallyAdjacent(candidate, grid) ||
        pdfTableGridsAreVerticallyAdjacent(grid, candidate))))
    if (group) group.push(grid)
    else groups.push([grid])
  }
  return groups.map((group) => {
    if (group.length === 1) return group[0]!
    const left = Math.min(...group.map((grid) => grid.bbox.x))
    const top = Math.min(...group.map((grid) => grid.bbox.y))
    const right = Math.max(...group.map((grid) => grid.bbox.x + grid.bbox.width))
    const bottom = Math.max(...group.map((grid) => grid.bbox.y + grid.bbox.height))
    return {
      bbox: { x: left, y: top, width: right - left, height: bottom - top },
      columns: mergePdfGridCoordinates(group.flatMap((grid) => grid.columns)),
      rows: mergePdfGridCoordinates(group.flatMap((grid) => grid.rows)),
      ...(group.some((grid) => grid.rowBands)
        ? {
            rowBands: group
              .flatMap((grid) => pdfGridRowBands(grid))
              .sort((first, second) => first.top - second.top)
              .filter((band, index, bands) => index === 0 ||
                Math.abs(band.top - bands[index - 1]!.top) > PDF_TABLE_LINE_TOLERANCE ||
                Math.abs(band.bottom - bands[index - 1]!.bottom) > PDF_TABLE_LINE_TOLERANCE)
              .map((band) => ({ ...band }))
          }
        : {})
    }
  })
}

/**
 * 将数据表上方独立的表头带并入表格边界。
 * 只接受同时具备覆盖数据列宽的上横线、与列边界对齐的竖线和表头文本的候选，
 * 避免把页眉装饰线或上方其他独立表格误并入当前表格。
 * @param grid 数据区表格网格。
 * @param lines 页面全部去重线段。
 * @param textLines 页面全部文本行。
 * @returns 合并表头后的网格；证据不足时返回原网格。
 * @author zhenghq
 */
export function extendPdfTableHeaderBands(
  grid: PdfDetectedGrid,
  lines: readonly PdfGridLine[],
  textLines: readonly PdfLine[]
): PdfDetectedGrid {
  const gridTop = grid.bbox.y
  const gridRight = grid.bbox.x + grid.bbox.width
  const vertical = lines.filter((line) => line.orientation === 'vertical')
  const horizontal = lines.filter((line) => line.orientation === 'horizontal')
  const maximumHeaderHeight = 96
  const candidates = horizontal
    .filter((line) => line.position < gridTop - PDF_TABLE_LINE_TOLERANCE &&
      gridTop - line.position >= PDF_MIN_TABLE_SIZE &&
      gridTop - line.position <= maximumHeaderHeight &&
      line.start <= grid.bbox.x + PDF_TABLE_LINE_TOLERANCE &&
      line.end >= gridRight - PDF_TABLE_LINE_TOLERANCE)
    .sort((left, right) => right.position - left.position)
  for (const topLine of candidates) {
    const headerTop = topLine.position
    // 表头列线只需覆盖表头自身的上下边界，不要求继续延伸到数据区顶边。
    // 真实 PDF 会在表头底线与数据区首线之间保留明显空白，强制贯穿会漏掉表头。
    const alignedColumns = grid.columns.filter((column) => vertical.some((line) =>
      Math.abs(line.position - column) <= PDF_TABLE_LINE_TOLERANCE &&
      line.start <= headerTop + PDF_TABLE_LINE_TOLERANCE &&
      line.end >= Math.min(gridTop - PDF_TABLE_LINE_TOLERANCE, headerTop + PDF_MIN_TABLE_SIZE)))
    if (alignedColumns.length < 2) continue
    const hasHeaderText = textLines.some((line) => {
      const centerX = line.bbox.x + line.bbox.width / 2
      const centerY = line.bbox.y + line.bbox.height / 2
      return centerX >= grid.bbox.x - PDF_TABLE_LINE_TOLERANCE &&
        centerX <= gridRight + PDF_TABLE_LINE_TOLERANCE &&
        centerY >= headerTop - PDF_TABLE_LINE_TOLERANCE &&
        centerY <= gridTop + PDF_TABLE_LINE_TOLERANCE
    })
    if (!hasHeaderText) continue
    // 表头下缘必须由覆盖数据列宽的横线闭合。仅有顶部装饰线和贯穿竖线时，
    // 不能把页眉或上方独立内容并入数据表。
    const hasHeaderBottom = horizontal.some((line) =>
      line.position > headerTop + PDF_TABLE_LINE_TOLERANCE &&
      line.position <= gridTop + PDF_TABLE_LINE_TOLERANCE &&
      line.start <= grid.bbox.x + PDF_TABLE_LINE_TOLERANCE &&
      line.end >= gridRight - PDF_TABLE_LINE_TOLERANCE)
    if (!hasHeaderBottom) continue
    const bands = pdfGridRowBands(grid)
    if (bands.length === 0) continue
    const headerBottom = horizontal
      .filter((line) => line.position > headerTop + PDF_TABLE_LINE_TOLERANCE &&
        line.position < gridTop - PDF_TABLE_LINE_TOLERANCE &&
        line.start <= grid.bbox.x + PDF_TABLE_LINE_TOLERANCE &&
        line.end >= gridRight - PDF_TABLE_LINE_TOLERANCE)
      .reduce((closest, line) => Math.min(closest, line.position), gridTop)
    // 独立表头与数据区之间可能有明显留白；空白带不能被当作数据行。
    // 仅保留从数据区顶边开始的行带，并让表头行带直接采用自己的上下横线。
    const dataBands = bands.filter((band) => band.top >= gridTop - PDF_TABLE_LINE_TOLERANCE)
    return {
      bbox: {
        x: Math.min(grid.bbox.x, topLine.start),
        y: headerTop,
        width: Math.max(gridRight, topLine.end) - Math.min(grid.bbox.x, topLine.start),
        height: grid.bbox.y + grid.bbox.height - headerTop
      },
      columns: [...grid.columns],
      rows: [...grid.rows],
      rowBands: [
        { top: headerTop, bottom: headerBottom },
        ...dataBands.map((band) => ({ ...band }))
      ]
    }
  }
  return grid
}

/**
 * 判断单行网格是否只是包裹页眉 logo 的图片框。
 * 这类框没有数据行语义，若作为表格会让 logo 脱离普通流并把公司名挤进窄单元格。
 * @param grid 候选网格。
 * @param imageRegions 页面内嵌图片区域。
 * @returns 单行且包含小图片时返回 true。
 * @author zhenghq
 */
export function isPdfHeaderImageGrid(
  grid: PdfDetectedGrid,
  imageRegions: readonly PdfEmbeddedImageRegion[]
): boolean {
  // 只有真正的单行网格才可能是 logo 框。两行及以上网格即使包含小图片，
  // 也可能是带图片单元格的数据表，不能仅凭图片尺寸把整张表过滤掉。
  if (grid.rows.length !== 2 || pdfGridRowBands(grid).length !== 1) return false
  return imageRegions.some((region) => {
    const bbox = region.bbox
    const centerX = bbox.x + bbox.width / 2
    const centerY = bbox.y + bbox.height / 2
    const inside = centerX >= grid.bbox.x - PDF_TABLE_LINE_TOLERANCE &&
      centerX <= grid.bbox.x + grid.bbox.width + PDF_TABLE_LINE_TOLERANCE &&
      centerY >= grid.bbox.y - PDF_TABLE_LINE_TOLERANCE &&
      centerY <= grid.bbox.y + grid.bbox.height + PDF_TABLE_LINE_TOLERANCE
    return inside && bbox.width <= 80 && bbox.height <= 80
  })
}

/**
 * 判断文本是否位于指定网格内部。
 * @param line PDF 文本行。
 * @param grid 候选网格。
 * @returns 文本行与网格相交时返回 true。
 * @author zhenghq
 */
export function pdfLineIntersectsGrid(line: PdfLine, grid: PdfDetectedGrid): boolean {
  return line.bbox.x + line.bbox.width >= grid.bbox.x - PDF_TABLE_LINE_TOLERANCE &&
    line.bbox.x <= grid.bbox.x + grid.bbox.width + PDF_TABLE_LINE_TOLERANCE &&
    line.bbox.y + line.bbox.height >= grid.bbox.y - PDF_TABLE_LINE_TOLERANCE &&
    line.bbox.y <= grid.bbox.y + grid.bbox.height + PDF_TABLE_LINE_TOLERANCE
}

/**
 * 移除被其他候选网格完整包含的局部网格。
 * @param grids 候选网格。
 * @returns 仅保留最外层候选的网格数组。
 * @author zhenghq
 */
export function filterNestedPdfTableGrids(grids: readonly PdfDetectedGrid[]): PdfDetectedGrid[] {
  return grids.filter((grid, index) => !grids.some((candidate, candidateIndex) =>
    candidateIndex !== index &&
    // 表单外框候选可能比内部数据表更高；只有候选在内部列线终点处仍闭合时才允许覆盖。
    candidate.rows.includes(grid.rows[grid.rows.length - 1]!) &&
    candidate.bbox.x <= grid.bbox.x + PDF_TABLE_LINE_TOLERANCE &&
    candidate.bbox.y <= grid.bbox.y + PDF_TABLE_LINE_TOLERANCE &&
    candidate.bbox.x + candidate.bbox.width >= grid.bbox.x + grid.bbox.width - PDF_TABLE_LINE_TOLERANCE &&
    candidate.bbox.y + candidate.bbox.height >= grid.bbox.y + grid.bbox.height - PDF_TABLE_LINE_TOLERANCE &&
    (candidate.bbox.width > grid.bbox.width + PDF_TABLE_LINE_TOLERANCE ||
      candidate.bbox.height > grid.bbox.height + PDF_TABLE_LINE_TOLERANCE)
  ))
}

/**
 * 判断闭合网格是否只是覆盖整页的页面边框。
 * @param grid 已识别的闭合网格。
 * @param pageWidth 页面宽度。
 * @param pageHeight 页面高度。
 * @returns 网格宽高都接近整页时返回 true。
 * @author zhenghq
 */
export function isPdfPageFrameGrid(
  grid: PdfDetectedGrid,
  pageWidth: number,
  pageHeight: number
): boolean {
  if (!Number.isFinite(pageWidth) || pageWidth <= 0 || !Number.isFinite(pageHeight) || pageHeight <= 0) {
    return false
  }
  return grid.bbox.width >= pageWidth * PDF_PAGE_FRAME_MIN_RATIO &&
    grid.bbox.height >= pageHeight * PDF_PAGE_FRAME_MIN_RATIO
}
