import type { PDFDocument as PdfDocumentType, PDFImage } from 'pdf-lib'
import type {
  DocumentBlock,
  DocumentBoundingBox,
  DocumentImageBlock,
  DocumentPage,
  DocumentTableBlock,
  DocumentTableCell,
  DocumentTextBlock
} from '../../../../../shared/contexts/document/domain/documentTypes.ts'
import { resolveDocumentImageStackBounds } from '../../../../../renderer/src/contexts/documentWorkspace/domain/documentImageStackLayout.ts'
import {
  resolveDocumentImageStackContainedTexts,
  resolveDocumentImageStackGroups
} from '../../../../../shared/contexts/document/domain/documentImageStacks.ts'
import type {
  DocumentPdfExportDependencies,
  DrawContext,
  PageComposer,
  TableCellPlacement
} from './types.ts'
import { rgb } from './runtime.ts'
import { pdfY, safeFontText } from './fonts.ts'
import { ensurePageSpace, recordPdfFlowAnchor } from './pageComposer.ts'
import { drawOcrTextLayer } from './ocr.ts'
import { drawTableCellTextBlock, layoutTableCellTextLines, selectFont, tableCellRunStyle } from './text.ts'
import { fitImageWithinBox, loadImage, loadMaskImage, samplePdfImageTextMaskColor } from './image.ts'

/**
 * 将单元格内容拆成可独立纵向排版的组；几何重叠或显式标记的图片合并为一组，
 * 相邻且具有相同原始 Y 坐标的文本子块也合并为视觉行。其余区块保持原始顺序并作为屏障。
 * @param blocks 单元格内的子块。
 * @returns 保持原始内容顺序的视觉行组。
 * @author zhenghq
 */
function groupTableCellBlocks(blocks: readonly DocumentBlock[]): DocumentBlock[][] {
  const stackByBlock = new Map<DocumentImageBlock, readonly DocumentImageBlock[]>()
  const textByStack = new Map<readonly DocumentImageBlock[], readonly DocumentTextBlock[]>()
  const stackedTexts = new Set<DocumentTextBlock>()
  for (const stack of resolveDocumentImageStackGroups(blocks)) {
    for (const block of stack.blocks) stackByBlock.set(block, stack.blocks)
    const texts = resolveDocumentImageStackContainedTexts(blocks, stack.blocks)
      .filter((text) => !stackedTexts.has(text))
    textByStack.set(stack.blocks, texts)
    for (const text of texts) stackedTexts.add(text)
  }
  const renderedStacks = new Set<readonly DocumentImageBlock[]>()
  const groups: Array<{ top: number; blocks: DocumentBlock[] }> = []
  for (const block of blocks) {
    if (block.kind === 'text' && stackedTexts.has(block)) continue
    const stack = block.kind === 'image' ? stackByBlock.get(block) : undefined
    if (stack) {
      if (renderedStacks.has(stack)) continue
      renderedStacks.add(stack)
      groups.push({ top: Number.NaN, blocks: [...stack, ...textByStack.get(stack) ?? []] })
      continue
    }
    const sourceTop = block.kind === 'text' && block.bbox ? block.bbox.y : undefined
    const previous = groups[groups.length - 1]
    // 只合并紧邻的同排文本；图片、无坐标文本及其后的内容必须保留原始顺序。
    if (sourceTop !== undefined && previous && Number.isFinite(previous.top) &&
      Math.abs(previous.top - sourceTop) <= 1) {
      previous.blocks.push(block)
    } else {
      groups.push({ top: sourceTop ?? Number.NaN, blocks: [block] })
    }
  }
  return groups.map((group) => group.blocks)
}

/**
 * 识别表格单元格中的图片叠放组，并拆出底图成员与图内原生文本。
 * @param group 已按原始顺序组合的单元格区块组。
 * @returns 至少包含两张图片的叠放内容；普通文本行单独处理时返回 undefined。
 * @author zhenghq
 */
function resolveTableCellImageStackContents(
  group: readonly DocumentBlock[]
): { images: DocumentImageBlock[]; texts: DocumentTextBlock[] } | undefined {
  const images = group.filter((block): block is DocumentImageBlock => block.kind === 'image')
  const texts = group.filter((block): block is DocumentTextBlock => block.kind === 'text')
  if (images.length < 2 || images.length + texts.length !== group.length) return undefined
  return { images, texts }
}

