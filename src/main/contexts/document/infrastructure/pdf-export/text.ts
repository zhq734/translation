import type { PDFDocument as PdfDocumentType, PDFFont } from 'pdf-lib'
import type {
  DocumentPage,
  DocumentTextAlign,
  DocumentTextBlock,
  DocumentTextRun,
  DocumentTextStyle
} from '../../../../../shared/contexts/document/domain/documentTypes.ts'
import type { DrawContext, FlowTextFragment, FlowTextLine, PageComposer } from './types.ts'
import { parseColor, pdfY, safeFontText, wrapText } from './fonts.ts'
import { ensurePageSpace, recordPdfFlowAnchor, resolvePdfContinuationTop } from './pageComposer.ts'

/**
 * 判断文本是否必须使用粗体字体。
 * @param style 文本样式。
 * @returns 是否粗体。
 * @author zhenghq
 */
function isBold(style: DocumentTextStyle | undefined): boolean {
  return (style?.fontWeight ?? 400) >= 600
}

/**
 * 根据文本样式选择最匹配的嵌入字体。
 * @param context 绘制上下文。
 * @param style 文本样式。
 * @returns 用于绘制文本的字体。
 * @author zhenghq
 */
export function selectFont(context: DrawContext, style: DocumentTextStyle | undefined): PDFFont {
  const bold = isBold(style)
  if (bold && style?.italic) return context.boldItalic
  if (bold) return context.bold
  if (style?.italic) return context.italic
  return context.regular
}

/**
 * 根据对齐方式计算一行文本的实际左边界。
 * @param x 可用区域左边界。
 * @param width 可用区域宽度。
 * @param lineWidth 当前行文本宽度。
 * @param textAlign 对齐方式。
 * @returns 文本绘制左边界。
 * @author zhenghq
 */
export function alignedTextX(
  x: number,
  width: number,
  lineWidth: number,
  textAlign: DocumentTextAlign | undefined
): number {
  if (textAlign === 'center') return x + Math.max(0, width - lineWidth) / 2
  if (textAlign === 'right') return x + Math.max(0, width - lineWidth)
  return x
}

/**
 * 计算文本片段在区块默认样式下使用的最终样式。
 * @param block 文本区块。
 * @param run 文本片段。
 * @returns 合并后的文本样式。
 * @author zhenghq
 */
export function resolvedRunStyle(block: DocumentTextBlock, run: DocumentTextRun): DocumentTextStyle {
  const defaultSize = block.role === 'heading' ? 22 : block.role === 'subtitle' ? 16 : 12
  return { fontSize: defaultSize, ...block.style, ...run.style }
}

/**
 * 判断多个文本片段能否在同一行内完整绘制。
 * 只有单行且宽度总和不超过区块宽度时才允许连续排版，否则回退逐片段换行。
 * @param context 绘制上下文，用于选择已嵌入字体。
 * @param block 文本区块。
 * @param width 区块可用宽度。
 * @returns 是否可以按整行连续绘制。
 * @author zhenghq
 */
function canDrawRunsAsSingleLine(context: DrawContext, block: DocumentTextBlock, width: number): boolean {
  if (block.runs.length < 2 || block.textAlign === undefined) return false
  let totalWidth = 0
  for (const run of block.runs) {
    if (!run.text || run.text.includes('\n')) return false
    const style = resolvedRunStyle(block, run)
    const fontSize = Math.max(6, Math.min(72, style.fontSize ?? 12))
    const font = selectFont(context, style)
    totalWidth += font.widthOfTextAtSize(safeFontText(run.text, font), fontSize)
  }
  return totalWidth <= Math.max(1, width)
}

