/**
 * 调试版 PDF 网格线抽取与表格网格检测。
 * @author zhenghq
 */

import type { DocumentBlock, DocumentLineStyle } from '../../../../../../shared/contexts/document/domain/documentTypes.ts'
import { createDocumentBlockId } from '../../../../../../shared/contexts/document/domain/documentTypes.ts'
import type { PdfJsRuntime, PdfMatrix, PdfEmbeddedImageRegion, PdfGridLine, PdfDetectedGrid } from './pdfTypes.ts'
import { PDF_MIN_TABLE_LINE_LENGTH, PDF_MIN_FILLED_LINE_THICKNESS, PDF_MAX_FILLED_LINE_THICKNESS, PDF_TABLE_LINE_TOLERANCE, PDF_MIN_TABLE_SIZE, PDF_PAGE_FRAME_MIN_RATIO, PDF_PATH_GEOMETRY_TOLERANCE } from './pdfTypes.ts'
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
      if (rectangle) {
        const width = rectangle.right - rectangle.left
        const height = rectangle.bottom - rectangle.top
        const thickness = Math.min(width, height)
        const length = Math.max(width, height)
        if (thickness >= PDF_MIN_FILLED_LINE_THICKNESS &&
          thickness <= PDF_MAX_FILLED_LINE_THICKNESS &&
          length >= PDF_MIN_TABLE_LINE_LENGTH) {
          pendingFilledLine = width >= height
            ? {
                orientation: 'horizontal',
                start: rectangle.left,
                end: rectangle.right,
                position: (rectangle.top + rectangle.bottom) / 2,
                ...(fillColor ? { color: fillColor } : {}),
                thickness
              }
            : {
                orientation: 'vertical',
                start: rectangle.top,
                end: rectangle.bottom,
                position: (rectangle.left + rectangle.right) / 2,
                ...(fillColor ? { color: fillColor } : {}),
                thickness
              }
        }
      }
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
      Math.abs(candidate.position - line.position) <= PDF_TABLE_LINE_TOLERANCE)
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
  pageWidth: number,
  pageHeight: number,
  pageId: string,
  fingerprint: string
): DocumentBlock[] {
  const dividers = clipPdfLinesOutsideDetectedGrids(lines, grids)
    .filter((line) => !pdfLineOnDetectedPageFrame(line, pageFrameGrids))
    .filter((line) => !isPdfPageEdgeDecoration(line, pageWidth, pageHeight))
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
            y: line.position - Math.max(0.5, (line.thickness ?? 1) / 2),
            width: Math.max(1, line.end - line.start),
            height: Math.max(1, line.thickness ?? 1)
          }
        : {
            x: line.position - Math.max(0.5, (line.thickness ?? 1) / 2),
            y: line.start,
            width: Math.max(1, line.thickness ?? 1),
            height: Math.max(1, line.end - line.start)
          },
      line: lineStyle
    }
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
 * 将数值接近的坐标合并为一个边界，避免抗锯齿误差生成重复的零宽列。
 * @param values 待合并的坐标。
 * @returns 升序排列的边界坐标。
 * @author zhenghq
 */
function mergePdfGridCoordinates(values: readonly number[]): number[] {
  const result: number[] = []
  for (const value of [...values].sort((left, right) => left - right)) {
    const previous = result[result.length - 1]
    if (previous === undefined || value - previous > PDF_TABLE_LINE_TOLERANCE) result.push(value)
  }
  return result
}

/**
 * 修正被表单外框拉长的候选表格底边。
 * 数据表内部列线应在最后一行结束；若底部横线只由左右外框竖线继续支撑，
 * 说明它是表单容器底边而不是表格行线，表格范围应止于内部列线终点。
 * @param grid 候选表格网格。
 * @param lines 页面全部去重线段。
 * @returns 修正底边后的网格；无需修正时返回原网格。
 * @author zhenghq
 */