/**
 * 估算表格单元格内容的实际排版高度，用于让表格行随译文和图片增长。
 * @param context 绘制上下文，用于选择字体并测量文本宽度。
 * @param cell 表格单元格。
 * @param cellWidth 单元格宽度。
 * @param dependencies 导出依赖，用于读取单元格内图片尺寸。
 * @returns 单元格内容所需高度。
 * @author zhenghq
 */
async function tableCellContentHeight(
  context: DrawContext,
  cell: DocumentTableCell,
  cellWidth: number,
  dependencies: DocumentPdfExportDependencies
): Promise<number> {
  let height = 0
  const availableWidth = Math.max(1, cellWidth - 10)
  for (const group of groupTableCellBlocks(cell.blocks)) {
    const stack = resolveTableCellImageStackContents(group)
    if (stack) {
      height += tableCellImageStackHeight(stack.images, availableWidth)
      continue
    }
    let groupHeight = 0
    for (const child of group) {
      if (child.kind === 'text') {
        // 同一视觉行内的多个文本区块并排绘制，高度只能取最大值。
        const textHeight = layoutTableCellTextLines(context, child, availableWidth)
          .reduce((sum, line) => sum + line.height, 0)
        groupHeight = Math.max(groupHeight, textHeight)
      } else if (child.kind === 'image') {
        const image = await loadImage(context, child.assetId, dependencies)
        groupHeight = Math.max(groupHeight, tableCellImageHeight(child, image, availableWidth))
      }
    }
    height += groupHeight
  }
  return height
}

/**
 * 计算表格单元格图片叠放组在列宽缩放后的普通流高度。
 * @param blocks 同一叠放组内的图片区块。
 * @param availableWidth 单元格内容可用宽度。
 * @returns 按组并集宽高比换算后的高度；缺少边界时使用单图高度兜底。
 * @author zhenghq
 */
function tableCellImageStackHeight(blocks: readonly DocumentImageBlock[], availableWidth: number): number {
  const bounds = resolveDocumentImageStackBounds(blocks)
  if (bounds && bounds.width > 0 && bounds.height > 0) {
    return Math.max(1, availableWidth * bounds.height / bounds.width)
  }
  return Math.max(1, ...blocks.map((block) => block.bbox?.height ?? availableWidth))
}

/**
 * 计算表格图片在单元格可用宽度内等比缩放后的高度。
 * @param block 图片区块，资源缺失时使用原始 bbox 宽高比兜底。
 * @param image 已加载的 PDF 图片；缺失时为 null。
 * @param availableWidth 单元格内可用宽度。
 * @returns 图片绘制高度。
 * @author zhenghq
 */
function tableCellImageHeight(
  block: DocumentImageBlock,
  image: PDFImage | null,
  availableWidth: number
): number {
  const width = Math.max(1, availableWidth)
  const sourceWidth = image?.width ?? block.bbox?.width ?? width
  const sourceHeight = image?.height ?? block.bbox?.height ?? width
  return sourceWidth > 0 && sourceHeight > 0
    ? Math.max(1, width * sourceHeight / sourceWidth)
    : Math.max(1, block.bbox?.height ?? width)
}

/**
 * 在表格单元格内绘制图片，强制限制在内容区内且不改变原始宽高比。
 * @param context 绘制上下文。
 * @param block 图片区块。
 * @param page 页面模型，用于记录资源缺失告警。
 * @param x 单元格内容区左边界。
 * @param top 图片顶部坐标。
 * @param width 单元格内容区宽度。
 * @param dependencies 导出依赖。
 * @returns 图片实际占用高度。
 * @author zhenghq
 */
