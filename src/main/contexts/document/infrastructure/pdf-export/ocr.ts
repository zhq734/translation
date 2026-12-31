import type { PDFDocument as PdfDocumentType } from 'pdf-lib'
import type {
  DocumentBlock,
  DocumentBoundingBox,
  DocumentImageBlock,
  DocumentOcrRegion,
  DocumentPage
} from '../../../../../shared/contexts/document/domain/documentTypes.ts'
import {
  resolveDocumentOcrRegionFlowTop,
  resolveDocumentOcrTranslationHorizontalBounds,
  resolveOcrRegionFontSize,
  resolveOcrRegionLineHeight,
  resolveOcrRegionPadding,
  type DocumentOcrFlowRect
} from '../../../../../shared/contexts/document/domain/documentOcrLayout.ts'
import type { DrawContext, PageComposer } from './types.ts'
import { rgb } from './runtime.ts'
import { parseColor, pdfY, safeFontText, wrapText } from './fonts.ts'
import { alignedTextX, selectFont } from './text.ts'
import { ensurePageSpace } from './pageComposer.ts'

/**
 * 按页面阅读顺序排列 OCR 区域；同一行内从左到右，坐标相同时保持引擎返回顺序。
 * @param regions OCR 区域列表。
 * @returns 已排序的区域副本。
 * @author zhenghq
 */
function orderedOcrRegions(regions: readonly DocumentOcrRegion[]): DocumentOcrRegion[] {
  return regions
    .map((region, index) => ({ region, index }))
    .sort((left, right) => {
      const topDifference = left.region.bbox.y - right.region.bbox.y
      if (Math.abs(topDifference) > 0.002) return topDifference
      const leftDifference = left.region.bbox.x - right.region.bbox.x
      return Math.abs(leftDifference) > 0.002 ? leftDifference : left.index - right.index
    })
    .map((entry) => entry.region)
}

/**
 * 计算 OCR 原识别框在图片内的横向边界，供透明原文文字层使用。
 * @param imageBox 图片原始边界。
 * @param region OCR 区域。
 * @returns 区域左边界、宽度和内容左边界。
 * @author zhenghq
 */
function ocrRegionSourceHorizontalBounds(
  imageBox: DocumentBoundingBox,
  region: DocumentOcrRegion
): { left: number; width: number; contentLeft: number } {
  const normalizedLeft = Math.max(0, Math.min(1, region.bbox.x))
  const normalizedRight = Math.max(
    normalizedLeft,
    Math.min(1, region.bbox.x + region.bbox.width)
  )
  const left = imageBox.x + normalizedLeft * imageBox.width
  const originalWidth = Math.max(1, (normalizedRight - normalizedLeft) * imageBox.width)
  // 透明原文层必须延续原文字层的可提取范围；左对齐长文本延伸到图片右边缘，
  // 避免因识别框过窄而拆成多个文本项，影响复制与检索。
  const width = region.textAlign === 'center' || region.textAlign === 'right'
    ? originalWidth
    : Math.max(1, imageBox.x + imageBox.width - left)
  return { left, width, contentLeft: left }
}

/**
 * 计算 OCR 译文在图片内的横向边界。
 * 左对齐译文可扩展到同行右侧区域之前，没有右侧邻居时延伸到图片右边缘；
 * 居中与右对齐译文保持原识别框宽度，确保对齐基准不漂移。
 * @param imageBox 图片原始边界。
 * @param region 当前 OCR 区域。
 * @param regions 图片内全部 OCR 区域。
 * @returns 译文左边界、宽度和内容左边界。
 * @author zhenghq
 */
function ocrRegionTranslationHorizontalBounds(
  imageBox: DocumentBoundingBox,
  region: DocumentOcrRegion,
  regions: readonly DocumentOcrRegion[]
): { left: number; width: number; contentLeft: number } {
  const bounds = resolveDocumentOcrTranslationHorizontalBounds(region, regions)
  const left = imageBox.x + bounds.x * imageBox.width
  const width = Math.max(1, bounds.width * imageBox.width)
  return { left, width, contentLeft: left }
}

/**
 * 计算 OCR 区域原始顶部坐标。
 * @param imageBox 图片原始边界。
 * @param region OCR 区域。
 * @returns 区域原始顶部坐标。
 * @author zhenghq
 */
function ocrRegionSourceTop(
  imageBox: DocumentBoundingBox,
  region: DocumentOcrRegion
): number {
  return imageBox.y + Math.max(0, Math.min(1, region.bbox.y)) * imageBox.height
}

/**
 * 将 OCR 原文以完全透明文字绘制到图片区域，形成可检索但不遮挡原图的文字层。
 * @param context 绘制上下文。
 * @param imageBox 图片原始边界。
 * @param region OCR 区域。
 * @returns 无返回值。
 * @author zhenghq
 */