/**
 * 绘制一个文本片段；保留字号、颜色、粗体和行高。
 * @param context 绘制上下文。
 * @param run 文本片段。
 * @param x 左边界。
 * @param top 顶部边界。
 * @param width 可用宽度。
 * @param fallbackStyle 区块级默认样式。
 * @param textAlign 文本对齐方式。
 * @param composer 页面排版器；传入后可在页底自动续页。
 * @param document PDF 文档；传入排版器时必须提供。
 * @param yOffset 相对当前页内容区顶部的偏移；续页后继续使用该偏移。
 * @returns 消耗的高度。
 * @author zhenghq
 */
function drawTextRun(
  context: DrawContext,
  run: DocumentTextRun,
  x: number,
  top: number,
  width: number,
  fallbackStyle: DocumentTextStyle | undefined,
  textAlign?: DocumentTextAlign,
  composer?: PageComposer,
  document?: PdfDocumentType,
  yOffset?: number
): number {
  const style = { ...fallbackStyle, ...run.style }
  const fontSize = Math.max(6, Math.min(72, style.fontSize ?? 12))
  const lineHeight = Math.max(fontSize, style.lineHeight ?? fontSize * 1.35)
  const font = selectFont(context, style)
  const lines = wrapText(run.text, font, fontSize, Math.max(1, width))
  let y = top
  let drawnHeight = 0
  let firstLineX = x
  let firstLineTop = top
  let firstLinePageHeight = context.page.getHeight()
  let firstLinePage = context.page
  for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
    const line = lines[lineIndex]!
    if (composer && document && y + lineHeight > context.page.getHeight() - composer.contentBottom) {
      // 单个长文本块可能超过整页；续页时从内容区顶部继续绘制剩余行。
      ensurePageSpace(composer, document, context, lineHeight)
      y = composer.cursor
      if (lineIndex === 0) {
        firstLineTop = y
        firstLinePageHeight = context.page.getHeight()
        firstLinePage = context.page
      }
    }
    const lineWidth = Math.min(width, font.widthOfTextAtSize(line, fontSize))
    const lineX = alignedTextX(x, width, lineWidth, textAlign)
    if (lineIndex === 0) {
      firstLineX = lineX
    }
    context.page.drawText(line, {
      x: lineX,
      y: pdfY(context.page.getHeight(), y, fontSize),
      size: fontSize,
      font,
      color: parseColor(style.color)
    })
    y += lineHeight
    drawnHeight += lineHeight
    if (composer) composer.cursor = y
  }
  if (style.underline) {
    const firstLineWidth = Math.min(width, font.widthOfTextAtSize(lines[0] ?? '', fontSize))
    firstLinePage.drawLine({
      start: { x: firstLineX, y: pdfY(firstLinePageHeight, firstLineTop + fontSize + 1, 0) },
      end: { x: firstLineX + firstLineWidth, y: pdfY(firstLinePageHeight, firstLineTop + fontSize + 1, 0) },
      thickness: 0.6,
      color: parseColor(style.color)
    })
  }
  return drawnHeight
}

/**
 * 在同一行内连续绘制多个文本片段，保留每个片段的字体、字号、颜色和下划线。
 * 对齐以整行总宽度为基准，避免各片段分别居中后相互覆盖或中心漂移。
 * @param context 绘制上下文。
 * @param block 文本区块。
 * @param x 区块左边界。
 * @param top 区块顶部边界。
 * @param width 区块可用宽度。
 * @param composer 页面排版器；传入后可在页底自动续页。
 * @param document PDF 文档；传入排版器时必须提供。
 * @returns 本行消耗的高度。
 * @author zhenghq
 */
