/**
 * PDF 网格线抽取与页面边框装饰识别。
 * @author zhenghq
 */

import type { DocumentBlock, DocumentLineStyle, DocumentTextStyle } from '../../../../../shared/contexts/document/domain/documentTypes.ts'
import { createDocumentBlockId } from '../../../../../shared/contexts/document/domain/documentTypes.ts'
import type { PdfJsRuntime, PdfMatrix, PdfEmbeddedImageRegion, PdfGridLine, PdfDetectedGrid, PdfDetectedGridRowBand } from './pdfTypes.ts'
import { PDF_MIN_TABLE_LINE_LENGTH, PDF_MIN_FILLED_LINE_THICKNESS, PDF_MAX_FILLED_LINE_THICKNESS, PDF_TABLE_LINE_TOLERANCE, PDF_FLOW_ROW_LABEL_MAX_LENGTH, PDF_PAGE_FRAME_MIN_RATIO, PDF_PATH_GEOMETRY_TOLERANCE } from './pdfTypes.ts'
import { pdfColorComponents, pdfFillColorFromOperator, pdfStrokeColorFromOperator } from './pdfColors.ts'
import { multiplyPdfMatrix, asPdfMatrix } from './pdfImages.ts'

/**
 * 从闭合路径的顶点判断它是否为一个轴对齐矩形。
 * @param points 路径按绘制顺序记录的顶点。
 * @param closed 路径是否显式闭合。
 * @returns 矩形边界；不是单个轴对齐矩形时返回 undefined。
 * @author zhenghq
 */
function pdfAxisAlignedRectangle(
  points: readonly { x: number; y: number }[],
  closed: boolean
): { left: number; right: number; top: number; bottom: number } | undefined {
  if (!closed || points.length !== 4) return undefined
  const uniqueX = points.map((point) => point.x).filter((value, index, values) =>
    values.findIndex((candidate) => Math.abs(candidate - value) <= PDF_PATH_GEOMETRY_TOLERANCE) === index)
  const uniqueY = points.map((point) => point.y).filter((value, index, values) =>
    values.findIndex((candidate) => Math.abs(candidate - value) <= PDF_PATH_GEOMETRY_TOLERANCE) === index)
  if (uniqueX.length !== 2 || uniqueY.length !== 2) return undefined
  const left = Math.min(...uniqueX)
  const right = Math.max(...uniqueX)
  const top = Math.min(...uniqueY)
  const bottom = Math.max(...uniqueY)
  if (right - left <= PDF_PATH_GEOMETRY_TOLERANCE || bottom - top <= PDF_PATH_GEOMETRY_TOLERANCE) {
    return undefined
  }
  return { left, right, top, bottom }
}

/**
 * 将细长轴对齐填充矩形转换为一条网格线。
 * PDF 中约 0.72pt 的灰色矩形常被用作表格线或代码框边线；只接受单边长度
 * 符合阈值且另一方向足够长的矩形，避免把背景和单元格底色拆成四条边框。
 * @param rectangle 页面视图坐标中的矩形边界。
 * @param color 矩形填充色。
 * @returns 可渲染的网格线；矩形不符合细线条件时返回 undefined。
 * @author zhenghq
 */
function pdfFilledLineFromRectangle(
  rectangle: { left: number; right: number; top: number; bottom: number },
  color?: string
): PdfGridLine | undefined {
  const width = rectangle.right - rectangle.left
  const height = rectangle.bottom - rectangle.top
  const thickness = Math.min(width, height)
  const length = Math.max(width, height)
  if (thickness < PDF_MIN_FILLED_LINE_THICKNESS ||
    thickness > PDF_MAX_FILLED_LINE_THICKNESS ||
    length < PDF_MIN_TABLE_LINE_LENGTH) {
    return undefined
  }
  // 填充矩形的起始边才是 PDF 原始线条位置；使用中心点会让 0.72pt 线宽
  // 在连续坐标中累计 0.36pt 偏移，最终导致表格列宽和代码框位置变化。
  return width >= height
    ? {
        orientation: 'horizontal',
        start: rectangle.left,
        end: rectangle.right,
        position: rectangle.top,
        ...(color ? { color } : {}),
        thickness
      }
    : {
        orientation: 'vertical',
        start: rectangle.top,
        end: rectangle.bottom,
        position: rectangle.left,
        ...(color ? { color } : {}),
        thickness
      }
}