async function drawTableCellImage(
  context: DrawContext,
  block: DocumentImageBlock,
  page: DocumentPage,
  x: number,
  top: number,
  width: number,
  dependencies: DocumentPdfExportDependencies,
  includeOcrTextLayer = false
): Promise<number> {
  const drawWidth = Math.max(1, width)
  const image = await loadImage(context, block.assetId, dependencies)
  const drawHeight = tableCellImageHeight(block, image, drawWidth)
  if (image) {
    const imageBox = {
      x,
      y: top,
      width: drawWidth,
      height: drawHeight
    }
    context.page.drawImage(image, {
      x,
      y: pdfY(context.page.getHeight(), top, drawHeight),
      width: drawWidth,
      height: drawHeight
    })
    if (includeOcrTextLayer) {
      drawOcrTextLayer(context, block, page, imageBox)
    }
  } else {
    context.warnings.push({
      code: 'image-asset-unavailable',
      severity: 'warning',
      message: 'A table image asset could not be embedded and was replaced with a placeholder.',
      pageId: page.pageId,
      blockId: block.blockId
    })
    context.page.drawRectangle({
      x,
      y: pdfY(context.page.getHeight(), top, drawHeight),
      width: drawWidth,
      height: drawHeight,
      borderColor: rgb(0.75, 0.78, 0.82),
      borderWidth: 0.8
    })
  }
  return drawHeight
}

/**
 * 在表格单元格内按叠放组并集坐标缩放并绘制多张图片。
 * 所有成员共享一次纵向排版高度，先按原始叠放顺序铺底图，再统一绘制 OCR 文字层。
 * @param context 绘制上下文。
 * @param blocks 同一叠放组内的图片区块。
 * @param texts 完全位于叠放组并集内的原生文本区块。
 * @param page 页面模型，用于记录资源缺失告警。
 * @param x 单元格内容区左边界。
 * @param top 叠放组顶部坐标。
 * @param width 单元格内容区宽度。
 * @param dependencies 导出依赖。
 * @param includeOcrTextLayer 是否写入透明 OCR 原文文字层。
 * @returns 叠放组实际占用高度。
 * @author zhenghq
 */
async function drawTableCellImageStack(
  context: DrawContext,
  blocks: readonly DocumentImageBlock[],
  texts: readonly DocumentTextBlock[],
  page: DocumentPage,
  x: number,
  top: number,
  width: number,
  dependencies: DocumentPdfExportDependencies,
  includeOcrTextLayer = false
): Promise<number> {
  const bounds = resolveDocumentImageStackBounds(blocks)
  if (!bounds) {
    let bottom = top
    for (const block of blocks) {
      bottom += await drawTableCellImage(
        context,
        block,
        page,
        x,
        bottom,
        width,
        dependencies,
        includeOcrTextLayer
      )
    }
    return bottom - top
  }
  const scale = width / bounds.width
  const stackHeight = Math.max(1, bounds.height * scale)
  const members: Array<{
    block: DocumentImageBlock
    imageBox: DocumentBoundingBox
  }> = []
  for (const block of blocks) {
    const bbox = block.bbox ?? bounds
    const memberBox = {
      x: x + (bbox.x - bounds.x) * scale,
      y: top + (bbox.y - bounds.y) * scale,
      width: Math.max(1, bbox.width * scale),
      height: Math.max(1, bbox.height * scale)
    }
    const image = await loadImage(context, block.assetId, dependencies)
    if (!image) {
      context.warnings.push({
        code: 'image-asset-unavailable',
        severity: 'warning',
        message: 'A table image asset could not be embedded and was replaced with a placeholder.',
        pageId: page.pageId,
        blockId: block.blockId
      })
      context.page.drawRectangle({
        x: memberBox.x,
        y: pdfY(context.page.getHeight(), memberBox.y, memberBox.height),
        width: memberBox.width,
        height: memberBox.height,
        borderColor: rgb(0.75, 0.78, 0.82),
        borderWidth: 0.8
      })
      continue
    }
    const imageBox = fitImageWithinBox(image, memberBox)
    members.push({ block, imageBox })
    context.page.drawImage(image, {
      x: imageBox.x,
      y: pdfY(context.page.getHeight(), imageBox.y, imageBox.height),
      width: imageBox.width,
      height: imageBox.height
    })
    if (includeOcrTextLayer) drawOcrTextLayer(context, block, page, memberBox)
  }
  for (const text of texts) {
    if (!text.bbox) continue
    const textBox = {
      x: x + (text.bbox.x - bounds.x) * scale,
      y: top + (text.bbox.y - bounds.y) * scale,
      width: Math.max(1, text.bbox.width * scale),
      height: Math.max(1, text.bbox.height * scale)
    }
    let maskColor: readonly [number, number, number] | undefined
    // 按原始叠放顺序从顶到底寻找首个可在文字 bbox 外侧采样的图片。
    for (let index = members.length - 1; index >= 0; index -= 1) {
      const member = members[index]!
      const maskImage = await loadMaskImage(context, member.block.assetId, dependencies)
      if (!maskImage) continue
      maskColor = samplePdfImageTextMaskColor(maskImage, textBox, member.imageBox)
      if (maskColor) break
    }
    const padding = Math.max(1, textBox.height * 0.15)
    const resolvedMaskColor = maskColor ?? [1, 1, 1] as const
    // 图片像素通常已烘焙原文；必须在译文前用局部背景色覆盖，否则导出 PDF 会重影。
    context.page.drawRectangle({
      x: textBox.x - padding,
      y: pdfY(context.page.getHeight(), textBox.y - padding, textBox.height + padding * 2),
      width: textBox.width + padding * 2,
      height: textBox.height + padding * 2,
      color: rgb(...resolvedMaskColor)
    })
    // 图内文本只覆盖在图片上方，不推进普通流，否则会把单元格后续内容再次向下推。
    drawTableCellTextBlock(context, text, textBox.x, textBox.y, textBox.width)
  }
  return stackHeight
}