function trimPdfFormContainerBottom(
  grid: PdfDetectedGrid,
  lines: readonly PdfGridLine[]
): PdfDetectedGrid {
  const bottom = grid.bbox.y + grid.bbox.height
  if (grid.rows.length < 2) return grid
  const vertical = lines.filter((line) => line.orientation === 'vertical')
  const gridRight = grid.bbox.x + grid.bbox.width
  const interiorLines = vertical.filter((line) =>
    line.position > grid.bbox.x + PDF_TABLE_LINE_TOLERANCE &&
    line.position < gridRight - PDF_TABLE_LINE_TOLERANCE &&
    line.start <= grid.bbox.y + PDF_TABLE_LINE_TOLERANCE &&
    line.end < bottom - PDF_TABLE_LINE_TOLERANCE)
  if (interiorLines.length === 0) return grid
  const interiorBottom = Math.min(...interiorLines.map((line) => line.end))
  if (interiorBottom >= bottom - PDF_TABLE_LINE_TOLERANCE) return grid
  const borderLines = vertical.filter((line) =>
    (Math.abs(line.position - grid.bbox.x) <= PDF_TABLE_LINE_TOLERANCE ||
      Math.abs(line.position - (grid.bbox.x + grid.bbox.width)) <= PDF_TABLE_LINE_TOLERANCE) &&
    line.end >= bottom - PDF_TABLE_LINE_TOLERANCE)
  if (borderLines.length < 2) return grid
  const rows = grid.rows.filter((row) => row <= interiorBottom + PDF_TABLE_LINE_TOLERANCE)
  if (rows.length < 2) return grid
  const nextBottom = rows[rows.length - 1]!
  return {
    bbox: { ...grid.bbox, height: nextBottom - grid.bbox.y },
    columns: [...grid.columns],
    rows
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
 * 判断候选表格的内部列线是否延伸到底边。
 * 表单外框左右竖线会一直延伸到容器底部，即使内部列线早已结束，
 * 也能为容器底线提供端点支撑；因此不能只凭左右边框判定底边闭合。
 * @param columns 候选表格的列边界。
 * @param left 候选表格左边界。
 * @param right 候选表格右边界。
 * @param bottom 候选表格底边。
 * @param verticalLines 页面全部竖直线。
 * @returns 无内部列线或至少一条内部列线到达底边时返回 true。
 * @author zhenghq
 */
function pdfGridInteriorColumnReachesBottom(
  columns: readonly number[],
  left: number,
  right: number,
  bottom: number,
  verticalLines: readonly PdfGridLine[]
): boolean {
  const interiorColumns = columns.filter((column) =>
    column > left + PDF_TABLE_LINE_TOLERANCE &&
    column < right - PDF_TABLE_LINE_TOLERANCE)
  if (interiorColumns.length === 0) return true
  return interiorColumns.some((column) => verticalLines.some((line) =>
    Math.abs(line.position - column) <= PDF_TABLE_LINE_TOLERANCE &&
    line.end >= bottom - PDF_TABLE_LINE_TOLERANCE))
}

/**
 * 从闭合横纵网格中提取表格边界与行列分隔线。
 * 仅有一条横线或网格未闭合时返回空数组，避免把普通边框识别为表格。
 * 表头分隔线可能只覆盖部分列，因此同时从横线端点和贯穿竖线恢复列边界。
 * @param lines 去重后的页面线段。
 * @returns 所有候选表格网格，调用方负责排除页面外框并过滤嵌套网格。
 * @author zhenghq
 */
export function detectPdfTableGrids(lines: readonly PdfGridLine[]): PdfDetectedGrid[] {
  const horizontal = lines.filter((line) => line.orientation === 'horizontal')
  const vertical = lines.filter((line) => line.orientation === 'vertical')
  if (horizontal.length < 2 || vertical.length < 2) return []
  const grids: PdfDetectedGrid[] = []
  for (const top of horizontal) {
    for (const bottom of horizontal) {
      if (bottom.position <= top.position + PDF_TABLE_LINE_TOLERANCE) continue
      const rowLines = horizontal.filter((line) =>
        line.position >= top.position - PDF_TABLE_LINE_TOLERANCE &&
        line.position <= bottom.position + PDF_TABLE_LINE_TOLERANCE &&
        line.start <= Math.min(top.start, bottom.start) + PDF_TABLE_LINE_TOLERANCE &&
        line.end >= Math.max(top.end, bottom.end) - PDF_TABLE_LINE_TOLERANCE &&
        pdfHorizontalLineHasVerticalSupports(line, vertical))
      if (rowLines.length < 2) continue
      const left = Math.min(top.start, bottom.start)
      const right = Math.max(top.end, bottom.end)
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
      if (!pdfGridInteriorColumnReachesBottom(columns, left, right, bottomPosition, vertical)) continue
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
  return grids.map((grid) => trimPdfFormContainerBottom(grid, lines))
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
  if (grid.rows.length !== 2) return false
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