/**
 * 将页面路径中的直线和矩形转换为水平、垂直线段。
 * 曲线、斜线以及过短装饰线会被忽略，避免把普通边框误判为表格网格。
 * @param operatorList PDF.js 操作符列表。
 * @param runtime PDF.js 运行时。
 * @param viewport 页面视口。
 * @returns 页面视图坐标中的候选网格线。
 * @author zhenghq
 */
export function extractPdfGridLines(
  operatorList: { fnArray: number[]; argsArray: unknown[][] },
  runtime: PdfJsRuntime,
  viewport: { width: number; height: number; transform?: number[] }
): PdfGridLine[] {
  const initial = asPdfMatrix(viewport.transform) ?? [1, 0, 0, -1, 0, viewport.height]
  let current = initial
  const stack: PdfMatrix[] = []
  const lines: PdfGridLine[] = []
  const saveOperation = runtime.OPS['save']
  const restoreOperation = runtime.OPS['restore']
  const transformOperation = runtime.OPS['transform']
  const formBeginOperation = runtime.OPS['paintFormXObjectBegin']
  const formEndOperation = runtime.OPS['paintFormXObjectEnd']
  const constructPathOperation = runtime.OPS['constructPath']
  const moveToOperation = runtime.OPS['moveTo']
  const lineToOperation = runtime.OPS['lineTo']
  const rectangleOperation = runtime.OPS['rectangle']
  const closePathOperation = runtime.OPS['closePath']
  const strokeOperations = new Set([
    runtime.OPS['stroke'],
    runtime.OPS['closeStroke']
  ].filter((value): value is number => typeof value === 'number'))
  const fillStrokeOperations = new Set([
    runtime.OPS['fillStroke'],
    runtime.OPS['eoFillStroke'],
    runtime.OPS['closeFillStroke'],
    runtime.OPS['closeEOFillStroke']
  ].filter((value): value is number => typeof value === 'number'))
  const fillOperations = new Set([
    runtime.OPS['fill'],
    runtime.OPS['eoFill']
  ].filter((value): value is number => typeof value === 'number'))
  const discardPathOperations = new Set([
    runtime.OPS['endPath'],
    runtime.OPS['clip'],
    runtime.OPS['eoClip']
  ].filter((value): value is number => typeof value === 'number'))
  const saveOperationValue = saveOperation
  const restoreOperationValue = restoreOperation
  const transformOperationValue = transformOperation
  const formBeginOperationValue = formBeginOperation
  const formEndOperationValue = formEndOperation
  const strokeColorOperations = new Set([
    runtime.OPS['setStrokeGray'],
    runtime.OPS['setStrokeRGBColor'],
    runtime.OPS['setStrokeCMYKColor'],
    runtime.OPS['setStrokeColor'],
    runtime.OPS['setStrokeColorN']
  ].filter((value): value is number => typeof value === 'number'))
  const fillColorOperations = new Set([
    runtime.OPS['setFillGray'],
    runtime.OPS['setFillRGBColor'],
    runtime.OPS['setFillCMYKColor'],
    runtime.OPS['setFillColor'],
    runtime.OPS['setFillColorN']
  ].filter((value): value is number => typeof value === 'number'))
  const lineWidthOperation = runtime.OPS['setLineWidth']
  let strokeColor: string | undefined
  let fillColor: string | undefined
  let strokeThickness = 1
  const graphicsStack: Array<{ strokeColor?: string; fillColor?: string; thickness: number }> = []
  // PDF 的路径本身不可见，只有后续 stroke/fillStroke 才产生线条；
  // 裁剪矩形和仅填充路径必须在路径结束操作处丢弃，否则会被误画成黑色边框。
  let pendingLines: PdfGridLine[] = []
  // 部分 PDF 使用短边约 0.72pt 的灰色填充矩形绘制表格或代码框边框，
  // 仅对单个细长矩形生成中线，普通背景和单元格底色不能转成可见线条。
  let pendingFilledLine: PdfGridLine | undefined
  let pendingPathHasNonRectangleGeometry = false

  /** 将用户空间点转换为页面视图坐标。 */
  const point = (x: number, y: number): { x: number; y: number } => ({
    x: current[0] * x + current[2] * y + current[4],
    y: current[1] * x + current[3] * y + current[5]
  })

  /** 保存一条仅水平或仅垂直的线段。 */
  const addLine = (start: { x: number; y: number }, end: { x: number; y: number }): void => {
    const dx = Math.abs(end.x - start.x)
    const dy = Math.abs(end.y - start.y)
    const tolerance = 0.75
    if (dx <= tolerance && dy >= PDF_MIN_TABLE_LINE_LENGTH) {
      pendingLines.push({
        orientation: 'vertical',
        start: Math.min(start.y, end.y),
        end: Math.max(start.y, end.y),
        position: (start.x + end.x) / 2,
        ...(strokeColor ? { color: strokeColor } : {}),
        thickness: strokeThickness
      })
    } else if (dy <= tolerance && dx >= PDF_MIN_TABLE_LINE_LENGTH) {
      pendingLines.push({
        orientation: 'horizontal',
        start: Math.min(start.x, end.x),
        end: Math.max(start.x, end.x),
        position: (start.y + end.y) / 2,
        ...(strokeColor ? { color: strokeColor } : {}),
        thickness: strokeThickness
      })
    }
  }

  for (let index = 0; index < operatorList.fnArray.length; index += 1) {
    const operation = operatorList.fnArray[index]!
    const args = operatorList.argsArray[index] ?? []
    if (operation === saveOperationValue) {
      graphicsStack.push({ strokeColor, fillColor, thickness: strokeThickness })
      stack.push(current)
      continue
    }
    if (operation === restoreOperationValue) {
      const graphics = graphicsStack.pop()
      if (graphics) {
        strokeColor = graphics.strokeColor
        fillColor = graphics.fillColor
        strokeThickness = graphics.thickness
      }
      current = stack.pop() ?? initial
      continue
    }
    if (operation === transformOperationValue) {
      const transform = asPdfMatrix(args)
      if (transform) current = multiplyPdfMatrix(current, transform)
      continue
    }
    if (operation === formBeginOperationValue) {
      stack.push(current)
      const transform = asPdfMatrix(args[0])
      if (transform) current = multiplyPdfMatrix(current, transform)
      continue
    }
    if (operation === formEndOperationValue) {
      current = stack.pop() ?? initial
      continue
    }
    if (strokeColorOperations.has(operation)) {
      const color = pdfStrokeColorFromOperator(operation, args, runtime)
      if (color) strokeColor = color
      continue
    }
    if (fillColorOperations.has(operation)) {
      const color = pdfFillColorFromOperator(operation, args, runtime)
      if (color) fillColor = color
      continue
    }
    if (operation === lineWidthOperation) {
      const width = pdfColorComponents(args)[0]
      if (typeof width === 'number' && Number.isFinite(width) && width > 0) strokeThickness = width
      continue
    }
    if (discardPathOperations.has(operation)) {
      pendingLines = []
      pendingFilledLine = undefined
      pendingPathHasNonRectangleGeometry = false
      continue
    }
    if (fillOperations.has(operation)) {
      if (pendingFilledLine && !pendingPathHasNonRectangleGeometry) {
        lines.push(pendingFilledLine)
      }
      pendingLines = []
      pendingFilledLine = undefined
      pendingPathHasNonRectangleGeometry = false
      continue
    }
    if (strokeOperations.has(operation) || fillStrokeOperations.has(operation)) {
      lines.push(...pendingLines)
      pendingLines = []
      pendingFilledLine = undefined
      pendingPathHasNonRectangleGeometry = false
      continue
    }
    if (operation !== constructPathOperation) continue

    // 上一路径尚未遇到绘制操作时已被新路径替换，旧候选线不能提交。
    pendingLines = []
    pendingFilledLine = undefined
    pendingPathHasNonRectangleGeometry = false
    const pathOperations = Array.isArray(args[0]) ? args[0] : []
    const pathArguments = Array.isArray(args[1]) ? args[1] : []
    let argumentIndex = 0
    let cursor: { x: number; y: number } | undefined
    let subpathStart: { x: number; y: number } | undefined
    let pathClosed = false
    const pathPoints: Array<{ x: number; y: number }> = []
    for (const pathOperation of pathOperations) {
      if (pathOperation === rectangleOperation) {
        const x = pathArguments[argumentIndex]
        const y = pathArguments[argumentIndex + 1]
        const width = pathArguments[argumentIndex + 2]
        const height = pathArguments[argumentIndex + 3]
        argumentIndex += 4
        if ([x, y, width, height].some((value) => typeof value !== 'number' || !Number.isFinite(value))) continue
        const topLeft = point(x!, y!)
        const topRight = point(x! + width!, y!)
        const bottomLeft = point(x!, y! + height!)
        const bottomRight = point(x! + width!, y! + height!)
        addLine(topLeft, topRight)
        addLine(bottomLeft, bottomRight)
        addLine(topLeft, bottomLeft)
        addLine(topRight, bottomRight)
        cursor = topLeft
        subpathStart = topLeft
        pathPoints.push(topLeft, topRight, bottomRight, bottomLeft)
      } else if (pathOperation === moveToOperation) {
        const x = pathArguments[argumentIndex]
        const y = pathArguments[argumentIndex + 1]
        argumentIndex += 2
        if (typeof x !== 'number' || typeof y !== 'number') continue
        cursor = point(x, y)
        subpathStart = cursor
        pathPoints.push(cursor)
      } else if (pathOperation === lineToOperation) {
        const x = pathArguments[argumentIndex]
        const y = pathArguments[argumentIndex + 1]
        argumentIndex += 2
        if (typeof x !== 'number' || typeof y !== 'number') continue
        const next = point(x, y)
        if (cursor) addLine(cursor, next)
        cursor = next
        pathPoints.push(next)
      } else if (pathOperation === closePathOperation) {
        if (cursor && subpathStart) addLine(cursor, subpathStart)
        cursor = subpathStart
        pathClosed = true
      } else if (pathOperation === runtime.OPS['curveTo']) {
        pendingPathHasNonRectangleGeometry = true
        pendingFilledLine = undefined
        argumentIndex += 6
        cursor = undefined
      } else if (pathOperation === runtime.OPS['curveTo2'] || pathOperation === runtime.OPS['curveTo3']) {
        pendingPathHasNonRectangleGeometry = true
        pendingFilledLine = undefined
        argumentIndex += 4
        cursor = undefined
      }
    }
    if (!pendingPathHasNonRectangleGeometry &&
      pathOperations.length === 5 && pathOperations[4] === closePathOperation) {
      const rectangle = pdfAxisAlignedRectangle(pathPoints, pathClosed)
      pendingFilledLine = rectangle ? pdfFilledLineFromRectangle(rectangle, fillColor) : undefined
    } else if (!pendingPathHasNonRectangleGeometry &&
      pathOperations.length === 1 && pathOperations[0] === rectangleOperation) {
      const rectangle = pdfAxisAlignedRectangle(pathPoints, true)
      pendingFilledLine = rectangle ? pdfFilledLineFromRectangle(rectangle, fillColor) : undefined
    }
  }
  return lines
}

