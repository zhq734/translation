import type { PDFDocument as PdfDocumentType, PDFPage } from 'pdf-lib'
import type { DocumentBlock, DocumentPage } from '../../../../../shared/contexts/document/domain/documentTypes.ts'
import { resolveTranslationFlowDecorationTop } from '../../../../../renderer/src/contexts/documentWorkspace/domain/documentPdfLayout.ts'
import {
  PDF_CONTINUATION_TAIL_GAP_MAX,
  PDF_STRUCTURAL_LINE_THICKNESS,
  type DrawContext,
  type PageComposer
} from './types.ts'
import { parseColor, pageContentInsets, pdfY } from './fonts.ts'

/**
 * 创建一个新的 PDF 页面，并复制源页面的底色。
 * @param document PDF 文档。
 * @param pageModel 源页面模型。
 * @returns 新建的 PDF 页面。
 * @author zhenghq
 */
export function createComposedPage(document: PdfDocumentType, pageModel: DocumentPage): PDFPage {
  const width = Math.max(72, pageModel.width)
  const height = Math.max(72, pageModel.height)
  const page = document.addPage([width, height])
  if (pageModel.background?.kind === 'solid') {
    page.drawRectangle({ x: 0, y: 0, width, height, color: parseColor(pageModel.background.color, [1, 1, 1]) })
  }
  return page
}

/**
 * 创建页面排版器；分页 PDF 保留原始页，流式文档从首块坐标开始排版。
 * @param document PDF 文档。
 * @param context 绘制上下文。
 * @param pageModel 页面模型。
 * @returns 初始化后的页面排版器。
 * @author zhenghq
 */
export function createPageComposer(
  document: PdfDocumentType,
  context: DrawContext,
  pageModel: DocumentPage
): PageComposer {
  const insets = pageContentInsets(pageModel.height)
  const geometryBlocks = pageModel.blocks.filter((block) => block.bbox !== undefined)
  const firstGeometryTop = geometryBlocks.length > 0
    ? Math.min(...geometryBlocks.map((block) => block.bbox!.y))
    : insets.top
  return {
    page: context.page,
    pageModel,
    contentTop: Math.max(0, Math.min(insets.top, firstGeometryTop)),
    contentBottom: insets.bottom,
    cursor: Math.max(0, firstGeometryTop),
    sourceBottom: Math.max(0, firstGeometryTop),
    flowSourceTop: Math.max(0, firstGeometryTop),
    flowActualTop: Math.max(0, firstGeometryTop),
    flowSourceBottom: Math.max(0, firstGeometryTop),
    flowActualBottom: Math.max(0, firstGeometryTop),
    // 首个流式区块绘制前没有可锚定对象，空横向范围避免原始页眉框被初始游标带动。
    flowLeft: 0,
    flowWidth: 0,
    flowContinuationActive: false,
    flowPages: [context.page],
    continuationTextBlocks: [],
    continuationActualBottom: Math.max(0, firstGeometryTop),
    continuationTailStarted: false
  }
}

/**
 * 确保当前页面剩余空间足以容纳指定高度；不足时新建同尺寸页面并重置游标。
 * @param composer 页面排版器。
 * @param document PDF 文档。
 * @param context 绘制上下文。
 * @param requiredHeight 当前区块至少需要的高度。
 * @returns 当前页是否发生了换页。
 * @author zhenghq
 */
export function ensurePageSpace(
  composer: PageComposer,
  document: PdfDocumentType,
  context: DrawContext,
  requiredHeight: number
): boolean {
  const pageHeight = composer.page.getHeight()
  if (composer.cursor + requiredHeight <= pageHeight - composer.contentBottom) return false
  composer.page = createComposedPage(document, composer.pageModel)
  context.page = composer.page
  composer.flowPages.push(composer.page)
  composer.cursor = composer.contentTop
  composer.sourceBottom = composer.contentTop
  composer.flowSourceTop = composer.contentTop
  composer.flowActualTop = composer.contentTop
  composer.flowSourceBottom = composer.contentTop
  composer.flowActualBottom = composer.contentTop
  // 新页没有已绘制的流式内容；空横向范围可阻止页眉/页脚装饰线错误继承旧页锚点。
  composer.flowLeft = 0
  composer.flowWidth = 0
  return true
}