/**
 * 将表格列宽按表格边界归一化，确保异常列宽不会把后续列推出页面。
 * @param columnWidths 原始列宽；缺失或非正数时按等分处理。
 * @param columnCount 实际列数。
 * @param tableWidth 表格可用总宽度。
 * @returns 与列数一致、总和等于表格宽度的安全列宽。
 * @author zhenghq
 */
function normalizeTableColumnWidths(
  columnWidths: readonly number[] | undefined,
  columnCount: number,
  tableWidth: number
): number[] {
  const count = Math.max(1, columnCount)
  const width = Math.max(1, tableWidth)
  const validWidths = columnWidths?.length === count
    ? columnWidths.map((value) => Number.isFinite(value) && value > 0 ? value : 0)
    : []
  const total = validWidths.reduce((sum, value) => sum + value, 0)
  if (total <= 0) return Array.from({ length: count }, () => width / count)
  return validWidths.map((value) => value / total * width)
}

/**
 * 计算单元格中单行文本的自然宽度，供译文表格列宽按内容扩展。
 * @param context 绘制上下文。
 * @param cell 表格单元格。
 * @returns 单元格内容最长一行的文本宽度。
 * @author zhenghq
 */
function tableCellNaturalWidth(context: DrawContext, cell: DocumentTableCell): number {
  let width = 0
  for (const child of cell.blocks) {
    if (child.kind !== 'text') continue
    let paragraphWidth = 0
    for (const run of child.runs) {
      const style = tableCellRunStyle(child, run)
      const fontSize = Math.max(6, Math.min(72, style.fontSize ?? 10))
      const font = selectFont(context, style)
      safeFontText(run.text, font).split('\n').forEach((line, lineIndex) => {
        if (lineIndex > 0) {
          width = Math.max(width, paragraphWidth)
          paragraphWidth = 0
        }
        paragraphWidth += font.widthOfTextAtSize(line, fontSize)
      })
    }
    width = Math.max(width, paragraphWidth)
  }
  return width
}

/**
 * 计算表格真实列数；同时参考原始列宽和每行跨列总数。
 * @param block 表格区块。
 * @returns 至少为一的物理列数。
 * @author zhenghq
 */
function tableColumnCount(block: DocumentTableBlock): number {
  const rowColumnCounts = block.rows.map((row) =>
    row.cells.reduce((sum, cell) => sum + Math.max(1, cell.colSpan), 0))
  return Math.max(1, block.columnWidths?.length ?? 0, ...rowColumnCounts)
}

/**
 * 按 HTML 表格语义把单元格放入行列占用矩阵，跳过前序跨行单元格占用的位置。
 * @param rows 待排版的表格行。
 * @param columnCount 物理列数。
 * @returns 每个单元格对应的真实行列位置与实际跨距。
 * @author zhenghq
 */