/**
 * 合并近似重合的网格线，并保留最完整的一条覆盖范围。
 * @param lines 原始线段。
 * @returns 去重后的线段。
 * @author zhenghq
 */
export function mergePdfGridLines(lines: readonly PdfGridLine[]): PdfGridLine[] {
  const result: PdfGridLine[] = []
  for (const line of lines) {
    const existing = result.find((candidate) => candidate.orientation === line.orientation &&
      Math.abs(candidate.position - line.position) <= PDF_TABLE_LINE_TOLERANCE &&
      // 同方向、同坐标并不代表是同一条线。只有横向范围重叠或首尾相接时
      // 才能合并，否则会把页面两侧的独立装饰线连成贯穿空白区域的长线。
      candidate.start <= line.end + PDF_TABLE_LINE_TOLERANCE &&
      line.start <= candidate.end + PDF_TABLE_LINE_TOLERANCE)
    if (!existing) {
      result.push({ ...line })
      continue
    }
    existing.start = Math.min(existing.start, line.start)
    existing.end = Math.max(existing.end, line.end)
    if (!existing.color && line.color) existing.color = line.color
    if (line.thickness !== undefined) {
      existing.thickness = Math.max(existing.thickness ?? 0, line.thickness)
    }
  }
  return result
}

/**
 * 从表格网格中裁剪一条线段，仅保留表格边界以外的部分。
 * 页面外框竖线可能与表单左右边线共线，不能因线段跨越表格就整条保留，
 * 否则它在流式译文中仍会占据表格的高度并造成表格线错位。
 * @param line 候选线段。
 * @param grid 已识别表格网格。
 * @returns 表格区间外仍可渲染的线段；完全位于表格内时返回空数组。
 * @author zhenghq
 */
