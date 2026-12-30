import type { PDFDocument as PdfDocumentType } from 'pdf-lib'
import type {
  DocumentBlock,
  DocumentImageBlock,
  DocumentPage,
  DocumentTextBlock
} from '../../../../../shared/contexts/document/domain/documentTypes.ts'
import type { DocumentTranslationImageFlowRow } from '../../../../../renderer/src/contexts/documentWorkspace/domain/documentPdfLayout.ts'
import { resolveTranslationFlowGroupGeometry } from '../../../../../renderer/src/contexts/documentWorkspace/domain/documentPdfLayout.ts'
import { resolveDocumentImageOverlayBounds } from '../../../../../renderer/src/contexts/documentWorkspace/domain/documentImageOverlayLayout.ts'
import {
  resolveDocumentImageStackContainedTexts,
  resolveDocumentImageStackGroups
} from '../../../../../shared/contexts/document/domain/documentImageStacks.ts'
import {
  PDF_STRUCTURAL_LINE_THICKNESS,
  type DocumentPdfExportDependencies,
  type DrawContext,
  type PageComposer
} from './types.ts'
import { rgb } from './runtime.ts'
import { parseColor, pdfY, safeFontText } from './fonts.ts'
import {
  createPageComposer,
  drawPdfStructuralVerticalLines,
  ensureGeometryBlockSpace,
  ensurePageSpace,
  isPdfStructuralLine,
  isPdfStructuralVerticalLine,
  recordPdfContinuationDecorationAnchor,
  recordPdfFlowAnchor,
  resolvePdfHorizontalDecorationTop
} from './pageComposer.ts'
import { drawOcrRegions } from './ocr.ts'
import { drawImageBlock, drawImageOverlayGroup, drawImageStack } from './image.ts'
import { drawTableBlock } from './table.ts'
import { drawTextBlock } from './text.ts'

/**
 * 绘制公式文本；首版保持原始表达而不改写语义。
 * @param context 绘制上下文。
 * @param block 公式区块。
 * @param page 页面模型。
 * @param cursor 流式排版游标。
 * @returns 新区块游标。
 * @author zhenghq
 */
function drawFormulaBlock(
  context: DrawContext,
  block: Extract<DocumentBlock, { kind: 'formula' }>,
  page: DocumentPage,
  cursor: number,
  composer?: PageComposer,
  document?: PdfDocumentType
): number {
  const text = block.sourceText ?? block.latex ?? block.mathml ?? '[formula]'
  const hasGeometry = block.bbox !== undefined
  const bbox = block.bbox ?? { x: 56, y: cursor, width: page.width - 112, height: 28 }
  let formulaTop = hasGeometry ? Math.max(bbox.y, cursor) : cursor
  if (composer && document) {
    const pageChanged = ensurePageSpace(composer, document, context, bbox.height)
    // 公式整体放不下时会先换页；换页后必须从新页内容区顶部开始，不能沿用旧页坐标。
    if (pageChanged) formulaTop = composer.cursor
  }
  const pageHeight = context.page.getHeight()
  context.page.drawRectangle({
    x: bbox.x,
    y: pdfY(pageHeight, formulaTop, bbox.height),
    width: bbox.width,
    height: bbox.height,
    color: rgb(0.96, 0.97, 0.98)
  })
  context.page.drawText(safeFontText(text, context.regular), {
    x: bbox.x + 8,
    y: pdfY(pageHeight, formulaTop + 8, 11),
    size: 11,
    font: context.regular,
    color: rgb(0.2, 0.22, 0.26)
  })
  const bottom = Math.max(cursor, formulaTop + bbox.height)
  if (composer) {
    composer.cursor = bottom + 10
    composer.sourceBottom = Math.max(composer.sourceBottom, bbox.y + bbox.height)
    recordPdfFlowAnchor(composer, block, formulaTop, formulaTop + bbox.height)
  }
  return composer?.cursor ?? bottom + 10
}

/**
 * 绘制共享 flowGroupId 的同行图片与文字；图片保持原横向位置，文字从同一顶部带开始绘制。
 * 组内文本使用正文区右边界扩展可用宽度，避免译文因原始短 bbox 过早换行。
 * @param context 绘制上下文。
 * @param blocks 同组区块，按阅读顺序排列。
 * @param page 页面模型。
 * @param dependencies 导出依赖。
 * @param composer 页面排版器。
 * @param document PDF 文档。
 * @param includeOcrTextLayer 是否写入透明 OCR 原文文字层。
 * @returns 同组实际占用后的纵向底部坐标。
 * @author zhenghq
 */