/**
 * 记录最近一个占用普通流区块的原始与实际纵向范围，供后续装饰线动态定位。
 * @param composer 页面排版器。
 * @param block 已绘制区块。
 * @param actualTop 区块实际顶部坐标。
 * @param actualBottom 区块实际内容底部坐标。
 * @author zhenghq
 */
export function recordPdfFlowAnchor(
  composer: PageComposer,
  block: DocumentBlock,
  actualTop: number,
  actualBottom: number
): void {
  const bbox = block.bbox
  if (!bbox || !Number.isFinite(actualTop) || !Number.isFinite(actualBottom)) return
  composer.flowSourceTop = bbox.y
  composer.flowActualTop = actualTop
  composer.flowSourceBottom = bbox.y + bbox.height
  composer.flowActualBottom = actualBottom
  composer.flowLeft = bbox.x
  composer.flowWidth = Math.max(0, bbox.width)
}

/**
 * 计算水平装饰线相对最近前序流式区块的实际顶部位置。
 * 装饰线位于区块下方时沿用原始底边间距，位于区块内部时沿用原始相对偏移。
 * @param composer 页面排版器。
 * @param sourceTop 装饰线原始顶部坐标。
 * @returns 重定位后的顶部坐标；没有可用前序锚点时返回 undefined。
 * @author zhenghq
 */
function resolvePdfDecorationTop(
  composer: PageComposer,
  sourceTop: number
): number | undefined {
  if (composer.flowSourceBottom <= composer.flowSourceTop) return undefined
  return resolveTranslationFlowDecorationTop(sourceTop, [{
    sourceTop: composer.flowSourceTop,
    sourceBottom: composer.flowSourceBottom,
    actualTop: composer.flowActualTop,
    actualBottom: composer.flowActualBottom
  }], 1)
}

/**
 * 判断水平装饰线是否与最近前序流式区块横向相交。
 * 页眉框、页脚线和纸张外框常与表格纵向邻近，但横向位置不同，不能因此被表格锚点带走。
 * @param composer 页面排版器。
 * @param block 待绘制的形状区块。
 * @returns 两者存在实际横向重叠时返回 true。
 * @author zhenghq
 */
function pdfDecorationOverlapsFlow(
  composer: PageComposer,
  block: DocumentBlock
): boolean {
  const bbox = block.bbox
  if (!bbox || bbox.width <= 0) return false
  const left = Math.max(bbox.x, composer.flowLeft)
  const right = Math.min(bbox.x + bbox.width, composer.flowLeft + composer.flowWidth)
  return right > left
}

/**
 * 计算水平装饰线应使用的当前页顶部坐标。
 * 只有与前序流式区块横向相交时才启用动态锚定；分页后当前页没有有效锚点时保留原坐标。
 * @param composer 页面排版器。
 * @param block 待绘制的形状区块。
 * @param fallbackTop 原坐标与当前游标得到的回退顶部。
 * @returns 最终绘制顶部坐标。
 * @author zhenghq
 */
export function resolvePdfHorizontalDecorationTop(
  composer: PageComposer,
  block: DocumentBlock,
  fallbackTop: number
): number {
  if (!pdfDecorationOverlapsFlow(composer, block)) return fallbackTop
  const sourceTop = block.bbox?.y ?? fallbackTop
  // 跨页正文内的细装饰线不能继续使用旧页绝对坐标；首条细线从续页正文实际底边开始，
  // 后续细线按原 PDF 中的相对间距顺延，保证正文下划线与签名区不会落回原页底部。
  if (composer.flowContinuationActive && !isPdfStructuralLine(block)) {
    if (composer.continuationDecorationSourceTop !== undefined &&
        composer.continuationDecorationActualTop !== undefined) {
      return composer.continuationDecorationActualTop +
        (sourceTop - composer.continuationDecorationSourceTop)
    }
    if (sourceTop <= composer.flowSourceBottom) {
      return composer.continuationActualBottom
    }
  }
  const resolved = resolvePdfDecorationTop(composer, sourceTop)
  return resolved !== undefined && Number.isFinite(resolved) ? resolved : fallbackTop
}