function pdfLineOutsideDetectedGrid(
  line: PdfGridLine,
  grid: PdfDetectedGrid
): PdfGridLine[] {
  const gridLeft = grid.bbox.x - PDF_TABLE_LINE_TOLERANCE
  const gridRight = grid.bbox.x + grid.bbox.width + PDF_TABLE_LINE_TOLERANCE
  const gridTop = grid.bbox.y - PDF_TABLE_LINE_TOLERANCE
  const gridBottom = grid.bbox.y + grid.bbox.height + PDF_TABLE_LINE_TOLERANCE
  if (line.orientation === 'horizontal') {
    if (line.position < gridTop || line.position > gridBottom) return [{ ...line }]
    if (line.end <= gridLeft || line.start >= gridRight) return [{ ...line }]
    const segments: PdfGridLine[] = []
    if (line.start < gridLeft) {
      segments.push({ ...line, end: Math.min(line.end, gridLeft) })
    }
    if (line.end > gridRight) {
      segments.push({ ...line, start: Math.max(line.start, gridRight) })
    }
    return segments.filter((segment) => segment.end - segment.start >= PDF_MIN_TABLE_LINE_LENGTH)
  }
  if (line.position < gridLeft || line.position > gridRight) return [{ ...line }]
  if (line.end <= gridTop || line.start >= gridBottom) return [{ ...line }]
  const segments: PdfGridLine[] = []
  if (line.start < gridTop) {
    segments.push({ ...line, end: Math.min(line.end, gridTop) })
  }
  if (line.end > gridBottom) {
    segments.push({ ...line, start: Math.max(line.start, gridBottom) })
  }
  return segments.filter((segment) => segment.end - segment.start >= PDF_MIN_TABLE_LINE_LENGTH)
}