async function drawFlowGroup(
  context: DrawContext,
  blocks: readonly DocumentBlock[],
  page: DocumentPage,
  dependencies: DocumentPdfExportDependencies,
  composer: PageComposer,
  document: PdfDocumentType,
  includeOcrTextLayer = false
): Promise<number> {
  const geometryTops = blocks
    .map((block) => block.bbox?.y)
    .filter((top): top is number => top !== undefined && Number.isFinite(top))
  const groupTop = geometryTops.length > 0 ? Math.min(...geometryTops) : composer.cursor
  const groupStartCursor = composer.cursor
  composer.cursor = Math.max(composer.cursor, groupTop)
  let groupBottom = composer.cursor
  const groupGeometry = resolveTranslationFlowGroupGeometry(blocks, page.blocks, page.width, page.contentArea)
  const flowGroupPage: DocumentPage = {
    ...page,
    contentArea: {
      left: Math.min(groupGeometry.left, page.contentArea?.left ?? groupGeometry.left),
      right: groupGeometry.left + groupGeometry.width,
      center: groupGeometry.left + groupGeometry.width / 2
    }
  }

  // 先绘制非文本区块，确保 logo 的原位置不受文字排版游标影响。
  for (const block of blocks) {
    if (block.kind === 'text') continue
    if (block.kind === 'image') {
      const bbox = block.bbox
      if (!bbox) continue
      const imageTop = Math.max(bbox.y, groupStartCursor)
      const imageBlock = { ...block, bbox: { ...bbox, y: imageTop } }
      const bottom = await drawImageBlock(
        context,
        imageBlock,
        page,
        dependencies,
        composer,
        document,
        includeOcrTextLayer
      )
      groupBottom = Math.max(groupBottom, bottom, imageTop + bbox.height)
      composer.sourceBottom = Math.max(composer.sourceBottom, bbox.y + bbox.height)
      continue
    }
    if (block.kind === 'table') {
      composer.cursor = Math.max(composer.cursor, groupTop)
      composer.cursor = await drawTableBlock(
        context,
        block,
        page,
        composer.cursor,
        dependencies,
        composer,
        document,
        includeOcrTextLayer
      )
      groupBottom = Math.max(groupBottom, composer.cursor)
      continue
    }
    if (block.kind === 'formula') {
      composer.cursor = Math.max(composer.cursor, groupTop)
      composer.cursor = drawFormulaBlock(context, block, page, composer.cursor, composer, document)
      groupBottom = Math.max(groupBottom, composer.cursor)
      continue
    }
    if (block.kind === 'shape' && block.bbox) {
      const isVertical = block.line?.orientation === 'vertical'
      const fitsSourcePage = block.bbox.y >= 0 &&
        block.bbox.y + block.bbox.height <= context.page.getHeight()
      const fallbackTop = isVertical && fitsSourcePage
        ? block.bbox.y
        : Math.max(block.bbox.y, groupTop)
      const shapeTop = fallbackTop
      if (block.line?.orientation === 'horizontal') {
        context.page.drawLine({
          start: { x: block.bbox.x, y: pdfY(context.page.getHeight(), shapeTop, 0) },
          end: { x: block.bbox.x + block.bbox.width, y: pdfY(context.page.getHeight(), shapeTop, 0) },
          thickness: Math.max(0.5, block.line.thickness ?? 1),
          color: parseColor(block.line.color, [0.8, 0.82, 0.85])
        })
      } else if (block.line?.orientation === 'vertical') {
        context.page.drawLine({
          start: { x: block.bbox.x, y: pdfY(context.page.getHeight(), shapeTop, block.bbox.height) },
          end: { x: block.bbox.x, y: pdfY(context.page.getHeight(), shapeTop, 0) },
          thickness: Math.max(0.5, block.line.thickness ?? 1),
          color: parseColor(block.line.color, [0.8, 0.82, 0.85])
        })
      }
      // 竖线通常是页面外框或分栏边界，必须固定原始页面坐标，不能推进同组文本流。
      if (!isVertical) groupBottom = Math.max(groupBottom, shapeTop + block.bbox.height)
      composer.sourceBottom = Math.max(composer.sourceBottom, block.bbox.y + block.bbox.height)
    }
  }

  // 文本必须从组顶部带开始，不能继承图片绘制后下移的游标。
  for (const block of blocks) {
    if (block.kind !== 'text') continue
    composer.cursor = Math.max(groupTop, groupStartCursor)
    const bottom = drawTextBlock(context, block, flowGroupPage, composer.cursor, composer, document)
    groupBottom = Math.max(groupBottom, bottom)
  }
  composer.cursor = groupBottom
  composer.previousBlock = blocks[blocks.length - 1]
  return groupBottom
}