function layoutTableCells(
  rows: readonly DocumentTableBlock['rows'][number][],
  columnCount: number
): TableCellPlacement[] {
  const count = Math.max(1, columnCount)
  const occupied = Array.from({ length: rows.length }, () =>
    Array.from({ length: count }, () => false))
  const placements: TableCellPlacement[] = []
  for (let rowIndex = 0; rowIndex < rows.length; rowIndex += 1) {
    let columnIndex = 0
    for (const cell of rows[rowIndex]!.cells) {
      while (columnIndex < count && occupied[rowIndex]![columnIndex]) columnIndex += 1
      if (columnIndex >= count) break
      const colSpan = Math.max(1, Math.min(cell.colSpan, count - columnIndex))
      const rowSpan = Math.max(1, Math.min(cell.rowSpan, rows.length - rowIndex))
      for (let rowOffset = 0; rowOffset < rowSpan; rowOffset += 1) {
        for (let columnOffset = 0; columnOffset < colSpan; columnOffset += 1) {
          occupied[rowIndex + rowOffset]![columnIndex + columnOffset] = true
        }
      }
      placements.push({ cell, rowIndex, columnIndex, rowSpan, colSpan })
      columnIndex += colSpan
    }
  }
  return placements
}

/**
 * 计算单元格跨越的实际宽度。
 * @param widths 各物理列宽度。
 * @param placement 单元格排版位置。
 * @returns 单元格总宽度。
 * @author zhenghq
 */
function tableCellPlacementWidth(
  widths: readonly number[],
  placement: TableCellPlacement
): number {
  return widths
    .slice(placement.columnIndex, placement.columnIndex + placement.colSpan)
    .reduce((sum, value) => sum + value, 0)
}

/**
 * 计算表格各行高度，并保证跨行单元格的覆盖高度足以容纳其内容。
 * @param context 绘制上下文。
 * @param placements 已定位的单元格。
 * @param rowCount 表格行数。
 * @param widths 各物理列宽度。
 * @param dependencies 导出依赖。
 * @returns 每个物理行最终使用的高度。
 * @author zhenghq
 */
async function tableRowHeights(
  context: DrawContext,
  block: DocumentTableBlock,
  placements: readonly TableCellPlacement[],
  rowCount: number,
  widths: readonly number[],
  dependencies: DocumentPdfExportDependencies
): Promise<number[]> {
  const sourceRowBands = sourceTableRowBands(block)
  // PDF 原生表格保留原始单元格坐标形成的行带；无坐标的 DOCX/Markdown 表格按内容自适应。
  // 不能把整表 bbox 平均分摊给所有行，否则空行会获得虚假高度并挤走后续正文。
  const heights = Array.from({ length: rowCount }, (_, rowIndex) =>
    sourceRowBands[rowIndex]?.height ?? 1)
  const requiredHeights = new Map<TableCellPlacement, number>()
  for (const placement of placements) {
    requiredHeights.set(
      placement,
      await tableCellContentHeight(
        context,
        placement.cell,
        tableCellPlacementWidth(widths, placement),
        dependencies
      ) + 10
    )
  }
  // 单行单元格先扩展自身行；跨行单元格再补齐覆盖区间，避免行高反复振荡。
  for (const placement of placements.filter((candidate) => candidate.rowSpan === 1)) {
    heights[placement.rowIndex] = Math.max(
      heights[placement.rowIndex]!,
      requiredHeights.get(placement) ?? 0
    )
  }
  for (const placement of placements
    .filter((candidate) => candidate.rowSpan > 1)
    .sort((left, right) => left.rowIndex - right.rowIndex || left.rowSpan - right.rowSpan)) {
    const endRow = placement.rowIndex + placement.rowSpan
    const coveredHeight = heights
      .slice(placement.rowIndex, endRow)
      .reduce((sum, value) => sum + value, 0)
    const missing = (requiredHeights.get(placement) ?? 0) - coveredHeight
    if (missing > 0) heights[endRow - 1] = heights[endRow - 1]! + missing
  }
  return heights
}