/**
 * 裁剪所有落在表格网格内的线段，避免表格边框与独立形状重复绘制。
 * @param lines 页面全部去重线段。
 * @param grids 已识别表格网格。
 * @returns 表格外仍需要作为形状绘制的线段。
 * @author zhenghq
 */
function clipPdfLinesOutsideDetectedGrids(
  lines: readonly PdfGridLine[],
  grids: readonly PdfDetectedGrid[]
): PdfGridLine[] {
  return lines.flatMap((line) => grids.reduce<PdfGridLine[]>((segments, grid) =>
    segments.flatMap((segment) => pdfLineOutsideDetectedGrid(segment, grid)), [line]))
}

/**
 * 判断线段是否属于整页装饰边框，避免把页面外框重复绘制成四个形状区块。
 * 只匹配已识别页面边框网格的四条边，不排除边框内部的普通分隔线。
 * @param line 候选线段。
 * @param pageFrameGrids 已识别的整页边框网格。
 * @returns 线段是否位于页面边框边线上。
 * @author zhenghq
 */
function pdfLineOnDetectedPageFrame(
  line: PdfGridLine,
  pageFrameGrids: readonly PdfDetectedGrid[]
): boolean {
  const tolerance = PDF_TABLE_LINE_TOLERANCE + 1
  return pageFrameGrids.some((grid) => {
    const right = grid.bbox.x + grid.bbox.width
    const bottom = grid.bbox.y + grid.bbox.height
    if (line.orientation === 'horizontal') {
      return (Math.abs(line.position - grid.bbox.y) <= tolerance ||
        Math.abs(line.position - bottom) <= tolerance) &&
        line.start >= grid.bbox.x - tolerance &&
        line.end <= right + tolerance
    }
    return (Math.abs(line.position - grid.bbox.x) <= tolerance ||
      Math.abs(line.position - right) <= tolerance) &&
      line.start >= grid.bbox.y - tolerance &&
      line.end <= bottom + tolerance
  })
}

/**
 * 判断线段是否为贴纸张边缘的整页装饰线。
 * 仅过滤贴近页面边缘且长度接近整页的横线或竖线，避免误删正常页眉、表格和签名线。
 * @param line 候选线段。
 * @param pageWidth 页面宽度。
 * @param pageHeight 页面高度。
 * @returns 线段是否为纸张外围装饰线。
 * @author zhenghq
 */