function drawTextRunsInLine(
  context: DrawContext,
  block: DocumentTextBlock,
  x: number,
  top: number,
  width: number,
  composer?: PageComposer,
  document?: PdfDocumentType
): number {
  const runs = block.runs.map((run) => {
    const style = resolvedRunStyle(block, run)
    const fontSize = Math.max(6, Math.min(72, style.fontSize ?? 12))
    const font = selectFont(context, style)
    return { run, style, fontSize, font, text: safeFontText(run.text, font) }
  })
  const totalWidth = runs.reduce((sum, item) => sum + item.font.widthOfTextAtSize(item.text, item.fontSize), 0)
  const lineHeight = Math.max(...runs.map((item) => Math.max(item.fontSize, item.style.lineHeight ?? item.fontSize * 1.35)))
  let lineTop = top
  if (composer && document) {
    ensurePageSpace(composer, document, context, lineHeight)
    lineTop = composer.cursor
  }
  let currentX = alignedTextX(x, width, totalWidth, block.textAlign)
  for (const item of runs) {
    const textWidth = item.font.widthOfTextAtSize(item.text, item.fontSize)
    context.page.drawText(item.text, {
      x: currentX,
      y: pdfY(context.page.getHeight(), lineTop, item.fontSize),
      size: item.fontSize,
      font: item.font,
      color: parseColor(item.style.color)
    })
    if (item.style.underline) {
      context.page.drawLine({
        start: { x: currentX, y: pdfY(context.page.getHeight(), lineTop + item.fontSize + 1, 0) },
        end: { x: currentX + textWidth, y: pdfY(context.page.getHeight(), lineTop + item.fontSize + 1, 0) },
        thickness: 0.6,
        color: parseColor(item.style.color)
      })
    }
    currentX += textWidth
  }
  if (composer) composer.cursor = lineTop + lineHeight
  return lineHeight
}

/**
 * 计算表格单元格中文本片段合并后的样式；表格沿用 10pt 作为缺省字号。
 * @param block 单元格内的文本区块。
 * @param run 文本片段。
 * @returns 合并后的最终样式。
 * @author zhenghq
 */
export function tableCellRunStyle(block: DocumentTextBlock, run: DocumentTextRun): DocumentTextStyle {
  return { fontSize: 10, ...block.style, ...run.style }
}

/**
 * 计算普通正文片段合并后的样式；正文沿用区块角色对应的默认字号。
 * @param block 文本区块。
 * @param run 文本片段。
 * @returns 合并后的最终样式。
 * @author zhenghq
 */
function flowTextRunStyle(block: DocumentTextBlock, run: DocumentTextRun): DocumentTextStyle {
  const defaultSize = block.role === 'heading' ? 22 : block.role === 'subtitle' ? 16 : 12
  return { fontSize: defaultSize, ...block.style, ...run.style }
}

/**
 * 将文本区块中的连续片段排版为视觉行。
 * 同一区块的片段共享文本流；显式换行、宽度不足时才产生新行，每个片段仍保留原样式。
 * @param context 绘制上下文，用于选择嵌入字体。
 * @param block 文本区块。
 * @param width 可用宽度。
 * @param resolveStyle 计算片段最终样式的函数。
 * @returns 按绘制顺序排列的视觉行。
 * @author zhenghq
 */