function drawOcrTextRegion(
  context: DrawContext,
  imageBox: DocumentBoundingBox,
  region: DocumentOcrRegion
): void {
  const text = region.text?.trim()
  if (!text) return
  const { left: regionX, width: regionWidth } = ocrRegionSourceHorizontalBounds(imageBox, region)
  const padding = resolveOcrRegionPadding(imageBox.width, imageBox.height, region)
  const availableWidth = Math.max(1, regionWidth - padding.x * 2)
  const fontSize = resolveOcrRegionFontSize(region, imageBox.height)
  const font = selectFont(context, region.style)
  const lines = wrapText(text, font, fontSize, availableWidth)
  const lineHeight = resolveOcrRegionLineHeight(fontSize)
  const top = imageBox.y + Math.max(0, Math.min(1, region.bbox.y)) * imageBox.height
  let y = top
  for (const line of lines) {
    if (!line) {
      y += lineHeight
      continue
    }
    const lineWidth = Math.min(availableWidth, font.widthOfTextAtSize(line, fontSize))
    const lineX = alignedTextX(regionX + padding.x, availableWidth, lineWidth, region.textAlign)
    context.page.drawText(safeFontText(line, font), {
      x: lineX,
      y: pdfY(context.page.getHeight(), y + (lineHeight - fontSize) / 2, fontSize),
      size: fontSize,
      font,
      color: rgb(0, 0, 0),
      opacity: 0
    })
    y += lineHeight
  }
}

/**
 * 绘制图片区块的透明 OCR 原文文字层，供双层 PDF 检索与复制。
 * @param context 绘制上下文。
 * @param block 图片区块。
 * @param page 页面模型。
 * @param imageBox 图片实际边界。
 * @returns 无返回值。
 * @author zhenghq
 */
export function drawOcrTextLayer(
  context: DrawContext,
  block: DocumentImageBlock,
  page: DocumentPage,
  imageBox: DocumentBoundingBox
): void {
  for (const region of orderedOcrRegions(block.ocrRegions ?? [])) {
    if (!region.text?.trim()) continue
    drawOcrTextRegion(context, imageBox, region)
  }
}

/**
 * 递归收集页面中带 OCR 原文的图片区块，包含表格单元格内的嵌套图片。
 * @param blocks 待遍历区块。
 * @param output 收集结果。
 * @returns 带 OCR 原文的图片区块。
 * @author zhenghq
 */
function collectOcrImageBlocks(
  blocks: readonly DocumentBlock[],
  output: DocumentImageBlock[] = []
): DocumentImageBlock[] {
  for (const block of blocks) {
    if (block.kind === 'image') {
      if ((block.ocrRegions ?? []).some((region) => Boolean(region.text?.trim()))) output.push(block)
      continue
    }
    if (block.kind !== 'table') continue
    for (const row of block.rows) {
      for (const cell of row.cells) collectOcrImageBlocks(cell.blocks, output)
    }
  }
  return output
}

/**
 * 在保留的原始 PDF 页面上追加 OCR 透明文字层；不重绘、重排或新增原页面。
 * @param document 已加载的原始 PDF。
 * @param pageModel 当前页面模型。
 * @param context 绘制上下文。
 * @returns 无返回值。
 * @author zhenghq
 */
export function appendSourcePdfOcrTextLayers(
  document: PdfDocumentType,
  pageModel: DocumentPage,
  context: DrawContext
): number {
  const sourcePage = document.getPage(pageModel.index)
  const rotation = sourcePage.getRotation().angle % 360
  if (rotation !== 0) {
    context.warnings.push({
      code: 'ocr-source-rotated-page',
      severity: 'warning',
      message: 'OCR text was skipped on a rotated source PDF page.',
      pageId: pageModel.pageId
    })
    return 0
  }
  let writtenTextCount = 0
  for (const block of collectOcrImageBlocks(pageModel.blocks)) {
    if (!block.bbox) {
      context.warnings.push({
        code: 'ocr-source-image-bbox-missing',
        severity: 'warning',
        message: 'OCR text was skipped because the source image has no reliable bounding box.',
        pageId: pageModel.pageId,
        blockId: block.blockId
      })
      continue
    }
    for (const region of orderedOcrRegions(block.ocrRegions ?? [])) {
      if (!region.text?.trim()) continue
      drawOcrTextRegion(context, block.bbox, region)
      writtenTextCount += 1
    }
  }
  return writtenTextCount
}