function isPdfPageEdgeDecoration(
  line: PdfGridLine,
  pageWidth: number,
  pageHeight: number
): boolean {
  if (!Number.isFinite(pageWidth) || pageWidth <= 0 || !Number.isFinite(pageHeight) || pageHeight <= 0) {
    return false
  }
  const edgeTolerance = PDF_TABLE_LINE_TOLERANCE
  const length = line.end - line.start
  if (line.orientation === 'vertical') {
    return (line.position <= edgeTolerance || line.position >= pageWidth - edgeTolerance) &&
      length >= pageHeight * PDF_PAGE_FRAME_MIN_RATIO
  }
  return (line.position <= edgeTolerance || line.position >= pageHeight - edgeTolerance) &&
    length >= pageWidth * PDF_PAGE_FRAME_MIN_RATIO
}

/**
 * 将未落入表格网格的水平或垂直分隔线转换为可渲染的形状区块。
 * @param lines 页面全部去重线段。
 * @param grids 已识别表格网格。
 * @param pageFrameGrids 已识别整页装饰边框网格。
 * @param codeFrameGrids 已识别代码框；其内部原始线段不应再逐条输出为形状。
 * @param pageWidth 页面宽度。
 * @param pageHeight 页面高度。
 * @param pageId 页面标识。
 * @param fingerprint 文档指纹。
 * @returns 分隔线形状区块。
 * @author zhenghq
 */
export function createPdfDividerBlocks(
  lines: readonly PdfGridLine[],
  grids: readonly PdfDetectedGrid[],
  pageFrameGrids: readonly PdfDetectedGrid[],
  codeFrameGrids: readonly PdfDetectedGrid[],
  imageRegions: readonly PdfEmbeddedImageRegion[],
  pageWidth: number,
  pageHeight: number,
  pageId: string,
  fingerprint: string
): DocumentBlock[] {
  // 代码框内部每行都可能带分隔线。外框由代码文本块自身绘制，这里只裁掉框内线段，
  // 既避免译文页出现多余黑线，也避免外框停留在原页坐标而与流式译文错位。
  const outsideCodeFrames = clipPdfLinesOutsideDetectedGrids(lines, codeFrameGrids)
  const dividers = clipPdfLinesOutsideDetectedGrids(outsideCodeFrames, grids)
    .filter((line) => !pdfLineOnDetectedPageFrame(line, pageFrameGrids))
    .filter((line) => !isPdfPageEdgeDecoration(line, pageWidth, pageHeight))
    .filter((line) => !isPdfHeaderLogoDecoration(line, imageRegions, pageWidth, pageHeight))
  return dividers.map((line, index) => {
    const lineStyle: DocumentLineStyle = {
      orientation: line.orientation,
      ...(line.color ? { color: line.color } : {}),
      ...(line.thickness !== undefined ? { thickness: line.thickness } : {})
    }
    return {
      kind: 'shape',
      blockId: createDocumentBlockId(fingerprint, pageId, index, 'shape'),
      readingOrder: index,
      translatable: false,
      bbox: line.orientation === 'horizontal'
        ? {
            x: line.start,
            y: line.position,
            width: Math.max(1, line.end - line.start),
            height: Math.max(1, line.thickness ?? 1)
          }
        : {
            x: line.position,
            y: line.start,
            width: Math.max(1, line.thickness ?? 1),
            height: Math.max(1, line.end - line.start)
          },
      line: lineStyle
    }
  })
}

/**
 * 判断线段是否为页眉 logo 旁的超宽装饰线。
 * 只在页面顶部、线段超过页面宽度 60% 且附近存在小尺寸图片时过滤，
 * 保留普通短页眉线，也避免把正文表格顶线误当作装饰。
 * @param line 候选线段。
 * @param imageRegions 页面内嵌图片区域。
 * @param pageWidth 页面宽度。
 * @param pageHeight 页面高度。
 * @returns 线段是否为页眉 logo 装饰线。
 * @author zhenghq
 */