function layoutFlowTextLines(
  context: DrawContext,
  block: DocumentTextBlock,
  width: number,
  resolveStyle: (block: DocumentTextBlock, run: DocumentTextRun) => DocumentTextStyle
): FlowTextLine[] {
  const lines: FlowTextLine[] = []
  const availableWidth = Math.max(1, width)
  let current: FlowTextLine = {
    fragments: [],
    width: 0,
    height: 0,
    maxFontSize: 0
  }

  /** 结束当前视觉行；空行不写入，避免空 run 占用正文高度。 */
  const flushLine = (): void => {
    if (current.fragments.length > 0) lines.push(current)
    current = { fragments: [], width: 0, height: 0, maxFontSize: 0 }
  }

  /** 向当前行追加文本，并尽量合并同一 run 的连续片段。 */
  const appendText = (
    run: DocumentTextRun,
    style: DocumentTextStyle,
    font: PDFFont,
    fontSize: number,
    lineHeight: number,
    text: string
  ): void => {
    if (!text) return
    const textWidth = font.widthOfTextAtSize(text, fontSize)
    const last = current.fragments[current.fragments.length - 1]
    if (last && last.run === run) {
      last.text += text
      last.width += textWidth
    } else {
      current.fragments.push({ run, style, font, fontSize, lineHeight, text, width: textWidth })
    }
    current.width += textWidth
    current.height = Math.max(current.height, lineHeight)
    current.maxFontSize = Math.max(current.maxFontSize, fontSize)
  }

  for (const run of block.runs) {
    if (!run.text) continue
    const style = resolveStyle(block, run)
    const fontSize = Math.max(6, Math.min(72, style.fontSize ?? 12))
    const lineHeight = Math.max(fontSize, style.lineHeight ?? fontSize * 1.35)
    const font = selectFont(context, style)
    const paragraphs = run.text.split('\n')
    for (let paragraphIndex = 0; paragraphIndex < paragraphs.length; paragraphIndex += 1) {
      if (paragraphIndex > 0) flushLine()
      const paragraph = safeFontText(paragraphs[paragraphIndex]!, font)
      const tokens = paragraph.match(/[\p{Script=Latin}\p{N}_'’-]+|\s+|./gu) ?? []
      for (const originalToken of tokens) {
        if (!originalToken) continue
        if (!originalToken.trim()) {
          if (current.fragments.length > 0 &&
              font.widthOfTextAtSize(originalToken, fontSize) + current.width <= availableWidth) {
            appendText(run, style, font, fontSize, lineHeight, originalToken)
          }
          continue
        }
        let token = originalToken
        if (current.fragments.length > 0 &&
            current.width + font.widthOfTextAtSize(token, fontSize) > availableWidth) {
          flushLine()
          token = token.trimStart()
        }
        if (!token) continue
        if (current.fragments.length === 0 && font.widthOfTextAtSize(token, fontSize) > availableWidth) {
          for (const char of token) {
            if (current.fragments.length > 0 &&
                current.width + font.widthOfTextAtSize(char, fontSize) > availableWidth) {
              flushLine()
            }
            appendText(run, style, font, fontSize, lineHeight, char)
          }
          continue
        }
        appendText(run, style, font, fontSize, lineHeight, token)
      }
    }
  }
  flushLine()
  return lines
}

/**
 * 绘制文本流中的视觉行；每行独立换行并保持整行对齐、片段样式和统一基线。
 * @param context 绘制上下文。
 * @param block 文本区块。
 * @param lines 已排版的视觉行。
 * @param x 可用区域左边界。
 * @param top 首行顶部坐标。
 * @param width 可用区域宽度。
 * @param composer 页面排版器；传入后可在页底按视觉行续页。
 * @param document PDF 文档；传入排版器时必须提供。
 * @returns 实际绘制消耗的总高度。
 * @author zhenghq
 */
function drawFlowTextLines(
  context: DrawContext,
  block: DocumentTextBlock,
  lines: readonly FlowTextLine[],
  x: number,
  top: number,
  width: number,
  composer?: PageComposer,
  document?: PdfDocumentType
): number {
  let lineTop = top
  let drawnHeight = 0
  for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
    const line = lines[lineIndex]!
    const lineHeight = Math.max(1, line.height)
    // PDF 原生区块的首行如果仍完整位于物理页面内，应保留原始页脚坐标；
    // 编辑安全区只约束后续正文，不能把页脚日期强制推到下一页。
    const nativeFirstLineFitsPage = lineIndex === 0 &&
      block.bbox !== undefined &&
      (Math.abs(lineTop - block.bbox.y) < 0.01 || composer?.flowContinuationActive === true) &&
      block.bbox.y + lineHeight <= context.page.getHeight() &&
      lineTop + lineHeight <= context.page.getHeight()
    if (composer && document &&
      !nativeFirstLineFitsPage &&
      lineTop + lineHeight > context.page.getHeight() - composer.contentBottom) {
      ensurePageSpace(composer, document, context, lineHeight)
      lineTop = composer.cursor
    }
    let currentX = alignedTextX(x, width, line.width, block.textAlign)
    // 同一视觉行统一使用最大字号计算基线，混合字号片段才能保持底部对齐。
    const baselineY = pdfY(context.page.getHeight(), lineTop, line.maxFontSize)
    for (const fragment of line.fragments) {
      context.page.drawText(fragment.text, {
        x: currentX,
        y: baselineY,
        size: fragment.fontSize,
        font: fragment.font,
        color: parseColor(fragment.style.color)
      })
      if (fragment.style.underline) {
        context.page.drawLine({
          start: { x: currentX, y: baselineY - 1 },
          end: { x: currentX + fragment.width, y: baselineY - 1 },
          thickness: 0.6,
          color: parseColor(fragment.style.color)
        })
      }
      currentX += fragment.width
    }
    lineTop += lineHeight
    drawnHeight += lineHeight
    if (composer) composer.cursor = lineTop
  }
  return drawnHeight
}

/**
 * 将表格单元格内的连续文本片段排版为视觉行。
 * 同一文本区块中的片段共享文本流，只有显式换行或宽度不足时才产生新行；
 * 每个片段仍保留自己的字体、字号、颜色和下划线。
 * @param context 绘制上下文，用于选择嵌入字体。
 * @param block 单元格内的文本区块。
 * @param width 单元格内容可用宽度。
 * @returns 按绘制顺序排列的视觉行。
 * @author zhenghq
 */
export function layoutTableCellTextLines(
  context: DrawContext,
  block: DocumentTextBlock,
  width: number
): FlowTextLine[] {
  return layoutFlowTextLines(context, block, width, tableCellRunStyle)
}

/**
 * 绘制表格单元格文本区块，并让同一视觉行内的片段共享基线和整行对齐边界。
 * @param context 绘制上下文。
 * @param block 单元格内的文本区块。
 * @param x 单元格内容区左边界。
 * @param top 单元格内容区顶部坐标。
 * @param width 单元格内容区宽度。
 * @returns 文本区块实际占用的高度。
 * @author zhenghq
 */
export function drawTableCellTextBlock(
  context: DrawContext,
  block: DocumentTextBlock,
  x: number,
  top: number,
  width: number
): number {
  const lines = layoutTableCellTextLines(context, block, width)
  return drawFlowTextLines(context, block, lines, x, top, width)
}

/**
 * 绘制 PDF 目录项；标题自然换行，页码固定在可用区域右侧，引导线只画最后一行。
 * @param context 绘制上下文。
 * @param block 目录文本区块。
 * @param x 目录项左边界。
 * @param top 目录项顶部边界。
 * @param width 目录项可用宽度。
 * @param composer 页面排版器；传入后可在页底续页。
 * @param document PDF 文档；传入排版器时必须提供。
 * @returns 目录项实际消耗的底部坐标。
 * @author zhenghq
 */
function drawTableOfContentsBlock(
  context: DrawContext,
  block: DocumentTextBlock,
  x: number,
  top: number,
  width: number,
  composer?: PageComposer,
  document?: PdfDocumentType
): number {
  const titleRun = block.runs.find((run) => run.protected !== true)
  const style = resolvedRunStyle(block, titleRun ?? { runId: `${block.blockId}-toc-title`, text: '' })
  const fontSize = Math.max(6, Math.min(72, style.fontSize ?? 12))
  const lineHeight = Math.max(fontSize, style.lineHeight ?? fontSize * 1.35)
  const font = selectFont(context, style)
  const pageNumber = block.toc?.pageNumber ?? ''
  const pageNumberWidth = font.widthOfTextAtSize(safeFontText(pageNumber, font), fontSize)
  // 页码与标题之间保留一个稳定间距；标题只使用剩余宽度，避免页码被换到独立一行。
  const pageGap = Math.max(4, fontSize * 0.35)
  const titleWidth = Math.max(1, width - pageNumberWidth - pageGap)
  const title = block.runs
    .filter((run) => run.protected !== true)
    .map((run) => run.text)
    .join('')
  const lines = wrapText(title, font, fontSize, titleWidth)
  let lineTop = top
  if (composer && document) {
    ensurePageSpace(composer, document, context, lineHeight)
    lineTop = composer.cursor
  }
  let drawnBottom = lineTop
  for (const line of lines) {
    if (composer && document && lineTop + lineHeight > context.page.getHeight() - composer.contentBottom) {
      ensurePageSpace(composer, document, context, lineHeight)
      lineTop = composer.cursor
    }
    context.page.drawText(safeFontText(line, font), {
      x,
      y: pdfY(context.page.getHeight(), lineTop, fontSize),
      size: fontSize,
      font,
      color: parseColor(style.color)
    })
    drawnBottom = lineTop + lineHeight
    lineTop += lineHeight
    if (composer) composer.cursor = drawnBottom
  }
  const lastLineTop = Math.max(top, lineTop - lineHeight)
  if (pageNumber) {
    const pageNumberX = x + width - pageNumberWidth
    context.page.drawText(safeFontText(pageNumber, font), {
      x: pageNumberX,
      y: pdfY(context.page.getHeight(), lastLineTop, fontSize),
      size: fontSize,
      font,
      color: parseColor(style.color)
    })
    // 引导点使用最后一行标题末端到页码左侧的矢量点线，不进入 PDF 文本层。
    const lastLine = lines[lines.length - 1] ?? ''
    const lastLineWidth = Math.min(titleWidth, font.widthOfTextAtSize(safeFontText(lastLine, font), fontSize))
    const leaderStart = Math.min(pageNumberX, x + lastLineWidth + pageGap)
    const leaderY = pdfY(context.page.getHeight(), lastLineTop + fontSize * 0.82, 0)
    if (leaderStart < pageNumberX) {
      context.page.drawLine({
        start: { x: leaderStart, y: leaderY },
        end: { x: pageNumberX, y: leaderY },
        thickness: 0.65,
        color: parseColor(style.color),
        dashArray: [1.2, 2.4]
      })
    }
  }
  if (composer) composer.cursor = drawnBottom
  return drawnBottom
}

/**
 * 绘制文本区块；流式文档没有 bbox 时按当前纵向游标排版。
 * @param context 绘制上下文。
 * @param block 文本区块。
 * @param page 页面模型。
 * @param cursor 流式排版游标。
 * @param composer 页面排版器；传入后按实际内容高度跨页。
 * @param document PDF 文档。
 * @returns 新区块游标。
 * @author zhenghq
 */
export function drawTextBlock(
  context: DrawContext,
  block: DocumentTextBlock,
  page: DocumentPage,
  cursor: number,
  composer?: PageComposer,
  document?: PdfDocumentType
): number {
  const hasGeometry = block.bbox !== undefined
  const bbox = block.bbox ?? {
    x: 56,
    y: cursor,
    width: Math.max(80, page.width - 112),
    height: Math.max(20, block.runs.length * 18)
  }
  const blockRight = bbox.x + bbox.width
  const contentRight = Math.max(
    blockRight,
    Math.min(page.width, page.contentArea?.right ?? blockRight)
  )
  const contentLeft = Math.min(
    bbox.x,
    Math.max(0, page.contentArea?.left ?? bbox.x)
  )
  const blockCenter = bbox.x + bbox.width / 2
  // 居中短标题的原文 bbox 通常只覆盖中文标题本身；译文变长时围绕原中心线向正文区两侧扩展，
  // 既避免英文标题按短 bbox 提前换行，也不会像整页铺排那样改变标题中心和右侧页边距。
  const centeredWidth = Math.max(bbox.width, Math.min(
    contentRight - contentLeft,
    Math.min(blockCenter - contentLeft, contentRight - blockCenter) * 2
  ))
  const flowWidth = block.textAlign === 'center'
    ? centeredWidth
    : block.textAlign === 'right'
      ? bbox.width
      : Math.max(bbox.width, contentRight - bbox.x)
  const flowX = block.textAlign === 'center'
    ? blockCenter - flowWidth / 2
    : bbox.x
  const absoluteTop = hasGeometry ? Math.max(bbox.y, cursor) : cursor
  const blockTop = resolvePdfContinuationTop(composer ?? {
    page: context.page,
    pageModel: page,
    contentTop: 0,
    contentBottom: 0,
    cursor,
    sourceBottom: 0,
    flowSourceTop: 0,
    flowActualTop: 0,
    flowSourceBottom: 0,
    flowActualBottom: 0,
    flowLeft: 0,
    flowWidth: 0,
    flowContinuationActive: false,
    flowPages: [],
    continuationTextBlocks: [],
    continuationActualBottom: 0,
    continuationTailStarted: false
  }, bbox.y, absoluteTop)
  if (block.toc) {
    if (composer && document) ensurePageSpace(composer, document, context, Math.max(1, bbox.height))
    const tocTop = composer?.cursor ?? blockTop
    const tocBottom = drawTableOfContentsBlock(
      context,
      block,
      flowX,
      tocTop,
      flowWidth,
      composer,
      document
    )
    const bottom = Math.max(tocBottom, cursor, hasGeometry ? bbox.y + bbox.height : 0)
    if (composer) {
      composer.cursor = bottom + (hasGeometry ? 10 : 12)
      composer.sourceBottom = Math.max(composer.sourceBottom, bbox.y + bbox.height)
      recordPdfFlowAnchor(composer, block, tocTop, tocBottom)
    }
    return composer?.cursor ?? bottom + (hasGeometry ? 10 : 12)
  }
  // 普通正文与表格一样按视觉行排版；同一区块内的碎片 run 属于连续文本流，
  // 不能逐个 run 单独换行，否则中文 PDF 会退化为逐字竖排并产生大量空白页。
  const pageCountBeforeText = composer?.flowPages.length ?? 0
  const lines = layoutFlowTextLines(context, block, flowWidth, flowTextRunStyle)
  if (composer) composer.cursor = blockTop
  const used = drawFlowTextLines(
    context,
    block,
    lines,
    flowX,
    blockTop,
    flowWidth,
    composer,
    document
  )
  const drawnBottom = composer?.cursor ?? blockTop + used
  const continuedAcrossPages = composer !== undefined && composer.flowPages.length > pageCountBeforeText
  // 续页后后续区块已按新页流式坐标重排，不能再让旧页绝对底边参与最小值计算。
  const continuationWasActive = composer?.flowContinuationActive ?? false
  const bottom = continuationWasActive
    ? drawnBottom
    : Math.max(drawnBottom, cursor, hasGeometry ? bbox.y + bbox.height : 0)
  if (composer) {
    composer.cursor = bottom + (hasGeometry ? 10 : 12)
    if (!continuationWasActive) {
      composer.sourceBottom = Math.max(composer.sourceBottom, bbox.y + bbox.height)
    }
    recordPdfFlowAnchor(composer, block, blockTop, drawnBottom)
    if (continuedAcrossPages) {
      composer.flowContinuationActive = true
      composer.continuationTextBlocks.push(block)
      composer.continuationActualBottom = drawnBottom
    }
    if (composer.flowContinuationActive) {
      composer.continuationActualBottom = Math.max(composer.continuationActualBottom, drawnBottom)
    }
    // 一旦发生续排，后续区块必须沿新页实际底边继续，不能再回填旧页坐标。
    if (composer.cursor > context.page.getHeight() - composer.contentBottom) {
      composer.flowContinuationActive = true
    }
  }
  return composer?.cursor ?? bottom + (hasGeometry ? 10 : 12)
}