/**
 * 记录续页第一条细装饰线的源坐标与实际坐标，供后续细线按源间距顺延。
 * 结构水平线不参与该锚点，避免表格底边反向影响正文下划线的位置。
 * @param composer 页面排版器。
 * @param block 已绘制的水平装饰线。
 * @param actualTop 装饰线实际顶部坐标。
 * @author zhenghq
 */
export function recordPdfContinuationDecorationAnchor(
  composer: PageComposer,
  block: DocumentBlock,
  actualTop: number
): void {
  if (!composer.flowContinuationActive || isPdfStructuralLine(block) || !block.bbox) return
  if (composer.continuationDecorationSourceTop !== undefined) return
  composer.continuationDecorationSourceTop = block.bbox.y
  composer.continuationDecorationActualTop = actualTop
}

/**
 * 判断 PDF 形状区块是否为需要与表格外边界统一的结构框线。
 * 原生表格外框通常为 1pt 以上，而原文下划线多为 0.5–0.75pt；仅统一前者，
 * 避免把正文中的细下划线误画成表格边界。
 * @param block 形状区块。
 * @returns 是否为结构框线。
 * @author zhenghq
 */
export function isPdfStructuralLine(block: DocumentBlock): boolean {
  return block.kind === 'shape' && Boolean(block.line && (block.line.thickness ?? 1) >= 1)
}

/**
 * 判断区块是否为可跨页续绘的页面结构竖线，排除整页外框等非流式装饰。
 * @param block 待检查的区块。
 * @param pageHeight 当前物理页面高度。
 * @returns 是否为局部结构竖线。
 * @author zhenghq
 */
export function isPdfStructuralVerticalLine(block: DocumentBlock, pageHeight: number): boolean {
  return block.kind === 'shape' &&
    block.bbox !== undefined &&
    block.line?.orientation === 'vertical' &&
    block.bbox.height > 0 &&
    block.bbox.height < pageHeight * 0.85
}

/**
 * 判断结构竖线是否与已跨页文本的原始范围相交。
 * @param block 结构竖线区块。
 * @param composer 页面排版器。
 * @returns 与任一跨页文本纵向相交时返回 true。
 * @author zhenghq
 */
function verticalLineIntersectsContinuationText(
  block: DocumentBlock,
  composer: PageComposer
): boolean {
  const lineBbox = block.bbox
  if (!lineBbox) return false
  return composer.continuationTextBlocks.some((textBlock) => {
    const textBbox = textBlock.bbox
    if (!textBbox) return false
    return lineBbox.y < textBbox.y + textBbox.height &&
      lineBbox.y + lineBbox.height > textBbox.y
  })
}

/**
 * 在指定页面按原始线宽与颜色绘制结构竖线。
 * @param page 目标物理页面。
 * @param block 结构竖线区块。
 * @param top 实际顶部坐标。
 * @param bottom 实际底部坐标。
 * @author zhenghq
 */
function drawStructuralVerticalLine(
  page: PDFPage,
  block: Extract<DocumentBlock, { kind: 'shape' }>,
  top: number,
  bottom: number
): void {
  if (!block.bbox || !block.line) return
  const pageHeight = page.getHeight()
  const lineHeight = Math.max(0.5, bottom - top)
  page.drawLine({
    start: { x: block.bbox.x, y: pdfY(pageHeight, top, lineHeight) },
    end: { x: block.bbox.x, y: pdfY(pageHeight, top, 0) },
    thickness: PDF_STRUCTURAL_LINE_THICKNESS,
    color: parseColor(block.line.color, [0.8, 0.82, 0.85])
  })
}

/**
 * 绘制页面中的结构竖线；正文跨页时，与跨页文本相交的竖线会在续页同步续绘。
 * @param pageModel 当前页面模型。
 * @param composer 页面排版器。
 * @author zhenghq
 */