function isPdfHeaderLogoDecoration(
  line: PdfGridLine,
  imageRegions: readonly PdfEmbeddedImageRegion[],
  pageWidth: number,
  pageHeight: number
): boolean {
  if (line.orientation !== 'horizontal' ||
    !Number.isFinite(pageWidth) || pageWidth <= 0 ||
    !Number.isFinite(pageHeight) || pageHeight <= 0) return false
  if (line.position > pageHeight * 0.16) return false
  if (line.end - line.start < pageWidth * 0.6) return false
  return imageRegions.some((region) => {
    const image = region.bbox
    if (image.width > 80 || image.height > 80) return false
    const centerX = image.x + image.width / 2
    const centerY = image.y + image.height / 2
    // logo 可能位于线的上方或下方，只要在同一页眉带内且横向接近即可。
    return centerX >= line.start - 32 &&
      centerX <= line.end + 32 &&
      Math.abs(centerY - line.position) <= 48
  })
}

/**
 * 判断两个 PDF 区块是否属于同一视觉行中的小图片与文字组合。
 * 只接受纵向明显重叠、横向紧邻且图片尺寸有限的组合，避免正文双栏被误合并。
 * @param left 左侧候选区块。
 * @param right 右侧候选区块。
 * @returns 是否应共享同行分组。
 * @author zhenghq
 */
export function pdfBlocksShareVisualRow(left: DocumentBlock, right: DocumentBlock): boolean {
  if (!left.bbox || !right.bbox) return false
  if (!((left.kind === 'image' && right.kind === 'text') ||
    (left.kind === 'text' && right.kind === 'image'))) return false
  const image = left.kind === 'image' ? left : right
  const text = left.kind === 'text' ? left : right
  const imageBox = image.bbox!
  const textBox = text.bbox!
  if (imageBox.width > 80 || imageBox.height > 80) return false
  const overlap = Math.min(imageBox.y + imageBox.height, textBox.y + textBox.height) -
    Math.max(imageBox.y, textBox.y)
  const minHeight = Math.min(imageBox.height, textBox.height)
  if (overlap < minHeight * 0.35) return false
  const gap = left === image ? textBox.x - (imageBox.x + imageBox.width) : imageBox.x - (textBox.x + textBox.width)
  return gap >= -PDF_TABLE_LINE_TOLERANCE && gap <= Math.max(32, imageBox.height * 1.5)
}

/**
 * 读取文本区块主样式，作为横向行分组时比较字号与字体的稳定依据。
 * @param block 文本区块。
 * @returns 文本样式；没有可用样式时返回 undefined。
 * @author zhenghq
 */
function pdfTextBlockPrimaryStyle(block: DocumentBlock): DocumentTextStyle | undefined {
  if (block.kind !== 'text') return undefined
  return block.runs[0]?.style ?? block.style
}

/**
 * 判断同一视觉基线、横向相邻且样式一致的两个文本区块是否应共享横向行分组。
 * 网页导出的 PDF 常把导航栏、仓库统计条等同一行拆成多个独立文本块；
 * 模型层面仍保留这些独立块（避免导航项被拼成一句话），但通过共享 flowGroupId
 * 让译文预览在同一 flex 行内横向排列，而不是每项各占一行。
 * 判定刻意保守：仅接受纵向重叠明显、字号/字体风格一致、横向间隙在正文空格
 * 范围内的相邻文本，避免把双栏正文或表格拆列误合并成一行。
 * @param left 左侧候选文本区块。
 * @param right 右侧候选文本区块。
 * @returns 是否应共享横向行分组。
 * @author zhenghq
 */
export function pdfBlocksShareVisualTextRow(left: DocumentBlock, right: DocumentBlock): boolean {
  if (left.kind !== 'text' || right.kind !== 'text') return false
  if (!left.bbox || !right.bbox) return false
  const leftBox = left.bbox
  const rightBox = right.bbox
  const leftStyle = pdfTextBlockPrimaryStyle(left)
  const rightStyle = pdfTextBlockPrimaryStyle(right)
  const leftSize = leftStyle?.fontSize ?? Math.max(1, leftBox.height)
  const rightSize = rightStyle?.fontSize ?? Math.max(1, rightBox.height)
  // 网页导出的 PDF 常为每个片段嵌入不同字体子集，字号一致即可视为同一视觉行，
  // 不能要求字体名完全一致，否则导航栏会被拆成多条独立折行。
  if (Math.abs(leftSize - rightSize) > Math.max(0.5, Math.min(leftSize, rightSize) * 0.15)) return false
  const overlap = Math.min(leftBox.y + leftBox.height, rightBox.y + rightBox.height) -
    Math.max(leftBox.y, rightBox.y)
  const minHeight = Math.min(leftBox.height, rightBox.height)
  if (overlap < minHeight * 0.35) return false
  const gap = rightBox.x - (leftBox.x + leftBox.width)
  const leftText = left.runs.map((run) => run.text).join('')
  const rightText = right.runs.map((run) => run.text).join('')
  // 同一行上的并排短标签通常是导航栏、统计条等控件，允许较宽的横向间隙；
  // 长文本并排更可能是双栏正文，只允许接近字间距的间隙，避免跨栏粘连。
  const bothShortLabels = leftText.length <= PDF_FLOW_ROW_LABEL_MAX_LENGTH &&
    rightText.length <= PDF_FLOW_ROW_LABEL_MAX_LENGTH
  const gapLimit = bothShortLabels
    ? Math.max(160, leftSize * 10)
    : Math.max(PDF_TABLE_LINE_TOLERANCE * 3, leftSize * 1.4)
  return gap >= -PDF_TABLE_LINE_TOLERANCE && gap <= gapLimit
}