/**
 * 根据单元格内文本的原始 Y 坐标推导表格行带；连续多行文本归入同一条视觉行。
 * @param block 表格区块。
 * @returns 每个表格行对应的原始顶部与高度；无可用坐标时返回空数组。
 * @author zhenghq
 */
function sourceTableRowBands(block: DocumentTableBlock): Array<{ top: number; height: number }> {
  if (!block.bbox) return []
  const rowTops = block.rows.map((row) => {
    const tops: number[] = []
    for (const cell of row.cells) {
      for (const child of cell.blocks) {
        if (child.kind !== 'text' || !child.bbox) continue
        tops.push(child.bbox.y)
      }
    }
    return tops.length > 0 ? Math.min(...tops) : undefined
  })
  const bands = rowTops.map((top, rowIndex) => {
    if (top === undefined) return undefined
    const nextTop = rowTops
      .slice(rowIndex + 1)
      .find((candidate): candidate is number => candidate !== undefined)
    return {
      top,
      height: nextTop === undefined
        ? Math.max(1, block.bbox!.y + block.bbox!.height - top)
        : Math.max(1, nextTop - top)
    }
  })
  // 空单元格行没有文字坐标，沿用前一条行带高度；首尾无坐标时使用相邻行带兜底。
  const knownHeights = bands
    .map((band) => band?.height)
    .filter((height): height is number => height !== undefined)
  if (knownHeights.length === 0) return []
  const fallbackHeight = knownHeights.reduce((sum, height) => sum + height, 0) / knownHeights.length
  return bands.map((band, rowIndex) => {
    if (band) return band
    const previous = bands
      .slice(0, rowIndex)
      .reverse()
      .find((candidate): candidate is { top: number; height: number } => candidate !== undefined)
    const top = previous
      ? previous.top + previous.height
      : block.bbox!.y
    return { top, height: fallbackHeight }
  })
}

/**
 * 根据原列宽和译文内容计算自适应列宽，保证每列至少保留原文比例。
 * @param context 绘制上下文。
 * @param block 表格区块。
 * @param columnCount 列数。
 * @param tableWidth 表格总宽度。
 * @returns 总和等于表格宽度的自适应列宽。
 * @author zhenghq
 */
function adaptiveTableColumnWidths(
  context: DrawContext,
  block: DocumentTableBlock,
  columnCount: number,
  tableWidth: number
): number[] {
  const baseWidths = normalizeTableColumnWidths(block.columnWidths, columnCount, tableWidth)
  const contentWidths = Array.from({ length: columnCount }, () => 0)
  for (const placement of layoutTableCells(block.rows, columnCount)) {
    const naturalWidth = tableCellNaturalWidth(context, placement.cell) + 12
    const perColumnWidth = naturalWidth / placement.colSpan
    for (let offset = 0; offset < placement.colSpan; offset += 1) {
      const index = placement.columnIndex + offset
      contentWidths[index] = Math.max(contentWidths[index]!, perColumnWidth)
    }
  }
  // 原列宽作为下限；内容需求超出时按比例吸收剩余宽度，避免任一列因原文太窄而逐字换行。
  const desiredWidths = baseWidths.map((width, index) => Math.max(width, contentWidths[index] ?? 0))
  const desiredTotal = desiredWidths.reduce((sum, value) => sum + value, 0)
  if (desiredTotal <= tableWidth) {
    const extra = tableWidth - desiredTotal
    return desiredWidths.map((value) => value + extra * value / desiredTotal)
  }
  return desiredWidths.map((value) => value / desiredTotal * tableWidth)
}

/**
 * 绘制表格边框、列宽和单元格内容。
 * @param context 绘制上下文。
 * @param block 表格区块。
 * @param page 页面模型。
 * @param cursor 流式排版游标。
 * @param dependencies 导出依赖，用于读取单元格内图片。
 * @param composer 页面排版器；传入后可按实际行高跨页。
 * @param document PDF 文档；传入排版器时必须提供。
 * @param includeOcrTextLayer 是否写入透明 OCR 原文文字层。
 * @returns 新区块游标。
 * @author zhenghq
 */