export function drawPdfStructuralVerticalLines(
  pageModel: DocumentPage,
  composer: PageComposer
): void {
  const lines = pageModel.blocks.filter((block): block is Extract<DocumentBlock, { kind: 'shape' }> =>
    isPdfStructuralVerticalLine(block, pageModel.height))
  if (lines.length === 0) return
  const firstPage = composer.flowPages[0] ?? composer.page
  const continuationPages = composer.flowContinuationActive && composer.flowPages.length > 1
    ? composer.flowPages.slice(1)
    : []
  const lastPage = composer.flowPages[composer.flowPages.length - 1]
  for (const line of lines) {
    const bbox = line.bbox!
    drawStructuralVerticalLine(firstPage, line, bbox.y, bbox.y + bbox.height)
    if (!continuationPages.length || !verticalLineIntersectsContinuationText(line, composer)) continue
    for (const page of continuationPages) {
      const isLastPage = page === lastPage
      const top = composer.contentTop
      const bottom = isLastPage
        ? Math.max(top, Math.min(
            page.getHeight(),
            composer.continuationStructuralBottom ?? composer.continuationActualBottom
          ))
        : page.getHeight() - composer.contentBottom
      drawStructuralVerticalLine(page, line, top, bottom)
    }
  }
}

/**
 * 在文本续页后按相邻区块的原文段间距，把区块接到续页实际底边之后。
 * @param composer 页面排版器。
 * @param sourceTop 区块原始顶部坐标。
 * @param fallbackTop 无可用续排锚点时的回退顶部坐标。
 * @returns 当前页实际顶部坐标。
 * @author zhenghq
 */
export function resolvePdfContinuationTop(
  composer: PageComposer,
  sourceTop: number,
  fallbackTop: number
): number {
  if (!composer.flowContinuationActive) return fallbackTop
  if (!composer.previousBlock?.bbox) return Math.max(composer.cursor, fallbackTop)
  // 普通后续正文从续页内容顶部继续；只有仍紧邻跨页正文且位于源页物理范围内的尾注，
  // 才沿用原文相对间距，避免签名和日期被推回旧页底部或重复下推。
  const sourceGap = Math.max(0, sourceTop - composer.flowSourceBottom)
  const shortTailBlock = sourceTop >= composer.flowSourceBottom && sourceTop <= composer.page.getHeight()
  if (!shortTailBlock) return composer.contentTop
  // 源页底部的大段距属于旧页版式；只压缩跨页正文后的首个尾注，后续 ID、日期仍按原相对间距顺延。
  const isSourceTailArea = sourceTop >= composer.page.getHeight() * 0.75
  const isFirstContinuationTail = isSourceTailArea && !composer.continuationTailStarted
  const continuationGap = isFirstContinuationTail
    ? Math.min(sourceGap, PDF_CONTINUATION_TAIL_GAP_MAX)
    : sourceGap
  if (isFirstContinuationTail) composer.continuationTailStarted = true
  return composer.flowActualBottom + continuationGap
}

/**
 * 按原始页面坐标绘制图片或形状；仅当区块超出物理页面时才创建续页。
 * 内容区底部留白用于文本编辑，不应把仍完整位于原页内的整页图片误判为放不下。
 * @param composer 页面排版器。
 * @param document PDF 文档。
 * @param context 绘制上下文。
 * @param blockTop 区块当前顶部坐标。
 * @param blockHeight 区块高度。
 * @param sourceTop 区块原始顶部坐标。
 * @param sourceHeight 区块原始高度。
 * @returns 区块在当前页实际使用的顶部坐标。
 * @author zhenghq
 */
export function ensureGeometryBlockSpace(
  composer: PageComposer,
  document: PdfDocumentType,
  context: DrawContext,
  blockTop: number,
  blockHeight: number,
  sourceTop: number,
  sourceHeight: number
): number {
  const pageHeight = composer.page.getHeight()
  const fitsOriginalPage = sourceTop >= 0 && sourceTop + sourceHeight <= pageHeight
  if (fitsOriginalPage && blockTop + blockHeight <= pageHeight) return blockTop
  const pageChanged = ensurePageSpace(composer, document, context, blockHeight)
  return pageChanged ? composer.cursor : blockTop
}

/**
 * 判断区块是否带有 PDF 原生几何坐标；有坐标时保留原页，无坐标时按流式文档分页。
 * @param block 文档区块。
 * @returns 是否带有原生几何坐标。
 * @author zhenghq
 */
function hasBlockGeometry(block: DocumentBlock): boolean {
  return block.bbox !== undefined
}