/**
 * 将数值接近的坐标合并为一个边界，避免抗锯齿误差生成重复的零宽列。
 * @param values 待合并的坐标。
 * @returns 升序排列的边界坐标。
 * @author zhenghq
 */
export function mergePdfGridCoordinates(values: readonly number[]): number[] {
  const result: number[] = []
  for (const value of [...values].sort((left, right) => left - right)) {
    const previous = result[result.length - 1]
    if (previous === undefined || value - previous > PDF_TABLE_LINE_TOLERANCE) result.push(value)
  }
  return result
}

/**
 * 读取表格的真实行带，并在旧网格没有稀疏行带时按连续行边界生成。
 * @param grid 待读取的表格网格。
 * @returns 按纵向顺序排列且过滤零高度后的行带。
 * @author zhenghq
 */
export function pdfGridRowBands(grid: PdfDetectedGrid): PdfDetectedGridRowBand[] {
  if (Array.isArray(grid.rowBands) && grid.rowBands.length > 0) {
    return grid.rowBands
      .filter((band) => band.bottom - band.top > PDF_TABLE_LINE_TOLERANCE)
      .map((band) => ({ top: band.top, bottom: band.bottom }))
      .sort((left, right) => left.top - right.top)
  }
  return grid.rows.slice(1).flatMap((bottom, index) => {
    const top = grid.rows[index]!
    return bottom - top > PDF_TABLE_LINE_TOLERANCE ? [{ top, bottom }] : []
  })
}

/**
 * 判断某条网格线是否覆盖指定坐标区间。
 * @param line 网格线。
 * @param start 区间起点。
 * @param end 区间终点。
 * @returns 线段在容差内覆盖整个区间时返回 true。
 * @author zhenghq
 */
function pdfGridLineCovers(
  line: PdfGridLine,
  start: number,
  end: number
): boolean {
  return line.start <= Math.min(start, end) + PDF_TABLE_LINE_TOLERANCE &&
    line.end >= Math.max(start, end) - PDF_TABLE_LINE_TOLERANCE
}

/**
 * 判断表格边界上是否存在覆盖指定区间的线段。
 * @param lines 原始网格线。
 * @param orientation 目标线段方向。
 * @param position 边界位置。
 * @param start 区间起点。
 * @param end 区间终点。
 * @returns 存在一组首尾相接的线段共同覆盖该区间时返回 true。
 * @author zhenghq
 */
export function pdfGridBoundaryCovered(
  lines: readonly PdfGridLine[],
  orientation: PdfGridLine['orientation'],
  position: number,
  start: number,
  end: number
): boolean {
  const targetStart = Math.min(start, end)
  const targetEnd = Math.max(start, end)
  const segments = lines
    .filter((line) => line.orientation === orientation &&
      Math.abs(line.position - position) <= PDF_TABLE_LINE_TOLERANCE)
    .sort((left, right) => left.start - right.start)
  let coveredUntil = targetStart
  for (const segment of segments) {
    if (segment.end < coveredUntil - PDF_TABLE_LINE_TOLERANCE) continue
    if (segment.start > coveredUntil + PDF_TABLE_LINE_TOLERANCE) return false
    coveredUntil = Math.max(coveredUntil, segment.end)
    if (coveredUntil >= targetEnd - PDF_TABLE_LINE_TOLERANCE) return true
  }
  return false
}
