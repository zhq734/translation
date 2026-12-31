/**
 * PDF 代码框与开放容器检测。
 * @author zhenghq
 */

import type { PdfTextItem, PdfTextStyle, PdfLine, PdfGridLine, PdfDetectedGrid, PdfOpenContainerRegions } from './pdfTypes.ts'
import { PDF_TABLE_LINE_TOLERANCE, PDF_MIN_TABLE_SIZE } from './pdfTypes.ts'
import { mergePdfGridCoordinates } from './pdfGridExtraction.ts'
import { pdfLineIntersectsGrid } from './pdfTableGridRefinement.ts'
import { prependPdfItemText } from './pdfTextItems.ts'
import { pdfLineInsideGrid } from './pdfPageAnalysis.ts'

/**
 * 判断字体名称是否明确指向等宽或代码字体。
 * @param fontFamily PDF.js 提供的字体名称。
 * @returns 字体名称具有等宽或代码语义时返回 true。
 * @author zhenghq
 */
function isPdfMonospaceFontFamily(fontFamily: string | undefined): boolean {
  return Boolean(fontFamily && /(?:mono|courier|consolas|menlo|monaco|code|lucida\s*console)/iu.test(fontFamily))
}

/**
 * 判断单列闭合网格是否实际是代码框，而不是无边框表格。
 * 代码框通常由左右边线和顶底横线组成，内部没有列分隔线；部分 PDF 只有外框，
 * 不会为每一行生成内部横线。只有多行、等宽字体或代码符号密集时才排除，
 * 避免把真正的单列表格误判为代码。
 * @param grid 候选闭合网格。
 * @param lines 页面全部文本行。
 * @param styles PDF.js 字体样式映射。
 * @returns 单列网格具有代码框特征时返回 true。
 * @author zhenghq
 */