export async function drawTableBlock(
  context: DrawContext,
  block: DocumentTableBlock,
  page: DocumentPage,
  cursor: number,
  dependencies: DocumentPdfExportDependencies,
  composer?: PageComposer,
  document?: PdfDocumentType,
  includeOcrTextLayer = false
): Promise<number> {
  const hasGeometry = block.bbox !== undefined
  const bbox = block.bbox ?? {
    x: 48,
    y: cursor,
    width: Math.max(120, page.width - 96),
    height: Math.max(24, block.rows.length * 28)
  }
  let tableTop = hasGeometry ? Math.max(bbox.y, cursor) : cursor
  if (composer && document) {
    const pageChanged = ensurePageSpace(composer, document, context, Math.max(24, bbox.height))
    // 表格整体放不下时会先换页；换页后必须从新页内容区顶部开始，不能沿用旧页坐标。
    if (pageChanged) tableTop = composer.cursor
  }
  const columnCount = tableColumnCount(block)
  const widths = adaptiveTableColumnWidths(context, block, columnCount, bbox.width)
  const placements = layoutTableCells(block.rows, columnCount)
  const rowHeights = await tableRowHeights(
    context,
    block,
    placements,
    block.rows.length,
    widths,
    dependencies
  )
  const headerCount = Math.max(0, Math.min(
    block.headerRows ?? 0,
    block.rows.length
  ))
  const headerPlacements = headerCount > 0
    ? layoutTableCells(block.rows.slice(0, headerCount), columnCount)
    : []
  const headerHeight = rowHeights.slice(0, headerCount).reduce((sum, value) => sum + value, 0)
  let currentRowTop = tableTop
  const textState = { hasTableText: false }
  for (let headerRowIndex = 0; headerRowIndex < headerCount; headerRowIndex += 1) {
    currentRowTop = await drawTableRowPlacements(
      context,
      headerPlacements.filter((placement) => placement.rowIndex === headerRowIndex),
      currentRowTop,
      rowHeights.slice(0, headerCount),
      widths,
      bbox.x,
      page,
      dependencies,
      includeOcrTextLayer,
      textState
    )
    if (composer) composer.cursor = currentRowTop
  }
  for (let rowIndex = headerCount; rowIndex < block.rows.length; rowIndex += 1) {
    const rowPlacements = placements.filter((placement) => placement.rowIndex === rowIndex)
    const requiredHeight = Math.max(
      rowHeights[rowIndex]!,
      ...rowPlacements.map((placement) => rowHeights
        .slice(rowIndex, rowIndex + placement.rowSpan)
        .reduce((sum, value) => sum + value, 0))
    )
    if (composer && document) {
      composer.cursor = currentRowTop
      const pageChanged = ensurePageSpace(
        composer,
        document,
        context,
        requiredHeight + (rowIndex > headerCount ? headerHeight : 0)
      )
      if (pageChanged) {
        currentRowTop = composer.cursor
        // 新页没有上一页单元格的文本状态，避免重复表头首格多出一个前导空格。
        textState.hasTableText = false
        // 数据行跨页时重新绘制表头；表头自身不参与数据行循环，避免重复计数。
        if (headerCount > 0) {
          for (let headerRowIndex = 0; headerRowIndex < headerCount; headerRowIndex += 1) {
            currentRowTop = await drawTableRowPlacements(
              context,
              headerPlacements.filter((placement) => placement.rowIndex === headerRowIndex),
              currentRowTop,
              rowHeights.slice(0, headerCount),
              widths,
              bbox.x,
              page,
              dependencies,
              includeOcrTextLayer,
              textState
            )
          }
          composer.cursor = currentRowTop
        }
      }
    }
    currentRowTop = await drawTableRowPlacements(
      context,
      rowPlacements,
      currentRowTop,
      rowHeights,
      widths,
      bbox.x,
      page,
      dependencies,
      includeOcrTextLayer,
      textState
    )
    if (composer) composer.cursor = currentRowTop
  }
  // 单元格内容已经形成表格的真实底边；原 bbox 高度只用于保留表格之后的源间距，
  // 不能再次作为最小高度叠加，否则紧凑表格会把后续正文无故推下并制造额外分页。
  const sourceSpacing = hasGeometry
    ? Math.max(0, bbox.y + bbox.height - currentRowTop)
    : 0
  const bottom = Math.max(cursor, currentRowTop + sourceSpacing)
  if (composer) {
    composer.cursor = bottom + 10
    composer.sourceBottom = Math.max(composer.sourceBottom, bbox.y + bbox.height)
    recordPdfFlowAnchor(composer, block, tableTop, currentRowTop)
  }
  return composer?.cursor ?? bottom + 10
}