/**
 * 绘制单页全部区块。
 * @param context 绘制上下文。
 * @param pageModel 页面模型。
 * @param dependencies 导出依赖。
 * @param document PDF 文档。
 * @returns 绘制 Promise。
 * @author zhenghq
 */
export async function drawPageBlocks(
  context: DrawContext,
  pageModel: DocumentPage,
  dependencies: DocumentPdfExportDependencies,
  document: PdfDocumentType,
  includeOcrTextLayer = false,
  transform?: {
    /** 绘制区域横向偏移，单位为 PDF 点。 */
    offsetX: number
    /** 绘制区域最大宽度，单位为 PDF 点。 */
    width: number
  }
): Promise<void> {
  const pageModelForDraw = transform
    ? {
        ...pageModel,
        width: transform.width,
        blocks: pageModel.blocks.map((block) => ({
          ...block,
          ...(block.bbox
            ? { bbox: { ...block.bbox, x: block.bbox.x + transform.offsetX } }
            : {})
        }))
      }
    : pageModel
  const composer = createPageComposer(document, context, pageModelForDraw)
  const imageStackBlocks = new Map<string, DocumentImageBlock[]>()
  const imageOverlayImages = new Map<string, DocumentImageBlock[]>()
  const imageOverlayTexts = new Map<string, DocumentTextBlock[]>()
  for (const block of pageModelForDraw.blocks) {
    if (block.kind === 'image') {
      if (block.stackGroupId) {
        const stackBlocks = imageStackBlocks.get(block.stackGroupId) ?? []
        stackBlocks.push(block)
        imageStackBlocks.set(block.stackGroupId, stackBlocks)
      }
      if (block.overlayGroupId) {
        const overlayImages = imageOverlayImages.get(block.overlayGroupId) ?? []
        overlayImages.push(block)
        imageOverlayImages.set(block.overlayGroupId, overlayImages)
      }
      continue
    }
    if (block.kind === 'text' && block.overlayGroupId) {
      const overlayTexts = imageOverlayTexts.get(block.overlayGroupId) ?? []
      overlayTexts.push(block)
      imageOverlayTexts.set(block.overlayGroupId, overlayTexts)
    }
  }
  const drawnImageStackIds = new Set<string>()
  const drawnImageOverlayIds = new Set<string>()
  let alignedImageRow: DocumentTranslationImageFlowRow | undefined
  for (let blockIndex = 0; blockIndex < pageModel.blocks.length; blockIndex += 1) {
    const block = pageModelForDraw.blocks[blockIndex]!
    const overlayGroupId = block.overlayGroupId
    const overlayImages = overlayGroupId ? imageOverlayImages.get(overlayGroupId) ?? [] : []
    const overlayTexts = overlayGroupId ? imageOverlayTexts.get(overlayGroupId) ?? [] : []
    const hasOverlay = overlayGroupId !== undefined && overlayImages.length > 0
    if (hasOverlay) {
      // 覆盖组已按图片和组内原生文字整体绘制，后续成员必须跳过，避免文字被重复排到图片下方。
      if (drawnImageOverlayIds.has(overlayGroupId)) continue
      drawnImageOverlayIds.add(overlayGroupId)
      composer.cursor = await drawImageOverlayGroup(
        context,
        overlayImages,
        overlayTexts,
        pageModelForDraw,
        dependencies,
        composer,
        document,
        includeOcrTextLayer,
        alignedImageRow
      )
      const overlayBounds = resolveDocumentImageOverlayBounds(overlayImages, overlayTexts)
      alignedImageRow = overlayBounds
        ? { sourceTop: overlayBounds.y, actualTop: composer.flowActualTop }
        : undefined
      composer.previousBlock = overlayTexts[overlayTexts.length - 1] ?? overlayImages[overlayImages.length - 1] ?? block
      continue
    }
    if (block.kind === 'image' && block.stackGroupId) {
      if (drawnImageStackIds.has(block.stackGroupId)) continue
      drawnImageStackIds.add(block.stackGroupId)
      const stackBlocks = imageStackBlocks.get(block.stackGroupId) ?? [block]
      composer.cursor = await drawImageStack(
        context,
        stackBlocks,
        pageModelForDraw,
        dependencies,
        composer,
        document,
        includeOcrTextLayer
      )
      composer.previousBlock = stackBlocks[stackBlocks.length - 1] ?? block
      continue
    }
    if (block.flowGroupId) {
      const group: DocumentBlock[] = [block]
      let nextIndex = blockIndex + 1
      while (nextIndex < pageModelForDraw.blocks.length &&
        pageModelForDraw.blocks[nextIndex]?.flowGroupId === block.flowGroupId) {
        group.push(pageModelForDraw.blocks[nextIndex]!)
        nextIndex += 1
      }
      if (group.length > 1) {
        await drawFlowGroup(
          context,
          group,
          pageModelForDraw,
          dependencies,
          composer,
          document,
          includeOcrTextLayer
        )
        blockIndex = nextIndex - 1
        continue
      }
    }
    if (block.kind === 'text') {
      composer.cursor = drawTextBlock(context, block, pageModelForDraw, composer.cursor, composer, document)
    } else if (block.kind === 'table') {
      composer.cursor = await drawTableBlock(
        context,
        block,
        pageModelForDraw,
        composer.cursor,
        dependencies,
        composer,
        document,
        includeOcrTextLayer
      )
    } else if (block.kind === 'image') {
      const bbox = block.bbox
      if (bbox && bbox.y > composer.cursor) composer.cursor = bbox.y
      const imageTop = bbox
        ? ensureGeometryBlockSpace(
          composer,
          document,
          context,
          composer.cursor,
          bbox.height,
          bbox.y,
          bbox.height
        )
        : composer.cursor
      composer.cursor = imageTop
      const imageBlock = bbox ? { ...block, bbox: { ...bbox, y: imageTop } } : block
      composer.cursor = await drawImageBlock(
        context,
        imageBlock,
        pageModelForDraw,
        dependencies,
        composer,
        document,
        includeOcrTextLayer
      )
      if (bbox) recordPdfFlowAnchor(composer, imageBlock, imageTop, composer.cursor)
      composer.sourceBottom = Math.max(
        composer.sourceBottom,
        bbox ? bbox.y + bbox.height : composer.cursor
      )
    } else if (block.kind === 'formula') {
      composer.cursor = drawFormulaBlock(context, block, pageModelForDraw, composer.cursor, composer, document)
    } else if (block.kind === 'shape' && block.bbox) {
      const isVertical = block.line?.orientation === 'vertical'
      // 局部结构竖线统一在页面末尾绘制，正文跨页时才能判断是否需要续绘。
      if (isVertical && isPdfStructuralVerticalLine(block, context.page.getHeight())) {
        composer.previousBlock = block
        continue
      }
      if (isVertical && composer.flowContinuationActive) {
        composer.previousBlock = block
        continue
      }
      if (block.bbox.y > composer.cursor && !composer.flowContinuationActive) {
        composer.cursor = block.bbox.y
      }
      const fitsSourcePage = block.bbox.y >= 0 &&
        block.bbox.y + block.bbox.height <= context.page.getHeight()
      const fallbackTop = isVertical && fitsSourcePage
        ? block.bbox.y
        : block.line?.orientation === 'horizontal' && composer.flowContinuationActive
          // 续排后的水平线已由流式锚点重定位，不能先用旧页游标触发一次换页。
          ? Math.max(block.bbox.y, composer.cursor)
          : ensureGeometryBlockSpace(
              composer,
              document,
              context,
              composer.cursor,
              block.bbox.height,
              block.bbox.y,
              block.bbox.height
            )
      const shapeTop = block.line?.orientation === 'horizontal'
        ? resolvePdfHorizontalDecorationTop(composer, block, fallbackTop)
        : fallbackTop
      // 装饰线移动后仍可能越过当前页底，必须在绘制前重新检查一次可用空间。
      const finalTop = shapeTop > fallbackTop &&
          !(block.line?.orientation === 'horizontal' && composer.flowContinuationActive)
        ? ensureGeometryBlockSpace(
            composer,
            document,
            context,
            shapeTop,
            block.bbox.height,
            block.bbox.y,
            block.bbox.height
          )
        : shapeTop
      const physicalBottom = context.page.getHeight()
      if (block.line?.orientation === 'horizontal' &&
          composer.flowContinuationActive &&
          finalTop + block.bbox.height > physicalBottom) {
        // 续排后的底边可能刚好越过物理页底；原线仍完整位于源页面内时，
        // 只夹紧到页底，不能因此再生成一张只有框线的空白页。
        const clampedTop = Math.max(0, physicalBottom - block.bbox.height)
        context.page.drawLine({
          start: { x: block.bbox.x, y: pdfY(physicalBottom, clampedTop, 0) },
          end: { x: block.bbox.x + block.bbox.width, y: pdfY(physicalBottom, clampedTop, 0) },
          thickness: isPdfStructuralLine(block)
            ? PDF_STRUCTURAL_LINE_THICKNESS
            : Math.max(0.5, block.line.thickness ?? 1),
          color: parseColor(block.line.color, [0.8, 0.82, 0.85])
        })
        composer.cursor = Math.max(composer.cursor, physicalBottom)
        recordPdfContinuationDecorationAnchor(composer, block, clampedTop)
        if (isPdfStructuralLine(block)) {
          composer.continuationStructuralBottom = Math.max(
            composer.continuationStructuralBottom ?? 0,
            clampedTop + block.bbox.height
          )
        }
        composer.previousBlock = block
        continue
      }
      if (block.line?.orientation === 'horizontal' && composer.flowContinuationActive) {
        // 续排后的尾注和底边已经脱离原页坐标；只要其实际位置仍在物理页内，
        // 就不能再因为编辑安全区留白而创建空白第三页。
        if (finalTop + block.bbox.height <= physicalBottom) {
          composer.cursor = Math.max(composer.cursor, finalTop + block.bbox.height)
        } else {
          const clampedTop = Math.max(0, physicalBottom - block.bbox.height)
          context.page.drawLine({
            start: { x: block.bbox.x, y: pdfY(physicalBottom, clampedTop, 0) },
            end: { x: block.bbox.x + block.bbox.width, y: pdfY(physicalBottom, clampedTop, 0) },
            thickness: isPdfStructuralLine(block)
              ? PDF_STRUCTURAL_LINE_THICKNESS
              : Math.max(0.5, block.line.thickness ?? 1),
            color: parseColor(block.line.color, [0.8, 0.82, 0.85])
          })
          composer.cursor = Math.max(composer.cursor, physicalBottom)
          recordPdfContinuationDecorationAnchor(composer, block, clampedTop)
          if (isPdfStructuralLine(block)) {
            composer.continuationStructuralBottom = Math.max(
              composer.continuationStructuralBottom ?? 0,
              clampedTop + block.bbox.height
            )
          }
          composer.previousBlock = block
          continue
        }
      }
      if (!isVertical) composer.cursor = finalTop
      if (block.line?.orientation === 'horizontal') {
        const y = pdfY(context.page.getHeight(), finalTop, 0)
        context.page.drawLine({
          start: { x: block.bbox.x, y },
          end: { x: block.bbox.x + block.bbox.width, y },
          thickness: isPdfStructuralLine(block)
            ? PDF_STRUCTURAL_LINE_THICKNESS
            : Math.max(0.5, block.line.thickness ?? 1),
          color: parseColor(block.line.color, [0.8, 0.82, 0.85])
        })
        recordPdfContinuationDecorationAnchor(composer, block, finalTop)
        if (isPdfStructuralLine(block)) {
          composer.continuationStructuralBottom = Math.max(
            composer.continuationStructuralBottom ?? 0,
            finalTop + block.bbox.height
          )
        }
      } else if (block.line?.orientation === 'vertical') {
        const x = block.bbox.x
        context.page.drawLine({
          start: { x, y: pdfY(context.page.getHeight(), finalTop, block.bbox.height) },
          end: { x, y: pdfY(context.page.getHeight(), finalTop, 0) },
          thickness: Math.max(0.5, block.line.thickness ?? 1),
          color: parseColor(block.line.color, [0.8, 0.82, 0.85])
        })
      } else {
        context.page.drawRectangle({
          x: block.bbox.x,
          y: pdfY(context.page.getHeight(), finalTop, block.bbox.height),
          width: block.bbox.width,
          height: block.bbox.height,
          borderColor: rgb(0.8, 0.82, 0.85),
          borderWidth: 0.5
        })
      }
      // 竖线是页面装饰而非普通流内容；推进游标会让后续正文错误换页。
      if (!isVertical) composer.cursor = finalTop + block.bbox.height
      if (!composer.flowContinuationActive) {
        composer.sourceBottom = Math.max(composer.sourceBottom, block.bbox.y + block.bbox.height)
      }
    }
    composer.previousBlock = block
  }
  drawPdfStructuralVerticalLines(pageModelForDraw, composer)
}