function isPdfCodeFrameGrid(
  grid: PdfDetectedGrid,
  lines: readonly PdfLine[],
  styles: Record<string, PdfTextStyle>
): boolean {
  if (grid.columns.length !== 2) return false
  const insideLines = lines.filter((line) => pdfLineIntersectsGrid(line, grid))
  // 跨页代码框可能只剩一行源码（真实接口文档第 75 页的 `agent.close();`）。
  // 单行闭合框仍应保留代码语义和边框，不能降级成普通段落后把左右边线留作形状。
  if (insideLines.length < 1) return false
  const items = insideLines.flatMap((line) => line.items)
  const text = items.map((item) => item.str).join('')
  if (!text.trim()) return false
  const monospace = items.some((item) => {
    const style = item.fontName ? styles[item.fontName] : undefined
    return isPdfMonospaceFontFamily(item.fontName) ||
      isPdfMonospaceFontFamily(style?.fontName) ||
      isPdfMonospaceFontFamily(style?.fontFamily)
  })
  const codeSymbols = text.match(/[{}()[\];=<>./\\:_$@#]/gu)?.length ?? 0
  const symbolDensity = codeSymbols / Math.max(1, text.length)
  const hasCodeShape = /(?:=>|::|;\s*$|[{}]\s*$)/mu.test(text)
  return monospace || symbolDensity >= 0.06 || (hasCodeShape && codeSymbols >= 3)
}

/**
 * 从页面网格中排除代码框，避免其被表格接管后丢失边框。
 * @param grids 已识别候选网格。
 * @param lines 页面全部文本行。
 * @param styles PDF.js 字体样式映射。
 * @returns 排除代码框后的表格网格。
 * @author zhenghq
 */
export function filterPdfCodeFrameGrids(
  grids: readonly PdfDetectedGrid[],
  lines: readonly PdfLine[],
  styles: Record<string, PdfTextStyle>
): PdfDetectedGrid[] {
  const codeFrames = selectPdfCodeFrames(grids, lines, styles)
  return grids.filter((grid) => !codeFrames.some((frame) =>
    grid === frame || pdfGridContainedBy(frame, grid)))
}

/**
 * 判断单列网格是否只是开放章节或代码容器的局部横线区域。
 * 真实 PDF 的开放容器左右边线会越过候选网格的上下边界，内部只有少量分隔横线；
 * 这种结构没有逐行闭合语义，不能按单列表格接管正文，否则长竖线会残留在译文中。
 * @param grid 候选网格。
 * @param lines 页面全部去重线段。
 * @returns 网格是开放容器的局部区域时返回 true。
 * @author zhenghq
 */
function isPdfOpenContainerGrid(
  grid: PdfDetectedGrid,
  lines: readonly PdfGridLine[]
): boolean {
  if (grid.columns.length !== 2) return false
  const top = grid.bbox.y
  const bottom = top + grid.bbox.height
  const left = grid.bbox.x
  const right = left + grid.bbox.width
  const vertical = lines.filter((line) => line.orientation === 'vertical')
  const leftBorder = vertical.some((line) =>
    Math.abs(line.position - left) <= PDF_TABLE_LINE_TOLERANCE &&
    line.start <= top + PDF_TABLE_LINE_TOLERANCE &&
    line.end > bottom + PDF_TABLE_LINE_TOLERANCE)
  const rightBorder = vertical.some((line) =>
    Math.abs(line.position - right) <= PDF_TABLE_LINE_TOLERANCE &&
    line.start <= top + PDF_TABLE_LINE_TOLERANCE &&
    line.end > bottom + PDF_TABLE_LINE_TOLERANCE)
  return leftBorder && rightBorder
}

/**
 * 从表格候选中移除开放容器的局部网格。
 * 开放容器不是表格，保留它会让左右贯穿竖线进入形状层并与译文行高错位。
 * @param grids 已识别候选网格。
 * @param lines 页面全部去重线段。
 * @returns 移除开放容器后的表格候选。
 * @author zhenghq
 */
export function filterPdfOpenContainerGrids(
  grids: readonly PdfDetectedGrid[],
  lines: readonly PdfGridLine[]
): PdfDetectedGrid[] {
  return grids.filter((grid) => !isPdfOpenContainerGrid(grid, lines))
}

/**
 * 判断视觉行是否具有等宽或代码字体特征。
 * 开放容器可能包含正文，只有代码样式文本才能进入代码区域。
 * @param line PDF 视觉行。
 * @param styles PDF.js 字体样式映射。
 * @returns 行内至少一个文本项明确使用代码字体时返回 true。
 * @author zhenghq
 */
function pdfLineUsesCodeFont(
  line: PdfLine,
  styles: Record<string, PdfTextStyle>
): boolean {
  return line.items.some((item) => {
    const style = item.fontName ? styles[item.fontName] : undefined
    return isPdfMonospaceFontFamily(item.fontName) ||
      isPdfMonospaceFontFamily(style?.fontName) ||
      isPdfMonospaceFontFamily(style?.fontFamily)
  })
}

/**
 * 判断视觉行是否具有代码语义。
 * 优先识别等宽字体，同时兼容用 serif 字体排版的接口示例：符号密度达到
 * 6% 或出现明确的代码结构时，也应视为代码行。
 * @param line PDF 视觉行。
 * @param styles PDF.js 字体样式映射。
 * @returns 行内文本具有代码字体或代码形态时返回 true。
 * @author zhenghq
 */
function pdfLineUsesCodeSemantics(
  line: PdfLine,
  styles: Record<string, PdfTextStyle>
): boolean {
  if (pdfLineUsesCodeFont(line, styles)) return true
  const text = line.items.map((item) => item.str).join('')
  if (!text.trim()) return false
  const codeSymbols = text.match(/[{}()[\];=<>./\\:_$@#]/gu)?.length ?? 0
  const symbolDensity = codeSymbols / Math.max(1, text.length)
  const hasCodeShape = /(?:=>|::|;\s*$|[{}]\s*$)/mu.test(text)
  return symbolDensity >= 0.06 || (hasCodeShape && codeSymbols >= 3)
}

/**
 * 从贯穿多条横线的左右长竖线中识别开放代码容器。
 * 这类容器没有闭合外框，普通网格检测只会看到局部横线；这里生成两类区域：
 * 代码文本区域用于段落分组，完整容器区域用于裁掉残留边框线段。
 * @param lines 页面全部去重线段。
 * @param textLines 页面全部文本行。
 * @param styles PDF.js 字体样式映射。
 * @returns 开放容器的代码区域与裁剪区域。
 * @author zhenghq
 */
export function detectPdfOpenCodeContainers(
  lines: readonly PdfGridLine[],
  textLines: readonly PdfLine[],
  styles: Record<string, PdfTextStyle>,
  tableGrids: readonly PdfDetectedGrid[] = []
): PdfOpenContainerRegions {
  const vertical = lines.filter((line) => line.orientation === 'vertical')
  const horizontal = lines.filter((line) => line.orientation === 'horizontal')
  const groups: Array<{
    left: number
    right: number
    top: number
    bottom: number
    separators: PdfGridLine[]
    shortContinuation: boolean
  }> = []
  for (const leftBorder of vertical) {
    for (const rightBorder of vertical) {
      if (rightBorder.position <= leftBorder.position + PDF_MIN_TABLE_SIZE) continue
      const top = Math.max(leftBorder.start, rightBorder.start)
      const bottom = Math.min(leftBorder.end, rightBorder.end)
      const height = bottom - top
      // 跨页代码框可能只在新页保留顶部边框和一行源码，此时左右边线高度
      // 会明显小于普通开放容器。先保留短候选，再结合顶部横线和代码语义
      // 做更严格判断，避免把普通小表格误吞为代码框。
      if (height < PDF_MIN_TABLE_SIZE) continue
      // 真正开放的代码容器左右边线会明显越过表格候选。普通表格的左右边线
      // 与表格同高，不能仅因单元格文字使用等宽字体就按代码容器处理。
      // 单列候选通常只是开放容器内部的局部横线，不能据此排除容器；
      // 只有带内部列分隔的闭合表格才与代码容器结构互斥。
      const overlapsClosedTable = tableGrids.some((grid) =>
        grid.columns.length >= 3 &&
        leftBorder.position >= grid.bbox.x - PDF_TABLE_LINE_TOLERANCE &&
        leftBorder.position <= grid.bbox.x + grid.bbox.width + PDF_TABLE_LINE_TOLERANCE &&
        rightBorder.position >= grid.bbox.x - PDF_TABLE_LINE_TOLERANCE &&
        rightBorder.position <= grid.bbox.x + grid.bbox.width + PDF_TABLE_LINE_TOLERANCE &&
        top <= grid.bbox.y + PDF_TABLE_LINE_TOLERANCE &&
        bottom >= grid.bbox.y + grid.bbox.height - PDF_TABLE_LINE_TOLERANCE)
      if (overlapsClosedTable) continue
      const separators = horizontal.filter((line) =>
        line.start <= leftBorder.position + PDF_TABLE_LINE_TOLERANCE &&
        line.end >= rightBorder.position - PDF_TABLE_LINE_TOLERANCE &&
        line.position >= top - PDF_TABLE_LINE_TOLERANCE &&
        line.position <= bottom + PDF_TABLE_LINE_TOLERANCE)
      const shortContinuation = height < PDF_MIN_TABLE_SIZE * 4
      if (shortContinuation) {
        // 真实接口文档第 75 页的续框只有顶部横线，底部由上一页闭合。
        // 顶部横线可能因导出误差没有精确触达右边线，因此按覆盖框体宽度
        // 判断，而不是复用要求贯穿两条边线的 separators。底部横线缺失
        // 可区分跨页开放代码框和带完整外框的小型双列表格。
        const topCandidates = horizontal.filter((line) =>
          Math.abs(line.position - top) <= PDF_TABLE_LINE_TOLERANCE)
        const width = rightBorder.position - leftBorder.position
        const hasTopSeparator = topCandidates.some((line) =>
          Math.max(0, Math.min(line.end, rightBorder.position) - Math.max(line.start, leftBorder.position)) >=
            width * 0.9)
        const hasBottomSeparator = horizontal.some((line) =>
          Math.abs(line.position - bottom) <= PDF_TABLE_LINE_TOLERANCE &&
          Math.max(0, Math.min(line.end, rightBorder.position) - Math.max(line.start, leftBorder.position)) >=
            width * 0.9)
        if (!hasTopSeparator || hasBottomSeparator) continue
      }
      // 闭合代码框已有独立识别路径。开放容器的强证据是成对长竖线，
      // 横线可能完全没有（真实 PDF 第 72 页），也可能只有一条局部边线；
      // 下方仍要求至少两条连续代码语义行，避免把普通双栏正文误判为代码框。
      if (separators.length === 0) {
        const hasCodeLines = textLines.some((line) => {
          const centerX = line.bbox.x + line.bbox.width / 2
          const centerY = line.bbox.y + line.bbox.height / 2
          return centerX > leftBorder.position + PDF_TABLE_LINE_TOLERANCE &&
            centerX < rightBorder.position - PDF_TABLE_LINE_TOLERANCE &&
            centerY >= top - PDF_TABLE_LINE_TOLERANCE &&
            centerY <= bottom + PDF_TABLE_LINE_TOLERANCE &&
            pdfLineUsesCodeSemantics(line, styles)
        })
        if (!hasCodeLines) continue
      }
      if (groups.some((group) =>
        Math.abs(group.left - leftBorder.position) <= PDF_TABLE_LINE_TOLERANCE &&
        Math.abs(group.right - rightBorder.position) <= PDF_TABLE_LINE_TOLERANCE &&
        Math.abs(group.top - top) <= PDF_TABLE_LINE_TOLERANCE &&
        Math.abs(group.bottom - bottom) <= PDF_TABLE_LINE_TOLERANCE)) continue
      groups.push({
        left: leftBorder.position,
        right: rightBorder.position,
        top,
        bottom,
        separators,
        shortContinuation
      })
    }
  }
  const codeRegions: PdfDetectedGrid[] = []
  const clipRegions: PdfDetectedGrid[] = []
  const clipRegionsByBounds = new Map<string, { grid: PdfDetectedGrid; separators: PdfGridLine[] }>()
  for (const group of groups) {
    // 同一组左右长边线可能覆盖多个代码段和正文段。为每个代码段保存完整
    // 容器边界时，需要让段落分组稳定选择第一个同边界候选作为代码框。
    const groupKey = [group.left, group.top, group.right, group.bottom]
      .map((value) => Math.round(value * 100) / 100)
      .join(':')
    const insideLines = textLines.filter((line) => {
      const centerX = line.bbox.x + line.bbox.width / 2
      const centerY = line.bbox.y + line.bbox.height / 2
      return centerX > group.left + PDF_TABLE_LINE_TOLERANCE &&
        centerX < group.right - PDF_TABLE_LINE_TOLERANCE &&
        centerY >= group.top - PDF_TABLE_LINE_TOLERANCE &&
        centerY <= group.bottom + PDF_TABLE_LINE_TOLERANCE
    })
    // 文本项顺序不保证按版面从上到下排列，分组前必须按纵坐标稳定排序。
    // 真实接口文档会用 serif 字体绘制 Java 示例，不能只依赖等宽字体；
    // 用闭合代码框相同的符号密度和代码形态规则识别开放容器内的代码行。
    const codeLines = insideLines
      .filter((line) => pdfLineUsesCodeSemantics(line, styles))
      .sort((left, right) => left.bbox.y - right.bbox.y || left.bbox.x - right.bbox.x)
    if (codeLines.length < (group.shortContinuation ? 1 : 2)) continue
    // 左右竖线端点不一定精确落在上下横线上，开放容器应优先采用完整横线
    // 作为视觉外框；仅在横线与左右边线同时相交时才扩展，避免吞入页眉。
    const groupHorizontalBounds = group.separators
      .filter((line) =>
        Math.abs(line.start - group.left) <= PDF_TABLE_LINE_TOLERANCE ||
        Math.abs(line.end - group.right) <= PDF_TABLE_LINE_TOLERANCE)
      .map((line) => line.position)
    const codeFrameTop = Math.round((
      Math.min(group.top, ...groupHorizontalBounds) * 100
    )) / 100
    const codeFrameBottom = Math.round((
      Math.max(group.bottom, ...groupHorizontalBounds) * 100
    )) / 100
    // 同一组左右边线可能被多对局部端点重复发现。裁剪区域必须按完整边界去重，
    // 否则多份相同的容器候选会让横线裁剪和代码框生成重复执行。
    if (!clipRegionsByBounds.has(groupKey)) {
      const clipRegion: PdfDetectedGrid = {
        bbox: {
          x: group.left,
          y: group.top,
          width: group.right - group.left,
          height: group.bottom - group.top
        },
        columns: [group.left, group.right],
        rows: [group.top, group.bottom]
      }
      clipRegionsByBounds.set(groupKey, { grid: clipRegion, separators: group.separators })
      clipRegions.push(clipRegion)
    }
    const groupSeparators = group.separators
    // 只把连续代码行扩展为代码区域，避免同一容器中的正文被整段吞成代码。
    let runStart = 0
    for (let index = 1; index <= codeLines.length; index += 1) {
      const current = codeLines[index]
      const previous = codeLines[index - 1]!
      const previousBottom = previous.bbox.y + previous.bbox.height
      const gap = current ? current.bbox.y - previousBottom : Number.POSITIVE_INFINITY
      const fontSize = Math.max(previous.bbox.height, current?.bbox.height ?? previous.bbox.height)
      if (current && gap <= Math.max(fontSize * 3, PDF_TABLE_LINE_TOLERANCE * 3)) continue
      const run = codeLines.slice(runStart, index)
      const runTop = Math.min(...run.map((line) => line.bbox.y))
      const runBottom = Math.max(...run.map((line) => line.bbox.y + line.bbox.height))
      // 开放容器的代码框必须覆盖左右边线的完整连续范围。局部横线只是
      // 章节分隔，若把代码框收缩到最近两条横线，译文增长后会提前截断边框；
      // 完整边界同时供界面绘制外框和裁剪贯穿页面的残留线段。
      codeRegions.push({
        bbox: {
          x: Math.round(group.left * 100) / 100,
          y: codeFrameTop,
          width: Math.round((group.right - group.left) * 100) / 100,
          height: Math.round((codeFrameBottom - codeFrameTop) * 100) / 100
        },
        columns: [group.left, group.right],
        rows: [runTop, runBottom]
      })
      runStart = index
    }
  }
  return { codeRegions, clipRegions }
}

/**
 * 收敛重叠的代码框候选，仅保留最外层代码框。
 * 真实 PDF 会为同一个代码框生成完整外框和多个逐行局部网格；若全部保留，
 * 局部网格的上下边会被重复补成外框，造成译文页内部黑线。
 * @param grids 已识别候选网格。
 * @param lines 页面全部文本行。
 * @param styles PDF.js 字体样式映射。
 * @returns 去重且仅保留最外层的代码框。
 * @author zhenghq
 */
export function selectPdfCodeFrames(
  grids: readonly PdfDetectedGrid[],
  lines: readonly PdfLine[],
  styles: Record<string, PdfTextStyle>
): PdfDetectedGrid[] {
  const codeFrames = grids.filter((grid) => isPdfCodeFrameGrid(grid, lines, styles))
  // 同一代码框的完整外框与逐行局部候选会覆盖相同文本行，保留覆盖范围最大的
  // 候选即可；随后只合并真正相邻但互不重叠的逐行候选。
  const completeFrames = codeFrames.filter((grid) => !codeFrames.some((candidate) =>
    candidate !== grid &&
    pdfGridContainedBy(candidate, grid) &&
    lines.filter((line) => pdfLineCenterInsideGrid(line, candidate)).length >=
      lines.filter((line) => pdfLineCenterInsideGrid(line, grid)).length))
  return mergeAdjacentPdfCodeFrameRows(completeFrames, lines)
}

/**
 * 按代码框候选覆盖的文本区域合并逐行网格。
 * 部分 PDF 的逐行横线会与相邻行边界重合，导致候选框彼此相交而无法仅靠
 * 几何关系区分。这里把横向范围一致、文本纵向连续且都属于代码风格的候选
 * 归入同一代码区域。
 * @param grids 已识别代码框候选。
 * @param lines 页面文本行。
 * @returns 合并后的代码框。
 * @author zhenghq
 */
function mergePdfCodeFrameRows(
  grids: readonly PdfDetectedGrid[],
  lines: readonly PdfLine[]
): PdfDetectedGrid[] {
  const sorted = [...grids].sort((left, right) => left.bbox.y - right.bbox.y)
  // 同一代码框的局部候选会覆盖不同的文本行范围。保留覆盖行数最多的候选，
  // 并合并与它共享文本行的所有局部候选，避免它们各自生成代码块。
  const selected: PdfDetectedGrid[] = []
  // 先按覆盖行数从多到少处理，完整外框会吸收所有逐行局部候选。
  for (const grid of [...sorted].sort((left, right) =>
    lines.filter((line) => pdfLineCenterInsideGrid(line, right)).length -
    lines.filter((line) => pdfLineCenterInsideGrid(line, left)).length)) {
    const gridLines = lines.filter((line) => pdfLineCenterInsideGrid(line, grid))
    const overlapping = selected.find((candidate) => {
      const candidateLines = lines.filter((line) => pdfLineCenterInsideGrid(line, candidate))
      return candidateLines.some((line) => gridLines.includes(line))
    })
    if (!overlapping) selected.push(grid)
  }
  return selected
}

/**
 * 合并相邻的逐行代码框候选。
 * @param grids 已识别代码框候选。
 * @param lines 页面文本行。
 * @returns 合并后的代码框。
 * @author zhenghq
 */
function mergeAdjacentPdfCodeFrameRows(
  grids: readonly PdfDetectedGrid[],
  lines: readonly PdfLine[]
): PdfDetectedGrid[] {
  const sorted = [...grids].sort((left, right) => left.bbox.y - right.bbox.y)
  const groups: PdfDetectedGrid[][] = []
  for (const grid of sorted) {
    const containingGroup = groups.find((group) => group.some((candidate) =>
      pdfCodeGridsShareTextFlow(candidate, grid, lines)))
    if (containingGroup) containingGroup.push(grid)
    else groups.push([grid])
  }
  return groups.map((group) => {
    const left = Math.min(...group.map((grid) => grid.bbox.x))
    const top = Math.min(...group.map((grid) => grid.bbox.y))
    const right = Math.max(...group.map((grid) => grid.bbox.x + grid.bbox.width))
    const bottom = Math.max(...group.map((grid) => grid.bbox.y + grid.bbox.height))
    return {
      bbox: { x: left, y: top, width: right - left, height: bottom - top },
      columns: mergePdfGridCoordinates(group.flatMap((grid) => grid.columns)),
      rows: mergePdfGridCoordinates(group.flatMap((grid) => grid.rows))
    }
  })
}

/**
 * 判断两个代码框候选是否具有一致的横向边界。
 * @param left 左侧候选。
 * @param right 右侧候选。
 * @returns 左右边界均在解析容差内时返回 true。
 * @author zhenghq
 */
function pdfGridsShareHorizontalCodeBounds(
  left: PdfDetectedGrid,
  right: PdfDetectedGrid
): boolean {
  const tolerance = PDF_TABLE_LINE_TOLERANCE
  return Math.abs(left.bbox.x - right.bbox.x) <= tolerance &&
    Math.abs(left.bbox.x + left.bbox.width - right.bbox.x - right.bbox.width) <= tolerance
}

/**
 * 判断代码框候选是否覆盖至少两条文本行。
 * @param grid 代码框候选。
 * @param lines 页面文本行。
 * @returns 覆盖两条及以上文本行时返回 true。
 * @author zhenghq
 */
function pdfGridContainsMultipleTextLines(
  grid: PdfDetectedGrid,
  lines: readonly PdfLine[]
): boolean {
  return lines.filter((line) => pdfLineInsideGrid(line, grid)).length >= 2
}

/**
 * 判断两个逐行代码框候选是否属于同一连续文本流。
 * @param left 左侧候选。
 * @param right 右侧候选。
 * @param lines 页面文本行。
 * @returns 两个候选横向对齐且文本行间距连续时返回 true。
 * @author zhenghq
 */
function pdfCodeGridsShareTextFlow(
  left: PdfDetectedGrid,
  right: PdfDetectedGrid,
  lines: readonly PdfLine[]
): boolean {
  // 逐行候选的外框可能因 0.72pt 线宽和浮点误差而彼此不完全相接，
  // 因此不要求网格几何相交，只要求横向范围和文本行距连续。
  const horizontalTolerance = Math.max(3, PDF_TABLE_LINE_TOLERANCE * 1.5)
  if (Math.abs(left.bbox.x - right.bbox.x) > horizontalTolerance) return false
  if (Math.abs(left.bbox.x + left.bbox.width - right.bbox.x - right.bbox.width) >
    horizontalTolerance) return false
  // 代码行文本通常只占框内一小段宽度，不能用“完整落入网格”判断归属；
  // 应使用文本中心点，与表格单元格的归属规则保持一致。
  const leftLines = lines.filter((line) => pdfLineCenterInsideGrid(line, left))
  const rightLines = lines.filter((line) => pdfLineCenterInsideGrid(line, right))
  if (leftLines.length === 0 || rightLines.length === 0) return false
  // 逐行候选可能只覆盖一条文本行，且外框高度彼此重叠。若两者共用同一条
  // 内部横线，也应视为同一代码框的相邻行。
  const sharesRowBoundary = left.rows.some((row) => right.rows.some((candidate) =>
    Math.abs(row - candidate) <= PDF_TABLE_LINE_TOLERANCE))
  if (sharesRowBoundary) return true
  const leftBottom = Math.max(...leftLines.map((line) => line.bbox.y + line.bbox.height))
  const rightTop = Math.min(...rightLines.map((line) => line.bbox.y))
  const fontSize = Math.max(leftLines[0]!.items[0]?.height ?? 0, rightLines[0]!.items[0]?.height ?? 0)
  return rightTop - leftBottom <= Math.max(fontSize * 3, PDF_TABLE_LINE_TOLERANCE * 3)
}

/**
 * 判断视觉行中心是否位于网格内部。
 * @param line PDF 视觉行。
 * @param grid 目标网格。
 * @returns 行中心位于网格内时返回 true。
 * @author zhenghq
 */
export function pdfLineCenterInsideGrid(line: PdfLine, grid: PdfDetectedGrid): boolean {
  const centerX = line.bbox.x + line.bbox.width / 2
  const centerY = line.bbox.y + line.bbox.height / 2
  return centerX >= grid.bbox.x - PDF_TABLE_LINE_TOLERANCE &&
    centerX <= grid.bbox.x + grid.bbox.width + PDF_TABLE_LINE_TOLERANCE &&
    centerY >= grid.bbox.y - PDF_TABLE_LINE_TOLERANCE &&
    centerY <= grid.bbox.y + grid.bbox.height + PDF_TABLE_LINE_TOLERANCE
}

/**
 * 判断两个网格是否相交或边界相接。
 * @param left 左侧网格。
 * @param right 右侧网格。
 * @returns 两个网格存在交叠或相邻时返回 true。
 * @author zhenghq
 */
function pdfGridsOverlapOrTouch(left: PdfDetectedGrid, right: PdfDetectedGrid): boolean {
  const tolerance = PDF_TABLE_LINE_TOLERANCE
  return left.bbox.x <= right.bbox.x + right.bbox.width + tolerance &&
    left.bbox.x + left.bbox.width >= right.bbox.x - tolerance &&
    left.bbox.y <= right.bbox.y + right.bbox.height + tolerance &&
    left.bbox.y + left.bbox.height >= right.bbox.y - tolerance
}

/**
 * 判断两个网格边界是否在解析容差内相同。
 * @param left 左侧网格。
 * @param right 右侧网格。
 * @returns 四条边界均接近时返回 true。
 * @author zhenghq
 */
function pdfGridsHaveSameBounds(left: PdfDetectedGrid, right: PdfDetectedGrid): boolean {
  const tolerance = PDF_TABLE_LINE_TOLERANCE
  return Math.abs(left.bbox.x - right.bbox.x) <= tolerance &&
    Math.abs(left.bbox.y - right.bbox.y) <= tolerance &&
    Math.abs(left.bbox.width - right.bbox.width) <= tolerance &&
    Math.abs(left.bbox.height - right.bbox.height) <= tolerance
}

/**
 * 按代码框内片段几何间距恢复源码空格。
 * 纯空白文本项会被 PDF 文本分组过滤，因此只能利用相邻片段之间的实际水平间隔判断。
 * @param line 代码框内的视觉行。
 * @param contentLeft 代码框内所有可见行的最左基准，用于恢复 PDF.js 丢弃的行首空格。
 * @returns 补齐空格后的文本项副本。
 * @author zhenghq
 */
export function restorePdfCodeLineSpacing(line: PdfLine, contentLeft = line.bbox.x): PdfTextItem[] {
  const result: PdfTextItem[] = []
  const leadingItem = line.items.find((item) => item.str)
  const leadingIndent = leadingItem
    ? Math.max(0, (leadingItem.transform?.[4] ?? contentLeft) - contentLeft)
    : 0
  // PDF.js 可能把行首单词与后续片段拆开；空白片段会被过滤，因此首片段
  // 也需要和紧随其后的片段比较间距，否则 `final HTTPAgent` 会粘成
  // `finalHTTPAgent`。首片段按原顺序先收集，再统一补齐片段间空格。
  for (const item of line.items) {
    if (!item.str) {
      result.push(item)
      continue
    }
    let previous: PdfTextItem | undefined
    for (let index = result.length - 1; index >= 0; index -= 1) {
      if (result[index]!.str) {
        previous = result[index]
        break
      }
    }
    if (!previous) {
      // PDF.js 会丢弃纯空白文本项，行首缩进只能根据首个可见片段相对代码内容左基准恢复。
      const indent = item === leadingItem && leadingIndent > Math.max(0.5, (item.height ?? 0) * 0.25)
        ? ' '.repeat(Math.max(1, Math.round(leadingIndent / Math.max(1, (item.height ?? 1) * 0.5))))
        : ''
      result.push(indent ? prependPdfItemText(item, indent) : item)
      continue
    }
    const previousRight = (previous.transform?.[4] ?? 0) + (previous.width ?? 0)
    const gap = (item.transform?.[4] ?? 0) - previousRight
    const fontSize = Math.max(previous.height ?? 0, item.height ?? 0)
    const needsSpace = gap > Math.max(0.5, fontSize * 0.15) &&
      !/[\s([{]$/u.test(previous.str) &&
      !/^[\s,.;:)\]}]/u.test(item.str)
    result.push(needsSpace ? prependPdfItemText(item, ' ') : item)
  }
  return result
}

/**
 * 判断视觉行是否完整位于代码框内部。
 * @param line PDF 视觉行。
 * @param codeFrames 已识别的代码框。
 * @returns 行边界完整落在任一代码框内时返回 true。
 * @author zhenghq
 */
function isPdfLineInsideCodeFrame(
  line: PdfLine,
  codeFrames: readonly PdfDetectedGrid[]
): boolean {
  return codeFrames.some((frame) => pdfLineCenterInsideGrid(line, frame))
}

/**
 * 判断候选网格是否完整位于另一个网格内部。
 * 代码框会同时产生完整外框和逐行单列表格候选，必须按外框整体排除内部候选。
 * @param container 外层候选网格。
 * @param candidate 待检查的内层候选网格。
 * @returns 内层网格边界全部位于外层网格内时返回 true。
 * @author zhenghq
 */
export function pdfGridContainedBy(
  container: PdfDetectedGrid,
  candidate: PdfDetectedGrid
): boolean {
  const tolerance = PDF_TABLE_LINE_TOLERANCE
  return candidate.bbox.x >= container.bbox.x - tolerance &&
    candidate.bbox.y >= container.bbox.y - tolerance &&
    candidate.bbox.x + candidate.bbox.width <=
      container.bbox.x + container.bbox.width + tolerance &&
    candidate.bbox.y + candidate.bbox.height <=
      container.bbox.y + container.bbox.height + tolerance
}