/**
 * 绘制一行中从当前物理行开始的表格单元格，并返回下一行的顶部坐标。
 * @param context 绘制上下文。
 * @param placements 当前行开始的单元格位置。
 * @param rowTop 当前行顶部坐标。
 * @param rowHeights 当前表格的全部行高；表头重复时传入表头行高。
 * @param widths 各物理列宽度。
 * @param tableLeft 表格左边界。
 * @param page 页面模型，用于记录资源告警。
 * @param dependencies 导出依赖，用于读取单元格内图片。
 * @param includeOcrTextLayer 是否写入透明 OCR 原文文字层。
 * @param textState 表格文本状态，用于在相邻单元格之间补空格。
 * @returns 当前行实际底边坐标。
 * @author zhenghq
 */
async function drawTableRowPlacements(
  context: DrawContext,
  placements: readonly TableCellPlacement[],
  rowTop: number,
  rowHeights: readonly number[],
  widths: readonly number[],
  tableLeft: number,
  page: DocumentPage,
  dependencies: DocumentPdfExportDependencies,
  includeOcrTextLayer: boolean,
  textState: { hasTableText: boolean }
): Promise<number> {
  for (const placement of placements) {
    const cellWidth = tableCellPlacementWidth(widths, placement)
    const cellX = tableLeft + widths
      .slice(0, placement.columnIndex)
      .reduce((sum, value) => sum + value, 0)
    const cellHeight = rowHeights
      .slice(placement.rowIndex, placement.rowIndex + placement.rowSpan)
      .reduce((sum, value) => sum + value, 0)
    const pageHeight = context.page.getHeight()
    context.page.drawRectangle({
      x: cellX,
      y: pdfY(pageHeight, rowTop, cellHeight),
      width: Math.max(1, cellWidth),
      height: Math.max(1, cellHeight),
      borderColor: rgb(0.72, 0.75, 0.79),
      borderWidth: 0.6
    })
    let contentTop = rowTop + 5
    let hasCellText = false
    const textGroups = groupTableCellBlocks(placement.cell.blocks)
    for (const group of textGroups) {
      let groupHeight = 0
      const stack = resolveTableCellImageStackContents(group)
      if (stack) {
        groupHeight = await drawTableCellImageStack(
          context,
          stack.images,
          stack.texts,
          page,
          cellX + 5,
          contentTop,
          cellWidth - 10,
          dependencies,
          includeOcrTextLayer
        )
        contentTop += groupHeight
        continue
      }
      for (const child of group) {
        if (child.kind === 'text') {
          // 表格相邻单元格之间补空格，避免复制出的可检索文本丢失词语边界。
          const hasText = child.runs.some((run) => run.text.length > 0)
          if (textState.hasTableText && !hasCellText && hasText) {
            const spacerWidth = context.regular.widthOfTextAtSize(' ', 10)
            if (spacerWidth > 0 && cellX + 5 + spacerWidth <= cellX + cellWidth - 5) {
              context.page.drawText(' ', {
                x: cellX + 5,
                y: pdfY(context.page.getHeight(), contentTop, 10),
                size: 10,
                font: context.regular,
                color: rgb(0, 0, 0)
              })
            }
          }
          groupHeight = Math.max(groupHeight, drawTableCellTextBlock(
            context,
            child,
            cellX + 5,
            contentTop,
            cellWidth - 10
          ))
          if (hasText) {
            textState.hasTableText = true
            hasCellText = true
          }
        } else if (child.kind === 'image') {
          groupHeight = Math.max(groupHeight, await drawTableCellImage(
            context,
            child,
            page,
            cellX + 5,
            contentTop,
            cellWidth - 10,
            dependencies,
            includeOcrTextLayer
          ))
        }
      }
      contentTop += groupHeight
    }
  }
  const rowHeight = rowHeights[placements[0]?.rowIndex ?? 0] ?? 0
  return rowTop + rowHeight
}