/**
 * 将 OCR 区域译文绘制到图片对应位置；译文按实际行数扩展并顺延后续区域，避免裁切与覆盖。
 * @param context 绘制上下文。
 * @param imageBox 图片原始边界。
 * @param region OCR 区域。
 * @param regionTop 当前 OCR 区域顶部坐标；前序译文增高后可能大于原始坐标。
 * @param regions 图片内全部 OCR 区域，用于限制左对齐译文的横向扩展范围。
 * @param composer 页面排版器；传入后可在页底续页。
 * @param document PDF 文档。
 * @returns 当前 OCR 区域实际占用后的底部坐标。
 * @author zhenghq
 */
function drawOcrRegion(
  context: DrawContext,
  imageBox: DocumentBoundingBox,
  region: DocumentOcrRegion,
  regionTop: number,
  regions: readonly DocumentOcrRegion[],
  composer?: PageComposer,
  document?: PdfDocumentType
): number {
  const translated = region.translatedText?.trim()
  if (!translated || (region.status !== 'recognized' && region.status !== 'skipped')) return regionTop
  const { left: regionX, width: regionWidth } = ocrRegionTranslationHorizontalBounds(
    imageBox,
    region,
    regions
  )
  const padding = resolveOcrRegionPadding(imageBox.width, imageBox.height, region)
  const availableWidth = Math.max(1, regionWidth - padding.x * 2)
  // 未提供原文字号时使用共享可读默认值；整图回退区域的高度不能当作单行高度。
  const fontSize = resolveOcrRegionFontSize(region, imageBox.height)
  const font = selectFont(context, region.style)
  const lines = wrapText(translated, font, fontSize, availableWidth)
  const lineHeight = resolveOcrRegionLineHeight(fontSize)
  let y = regionTop
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? ''
    if (!line) continue
    if (composer && document && y + lineHeight > context.page.getHeight() - composer.contentBottom) {
      // OCR 译文可能远长于原区域；页底续页时保留原横向边界并继续绘制剩余行。
      ensurePageSpace(composer, document, context, lineHeight)
      y = composer.cursor
    }
    const lineWidth = Math.min(availableWidth, font.widthOfTextAtSize(line, fontSize))
    const lineX = alignedTextX(regionX + padding.x, availableWidth, lineWidth, region.textAlign)
    // 白底按当前译文行实际宽度绘制，不能继续沿用原文识别框而截断译文或漏出扫描原文。
    context.page.drawRectangle({
      x: lineX - padding.x,
      y: pdfY(context.page.getHeight(), y, lineHeight),
      width: Math.min(regionWidth, lineWidth + padding.x * 2),
      height: lineHeight,
      color: rgb(1, 1, 1),
      opacity: 0.94
    })
    context.page.drawText(line, {
      x: lineX,
      y: pdfY(context.page.getHeight(), y + (lineHeight - fontSize) / 2, fontSize),
      size: fontSize,
      font,
      color: parseColor(region.style?.color, [0.1, 0.12, 0.16])
    })
    y += lineHeight
    if (composer) composer.cursor = y
  }
  return y
}

/**
 * 按阅读顺序绘制图片内全部 OCR 译文。
 * 每个区域优先锚定原 OCR 顶部，只有与已绘制译文横向相交且会被覆盖时才向下避让。
 * @param context 绘制上下文。
 * @param block 图片区块。
 * @param page 页面模型。
 * @param composer 页面排版器；传入后可在页底续页。
 * @param document PDF 文档。
 * @returns 图片及其 OCR 译文实际占用后的底部坐标。
 * @author zhenghq
 */
export function drawOcrRegions(
  context: DrawContext,
  block: DocumentImageBlock,
  page: DocumentPage,
  composer?: PageComposer,
  document?: PdfDocumentType
): number {
  const imageBox = block.bbox ?? { x: 24, y: 24, width: page.width - 48, height: 240 }
  const regions = orderedOcrRegions(block.ocrRegions ?? [])
  const placedRegions: DocumentOcrFlowRect[] = []
  let bottom = imageBox.y
  for (const region of regions) {
    const translated = region.translatedText?.trim()
    if (!translated || (region.status !== 'recognized' && region.status !== 'skipped')) continue
    const sourceTop = ocrRegionSourceTop(imageBox, region)
    const horizontalBounds = ocrRegionTranslationHorizontalBounds(imageBox, region, regions)
    const regionTop = resolveDocumentOcrRegionFlowTop(
      sourceTop,
      {
        left: horizontalBounds.left,
        right: horizontalBounds.left + horizontalBounds.width
      },
      placedRegions
    )
    const regionBottom = drawOcrRegion(
      context,
      imageBox,
      region,
      regionTop,
      regions,
      composer,
      document
    )
    placedRegions.push({
      left: horizontalBounds.left,
      right: horizontalBounds.left + horizontalBounds.width,
      top: regionTop,
      bottom: regionBottom
    })
    bottom = Math.max(bottom, regionBottom)
  }
  return Math.max(imageBox.y + imageBox.height, bottom)
}
